import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Compass,
  Database,
  ExternalLink,
  Eye,
  FileEdit,
  Layers,
  Link2,
  Loader2,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { webApi } from '../services/api';
import {
  EMPTY_CHAPTER_OUTLINE,
  serializeDraftNodeCanonical,
  webStorage,
  type OutlineChapterUiState,
} from '../services/storage';
import {
  AI_OUTLINE_COOLDOWN_MS,
  buildCompressedChapterHistory,
  buildFallbackChapterOutlineTemplate,
  buildFallbackStoryOutlineTemplate,
  buildStoryCorePayload,
  classifyUserPromptInput,
  formatOutlineReferencesForPrompt,
  MAX_CHAPTER_OUTLINE_PROMPT_CHARS,
  mergeOutlineReferenceItems,
  normalizeSafeHttpUrl,
  parseAiReferenceItems,
  selectRelevantNodesForChapter,
  truncateCompact,
} from '../utils/outlineAiGuard';
import {
  EVENT_IMPORTANCE_OPTIONS,
  EVENT_TYPE_OPTIONS,
  calculateAgeFromDob,
  formatDateDDMMYYYY,
  parseStringList,
} from '../constants/nodeOptions';
import {
  normalizeSceneCharacterRoles,
  serializeSceneCharacterRoles,
} from '../utils/sceneEventFields';
import {
  createEmptyNodeForm,
  formValuesToNodePayload,
  NodeFormFields,
  type NodeFormValues,
} from './NodeFormFields';
import type {
  AuthUser,
  ChapterAxisType,
  ChapterOutline,
  OutlineDraftLink,
  OutlineDraftNode,
  OutlineReferenceCategory,
  OutlineReferenceItem,
  OutlineScene,
  ProjectOutline,
  StoryChapter,
  StoryNode,
  StoryProject,
} from '../types/story';

const AutoGrowTextarea: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = ({
  value,
  onChange,
  className,
  ...rest
}) => {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const adjustHeight = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    adjustHeight();
  }, [value, adjustHeight]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== lastWidth) {
        lastWidth = el.clientWidth;
        adjustHeight();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [adjustHeight]);

  return (
    <textarea
      ref={ref}
      className={className ? `${className} auto-grow` : 'auto-grow'}
      value={value}
      onChange={(e) => {
        onChange?.(e);
        adjustHeight();
      }}
      {...rest}
    />
  );
};

const DRAFT_NODE_TYPE_META: Record<
  OutlineDraftNode['type'],
  { label: string; color: string; defaultRole: string }
> = {
  character: { label: 'Nhân vật', color: '#e5a93c', defaultRole: 'NHÂN VẬT CHÍNH' },
  faction: { label: 'Phe phái / Tổ chức', color: '#d95a38', defaultRole: 'ĐỒNG MINH' },
  location: { label: 'Địa điểm', color: '#9f70cf', defaultRole: 'ĐỊA DANH' },
  item: { label: 'Vật phẩm', color: '#42b883', defaultRole: 'BẢO VẬT' },
};

const EMPTY_REFERENCE_NAME_PATTERN =
  /^(?:unknown|not known|n\/a|none|null|undefined|không rõ|chưa rõ|không xác định|chưa xác định|không có|trống|-+)$/i;

function parseAiNameList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return parseStringList(value.filter((item): item is string => typeof item === 'string'));
  }
  return typeof value === 'string' ? parseStringList(value) : [];
}

function createEmptyDraftNode(
  type: OutlineDraftNode['type'],
  id: string,
  name = ''
): OutlineDraftNode {
  const meta = DRAFT_NODE_TYPE_META[type];
  return {
    id,
    type,
    name,
    role: meta.defaultRole,
    status: type === 'character' ? 'Còn sống' : type === 'faction' ? 'Đang hoạt động' : '',
    desc: '',
    goals: '',
    speechStyle: '',
    gender: '',
    dob: '',
    age: '',
    birthplace: '',
    weapon: '',
    personality: '',
    alignment: type === 'faction' ? 'TRUNG LẬP' : '',
    leader: '',
    headquarters: '',
    seniorMembers: '',
    members: '',
    subFactions: '',
    motto: '',
    region: '',
    ruler: '',
    climate: '',
    terrain: '',
    dangerLevel: '',
    rarity: '',
    holderOrLocation: '',
    origin: '',
    element: '',
  };
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  operation: (item: T) => Promise<void>
): Promise<void> {
  let nextIndex = 0;
  let firstError: unknown;
  let failed = false;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      try {
        await operation(items[currentIndex]);
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
        }
      }
    }
  });
  await Promise.all(workers);
  if (failed) throw firstError;
}

function getFactionRelationshipType(label: string): 'leader' | 'seniorMember' | 'member' | null {
  const normalizedLabel = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLocaleLowerCase();
  if (
    normalizedLabel.includes('thanh vien cap cao') ||
    normalizedLabel.includes('senior') ||
    normalizedLabel.includes('truong lao')
  ) {
    return 'seniorMember';
  }
  if (
    normalizedLabel.includes('thanh vien') ||
    normalizedLabel.includes('member') ||
    normalizedLabel.includes('thuoc ve')
  ) {
    return 'member';
  }
  if (
    normalizedLabel.includes('thu linh') ||
    normalizedLabel.includes('lanh dao') ||
    normalizedLabel.includes('leader')
  ) {
    return 'leader';
  }
  return null;
}

function getDraftFactionRelationships(
  faction: OutlineDraftNode,
  links: OutlineDraftLink[],
  allNodes: StoryNode[]
): { leader: string; seniorMembers: string[]; members: string[] } {
  const result = { leader: '', seniorMembers: [] as string[], members: [] as string[] };
  if (faction.type !== 'faction') return result;

  const nodeById = new Map(allNodes.map((node) => [node.id, node]));
  const nodeByName = new Map(
    allNodes.map((node) => [node.name.trim().toLocaleLowerCase(), node] as const)
  );
  const resolveNode = (id?: string, name?: string) =>
    (id ? nodeById.get(id) : undefined) ||
    (name ? nodeByName.get(name.trim().toLocaleLowerCase()) : undefined);
  const factionName = faction.name.trim().toLocaleLowerCase();

  for (const link of links) {
    const source = resolveNode(link.sourceDraftId || link.sourceNodeId, link.sourceName);
    const target = resolveNode(link.targetDraftId || link.targetNodeId, link.targetName);
    const sourceIsFaction =
      source?.id === faction.id || source?.name.trim().toLocaleLowerCase() === factionName;
    const targetIsFaction =
      target?.id === faction.id || target?.name.trim().toLocaleLowerCase() === factionName;
    if (sourceIsFaction === targetIsFaction) continue;

    const character = sourceIsFaction ? target : source;
    if (character?.type !== 'character') continue;

    const relationshipType = getFactionRelationshipType(link.label);
    if (relationshipType === 'seniorMember') {
      result.seniorMembers.push(character.name);
    } else if (relationshipType === 'member') {
      result.members.push(character.name);
    } else if (relationshipType === 'leader') {
      result.leader ||= character.name;
    }
  }

  result.seniorMembers = parseStringList(result.seniorMembers);
  result.members = parseStringList(result.members);
  return result;
}

function draftNodeToFormValues(
  dn: OutlineDraftNode,
  links: OutlineDraftLink[] = [],
  allNodes: StoryNode[] = []
): NodeFormValues {
  const factionRelations = getDraftFactionRelationships(dn, links, allNodes);
  return {
    ...createEmptyNodeForm(dn.type),
    type: dn.type,
    name: dn.name || '',
    role: dn.role || '',
    subType: dn.subType || '',
    status: dn.status || '',
    statusEvent: dn.statusEvent || '',
    desc: dn.desc || '',
    goals: dn.goals || '',
    speechStyle: dn.speechStyle || '',
    gender: dn.gender || '',
    dob: dn.dob || '',
    age: dn.age || '',
    birthplace: dn.birthplace || '',
    weapons: parseStringList(dn.weapon),
    personality: dn.personality || '',
    alignment: dn.alignment || '',
    leader: dn.leaderOverride ? dn.leader || '' : dn.leader || factionRelations.leader,
    headquarters: dn.headquarters || '',
    seniorMembers: parseStringList([
      ...(dn.seniorMembersOverride
        ? parseStringList(dn.seniorMembers)
        : [...parseStringList(dn.seniorMembers), ...factionRelations.seniorMembers]),
    ]),
    members: parseStringList(
      dn.membersOverride
        ? dn.members
        : [...parseStringList(dn.members), ...factionRelations.members]
    ),
    subFactions: parseStringList(dn.subFactions),
    motto: dn.motto || '',
    region: dn.region || '',
    ruler: dn.ruler || '',
    climate: dn.climate || '',
    terrain: dn.terrain || '',
    dangerLevel: dn.dangerLevel || '',
    rarity: dn.rarity || '',
    holderOrLocation: dn.holderOrLocation || '',
    origin: dn.origin || '',
    element: dn.element || '',
  };
}

function formPatchToDraftNodePatch(patch: Partial<NodeFormValues>): Partial<OutlineDraftNode> {
  const out: Partial<OutlineDraftNode> = {};
  if (
    patch.type === 'character' ||
    patch.type === 'faction' ||
    patch.type === 'location' ||
    patch.type === 'item'
  ) {
    out.type = patch.type;
  }
  if (patch.name !== undefined) out.name = patch.name;
  if (patch.role !== undefined) out.role = patch.role;
  if (patch.subType !== undefined) out.subType = patch.subType;
  if (patch.status !== undefined) out.status = patch.status;
  if (patch.statusEvent !== undefined) out.statusEvent = patch.statusEvent;
  if (patch.desc !== undefined) out.desc = patch.desc;
  if (patch.goals !== undefined) out.goals = patch.goals;
  if (patch.speechStyle !== undefined) out.speechStyle = patch.speechStyle;
  if (patch.gender !== undefined) out.gender = patch.gender;
  if (patch.dob !== undefined) out.dob = patch.dob;
  if (patch.age !== undefined) out.age = patch.age;
  if (patch.birthplace !== undefined) out.birthplace = patch.birthplace;
  if (patch.weapons !== undefined) {
    out.weapon = patch.weapons.length > 0 ? JSON.stringify(patch.weapons) : '';
  }
  if (patch.personality !== undefined) out.personality = patch.personality;
  if (patch.alignment !== undefined) out.alignment = patch.alignment;
  if (patch.leader !== undefined) {
    out.leader = patch.leader;
    out.leaderOverride = true;
  }
  if (patch.headquarters !== undefined) out.headquarters = patch.headquarters;
  if (patch.seniorMembers !== undefined) {
    out.seniorMembers = patch.seniorMembers.length > 0 ? JSON.stringify(patch.seniorMembers) : '';
    out.seniorMembersOverride = true;
  }
  if (patch.members !== undefined) {
    out.members = patch.members.length > 0 ? JSON.stringify(patch.members) : '';
    out.membersOverride = true;
  }
  if (patch.subFactions !== undefined) {
    out.subFactions = patch.subFactions.length > 0 ? JSON.stringify(patch.subFactions) : '';
  }
  if (patch.motto !== undefined) out.motto = patch.motto;
  if (patch.region !== undefined) out.region = patch.region;
  if (patch.ruler !== undefined) out.ruler = patch.ruler;
  if (patch.climate !== undefined) out.climate = patch.climate;
  if (patch.terrain !== undefined) out.terrain = patch.terrain;
  if (patch.dangerLevel !== undefined) out.dangerLevel = patch.dangerLevel;
  if (patch.rarity !== undefined) out.rarity = patch.rarity;
  if (patch.holderOrLocation !== undefined) out.holderOrLocation = patch.holderOrLocation;
  if (patch.origin !== undefined) out.origin = patch.origin;
  if (patch.element !== undefined) out.element = patch.element;
  return out;
}

interface OutlineViewProps {
  user: AuthUser | null;
  project: StoryProject | null;
  chapters: StoryChapter[];
  nodes: StoryNode[];
  activeChapterId: string | null;
  outline: ProjectOutline;
  onUpdateProjectOutline: (patch: Partial<Omit<ProjectOutline, 'chapters'>>) => void;
  onUpdateChapterOutline: (chapterId: string, patch: Partial<ChapterOutline>) => void;
  onRenameChapter: (chapterId: string, newTitle: string) => void;
  onCreateChapter: () => Promise<void>;
  onSyncChapterEvents: (
    projectId: string,
    chapterId: string,
    chapterNumber: number,
    chapterTitle: string,
    scenes: OutlineScene[]
  ) => Promise<boolean>;
  onReconcileCastSave: (
    originProjectId: string,
    acceptedNodeIds: string[],
    acceptedLinkIds: string[],
    draftIdToSavedId: Record<string, string>,
    acceptedNodeSnapshots: Record<string, string>
  ) => void;
  onRefreshGraph: (explicitProjectId?: string) => Promise<boolean>;
  graphRefreshError?: boolean;
  onOpenChapterDraft: (chapterId: string) => void;
  onOpenChapterManuscript: (chapterId: string) => void;
  onOpenAuth: () => void;
  onNotify: (msg: string) => void;
  outlineSaveError?: boolean;
  onRetrySaveOutline?: () => void;
  locked?: boolean;
  aiBusy?: boolean;
  activeAiTask?: string | null;
  onAiTaskChange?: (task: string | null) => void;
}

const MAX_OUTLINE_PROMPT_CHARS = 20000;

const AXIS_OPTIONS: Array<{ value: ChapterAxisType; label: string; hint: string }> = [
  { value: '', label: '-- Chọn kiểu trục liên kết --', hint: '' },
  {
    value: 'time_space',
    label: 'Trục thời gian / không gian',
    hint: 'VD: Một ngày bình thường ở căn cứ, Chuyến đi tàu kéo dài 12 tiếng...',
  },
  {
    value: 'emotion_theme',
    label: 'Trục cảm xúc / chủ đề',
    hint: 'VD: Sự bất an âm thầm lớn dần, nỗi cô độc của nhân vật chính...',
  },
  {
    value: 'hidden_causality',
    label: 'Trục nhân quả ngầm',
    hint: 'VD: Sự kiện 1, 2, 3 tưởng rời rạc nhưng đều là mảnh ghép dẫn đến biến cố cuối chương...',
  },
];

const TIMELINE_TYPE_OPTIONS = [
  { value: 'Hiện tại', label: 'Hiện tại' },
  { value: 'Hồi tưởng', label: 'Hồi tưởng' },
];

function parseJsonObjectFromAI(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const tryParse = (str: string) => {
    try {
      const parsed = JSON.parse(str);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(cleaned);
  if (direct) return direct;
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParse(cleaned.slice(firstBrace, lastBrace + 1));
  }
  return null;
}

function composeSettingAndCast(setting: string, characters: string[], povCharacter: string): string {
  const parts: string[] = [];
  if (setting.trim()) parts.push(setting.trim());
  if (characters.length > 0) parts.push(`Nhân vật: ${characters.join(', ')}`);
  if (povCharacter.trim()) parts.push(`POV: ${povCharacter.trim()}`);
  return parts.join(' | ');
}

interface SceneCastPickerProps {
  selectedCharacters: string[];
  povCharacter: string;
  availableCharacters: string[];
  disabled?: boolean;
  onChangeCharacters: (nextChars: string[], nextPov?: string) => void;
  onChangePov: (nextPov: string) => void;
}

const SceneCastPicker: React.FC<SceneCastPickerProps> = ({
  selectedCharacters,
  povCharacter,
  availableCharacters,
  disabled = false,
  onChangeCharacters,
  onChangePov,
}) => {
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState('');
  const selectedLower = new Set(selectedCharacters.map((c) => c.trim().toLowerCase()));
  const unselectedOptions = availableCharacters.filter(
    (name) => !selectedLower.has(name.trim().toLowerCase())
  );

  const handleAddName = (rawName: string) => {
    const trimmed = rawName.trim();
    if (!trimmed) return;
    if (selectedLower.has(trimmed.toLowerCase())) return;
    onChangeCharacters([...selectedCharacters, trimmed]);
  };

  const handleRemoveName = (nameToRemove: string) => {
    const nextChars = selectedCharacters.filter((c) => c !== nameToRemove);
    const nextPov =
      povCharacter.trim().toLowerCase() === nameToRemove.trim().toLowerCase() ? '' : povCharacter;
    onChangeCharacters(nextChars, nextPov);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {selectedCharacters.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {selectedCharacters.map((charName) => {
            const isPov =
              Boolean(povCharacter.trim()) &&
              povCharacter.trim().toLowerCase() === charName.trim().toLowerCase();
            return (
              <span
                key={charName}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '4px 8px',
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: isPov ? 700 : 500,
                  background: isPov ? 'rgba(212, 175, 55, 0.18)' : 'var(--bg-surface)',
                  border: `1px solid ${isPov ? 'var(--border-gold)' : 'var(--border-subtle)'}`,
                  color: isPov ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <span>{charName}</span>
                <button
                  type="button"
                  disabled={disabled}
                  title={isPov ? 'Đang là POV (bấm để bỏ)' : 'Đặt làm nhân vật POV'}
                  onClick={() => onChangePov(isPov ? '' : charName)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 2,
                    border: 'none',
                    background: isPov ? 'var(--accent)' : 'transparent',
                    color: isPov ? '#121212' : 'var(--text-muted)',
                    borderRadius: 999,
                    padding: isPov ? '1px 5px' : '1px 2px',
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: disabled ? 'default' : 'pointer',
                  }}
                >
                  <Eye size={11} />
                  {isPov && <span>POV</span>}
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  title="Bỏ khỏi cảnh"
                  onClick={() => handleRemoveName(charName)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-muted)',
                    padding: 0,
                    cursor: disabled ? 'default' : 'pointer',
                  }}
                >
                  <X size={12} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {!customOpen ? (
        <select
          className="select-input"
          disabled={disabled}
          value=""
          onChange={(e) => {
            const val = e.target.value;
            if (val === '__custom__') {
              setCustomOpen(true);
              setCustomDraft('');
            } else if (val) {
              handleAddName(val);
            }
          }}
        >
          <option value="">
            {unselectedOptions.length > 0
              ? '+ Chọn nhân vật tham gia cảnh...'
              : availableCharacters.length > 0
                ? 'Đã chọn hết nhân vật có sẵn (hoặc tự nhập thêm)...'
                : '+ Chưa có nhân vật trong Thế giới — chọn tự nhập hoặc tạo ở Phần 2...'}
          </option>
          {unselectedOptions.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          <option value="__custom__">✏️ Tự nhập tên nhân vật...</option>
        </select>
      ) : (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            className="text-input"
            style={{ flex: 1 }}
            autoFocus
            disabled={disabled}
            value={customDraft}
            onChange={(e) => setCustomDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (customDraft.trim()) {
                  handleAddName(customDraft);
                  setCustomDraft('');
                  setCustomOpen(false);
                }
              } else if (e.key === 'Escape') {
                setCustomOpen(false);
              }
            }}
            placeholder="Nhập tên nhân vật rồi bấm Thêm..."
          />
          <button
            type="button"
            className="icon-btn bordered"
            style={{ height: 38, padding: '0 12px' }}
            disabled={disabled || !customDraft.trim()}
            onClick={() => {
              handleAddName(customDraft);
              setCustomDraft('');
              setCustomOpen(false);
            }}
          >
            Thêm
          </button>
          <button
            type="button"
            className="icon-btn bordered"
            style={{ height: 38, padding: '0 10px' }}
            onClick={() => setCustomOpen(false)}
          >
            Hủy
          </button>
        </div>
      )}
    </div>
  );
};

interface SceneEntityPickerProps {
  selectedNames: string[];
  availableNames: string[];
  placeholder: string;
  disabled?: boolean;
  onChange: (nextNames: string[]) => void;
}

const SceneEntityPicker: React.FC<SceneEntityPickerProps> = ({
  selectedNames,
  availableNames,
  placeholder,
  disabled = false,
  onChange,
}) => {
  const selectedKeys = new Set(selectedNames.map((name) => name.trim().toLocaleLowerCase()));
  const options = Array.from(
    new Map(
      availableNames
        .map((name) => name.trim())
        .filter(Boolean)
      .map((name) => [name.toLocaleLowerCase(), name] as const)
    ).values()
  ).filter((name) => !selectedKeys.has(name.toLocaleLowerCase()));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {selectedNames.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {selectedNames.map((name) => (
            <span
              key={name}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 8px',
                borderRadius: 999,
                fontSize: 12,
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {name}
              <button
                type="button"
                disabled={disabled}
                title="Bỏ lựa chọn"
                aria-label={`Bỏ ${name}`}
                onClick={() => onChange(selectedNames.filter((selected) => selected !== name))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-muted)',
                  padding: 0,
                  cursor: disabled ? 'default' : 'pointer',
                }}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <select
        className="select-input"
        disabled={disabled}
        value=""
        onChange={(e) => {
          if (e.target.value) onChange([...selectedNames, e.target.value]);
        }}
      >
        <option value="">{options.length > 0 ? placeholder : 'Không còn lựa chọn có sẵn'}</option>
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
};

function getChapterScenes(chOutline: ChapterOutline): OutlineScene[] {
  if (Array.isArray(chOutline.scenes) && chOutline.scenes.length > 0) {
    return chOutline.scenes;
  }
  const legacy = (chOutline.roughEvents || '').trim();
  if (!legacy) return [];
  const lines = legacy
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-•*]\s+|\d+[.)]\s+)/, '').trim())
    .filter(Boolean);
  return lines.map((line, idx) => ({
    id: `legacy-${idx}`,
    title: `Cảnh ${idx + 1}`,
    setting: '',
    characters: [],
    povCharacter: '',
    settingAndCast: '',
    eventAndPurpose: line,
    microResult: '',
    transition: '',
    summary: line,
  }));
}

function scenesToRoughEventsText(scenes: OutlineScene[]): string {
  return scenes
    .map((sc, idx) => {
      const head = sc.title.trim() || `Cảnh ${idx + 1}`;
      const body = (sc.eventAndPurpose || sc.summary || '').trim();
      return body ? `- ${head}: ${body}` : `- ${head}`;
    })
    .join('\n');
}

function parseSceneFieldList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return parseStringList(value.filter((item): item is string => typeof item === 'string'));
  }
  return typeof value === 'string' ? parseStringList(value) : [];
}

function normalizeTimelineType(value: unknown, eventType: unknown): string {
  const raw = [value, eventType]
    .filter((item): item is string => typeof item === 'string')
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase();
  return /hoi tuong|flashback|past/.test(raw) ? 'Hồi tưởng' : 'Hiện tại';
}

function getAvailableNodeNames(
  nodes: StoryNode[],
  type: StoryNode['type'],
  draftNodes: OutlineDraftNode[] = []
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  const addName = (rawName: string) => {
    const name = rawName.trim();
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };
  nodes.filter((node) => node.type === type).forEach((node) => addName(node.name));
  draftNodes.filter((node) => node.type === type).forEach((node) => addName(node.name));
  return names;
}

function containsBoundaryAwareName(text: string, name: string): boolean {
  if (!name) return false;
  let index = text.indexOf(name);
  while (index >= 0) {
    const before = index > 0 ? text[index - 1] : '';
    const afterIndex = index + name.length;
    const after = afterIndex < text.length ? text[afterIndex] : '';
    const isWordCharacter = (character: string) => /[\p{L}\p{M}\p{N}_]/u.test(character);
    if (!isWordCharacter(before) && !isWordCharacter(after)) return true;
    index = text.indexOf(name, index + 1);
  }
  return false;
}

function findUniqueLongestBoundaryAwareMatch(
  query: string,
  names: string[]
): { name?: string; ambiguous: boolean } {
  const normalizedQuery = query.toLocaleLowerCase();
  const matches = names.filter((name) =>
    containsBoundaryAwareName(normalizedQuery, name.toLocaleLowerCase())
  );
  if (matches.length === 0) return { ambiguous: false };

  const longestLength = Math.max(...matches.map((name) => name.length));
  const longestMatches = matches.filter((name) => name.length === longestLength);
  return longestMatches.length === 1
    ? { name: longestMatches[0], ambiguous: false }
    : { ambiguous: true };
}

function isDefaultChapterTitle(title: string, chapterNumber: number): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  return trimmed === `Chương ${chapterNumber}` || trimmed === `Chương ${chapterNumber}: Khởi đầu`;
}

export const OutlineView: React.FC<OutlineViewProps> = ({
  user,
  project,
  chapters,
  nodes,
  activeChapterId,
  outline,
  onUpdateProjectOutline,
  onUpdateChapterOutline,
  onRenameChapter,
  onCreateChapter,
  onSyncChapterEvents,
  onReconcileCastSave,
  onRefreshGraph,
  graphRefreshError = false,
  onOpenChapterDraft,
  onOpenChapterManuscript,
  onOpenAuth,
  onNotify,
  outlineSaveError = false,
  onRetrySaveOutline,
  locked = false,
  aiBusy = false,
  activeAiTask = null,
  onAiTaskChange,
}) => {
  // Collapsible section toggles
  const [showSection1, setShowSection1] = useState(true);
  const [showSection2, setShowSection2] = useState(true);
  const [showSection4, setShowSection4] = useState(false);
  const [chapterUiState, setChapterUiState] = useState<
    OutlineChapterUiState & { projectId: string | null }
  >(() => {
    const stored = project
      ? webStorage.getOutlineChapterUiState(project.id)
      : { collapsedChapters: {}, savedChapterEventSignatures: {} };
    return { projectId: project?.id ?? null, ...stored };
  });
  const chapterUiStateRef = useRef(chapterUiState);
  chapterUiStateRef.current = chapterUiState;
  const [collapsedDraftNodes, setCollapsedDraftNodes] = useState<Record<string, boolean>>({});

  // AI prompts & loading states
  const [storyAiPrompt, setStoryAiPrompt] = useState('');
  const [generatingStoryOutline, setGeneratingStoryOutline] = useState(false);

  const [castAiPrompt, setCastAiPrompt] = useState('');
  const [generatingCast, setGeneratingCast] = useState(false);
  const [savingCast, setSavingCast] = useState(false);

  // Manual draft link creation inputs (Section 2 staging)
  const [newDraftLinkSource, setNewDraftLinkSource] = useState('');
  const [newDraftLinkTarget, setNewDraftLinkTarget] = useState('');
  const [newDraftLinkLabel, setNewDraftLinkLabel] = useState('');
  const [newDraftLinkTone, setNewDraftLinkTone] = useState('loyalty');

  const [chapterAiPrompts, setChapterAiPrompts] = useState<Record<string, string>>({});
  const [generatingChapterId, setGeneratingChapterId] = useState<string | null>(null);
  const [syncingChapterId, setSyncingChapterId] = useState<string | null>(null);

  const activeProjectIdRef = useRef<string | null>(project?.id ?? null);
  activeProjectIdRef.current = project?.id ?? null;
  const chaptersRef = useRef<StoryChapter[]>(chapters);
  chaptersRef.current = chapters;

  useEffect(() => {
    const next = project
      ? {
          projectId: project.id,
          ...webStorage.getOutlineChapterUiState(project.id),
        }
      : { projectId: null, collapsedChapters: {}, savedChapterEventSignatures: {} };
    chapterUiStateRef.current = next;
    setChapterUiState(next);
  }, [project?.id]);
  const nodesRef = useRef<StoryNode[]>(nodes);
  nodesRef.current = nodes;
  const draftNodesRef = useRef<OutlineDraftNode[]>(
    Array.isArray(outline.draftNodes) ? outline.draftNodes : []
  );
  draftNodesRef.current = Array.isArray(outline.draftNodes) ? outline.draftNodes : [];
  const draftLinksRef = useRef<OutlineDraftLink[]>(
    Array.isArray(outline.draftLinks) ? outline.draftLinks : []
  );
  draftLinksRef.current = Array.isArray(outline.draftLinks) ? outline.draftLinks : [];
  const referenceItems = Array.isArray(outline.referenceItems) ? outline.referenceItems : [];
  const referenceItemsRef = useRef<OutlineReferenceItem[]>(referenceItems);
  referenceItemsRef.current = referenceItems;
  const castClearGenRef = useRef(0);
  const sceneEditRevRef = useRef<Record<string, number>>({});
  const summaryEditRevRef = useRef<Record<string, number>>({});
  const lastAiCallAtRef = useRef<Record<string, number>>({});
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset link builder inputs and invalidate in-flight cast clear gen when switching projects
  useEffect(() => {
    setNewDraftLinkSource('');
    setNewDraftLinkTarget('');
    setNewDraftLinkLabel('');
    castClearGenRef.current += 1;
  }, [project?.id]);

  // All available character names from saved World nodes + Section 2 draft nodes (deduplicated)
  const availableCharacterNames = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const addIfValid = (raw?: string) => {
      const trimmed = (raw || '').trim();
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(trimmed);
    };
    nodes.forEach((n) => {
      if (n.type === 'character') addIfValid(n.name);
    });
    const staged = Array.isArray(outline.draftNodes) ? outline.draftNodes : [];
    staged.forEach((dn) => {
      if (dn.type === 'character') addIfValid(dn.name);
    });
    return list;
  }, [nodes, outline.draftNodes]);

  const outlineDraftNodes = Array.isArray(outline.draftNodes) ? outline.draftNodes : [];
  const availableSavedLocationNames = useMemo(
    () => getAvailableNodeNames(nodes, 'location'),
    [nodes]
  );
  const availableLocationNames = useMemo(
    () => getAvailableNodeNames(nodes, 'location', outlineDraftNodes),
    [nodes, outlineDraftNodes]
  );
  const availableItemNames = useMemo(
    () => getAvailableNodeNames(nodes, 'item', outlineDraftNodes),
    [nodes, outlineDraftNodes]
  );
  const availableFactionNames = useMemo(
    () => getAvailableNodeNames(nodes, 'faction', outlineDraftNodes),
    [nodes, outlineDraftNodes]
  );

  if (!project) {
    return (
      <div className="editor-scroll-area">
        <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-muted)' }}>
          Chưa có dự án nào được chọn để lập dàn ý.
        </div>
      </div>
    );
  }

  const activeChapterUiState =
    chapterUiState.projectId === project.id
      ? chapterUiState
      : { projectId: project.id, ...webStorage.getOutlineChapterUiState(project.id) };

  const updateChapterUiState = (
    update: (current: OutlineChapterUiState) => OutlineChapterUiState
  ) => {
    const current =
      chapterUiStateRef.current.projectId === project.id
        ? chapterUiStateRef.current
        : { projectId: project.id, ...webStorage.getOutlineChapterUiState(project.id) };
    const next = { projectId: project.id, ...update(current) };
    chapterUiStateRef.current = next;
    setChapterUiState(next);
    if (!webStorage.saveOutlineChapterUiState(project.id, next)) {
      onNotify('Không thể lưu trạng thái đóng/mở chương vào bộ nhớ trình duyệt.');
    }
  };

  const toggleChapterCard = (chapterId: string) => {
    updateChapterUiState((current) => ({
      ...current,
      collapsedChapters: {
        ...current.collapsedChapters,
        [chapterId]: !current.collapsedChapters[chapterId],
      },
    }));
  };

  const updateChapterScenes = (chapterId: string, nextScenes: OutlineScene[]) => {
    sceneEditRevRef.current[chapterId] = (sceneEditRevRef.current[chapterId] || 0) + 1;
    onUpdateChapterOutline(chapterId, {
      scenes: nextScenes,
      roughEvents: scenesToRoughEventsText(nextScenes),
    });
  };

  const handleAddScene = (chapterId: string, chOutline: ChapterOutline) => {
    const current = getChapterScenes(chOutline);
    const nextNum = current.length + 1;
    const newScene: OutlineScene = {
      id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `Cảnh ${nextNum}`,
      setting: '',
      characters: [],
      povCharacter: '',
      settingAndCast: '',
      eventAndPurpose: '',
      microResult: '',
      transition: '',
      eventType: '',
      importance: '',
      time: '',
      location: '',
      arcName: '',
      cause: '',
      conflict: '',
      outcome: '',
      consequences: '',
      impact: '',
      characterRoles: '',
      itemsInvolved: [],
      factionsInvolved: [],
      timelineType: '',
      summary: '',
    };
    updateChapterScenes(chapterId, [...current, newScene]);
  };

  const handleUpdateScene = (
    chapterId: string,
    chOutline: ChapterOutline,
    sceneId: string,
    patch: Partial<
      Pick<
        OutlineScene,
        | 'title'
        | 'setting'
        | 'characters'
        | 'povCharacter'
        | 'settingAndCast'
        | 'eventAndPurpose'
        | 'microResult'
        | 'transition'
        | 'eventType'
        | 'importance'
        | 'time'
        | 'location'
        | 'arcName'
        | 'cause'
        | 'conflict'
        | 'outcome'
        | 'consequences'
        | 'impact'
        | 'characterRoles'
        | 'itemsInvolved'
        | 'factionsInvolved'
        | 'timelineType'
      >
    >
  ) => {
    const current = getChapterScenes(chOutline);
    const next = current.map((sc) => {
      if (sc.id !== sceneId) return sc;
      const merged: OutlineScene = {
        ...sc,
        ...patch,
        ...(patch.eventAndPurpose !== undefined ? { summary: patch.eventAndPurpose } : {}),
      };
      if (
        patch.setting !== undefined ||
        patch.characters !== undefined ||
        patch.povCharacter !== undefined
      ) {
        const nextSetting = merged.setting ?? '';
        const nextChars = Array.isArray(merged.characters) ? merged.characters : [];
        const nextPov = merged.povCharacter ?? '';
        merged.settingAndCast = composeSettingAndCast(nextSetting, nextChars, nextPov);
      }
      return merged;
    });
    updateChapterScenes(chapterId, next);
  };

  const handleDeleteScene = (chapterId: string, chOutline: ChapterOutline, sceneId: string) => {
    const current = getChapterScenes(chOutline);
    updateChapterScenes(
      chapterId,
      current.filter((sc) => sc.id !== sceneId)
    );
  };

  const handleSyncChapterEvents = async (
    chapter: StoryChapter,
    chapterOutline: ChapterOutline
  ) => {
    if (!project || !user || project.isLocalOnly) {
      onNotify('Hãy đăng nhập và mở dự án đã đồng bộ để lưu sự kiện vào đồ thị thế giới.');
      return;
    }
    if (locked || generatingChapterId || syncingChapterId) return;
    setSyncingChapterId(chapter.id);
    const scenes = getChapterScenes(chapterOutline);
    const chapterSaveKey = `${project.id}:${chapter.id}`;
    const sceneSignature = JSON.stringify({
      chapterNumber: chapter.chapterNumber,
      chapterTitle: chapter.title,
      scenes,
    });
    updateChapterUiState((current) => {
      const savedChapterEventSignatures = { ...current.savedChapterEventSignatures };
      delete savedChapterEventSignatures[chapterSaveKey];
      return { ...current, savedChapterEventSignatures };
    });
    try {
      const saved = await onSyncChapterEvents(
        project.id,
        chapter.id,
        chapter.chapterNumber,
        chapter.title,
        scenes
      );
      if (saved) {
        updateChapterUiState((current) => ({
          collapsedChapters: { ...current.collapsedChapters, [chapter.id]: true },
          savedChapterEventSignatures: {
            ...current.savedChapterEventSignatures,
            [chapterSaveKey]: sceneSignature,
          },
        }));
      }
    } finally {
      setSyncingChapterId(null);
    }
  };

  const handleMoveScene = (
    chapterId: string,
    chOutline: ChapterOutline,
    index: number,
    direction: -1 | 1
  ) => {
    const current = getChapterScenes(chOutline);
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    updateChapterScenes(chapterId, next);
  };

  const draftNodes = Array.isArray(outline.draftNodes) ? outline.draftNodes : [];
  const draftLinks = Array.isArray(outline.draftLinks) ? outline.draftLinks : [];

  const handleAddDraftNode = (type: OutlineDraftNode['type']) => {
    const nextNode = createEmptyDraftNode(
      type,
      `dn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    );
    onUpdateProjectOutline({ draftNodes: [...draftNodes, nextNode] });
  };

  const handleUpdateDraftNode = (id: string, patch: Partial<OutlineDraftNode>) => {
    const prevNode = draftNodes.find((n) => n.id === id);
    const nextNodes = draftNodes.map((n) => (n.id === id ? { ...n, ...patch } : n));
    if (patch.name !== undefined && prevNode && patch.name !== prevNode.name) {
      const oldTrimmed = prevNode.name.trim();
      const oldLower = oldTrimmed.toLowerCase();
      const newName = patch.name.trim() || patch.name;
      const oldNameCount =
        oldTrimmed
          ? draftNodes.filter((n) => n.name.trim().toLowerCase() === oldLower).length +
          nodes.filter((n) => n.name.trim().toLowerCase() === oldLower).length
          : 0;
      const nextLinks = draftLinks.map((l) => {
        let updated = l;
        if (l.sourceDraftId === id) {
          updated = { ...updated, sourceName: newName };
        } else if (
          !l.sourceDraftId &&
          !l.sourceNodeId &&
          oldNameCount === 1 &&
          l.sourceName.trim().toLowerCase() === oldLower
        ) {
          updated = { ...updated, sourceDraftId: id, sourceName: newName };
        }
        if (l.targetDraftId === id) {
          updated = { ...updated, targetName: newName };
        } else if (
          !l.targetDraftId &&
          !l.targetNodeId &&
          oldNameCount === 1 &&
          l.targetName.trim().toLowerCase() === oldLower
        ) {
          updated = { ...updated, targetDraftId: id, targetName: newName };
        }
        return updated;
      });
      onUpdateProjectOutline({ draftNodes: nextNodes, draftLinks: nextLinks });
      return;
    }
    onUpdateProjectOutline({ draftNodes: nextNodes });
  };

  const handleDeleteDraftNode = (id: string) => {
    const removed = draftNodes.find((n) => n.id === id);
    const removedNameLower = removed?.name.trim().toLowerCase();
    const sameNameCount = removedNameLower
      ? draftNodes.filter((n) => n.name.trim().toLowerCase() === removedNameLower).length +
      nodes.filter((n) => n.name.trim().toLowerCase() === removedNameLower).length
      : 0;
    onUpdateProjectOutline({
      draftNodes: draftNodes.filter((n) => n.id !== id),
      draftLinks: draftLinks.filter((l) => {
        if (l.sourceDraftId === id || l.targetDraftId === id) return false;
        if (
          removedNameLower &&
          sameNameCount === 1 &&
          !l.sourceDraftId &&
          !l.sourceNodeId &&
          l.sourceName.trim().toLowerCase() === removedNameLower
        ) {
          return false;
        }
        if (
          removedNameLower &&
          sameNameCount === 1 &&
          !l.targetDraftId &&
          !l.targetNodeId &&
          l.targetName.trim().toLowerCase() === removedNameLower
        ) {
          return false;
        }
        return true;
      }),
    });
  };

  const handleAddDraftLink = (e: React.FormEvent) => {
    e.preventDefault();
    const rawSrc = newDraftLinkSource.trim();
    const rawTgt = newDraftLinkTarget.trim();
    const lbl = newDraftLinkLabel.trim();
    if (!rawSrc || !rawTgt || rawSrc === rawTgt) {
      onNotify('Hãy chọn 2 thực thể nguồn và đích khác nhau.');
      return;
    }
    if (!lbl) {
      onNotify('Vui lòng nhập nhãn mối quan hệ.');
      return;
    }
    const resolveEndpoint = (token: string) => {
      if (token.startsWith('draft:')) {
        const draftId = token.slice(6);
        const found = draftNodes.find((n) => n.id === draftId);
        return found ? { name: found.name.trim(), draftId } : null;
      }
      if (token.startsWith('node:')) {
        const nodeId = token.slice(5);
        const found = nodes.find((n) => n.id === nodeId);
        return found ? { name: found.name.trim(), nodeId } : null;
      }
      return { name: token };
    };
    const src = resolveEndpoint(rawSrc);
    const tgt = resolveEndpoint(rawTgt);
    if (!src || !tgt || !src.name || !tgt.name) {
      onNotify('Thực thể nguồn hoặc đích không còn tồn tại.');
      return;
    }
    const nextLink: OutlineDraftLink = {
      id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceName: src.name,
      targetName: tgt.name,
      ...(src.nodeId ? { sourceNodeId: src.nodeId } : {}),
      ...(src.draftId ? { sourceDraftId: src.draftId } : {}),
      ...(tgt.nodeId ? { targetNodeId: tgt.nodeId } : {}),
      ...(tgt.draftId ? { targetDraftId: tgt.draftId } : {}),
      label: lbl,
      tone: newDraftLinkTone,
      type: 'solid',
    };
    onUpdateProjectOutline({ draftLinks: [...draftLinks, nextLink] });
    setNewDraftLinkLabel('');
  };

  const handleDeleteDraftLink = (id: string) => {
    onUpdateProjectOutline({ draftLinks: draftLinks.filter((l) => l.id !== id) });
  };

  const handleAddReferenceItem = (category: OutlineReferenceCategory) => {
    if (locked) return;
    const nextItem: OutlineReferenceItem = {
      id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      category,
      source: '',
      url: '',
      note: '',
    };
    onUpdateProjectOutline({ referenceItems: [...referenceItems, nextItem] });
    setShowSection4(true);
  };

  const handleUpdateReferenceItem = (
    id: string,
    patch: Partial<Omit<OutlineReferenceItem, 'id'>>
  ) => {
    if (locked) return;
    onUpdateProjectOutline({
      referenceItems: referenceItems.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    });
  };

  const handleRemoveReferenceItem = (id: string) => {
    if (locked) return;
    onUpdateProjectOutline({
      referenceItems: referenceItems.filter((item) => item.id !== id),
    });
  };

  const handleConvertLegacyRefToItem = (category: OutlineReferenceCategory) => {
    if (locked) return;
    const legacyText =
      category === 'real_world' ? outline.realWorldRefs.trim() : outline.inspirationRefs.trim();
    if (!legacyText) return;
    const nextItem: OutlineReferenceItem = {
      id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      category,
      source: '',
      url: '',
      note: legacyText,
    };
    onUpdateProjectOutline({
      referenceItems: [...referenceItems, nextItem],
      ...(category === 'real_world' ? { realWorldRefs: '' } : { inspirationRefs: '' }),
    });
    setShowSection4(true);
  };

  const buildMasterOutlineText = () => {
    const lines: string[] = [];
    if (outline.premise.trim()) lines.push(`- Ý tưởng & Tiền đề (Premise): ${outline.premise.trim()}`);
    if (outline.worldSetting.trim())
      lines.push(`- Bối cảnh & Phương hướng (Setting & Tone): ${outline.worldSetting.trim()}`);
    if (outline.writingStyle.trim())
      lines.push(`- Giọng văn & Ngôi kể (Voice & POV): ${outline.writingStyle.trim()}`);
    if (outline.storyLogic.trim())
      lines.push(`- Luật lệ thế giới & Thuật ngữ: ${outline.storyLogic.trim()}`);
    if (draftNodes.length > 0) {
      const nodeLines = draftNodes
        .filter((n) => n.name.trim())
        .map((n) => {
          const parts = [
            n.role,
            n.subType ? `Phân loại: ${n.subType}` : '',
            n.personality ? `Tính cách: ${n.personality}` : '',
            n.speechStyle ? `Cách ăn nói: ${n.speechStyle}` : '',
            n.goals ? `Mục tiêu: ${n.goals}` : '',
            n.desc,
          ].filter(Boolean);
          return `  · ${n.name.trim()} (${DRAFT_NODE_TYPE_META[n.type].label}): ${parts.join(' | ')}`;
        })
        .join('\n');
      if (nodeLines) lines.push(`- Các node trọng tâm (nháp):\n${nodeLines}`);
    }
    if (draftLinks.length > 0) {
      const linkLines = draftLinks
        .filter((l) => l.sourceName.trim() && l.targetName.trim())
        .map((l) => `  · ${l.sourceName} —[${l.label}]→ ${l.targetName}`)
        .join('\n');
      if (linkLines) lines.push(`- Mối quan hệ trọng tâm (nháp):\n${linkLines}`);
    }
    if (outline.characterProfiles.trim())
      lines.push(`- Hồ sơ nhân vật & Vai trò: ${outline.characterProfiles.trim()}`);
    if (outline.characterGoals.trim())
      lines.push(`- Mục tiêu động nhân vật: ${outline.characterGoals.trim()}`);
    if (outline.relationshipsAndFactions.trim())
      lines.push(`- Sơ đồ mối quan hệ & Phe phái: ${outline.relationshipsAndFactions.trim()}`);
    lines.push(...formatOutlineReferencesForPrompt(outline));
    return lines.join('\n');
  };

  // AI 1: Generate/refine Story Core + World Rules + References ONLY (Sections 1 & 4)
  const handleGenerateStoryOutline = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (generatingStoryOutline || locked) return;
    if (aiBusy) {
      onNotify(`Đang có tác vụ AI khác chạy (${activeAiTask || 'AI'}). Vui lòng chờ hoàn tất.`);
      return;
    }
    const originProjectId = project.id;
    const coreLines: string[] = [];
    if (outline.premise.trim()) coreLines.push(`- Ý tưởng & Tiền đề: ${outline.premise.trim()}`);
    if (outline.worldSetting.trim()) coreLines.push(`- Bối cảnh & Phương hướng: ${outline.worldSetting.trim()}`);
    if (outline.writingStyle.trim()) coreLines.push(`- Giọng văn & Ngôi kể: ${outline.writingStyle.trim()}`);
    if (outline.storyLogic.trim()) coreLines.push(`- Luật lệ thế giới & Thuật ngữ: ${outline.storyLogic.trim()}`);
    coreLines.push(...formatOutlineReferencesForPrompt(outline));
    const existingText = coreLines.join('\n');

    // Local guard (0 AI tokens): block Q&A questions and redirect to RightAssistantPanel AI Chat
    const promptQuality = classifyUserPromptInput(storyAiPrompt);
    if (promptQuality === 'question') {
      onNotify(
        'Ô này chỉ dùng để nhập ý tưởng lập dàn ý, không dùng để đặt câu hỏi. Hãy chuyển sang tab Trợ lý AI ở thanh bên phải để hỏi đáp!'
      );
      return;
    }

    // If input is gibberish OR both prompt and core outline are empty, fill system template instead of calling AI
    if (promptQuality === 'gibberish' || (promptQuality === 'empty' && !existingText)) {
      const tpl = buildFallbackStoryOutlineTemplate(project.title, project.genre);
      const fallbackPatch: Partial<Omit<ProjectOutline, 'chapters'>> = {};
      if (!outline.premise.trim() && tpl.premise) {
        fallbackPatch.premise = tpl.premise;
        fallbackPatch.storyFramework = tpl.premise;
      }
      if (!outline.worldSetting.trim() && tpl.worldSetting) fallbackPatch.worldSetting = tpl.worldSetting;
      if (!outline.writingStyle.trim() && tpl.writingStyle) fallbackPatch.writingStyle = tpl.writingStyle;
      if (!outline.storyLogic.trim() && tpl.storyLogic) fallbackPatch.storyLogic = tpl.storyLogic;
      if (!outline.realWorldRefs.trim() && tpl.realWorldRefs) fallbackPatch.realWorldRefs = tpl.realWorldRefs;
      if (!outline.inspirationRefs.trim() && tpl.inspirationRefs) fallbackPatch.inspirationRefs = tpl.inspirationRefs;
      if (Object.keys(fallbackPatch).length > 0) {
        onUpdateProjectOutline(fallbackPatch);
      }
      setShowSection1(true);
      onNotify(
        promptQuality === 'gibberish'
          ? 'Nội dung nhập chưa rõ nghĩa — hệ thống đã điền khung mẫu kèm câu hỏi gợi ý (chưa gọi AI). Hãy trả lời ngắn gọn rồi bấm lại.'
          : 'Bạn chưa nhập ý tưởng — hệ thống đã điền khung mẫu kèm câu hỏi gợi ý (chưa gọi AI). Hãy điền vài dòng rồi bấm lại.'
      );
      return;
    }

    const nowMs = Date.now();
    const lastStoryCall = lastAiCallAtRef.current['story'] || 0;
    const waitStorySec = Math.ceil((AI_OUTLINE_COOLDOWN_MS - (nowMs - lastStoryCall)) / 1000);
    if (waitStorySec > 0) {
      onNotify(`Vui lòng chờ ${waitStorySec} giây trước khi gọi AI lập khung truyện tiếp để tránh quá tải.`);
      return;
    }

    const prompt =
      `Dự án truyện: "${project.title}"${project.genre ? ` (Thể loại: ${project.genre})` : ''}.\n` +
      `${storyAiPrompt.trim() ? `Ý tưởng / yêu cầu của tác giả: ${storyAiPrompt.trim()}\n` : ''}` +
      `${existingText ? `\n[KHUNG CỐT LÕI HIỆN CÓ — hãy giữ ý tốt và phát triển hoàn thiện hơn]\n${existingText}\n` : ''}` +
      `\nHãy xây dựng đúng Phần 1 (Khung cốt lõi & Luật lệ thế giới) và Phần 4 (Tài liệu tham khảo gồm referenceItems có nguồn/link nếu thực sự có ref, hoặc [] nếu không có) theo đúng cấu trúc JSON quy định. Không tạo nhân vật hay dàn ý chương.`;

    if (prompt.length > MAX_OUTLINE_PROMPT_CHARS) {
      onNotify(
        `Nội dung gửi AI (${prompt.length.toLocaleString('vi-VN')} ký tự) vượt giới hạn ${MAX_OUTLINE_PROMPT_CHARS.toLocaleString('vi-VN')} ký tự. Hãy rút gọn bớt trước khi gửi.`
      );
      return;
    }

    lastAiCallAtRef.current['story'] = nowMs;
    setGeneratingStoryOutline(true);
    onAiTaskChange?.('Lập khung truyện');
    try {
      const res = await webApi.chatWithAI({
        mode: 'web_outline_story',
        messages: [{ role: 'user', content: prompt }],
        projectContext: {
          projectId: project.isLocalOnly ? undefined : project.id,
          projectTitle: project.title,
          nodes: nodes.slice(0, 50),
        },
      });
      if (activeProjectIdRef.current !== originProjectId) return;

      const parsed = parseJsonObjectFromAI(res.data?.message || '');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        onNotify('AI trả về định dạng chưa hợp lệ. Hãy thử bấm lại.');
        return;
      }

      const pickStr = (key: string): string | null =>
        typeof parsed[key] === 'string' && (parsed[key] as string).trim()
          ? (parsed[key] as string).trim()
          : null;

      const patch: Partial<Omit<ProjectOutline, 'chapters'>> = {};
      const nextPremise = pickStr('premise');
      if (nextPremise) {
        patch.premise = nextPremise;
        patch.storyFramework = nextPremise;
      }
      const nextWorldSetting = pickStr('worldSetting');
      if (nextWorldSetting) patch.worldSetting = nextWorldSetting;
      const nextWritingStyle = pickStr('writingStyle');
      if (nextWritingStyle) patch.writingStyle = nextWritingStyle;
      const nextStoryLogic = pickStr('storyLogic');
      if (nextStoryLogic) patch.storyLogic = nextStoryLogic;

      const aiRefs = parseAiReferenceItems(parsed.referenceItems, 6);
      let addedRefCount = 0;
      if (aiRefs.length > 0) {
        const { merged, addedCount } = mergeOutlineReferenceItems(referenceItemsRef.current, aiRefs);
        if (addedCount > 0) {
          patch.referenceItems = merged;
          addedRefCount = addedCount;
          setShowSection4(true);
        }
      } else {
        const nextRealWorldRefs = pickStr('realWorldRefs');
        if (nextRealWorldRefs) patch.realWorldRefs = nextRealWorldRefs;
        const nextInspirationRefs = pickStr('inspirationRefs');
        if (nextInspirationRefs) patch.inspirationRefs = nextInspirationRefs;
      }

      if (Object.keys(patch).length === 0 && aiRefs.length === 0) {
        onNotify('AI chưa trả về trường nội dung hợp lệ nào cho khung truyện. Hãy thử lại.');
        return;
      }

      if (Object.keys(patch).length > 0) {
        onUpdateProjectOutline(patch);
      }
      setStoryAiPrompt('');
      setShowSection1(true);
      onNotify(
        addedRefCount > 0
          ? `AI đã lập xong Khung cốt lõi, Luật lệ thế giới & thêm ${addedRefCount} tài liệu tham khảo.`
          : 'AI đã lập xong Khung cốt lõi, Luật lệ thế giới & Tài liệu tham khảo.'
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể gọi AI lập khung truyện lúc này.');
    } finally {
      setGeneratingStoryOutline(false);
      onAiTaskChange?.(null);
    }
  };

  // AI 2: Generate structured core Nodes & Relationships into local staging (NOT saved to DB yet)
  const handleGenerateWorldCast = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (generatingCast || locked) return;
    if (aiBusy) {
      onNotify(`Đang có tác vụ AI khác chạy (${activeAiTask || 'AI'}). Vui lòng chờ hoàn tất.`);
      return;
    }

    const originProjectId = project.id;
    const capturedClearGen = castClearGenRef.current;
    const castPromptQuality = classifyUserPromptInput(castAiPrompt);
    if (castPromptQuality === 'question') {
      onNotify(
        'Ô này chỉ dùng để mô tả nhân vật/phe phái cần tạo nháp, không dùng để đặt câu hỏi. Hãy chuyển sang tab Trợ lý AI ở thanh bên phải để hỏi đáp!'
      );
      return;
    }
    const masterText = buildMasterOutlineText();
    if (castPromptQuality === 'gibberish' || (!masterText && castPromptQuality === 'empty')) {
      onNotify(
        castPromptQuality === 'gibberish'
          ? 'Mô tả tạo node chưa rõ nghĩa — hệ thống không gọi AI. Hãy nhập mô tả cụ thể hơn.'
          : 'Hãy điền sơ bộ Khung cốt lõi hoặc nhập vài dòng mô tả để AI tạo node trọng tâm.'
      );
      return;
    }

    const prompt =
      `Dự án truyện: "${project.title}"${project.genre ? ` (Thể loại: ${project.genre})` : ''}.\n` +
      `${masterText ? `\n[DÀN Ý CHÍNH CỦA TRUYỆN]\n${masterText}\n` : ''}` +
      `${castAiPrompt.trim() ? `\nYêu cầu bổ sung của tác giả: ${castAiPrompt.trim()}\n` : ''}` +
      `\nHãy khởi tạo danh sách Nhân vật cốt lõi, Phe phái/Tổ chức, Địa điểm, Vật phẩm và Mối quan hệ giữa họ để làm bản nháp trước khi lưu vào database (không trùng tên với thực thể đã có). Với mỗi phe phái, hãy điền members và seniorMembers bằng đúng tên nhân vật đã tạo nếu có quan hệ thành viên.`;

    if (prompt.length > MAX_OUTLINE_PROMPT_CHARS) {
      onNotify(
        `Nội dung gửi AI (${prompt.length.toLocaleString('vi-VN')} ký tự) vượt giới hạn ${MAX_OUTLINE_PROMPT_CHARS.toLocaleString('vi-VN')} ký tự.`
      );
      return;
    }

    setGeneratingCast(true);
    onAiTaskChange?.('Tạo node trọng tâm');
    try {
      const res = await webApi.chatWithAI({
        mode: 'web_outline_cast',
        messages: [{ role: 'user', content: prompt }],
        projectContext: {
          projectId: project.isLocalOnly ? undefined : project.id,
          projectTitle: project.title,
          nodes: nodes.slice(0, 60),
        },
      });
      if (
        activeProjectIdRef.current !== originProjectId ||
        castClearGenRef.current !== capturedClearGen
      ) {
        return;
      }

      const parsed = parseJsonObjectFromAI(res.data?.message || '');
      if (!parsed) {
        onNotify('AI trả về định dạng chưa hợp lệ. Vui lòng thử lại.');
        return;
      }

      const currentNodes = nodesRef.current;
      const currentDraftNodes = draftNodesRef.current;
      const currentDraftLinks = draftLinksRef.current;
      const getTypedNameKey = (type: StoryNode['type'], name: string) =>
        `${type}::${name.trim().toLocaleLowerCase('vi')}`;
      const existingNames = new Set([
        ...currentNodes.map((n) => getTypedNameKey(n.type, n.name)),
        ...currentDraftNodes.map((n) => getTypedNameKey(n.type, n.name)),
      ]);
      const now = Date.now();
      const addedNodes: OutlineDraftNode[] = [];

      const rawChars = Array.isArray(parsed.characters) ? parsed.characters : [];
      rawChars.forEach((c, idx) => {
        if (!c || typeof c !== 'object') return;
        const obj = c as Record<string, unknown>;
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        const key = getTypedNameKey('character', name);
        if (!name || existingNames.has(key)) return;
        existingNames.add(key);
        const rawWeapon = Array.isArray(obj.weapon)
          ? obj.weapon.map((w) => String(w ?? '').trim()).filter(Boolean)
          : typeof obj.weapon === 'string' && obj.weapon.trim()
            ? obj.weapon
              .split(',')
              .map((w) => w.trim())
              .filter(Boolean)
            : [];
        const rawDobVal = obj.dob ?? obj.dateOfBirth ?? obj.birthDate;
        const rawDobStr =
          typeof rawDobVal === 'string'
            ? rawDobVal.trim()
            : typeof rawDobVal === 'number' && Number.isFinite(rawDobVal)
              ? String(rawDobVal)
              : '';
        const cleanedDob = /^(?:không rõ|chưa rõ|không có|n\/a|none|-+)$/i.test(rawDobStr)
          ? ''
          : formatDateDDMMYYYY(rawDobStr);
        const rawAgeStr =
          typeof obj.age === 'string'
            ? obj.age.trim()
            : typeof obj.age === 'number' && Number.isFinite(obj.age)
              ? String(obj.age)
              : '';
        const cleanedAge =
          (/^(?:không rõ|chưa rõ|không có|n\/a|none|-+)$/i.test(rawAgeStr) ? '' : rawAgeStr) ||
          calculateAgeFromDob(cleanedDob);

        addedNodes.push({
          id: `dn-ai-c-${now}-${idx}`,
          type: 'character',
          name,
          role: typeof obj.role === 'string' && obj.role.trim() ? obj.role.trim() : 'NHÂN VẬT PHỤ',
          subType: typeof obj.subType === 'string' ? obj.subType.trim() : '',
          gender: typeof obj.gender === 'string' ? obj.gender.trim() : '',
          dob: cleanedDob,
          age: cleanedAge,
          birthplace: typeof obj.birthplace === 'string' ? obj.birthplace.trim() : '',
          weapon: rawWeapon.length > 0 ? JSON.stringify(rawWeapon) : '',
          personality: typeof obj.personality === 'string' ? obj.personality.trim() : '',
          speechStyle: typeof obj.speechStyle === 'string' ? obj.speechStyle.trim() : '',
          goals: typeof obj.goals === 'string' ? obj.goals.trim() : '',
          status: typeof obj.status === 'string' && obj.status.trim() ? obj.status.trim() : 'Còn sống',
          desc: typeof obj.desc === 'string' ? obj.desc.trim() : '',
        });
      });

      const rawFactions = Array.isArray(parsed.factions) ? parsed.factions : [];
      rawFactions.forEach((f, idx) => {
        if (!f || typeof f !== 'object') return;
        const obj = f as Record<string, unknown>;
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        const key = getTypedNameKey('faction', name);
        if (!name || existingNames.has(key)) return;
        existingNames.add(key);
        addedNodes.push({
          id: `dn-ai-f-${now}-${idx}`,
          type: 'faction',
          name,
          role:
            typeof obj.alignment === 'string' && obj.alignment.trim()
              ? obj.alignment.trim()
              : typeof obj.subType === 'string' && obj.subType.trim()
                ? obj.subType.trim()
                : 'TRUNG LẬP',
          subType: typeof obj.subType === 'string' ? obj.subType.trim() : '',
          personality: typeof obj.motto === 'string' ? obj.motto.trim() : '',
          goals: typeof obj.leader === 'string' && obj.leader.trim() ? `Thủ lĩnh: ${obj.leader.trim()}` : '',
          alignment: typeof obj.alignment === 'string' && obj.alignment.trim() ? obj.alignment.trim() : 'TRUNG LẬP',
          leader: typeof obj.leader === 'string' ? obj.leader.trim() : '',
          headquarters: typeof obj.headquarters === 'string' ? obj.headquarters.trim() : '',
          seniorMembers: JSON.stringify(parseAiNameList(obj.seniorMembers)),
          members: JSON.stringify(parseAiNameList(obj.members)),
          subFactions: JSON.stringify(parseAiNameList(obj.subFactions)),
          motto: typeof obj.motto === 'string' ? obj.motto.trim() : '',
          status:
            typeof obj.status === 'string' && obj.status.trim() ? obj.status.trim() : 'Đang hoạt động',
          desc: typeof obj.desc === 'string' ? obj.desc.trim() : '',
        });
      });

      const rawLocations = Array.isArray(parsed.locations) ? parsed.locations : [];
      rawLocations.forEach((rawLocation, idx) => {
        if (!rawLocation || typeof rawLocation !== 'object') return;
        const obj = rawLocation as Record<string, unknown>;
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        const key = getTypedNameKey('location', name);
        if (!name || existingNames.has(key)) return;
        existingNames.add(key);
        addedNodes.push({
          id: `dn-ai-l-${now}-${idx}`,
          type: 'location',
          name,
          role: typeof obj.role === 'string' && obj.role.trim() ? obj.role.trim() : 'ĐỊA DANH',
          subType: typeof obj.subType === 'string' ? obj.subType.trim() : '',
          status: typeof obj.status === 'string' ? obj.status.trim() : 'Hoạt động',
          desc: typeof obj.desc === 'string' ? obj.desc.trim() : '',
          goals: typeof obj.goals === 'string' ? obj.goals.trim() : '',
          personality: typeof obj.personality === 'string' ? obj.personality.trim() : '',
          region: typeof obj.region === 'string' ? obj.region.trim() : '',
          ruler: typeof obj.ruler === 'string' ? obj.ruler.trim() : '',
          climate: typeof obj.climate === 'string' ? obj.climate.trim() : '',
          terrain: typeof obj.terrain === 'string' ? obj.terrain.trim() : '',
          dangerLevel: typeof obj.dangerLevel === 'string' ? obj.dangerLevel.trim() : '',
        });
      });

      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      rawItems.forEach((rawItem, idx) => {
        if (!rawItem || typeof rawItem !== 'object') return;
        const obj = rawItem as Record<string, unknown>;
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        const key = getTypedNameKey('item', name);
        if (!name || existingNames.has(key)) return;
        existingNames.add(key);
        addedNodes.push({
          id: `dn-ai-i-${now}-${idx}`,
          type: 'item',
          name,
          role: typeof obj.role === 'string' && obj.role.trim() ? obj.role.trim() : 'BẢO VẬT',
          subType: typeof obj.subType === 'string' ? obj.subType.trim() : '',
          status: typeof obj.status === 'string' ? obj.status.trim() : 'Nguyên vẹn',
          desc: typeof obj.desc === 'string' ? obj.desc.trim() : '',
          goals: typeof obj.goals === 'string' ? obj.goals.trim() : '',
          personality: typeof obj.personality === 'string' ? obj.personality.trim() : '',
          rarity: typeof obj.rarity === 'string' ? obj.rarity.trim() : '',
          holderOrLocation:
            typeof obj.holderOrLocation === 'string' ? obj.holderOrLocation.trim() : '',
          origin: typeof obj.origin === 'string' ? obj.origin.trim() : '',
          element: typeof obj.element === 'string' ? obj.element.trim() : '',
        });
      });

      const getItemHolderTargetType = (status?: string): OutlineDraftNode['type'] => {
        const normalized = (status || '').trim().toLocaleLowerCase('vi');
        return normalized === 'thất lạc' || normalized === 'đã phá hủy'
          ? 'location'
          : 'character';
      };

      let relatedNodeCount = 0;
      const ensureRelatedDraftNode = (type: OutlineDraftNode['type'], rawName: string) => {
        const name = rawName.trim();
        const key = name.toLocaleLowerCase('vi');
        if (!name || EMPTY_REFERENCE_NAME_PATTERN.test(name)) return;
        const existsWithType = [...currentNodes, ...currentDraftNodes, ...addedNodes].some(
          (node) =>
            node.type === type &&
            (node.id === name || node.name.trim().toLocaleLowerCase('vi') === key)
        );
        if (existsWithType) return;

        const wrongTypeExists = [...currentNodes, ...currentDraftNodes, ...addedNodes].some(
          (node) =>
            node.type !== type &&
            (node.id === name || node.name.trim().toLocaleLowerCase('vi') === key)
        );
        const relatedNode = createEmptyDraftNode(
          type,
          `dn-ai-ref-${now}-${addedNodes.length}`,
          name
        );
        relatedNode.status =
          type === 'character'
            ? 'Còn sống'
            : type === 'faction'
              ? 'Đang hoạt động'
              : type === 'location'
                ? 'Hoạt động'
                : 'Nguyên vẹn';
        relatedNode.desc = wrongTypeExists
          ? 'Node liên kết trùng tên với một node khác loại; hãy kiểm tra lại loại node hoặc đổi tên trước khi lưu.'
          : 'Node liên kết được AI nhắc đến nhưng chưa có hồ sơ; hãy xem lại và bổ sung trước khi lưu.';
        addedNodes.push(relatedNode);
        relatedNodeCount += 1;
      };

      for (const node of [...addedNodes]) {
        if (node.type === 'character') {
          ensureRelatedDraftNode('location', node.birthplace || '');
          parseAiNameList(node.weapon).forEach((name) => ensureRelatedDraftNode('item', name));
        } else if (node.type === 'faction') {
          ensureRelatedDraftNode('character', node.leader || '');
          ensureRelatedDraftNode('location', node.headquarters || '');
          parseAiNameList(node.seniorMembers).forEach((name) =>
            ensureRelatedDraftNode('character', name)
          );
          parseAiNameList(node.members).forEach((name) => ensureRelatedDraftNode('character', name));
          parseAiNameList(node.subFactions).forEach((name) =>
            ensureRelatedDraftNode('faction', name)
          );
        } else if (node.type === 'location') {
          ensureRelatedDraftNode('faction', node.ruler || '');
        } else if (node.type === 'item') {
          ensureRelatedDraftNode(
            getItemHolderTargetType(node.status),
            node.holderOrLocation || ''
          );
          ensureRelatedDraftNode('location', node.origin || '');
        }
      }

      const mergedDraftNodes = [...currentDraftNodes, ...addedNodes];
      const resolveAiEndpoint = (rawName: string) => {
        const key = rawName.trim().toLocaleLowerCase('vi');
        if (!key) return {};
        const matches = new Map<string, { nodeId?: string; draftId?: string }>();
        mergedDraftNodes
          .filter((node) => node.name.trim().toLocaleLowerCase('vi') === key)
          .forEach((node) => {
            const identity = node.savedNodeId
              ? `saved:${node.savedNodeId}`
              : `draft:${node.id}`;
            matches.set(
              identity,
              node.savedNodeId ? { nodeId: node.savedNodeId } : { draftId: node.id }
            );
          });
        currentNodes
          .filter((node) => node.name.trim().toLocaleLowerCase('vi') === key)
          .forEach((node) => {
            matches.set(`saved:${node.id}`, { nodeId: node.id });
          });
        if (matches.size === 1) {
          return Array.from(matches.values())[0];
        }
        return {};
      };

      const rawLinks = Array.isArray(parsed.links) ? parsed.links : [];
      const addedLinks: OutlineDraftLink[] = rawLinks
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
        .map((l, idx) => {
          const sourceName = typeof l.sourceName === 'string' ? l.sourceName.trim() : '';
          const targetName = typeof l.targetName === 'string' ? l.targetName.trim() : '';
          const srcRef = resolveAiEndpoint(sourceName);
          const tgtRef = resolveAiEndpoint(targetName);
          return {
            id: `dl-ai-${now}-${idx}`,
            sourceName,
            targetName,
            ...(srcRef.nodeId ? { sourceNodeId: srcRef.nodeId } : {}),
            ...(srcRef.draftId ? { sourceDraftId: srcRef.draftId } : {}),
            ...(tgtRef.nodeId ? { targetNodeId: tgtRef.nodeId } : {}),
            ...(tgtRef.draftId ? { targetDraftId: tgtRef.draftId } : {}),
            label: typeof l.label === 'string' && l.label.trim() ? l.label.trim() : 'Liên quan',
            tone: typeof l.tone === 'string' && l.tone.trim() ? l.tone.trim() : 'loyalty',
            type: l.type === 'dashed' ? ('dashed' as const) : ('solid' as const),
          };
        })
        .filter((l) => l.sourceName && l.targetName && l.sourceName !== l.targetName);

      if (addedNodes.length === 0 && addedLinks.length === 0) {
        onNotify('AI chưa tạo thêm được node mới nào (có thể các tên đã tồn tại).');
        return;
      }

      onUpdateProjectOutline({
        draftNodes: mergedDraftNodes,
        draftLinks: [...currentDraftLinks, ...addedLinks],
      });
      setCastAiPrompt('');
      onNotify(
        `AI đã tạo nháp ${addedNodes.length} node và ${addedLinks.length} quan hệ (chưa lưu DB).` +
          (relatedNodeCount > 0
            ? ` Đã thêm ${relatedNodeCount} node liên kết thiếu vào danh sách để bạn xem và bổ sung.`
            : '') +
          ' Bạn có thể sửa thoải mái rồi bấm "Lưu vào Database".'
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể gọi AI tạo node trọng tâm.');
    } finally {
      setGeneratingCast(false);
      onAiTaskChange?.(null);
    }
  };

  // Persist all staged Draft Nodes & Links into Neo4j Database when user clicks "Lưu vào Database"
  const handleCommitDraftCastToDB = async () => {
    if (!user || !project || project.isLocalOnly) {
      onOpenAuth();
      return;
    }
    if (savingCast || generatingCast || locked) return;

    const snapshotDraftNodes = [...draftNodesRef.current];
    const snapshotDraftLinks = [...draftLinksRef.current];
    const snapshotSavedNodes = [...nodesRef.current];
    const snapshotNodePicker: StoryNode[] = [
      ...snapshotSavedNodes,
      ...snapshotDraftNodes
        .filter((node) => node.name.trim())
        .map((node) => ({ id: node.id, name: node.name.trim(), type: node.type })),
    ];

    const validNodes = snapshotDraftNodes.filter((n) => n.name.trim());
    const validLinks = snapshotDraftLinks.filter(
      (l) => l.sourceName.trim() && l.targetName.trim() && l.label.trim()
    );
    if (validNodes.length === 0 && validLinks.length === 0) {
      onNotify('Chưa có node hoặc quan hệ nháp hợp lệ nào để lưu.');
      return;
    }

    const originProjectId = project.id;
    setSavingCast(true);
    try {
      const getItemHolderTargetType = (status?: string): OutlineDraftNode['type'] => {
        const normalized = (status || '').trim().toLocaleLowerCase('vi');
        return normalized === 'thất lạc' || normalized === 'đã phá hủy'
          ? 'location'
          : 'character';
      };
      const getTypedNameKey = (type: StoryNode['type'], name: string) =>
        `${type}::${name.trim().toLocaleLowerCase('vi')}`;
      const savedNodeIds = new Set<string>();
      const typedNameToIds = new Map<string, string[]>();
      const nameToIds = new Map<string, string[]>();
      const addNameIndexEntry = (index: Map<string, string[]>, key: string, id: string) => {
        const ids = index.get(key) || [];
        if (!ids.includes(id)) ids.push(id);
        index.set(key, ids);
      };
      const registerSavedNode = (type: StoryNode['type'], name: string, id: string) => {
        savedNodeIds.add(id);
        if (!name.trim()) return;
        addNameIndexEntry(typedNameToIds, getTypedNameKey(type, name), id);
        addNameIndexEntry(nameToIds, name.trim().toLocaleLowerCase('vi'), id);
      };
      snapshotSavedNodes.forEach((n) => registerSavedNode(n.type, n.name, n.id));

      const draftIdToSavedId = new Map<string, string>();
      const newlyCreatedNodeIds = new Set<string>();
      const existingSavedNodeIds = new Set(snapshotSavedNodes.map((node) => node.id));
      const failedFactionUpdateSavedIds = new Set<string>();
      const acceptedNodeIds: string[] = [];
      const acceptedNodeSnapshots: Record<string, string> = {};
      let conflictNodeCount = 0;
      let failedNodeCount = 0;
      let droppedReferenceCount = 0;
      snapshotDraftNodes.forEach((dn) => {
        if (!dn.savedNodeId) return;
        draftIdToSavedId.set(dn.id, dn.savedNodeId);
        registerSavedNode(dn.type, dn.name, dn.savedNodeId);
      });

      // Create all node shells before resolving relationships so references cannot create stubs.
      const creationOrder: Record<OutlineDraftNode['type'], number> = {
        location: 0,
        character: 1,
        item: 2,
        faction: 3,
      };
      const orderedDraftNodes = [...snapshotDraftNodes].sort(
        (a, b) => creationOrder[a.type] - creationOrder[b.type]
      );

      const createNodeTypes: OutlineDraftNode['type'][] = [
        'location',
        'character',
        'item',
        'faction',
      ];
      for (const nodeType of createNodeTypes) {
        const nodesByName = new Map<string, OutlineDraftNode[]>();
        orderedDraftNodes
          .filter((node) => node.type === nodeType && !node.savedNodeId)
          .forEach((node) => {
            const key = node.name.trim().toLocaleLowerCase('vi');
            const group = nodesByName.get(key) || [];
            group.push(node);
            nodesByName.set(key, group);
          });
        await runWithConcurrency(Array.from(nodesByName.values()), 4, async (sameNameNodes) => {
          for (const dn of sameNameNodes) {
            const trimmedName = dn.name.trim();
            if (!trimmedName) {
              failedNodeCount += 1;
              continue;
            }
            const key = getTypedNameKey(dn.type, trimmedName);
            if (typedNameToIds.has(key)) {
              conflictNodeCount += 1;
              continue;
            }
            if (dn.type === 'item' && dn.holderOrLocation?.trim()) {
              const holderKey = dn.holderOrLocation.trim().toLocaleLowerCase('vi');
              const expectedHolderType = getItemHolderTargetType(dn.status);
              const stagedHolders = snapshotDraftNodes.filter(
                (node) =>
                  node.type === expectedHolderType &&
                  node.name.trim().toLocaleLowerCase('vi') === holderKey
              );
              if (
                stagedHolders.length > 0 &&
                (stagedHolders.length !== 1 || !draftIdToSavedId.has(stagedHolders[0].id))
              ) {
                failedNodeCount += 1;
                continue;
              }
            }
            try {
              const payload = formValuesToNodePayload(
                draftNodeToFormValues(dn, snapshotDraftLinks, snapshotNodePicker)
              );
              [
                'birthplace',
                'weapon',
                'sect',
                'statusEvent',
                'holderOrLocation',
                'origin',
                'ruler',
                'leader',
                'headquarters',
                'seniorMembers',
                'members',
                'subFactions',
              ].forEach((field) => {
                payload[field] = '';
              });
              const res = await webApi.createNode(originProjectId, payload);
              const resolvedId = res.success ? res.data?.id : undefined;
              if (resolvedId) {
                draftIdToSavedId.set(dn.id, resolvedId);
                registerSavedNode(dn.type, trimmedName, resolvedId);
                newlyCreatedNodeIds.add(dn.id);
              } else {
                failedNodeCount += 1;
              }
            } catch {
              failedNodeCount += 1;
            }
          }
        });
      }

      const stagedReferenceFields: Record<
        OutlineDraftNode['type'],
        { field: string; targetType: StoryNode['type']; list?: boolean }[]
      > = {
        character: [
          { field: 'birthplace', targetType: 'location' },
          { field: 'weapon', targetType: 'item', list: true },
          { field: 'sect', targetType: 'faction' },
          { field: 'statusEvent', targetType: 'event' },
        ],
        item: [
          { field: 'holderOrLocation', targetType: 'character' },
          { field: 'origin', targetType: 'location' },
        ],
        location: [{ field: 'ruler', targetType: 'faction' }],
        faction: [
          { field: 'leader', targetType: 'character' },
          { field: 'headquarters', targetType: 'location' },
          { field: 'seniorMembers', targetType: 'character', list: true },
          { field: 'members', targetType: 'character', list: true },
          { field: 'subFactions', targetType: 'faction', list: true },
          { field: 'statusEvent', targetType: 'event' },
        ],
      };
      const isReferenceResolvable = (rawName: string, targetType: StoryNode['type']) => {
        const reference = rawName.trim();
        if (!reference) return false;
        const key = reference.toLocaleLowerCase('vi');
        const matchesNode = (node: Pick<StoryNode, 'id' | 'name' | 'type'>) =>
          node.type === targetType &&
          (node.id === reference || node.name.trim().toLocaleLowerCase('vi') === key);
        const matchingDrafts = snapshotDraftNodes.filter(matchesNode);
        if (matchingDrafts.length > 0) {
          if (matchingDrafts.length !== 1) return false;
          const draftId = matchingDrafts[0].id;
          const savedId = draftIdToSavedId.get(draftId);
          return Boolean(
            savedId &&
              (existingSavedNodeIds.has(savedId) || newlyCreatedNodeIds.has(draftId))
          );
        }
        return snapshotSavedNodes.filter(matchesNode).length === 1;
      };
      // Process updates sequentially so location renames complete before dependent updates
      // and retained items becoming Thất lạc cannot race on the same character's weapon list.
      for (const dn of orderedDraftNodes) {
        const savedId = draftIdToSavedId.get(dn.id);
        if (!savedId) continue;
        const payload = formValuesToNodePayload(
          draftNodeToFormValues(dn, snapshotDraftLinks, snapshotNodePicker)
        );
        let unresolvedStagedReference = false;
        for (const reference of stagedReferenceFields[dn.type]) {
          const rawValue = payload[reference.field];
          if (typeof rawValue !== 'string' || !rawValue.trim()) continue;
          const targetType =
            dn.type === 'item' && reference.field === 'holderOrLocation'
              ? getItemHolderTargetType(dn.status)
              : reference.targetType;
          const names = reference.list ? parseStringList(rawValue) : [rawValue.trim()];
          const resolvedNames: string[] = [];
          const unresolvedNames: string[] = [];
          names.forEach((name) => {
            if (isReferenceResolvable(name, targetType)) resolvedNames.push(name);
            else unresolvedNames.push(name);
          });
          if (unresolvedNames.length === 0) continue;
          unresolvedStagedReference = true;
          droppedReferenceCount += unresolvedNames.length;
          payload[reference.field] = reference.list
            ? resolvedNames.length > 0
              ? JSON.stringify(resolvedNames)
              : ''
            : resolvedNames[0] || '';
        }

        const hasRelationshipData = stagedReferenceFields[dn.type].some((reference) => {
          const value = payload[reference.field];
          return typeof value === 'string' && Boolean(value.trim());
        });
        if (newlyCreatedNodeIds.has(dn.id) && !hasRelationshipData) {
          acceptedNodeIds.push(dn.id);
          acceptedNodeSnapshots[dn.id] = unresolvedStagedReference
            ? ''
            : serializeDraftNodeCanonical(dn);
          if (unresolvedStagedReference) failedNodeCount += 1;
          continue;
        }

        try {
          const result = await webApi.updateNode(savedId, payload);
          if (!result.success || !result.data) {
            throw new Error(result.message || 'Không nhận được xác nhận cập nhật.');
          }
          acceptedNodeIds.push(dn.id);
          acceptedNodeSnapshots[dn.id] = unresolvedStagedReference
            ? ''
            : serializeDraftNodeCanonical(dn);
          if (unresolvedStagedReference) failedNodeCount += 1;
        } catch {
          failedNodeCount += 1;
          if (dn.type === 'faction') failedFactionUpdateSavedIds.add(savedId);
          if (newlyCreatedNodeIds.has(dn.id)) {
            acceptedNodeIds.push(dn.id);
            acceptedNodeSnapshots[dn.id] = '';
          }
        }
      }

      const resolveLinkEndpoint = (
        nodeId?: string,
        draftId?: string,
        fallbackName?: string
      ): string | null => {
        if (nodeId) {
          return savedNodeIds.has(nodeId) ? nodeId : null;
        }
        if (draftId) {
          return draftIdToSavedId.get(draftId) || null;
        }
        const key = (fallbackName || '').trim().toLocaleLowerCase('vi');
        if (!key) return null;
        const matches = nameToIds.get(key) || [];
        return matches.length === 1 ? matches[0] : null;
      };

      const acceptedLinkIds: string[] = [];
      let failedLinkCount = 0;
      const savedNodeTypes = new Map<string, StoryNode['type']>(
        snapshotSavedNodes.map((node) => [node.id, node.type])
      );
      snapshotDraftNodes.forEach((node) => {
        const savedId = draftIdToSavedId.get(node.id);
        if (savedId) savedNodeTypes.set(savedId, node.type);
      });

      await runWithConcurrency(snapshotDraftLinks, 4, async (dl) => {
        const srcId = resolveLinkEndpoint(dl.sourceNodeId, dl.sourceDraftId, dl.sourceName);
        const tgtId = resolveLinkEndpoint(dl.targetNodeId, dl.targetDraftId, dl.targetName);
        if (!srcId || !tgtId || srcId === tgtId || !dl.label.trim()) {
          failedLinkCount += 1;
          return;
        }
        const relationshipType = getFactionRelationshipType(dl.label);
        if (
          relationshipType &&
          ((failedFactionUpdateSavedIds.has(srcId) && savedNodeTypes.get(tgtId) === 'character') ||
            (failedFactionUpdateSavedIds.has(tgtId) && savedNodeTypes.get(srcId) === 'character'))
        ) {
          failedLinkCount += 1;
          return;
        }
        try {
          await webApi.createLink({
            id: dl.id,
            source: srcId,
            target: tgtId,
            label: dl.label.trim(),
            tone: dl.tone || 'loyalty',
            type: dl.type || 'solid',
            category: 'RELATED',
          });
          acceptedLinkIds.push(dl.id);
        } catch {
          failedLinkCount += 1;
        }
      });

      // Always reconcile accepted saves against the originating project (handled safely in App)
      onReconcileCastSave(
        originProjectId,
        acceptedNodeIds,
        acceptedLinkIds,
        Object.fromEntries(draftIdToSavedId),
        acceptedNodeSnapshots
      );

      const savedNodeCount = acceptedNodeIds.length;
      const savedLinkCount = acceptedLinkIds.length;
      const refreshed =
        savedNodeCount > 0 || savedLinkCount > 0
          ? await onRefreshGraph(originProjectId)
          : true;

      const parts: string[] = [];
      if (savedNodeCount > 0 || savedLinkCount > 0) {
        parts.push(`Đã lưu ${savedNodeCount} node và ${savedLinkCount} quan hệ vào Database.`);
      }
      if (conflictNodeCount > 0) {
        parts.push(
          `Giữ lại ${conflictNodeCount} node nháp bị trùng tên với thực thể đã có (hãy đổi tên hoặc xóa bản nháp trùng).`
        );
      }
      if (failedNodeCount + failedLinkCount > 0) {
        parts.push(
          `Còn ${failedNodeCount + failedLinkCount} mục chưa lưu đầy đủ, vẫn giữ trong nháp.`
        );
      }
      if (droppedReferenceCount > 0) {
        parts.push(
          `Đã bỏ qua ${droppedReferenceCount} tham chiếu không khớp node đã lưu để tránh tự tạo thêm node ngoài danh sách nháp.`
        );
      }
      if (!refreshed) {
        parts.push('Không thể làm mới đồ thị ngay lúc này — bạn có thể bấm "Tải lại đồ thị".');
      }
      onNotify(parts.join(' ') || 'Chưa có mục nào được lưu.');
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu các node nháp vào Database.');
    } finally {
      setSavingCast(false);
    }
  };

  // AI 3: Generate Chapter Axis + Input→Output Scenes + Chapter Summary
  const handleGenerateChapterOutline = async (ch: StoryChapter) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (generatingChapterId || locked) return;
    if (aiBusy) {
      onNotify(`Đang có tác vụ AI khác chạy (${activeAiTask || 'AI'}). Vui lòng chờ hoàn tất.`);
      return;
    }

    const originProjectId = project.id;
    const capturedTitle = ch.title;
    const capturedSceneRev = sceneEditRevRef.current[ch.id] || 0;
    const capturedSummaryRev = summaryEditRevRef.current[ch.id] || 0;
    const userNote = (chapterAiPrompts[ch.id] || '').trim();

    // Layer 1 (Cached System Prompt): Section 1 Story Core is sent via projectContext.storyCore
    // Only lightweight staged draft nodes stay in user prompt if not yet committed to DB
    const storyCorePayload = buildStoryCorePayload(outline);
    const stagedDraftNodesText =
      draftNodes.length > 0
        ? draftNodes
          .filter((n) => n.name.trim())
          .slice(0, 12)
          .map((n) => {
            const brief = [
              n.role,
              n.goals ? `Mục tiêu: ${truncateCompact(n.goals, 80)}` : '',
              n.desc ? `Mô tả: ${truncateCompact(n.desc, 90)}` : '',
              n.personality ? `Tính cách: ${truncateCompact(n.personality, 70)}` : '',
              n.speechStyle ? `Cách nói: ${truncateCompact(n.speechStyle, 70)}` : '',
            ]
              .filter(Boolean)
              .join(' | ');
            return `  · ${n.name.trim()} (${DRAFT_NODE_TYPE_META[n.type].label})${brief ? `: ${brief}` : ''}`;
          })
          .join('\n')
        : '';
    const stagedDraftLinks = Array.isArray(outline.draftLinks) ? outline.draftLinks : [];
    const stagedDraftLinksText =
      stagedDraftLinks.length > 0
        ? stagedDraftLinks
          .filter((l) => l.sourceName.trim() && l.targetName.trim() && l.label.trim())
          .slice(0, 12)
          .map((l) => `  · ${l.sourceName.trim()} --[${l.label.trim()}]--> ${l.targetName.trim()}`)
          .join('\n')
        : '';
    const compactDrafts = [
      stagedDraftNodesText,
      stagedDraftLinksText ? `  Quan hệ nháp:\n${stagedDraftLinksText}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const hasStoryFoundation = Boolean(storyCorePayload || compactDrafts);

    // Gather any content the author has already written in this chapter so AI builds upon it
    const currentChOutline: ChapterOutline = {
      ...EMPTY_CHAPTER_OUTLINE,
      ...(outline.chapters[ch.id] || {}),
    };
    const currentScenes = getChapterScenes(currentChOutline);
    const mentionedInChapter: string[] = [];
    const existingChapterParts: string[] = [];
    if (currentChOutline.axisType) {
      const axisLabel =
        AXIS_OPTIONS.find((a) => a.value === currentChOutline.axisType)?.label ||
        currentChOutline.axisType;
      existingChapterParts.push(`- Kiểu trục liên kết đã chọn: ${axisLabel}`);
    }
    if (currentChOutline.chapterAxis.trim()) {
      existingChapterParts.push(
        `- Sợi dây liên kết đã ghi: ${truncateCompact(currentChOutline.chapterAxis, 300)}`
      );
    }
    if (currentScenes.length > 0) {
      const sceneLines = currentScenes
        .slice(0, 8)
        .map((sc, idx) => {
          const details: string[] = [];
          const setting = (sc.setting ?? sc.settingAndCast ?? '').trim();
          const cast = Array.isArray(sc.characters) ? sc.characters.filter(Boolean) : [];
          mentionedInChapter.push(...cast);
          if (sc.povCharacter?.trim()) mentionedInChapter.push(sc.povCharacter.trim());
          if (setting) details.push(`Bối cảnh: ${truncateCompact(setting, 140)}`);
          if (cast.length > 0) details.push(`Nhân vật: ${cast.join(', ')}`);
          if (sc.povCharacter?.trim()) details.push(`POV: ${sc.povCharacter.trim()}`);
          const ev = (sc.eventAndPurpose || sc.summary || '').trim();
          if (ev) details.push(`Sự kiện: ${truncateCompact(ev, 200)}`);
          if (sc.microResult?.trim()) details.push(`Kết quả: ${truncateCompact(sc.microResult, 140)}`);
          if (sc.transition?.trim()) details.push(`Chuyển cảnh: ${truncateCompact(sc.transition, 100)}`);
          return `  ${idx + 1}. ${sc.title || `Cảnh ${idx + 1}`}${details.length ? ` — ${details.join(' | ')}` : ''}`;
        })
        .join('\n');
      existingChapterParts.push(`- Các cảnh tác giả đã ghi sẵn:\n${sceneLines}`);
    }
    if (currentChOutline.chapterSummary.trim()) {
      existingChapterParts.push(
        `- Kết quả tổng đã ghi: ${truncateCompact(currentChOutline.chapterSummary, 300)}`
      );
    }
    const existingChapterText = existingChapterParts.join('\n');

    // Local guard (0 AI tokens): block Q&A questions -> redirect to AI Assistant panel
    const noteQuality = classifyUserPromptInput(userNote);
    if (noteQuality === 'question') {
      onNotify(
        'Ô này chỉ dùng để nhập ý tưởng lập dàn ý chương, không dùng để đặt câu hỏi. Hãy chuyển sang tab Trợ lý AI ở thanh bên phải để hỏi đáp!'
      );
      return;
    }

    // Block gibberish or completely empty spam -> fill system template instead of calling AI
    if (
      noteQuality === 'gibberish' ||
      (noteQuality === 'empty' && !existingChapterText && !hasStoryFoundation)
    ) {
      if (!existingChapterText) {
        const tpl = buildFallbackChapterOutlineTemplate(
          ch.chapterNumber,
          ch.title,
          availableCharacterNames
        );
        onUpdateChapterOutline(ch.id, tpl);
        updateChapterUiState((current) => ({
          ...current,
          collapsedChapters: { ...current.collapsedChapters, [ch.id]: false },
        }));
      }
      onNotify(
        noteQuality === 'gibberish'
          ? 'Ý tưởng chương chưa rõ nghĩa — hệ thống không gọi AI để tránh quá tải. Hãy nhập ý tưởng cụ thể hoặc sửa trực tiếp khung mẫu.'
          : 'Chưa có ý tưởng hay khung truyện — hệ thống đã điền khung mẫu 3 cảnh sẵn (không tốn lượt AI).'
      );
      return;
    }

    const nowMs = Date.now();
    const lastChapterCall = lastAiCallAtRef.current['chapter'] || 0;
    const waitChapterSec = Math.ceil((AI_OUTLINE_COOLDOWN_MS - (nowMs - lastChapterCall)) / 1000);
    if (waitChapterSec > 0) {
      onNotify(
        `Vui lòng chờ ${waitChapterSec} giây giữa các lần gọi AI lập dàn ý chương để tránh quá tải hệ thống.`
      );
      return;
    }

    const savedLocationContext = availableSavedLocationNames.length
      ? `[ĐỊA ĐIỂM ĐÃ LƯU TRONG DATABASE — CHỌN ĐÚNG TÊN CHO TỪNG CẢNH]\n${availableSavedLocationNames
          .slice(0, 30)
          .map((name) => `- ${name}`)
          .join('\n')}\n`
      : '[ĐỊA ĐIỂM ĐÃ LƯU TRONG DATABASE]\nChưa có địa điểm nào được lưu; không tự bịa địa điểm.\n';
    const buildChapterPrompt = (historyBlock: string) =>
      `Dự án: "${project.title}"\n` +
      `Đang lập dàn ý cho: Chương ${ch.chapterNumber} — "${ch.title || `Chương ${ch.chapterNumber}`}"\n` +
      `\n${savedLocationContext}` +
      `${compactDrafts ? `\n[THỰC THỂ TRỌNG TÂM NHÁP]\n${compactDrafts}\n` : ''}` +
      `${historyBlock ? `\n[LỊCH SỬ NÉN — KẾT QUẢ NHỎ & ĐIỂM NỐI CÁC CHƯƠNG TRƯỚC]\n${historyBlock}\n` : ''}` +
      `${existingChapterText ? `\n[NỘI DUNG HIỆN CÓ CỦA CHƯƠNG NÀY — hãy giữ lại ý tưởng tác giả đã ghi và phát triển tiếp nối]\n${existingChapterText}\n` : ''}` +
      `${userNote ? `\nYêu cầu / ý tưởng bổ sung của tác giả cho chương này: ${userNote}\n` : ''}` +
      `\nHãy dựa vào Khung cốt lõi trong System Prompt kết hợp nội dung tác giả đã ghi sẵn (nếu có) và yêu cầu trên để đặt Trục liên kết cho chương, chia thành 3-5 Cảnh theo công thức Input → Output (Bối cảnh, Nhân vật tham gia, Góc nhìn POV, Sự kiện & Mục đích, Kết quả nhỏ, Chuyển cảnh), viết Kết quả tổng cuối chương và trích xuất "suggestedReferences" (chỉ khi chương có nguồn/tài liệu tham khảo thực sự, nếu không để []) theo đúng định dạng JSON.`;

    const basePrompt = buildChapterPrompt('');
    if (basePrompt.length > MAX_CHAPTER_OUTLINE_PROMPT_CHARS) {
      onNotify(
        `Nội dung gửi AI (${basePrompt.length.toLocaleString('vi-VN')} ký tự) vượt mức tối ưu ${MAX_CHAPTER_OUTLINE_PROMPT_CHARS.toLocaleString('vi-VN')} ký tự. Hãy rút gọn bớt ghi chú chương trước khi gửi.`
      );
      return;
    }

    lastAiCallAtRef.current['chapter'] = nowMs;

    // Layer 2 (Micro-Result + Transition of N-1) & Layer 3 (Character-Tag Filtered History)
    const historyHeaderOverhead = '\n[LỊCH SỬ NÉN — KẾT QUẢ NHỎ & ĐIỂM NỐI CÁC CHƯƠNG TRƯỚC]\n\n'.length;
    const historyBudget = Math.min(
      1400,
      Math.max(0, MAX_CHAPTER_OUTLINE_PROMPT_CHARS - basePrompt.length - historyHeaderOverhead)
    );
    const compressedHistory = buildCompressedChapterHistory(
      chapters,
      outline,
      ch.chapterNumber,
      mentionedInChapter,
      historyBudget
    );
    const prompt = buildChapterPrompt(compressedHistory);

    // Relevance filter: send at most 18 relevant nodes instead of dumping 60 nodes every call
    const relevantNodes = selectRelevantNodesForChapter(
      nodes,
      mentionedInChapter,
      `${ch.title} ${userNote} ${existingChapterText} ${compressedHistory}`
    );

    setGeneratingChapterId(ch.id);
    onAiTaskChange?.(`Lập dàn ý Chương ${ch.chapterNumber}`);
    try {
      const res = await webApi.chatWithAI({
        mode: 'web_outline_chapter',
        messages: [{ role: 'user', content: prompt }],
        projectContext: {
          projectId: project.isLocalOnly ? undefined : project.id,
          projectTitle: project.title,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.title,
          storyCore: storyCorePayload,
          nodes: relevantNodes,
        },
      });
      if (!isMountedRef.current || activeProjectIdRef.current !== originProjectId) return;

      const parsed = parseJsonObjectFromAI(res.data?.message || '');
      if (!parsed) {
        onNotify('AI trả về định dạng chưa hợp lệ. Hãy thử bấm lại.');
        return;
      }

      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
      let defaultedLocationScenes = 0;
      let ambiguousLocationScenes = 0;
      const mappedScenes: OutlineScene[] = rawScenes
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s, idx) => {
          const eventAndPurpose =
            typeof s.eventAndPurpose === 'string'
              ? s.eventAndPurpose.trim()
              : typeof s.summary === 'string'
                ? s.summary.trim()
                : '';
          const legacySettingAndCast =
            typeof s.settingAndCast === 'string' ? s.settingAndCast.trim() : '';
          const setting =
            typeof s.setting === 'string' && s.setting.trim()
              ? s.setting.trim()
              : legacySettingAndCast;
          const rawChars = Array.isArray(s.characters)
            ? s.characters.map((c) => String(c ?? '').trim()).filter(Boolean)
            : typeof s.characters === 'string' && s.characters.trim()
              ? s.characters
                .split(',')
                .map((c) => c.trim())
                .filter(Boolean)
              : [];
          const rawPov = typeof s.povCharacter === 'string' ? s.povCharacter.trim() : '';
          const matchedCastPov = rawPov
            ? rawChars.find((c) => c.toLowerCase() === rawPov.toLowerCase())
            : undefined;
          const povCharacter = matchedCastPov ?? rawPov;
          const dedupChars = [...rawChars];
          if (povCharacter && !matchedCastPov) {
            dedupChars.unshift(povCharacter);
          }
          const eventType = typeof s.eventType === 'string' ? s.eventType.trim() : '';
          const rawLocation = typeof s.location === 'string' ? s.location.trim() : '';
          const rawLocationLower = rawLocation.toLocaleLowerCase();
          const sceneContextLower = `${setting} ${eventAndPurpose}`.toLocaleLowerCase();
          const rawLocationMatch = rawLocation
            ? findUniqueLongestBoundaryAwareMatch(rawLocationLower, availableSavedLocationNames)
            : { ambiguous: false };
          const contextLocationMatch = findUniqueLongestBoundaryAwareMatch(
            sceneContextLower,
            availableSavedLocationNames
          );
          const ambiguousLocation =
            rawLocationMatch.ambiguous ||
            (!rawLocationMatch.name && contextLocationMatch.ambiguous);
          if (ambiguousLocation) ambiguousLocationScenes += 1;
          const matchedLocation = ambiguousLocation
            ? undefined
            : rawLocationMatch.name || contextLocationMatch.name;
          const selectedLocation = ambiguousLocation
            ? ''
            : matchedLocation || availableSavedLocationNames[0] || '';
          if (!matchedLocation && selectedLocation) defaultedLocationScenes += 1;
          return {
            id: `sc-${Date.now()}-${idx}`,
            title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : `Cảnh ${idx + 1}`,
            setting,
            characters: dedupChars,
            povCharacter,
            settingAndCast:
              composeSettingAndCast(setting, dedupChars, povCharacter) || legacySettingAndCast,
            eventAndPurpose,
            microResult: typeof s.microResult === 'string' ? s.microResult.trim() : '',
            transition: typeof s.transition === 'string' ? s.transition.trim() : '',
            eventType,
            importance: typeof s.importance === 'string' ? s.importance.trim() : '',
            time: typeof s.time === 'string' ? s.time.trim() : '',
            location: selectedLocation,
            arcName: typeof s.arcName === 'string' ? s.arcName.trim() : '',
            cause: typeof s.cause === 'string' ? s.cause.trim() : '',
            conflict: typeof s.conflict === 'string' ? s.conflict.trim() : '',
            outcome: typeof s.outcome === 'string' ? s.outcome.trim() : '',
            consequences: typeof s.consequences === 'string' ? s.consequences.trim() : '',
            impact: typeof s.impact === 'string' ? s.impact.trim() : '',
            characterRoles: serializeSceneCharacterRoles(s.characterRoles, dedupChars),
            itemsInvolved: parseSceneFieldList(s.itemsInvolved).filter((item) =>
              availableItemNames.some((name) => name.toLocaleLowerCase() === item.toLocaleLowerCase())
            ),
            factionsInvolved: parseSceneFieldList(s.factionsInvolved).filter((faction) =>
              availableFactionNames.some(
                (name) => name.toLocaleLowerCase() === faction.toLocaleLowerCase()
              )
            ),
            timelineType: normalizeTimelineType(s.timelineType, eventType),
            summary: eventAndPurpose,
          };
        })
        .filter((s) =>
          Boolean(
            s.eventAndPurpose ||
              s.setting ||
              s.settingAndCast ||
              s.microResult ||
              s.cause ||
              s.conflict ||
              s.outcome ||
              s.consequences ||
              s.impact
          )
        );

      const validAxis: ChapterAxisType | undefined =
        parsed.axisType === 'time_space' ||
          parsed.axisType === 'emotion_theme' ||
          parsed.axisType === 'hidden_causality'
          ? parsed.axisType
          : undefined;

      const patch: Partial<ChapterOutline> = {};
      if (validAxis) patch.axisType = validAxis;
      if (typeof parsed.chapterAxis === 'string' && parsed.chapterAxis.trim()) {
        patch.chapterAxis = parsed.chapterAxis.trim();
      }
      const scenesUnchangedWhilePending =
        (sceneEditRevRef.current[ch.id] || 0) === capturedSceneRev;
      const summaryUnchangedWhilePending =
        (summaryEditRevRef.current[ch.id] || 0) === capturedSummaryRev;
      const scenesAndSummaryUnchanged =
        scenesUnchangedWhilePending && summaryUnchangedWhilePending;
      if (mappedScenes.length > 0 && scenesAndSummaryUnchanged) {
        patch.scenes = mappedScenes;
        patch.roughEvents = scenesToRoughEventsText(mappedScenes);
      }
      if (
        scenesAndSummaryUnchanged &&
        typeof parsed.chapterSummary === 'string' &&
        parsed.chapterSummary.trim()
      ) {
        patch.chapterSummary = parsed.chapterSummary.trim();
      }

      const aiChapterRefs = parseAiReferenceItems(
        parsed.suggestedReferences ?? parsed.referenceItems,
        6
      );
      const { merged: mergedChapterRefs, addedCount: addedChapterRefCount } =
        aiChapterRefs.length > 0
          ? mergeOutlineReferenceItems(referenceItemsRef.current, aiChapterRefs)
          : { merged: referenceItemsRef.current, addedCount: 0 };

      const skippedScenesDueToEdits =
        (mappedScenes.length > 0 ||
          (typeof parsed.chapterSummary === 'string' && Boolean(parsed.chapterSummary.trim()))) &&
        !scenesAndSummaryUnchanged;
      if (Object.keys(patch).length === 0 && addedChapterRefCount === 0) {
        onNotify(
          skippedScenesDueToEdits
            ? `Đã giữ nguyên các cảnh và tóm tắt bạn vừa chỉnh sửa cho Chương ${ch.chapterNumber}.`
            : 'AI chưa trả về nội dung dàn ý chương hợp lệ. Dàn ý hiện tại vẫn được giữ nguyên.'
        );
        return;
      }

      if (Object.keys(patch).length > 0) {
        onUpdateChapterOutline(ch.id, patch);
      }
      if (addedChapterRefCount > 0) {
        onUpdateProjectOutline({ referenceItems: mergedChapterRefs });
        setShowSection4(true);
      }

      // Rename chapter only if latest title still matches default title captured when generation started
      const latestChapter = chaptersRef.current.find((c) => c.id === ch.id);
      if (
        typeof parsed.title === 'string' &&
        parsed.title.trim() &&
        latestChapter &&
        latestChapter.title === capturedTitle &&
        isDefaultChapterTitle(latestChapter.title, ch.chapterNumber)
      ) {
        onRenameChapter(ch.id, parsed.title.trim());
      }

      setChapterAiPrompts((prev) => ({ ...prev, [ch.id]: '' }));
      updateChapterUiState((current) => ({
        ...current,
        collapsedChapters: { ...current.collapsedChapters, [ch.id]: false },
      }));
      const appliedSceneCount = Array.isArray(patch.scenes) ? patch.scenes.length : 0;
      const refSuffix =
        addedChapterRefCount > 0 ? ` · +${addedChapterRefCount} tài liệu tham khảo` : '';
      const locationNotice =
        appliedSceneCount === 0
          ? ''
          : availableSavedLocationNames.length === 0
            ? ' Chưa có địa điểm đã lưu trong Database; hãy lưu địa điểm trước khi đồng bộ sự kiện.'
            : ambiguousLocationScenes > 0
              ? ` ${ambiguousLocationScenes} cảnh có địa điểm khớp nhiều địa danh; hãy chọn địa điểm chính xác trước khi đồng bộ.`
            : defaultedLocationScenes > 0
              ? ` Đã tự chọn địa điểm đã lưu cho ${defaultedLocationScenes} cảnh; vui lòng kiểm tra lại trước khi đồng bộ.`
              : '';
      onNotify(
        skippedScenesDueToEdits
          ? `AI đã cập nhật trục liên kết Chương ${ch.chapterNumber}; giữ nguyên các cảnh và tóm tắt bạn vừa chỉnh sửa${refSuffix}.`
          : appliedSceneCount > 0
            ? `AI đã lập trục liên kết & ${appliedSceneCount} cảnh cho Chương ${ch.chapterNumber}${refSuffix}.${locationNotice}`
            : `AI đã cập nhật dàn ý Chương ${ch.chapterNumber}${refSuffix}.`
      );
    } catch (err: unknown) {
      if (isMountedRef.current) {
        onNotify(err instanceof Error ? err.message : 'Không thể gọi AI lập dàn ý chương lúc này.');
      }
    } finally {
      if (isMountedRef.current) {
        setGeneratingChapterId(null);
      }
      onAiTaskChange?.(null);
    }
  };

  return (
    <div className="editor-scroll-area">
      <div className="outline-container">
        {outlineSaveError && (
          <div className="auth-error" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span>
              Không thể lưu hoặc đồng bộ dàn ý lúc này. Các chỉnh sửa vẫn được giữ tạm.
            </span>
            {onRetrySaveOutline && (
              <button
                type="button"
                className="icon-btn bordered"
                style={{ height: 28, fontSize: 12, flexShrink: 0 }}
                onClick={onRetrySaveOutline}
              >
                Thử lưu lại
              </button>
            )}
          </div>
        )}

        {graphRefreshError && (
          <div className="auth-error" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span>
              Dữ liệu đã được lưu nhưng không thể làm mới đồ thị thế giới từ máy chủ lúc này.
            </span>
            <button
              type="button"
              className="icon-btn bordered"
              style={{ height: 28, fontSize: 12, flexShrink: 0 }}
              onClick={async () => {
                const ok = await onRefreshGraph();
                onNotify(
                  ok
                    ? 'Đã làm mới đồ thị thế giới.'
                    : 'Vẫn không thể tải lại đồ thị. Vui lòng thử lại sau.'
                );
              }}
            >
              Tải lại đồ thị
            </button>
          </div>
        )}

        {/* ============================================================ */}
        {/* SECTION 1: KHUNG CỐT LÕI & THIẾT LẬP THẾ GIỚI                 */}
        {/* ============================================================ */}
        <section className="outline-section-card">
          <button
            type="button"
            className="outline-section-header"
            onClick={() => setShowSection1((v) => !v)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Compass size={16} color="var(--accent)" />
              <span style={{ fontSize: 14.5, fontWeight: 700 }}>
                1. Khung cốt lõi & Thiết lập thế giới — {project.title}
              </span>
            </div>
            {showSection1 ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>

          {showSection1 && (
            <>
              <div className="ai-outline-bar">
                <input
                  className="text-input"
                  style={{ flex: 1, minWidth: 220 }}
                  value={storyAiPrompt}
                  disabled={!user || generatingStoryOutline || locked}
                  onChange={(e) => setStoryAiPrompt(e.target.value)}
                  placeholder={
                    !user
                      ? 'Chế độ ngoại tuyến không hỗ trợ AI lập dàn ý — vui lòng đăng nhập.'
                      : 'Nhập ý tưởng cốt lõi để AI lập Khung cốt lõi, Luật lệ thế giới & Tài liệu tham khảo...'
                  }
                />
                <button
                  type="button"
                  className="primary-btn"
                  disabled={!user || generatingStoryOutline || aiBusy || locked}
                  title={!user ? 'Chế độ ngoại tuyến không hỗ trợ AI lập dàn ý — vui lòng đăng nhập' : undefined}
                  onClick={() => void handleGenerateStoryOutline()}
                >
                  {generatingStoryOutline ? (
                    <>
                      <Loader2 size={14} className="spin" /> Đang lập dàn ý...
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> {!user ? 'AI lập dàn ý (cần đăng nhập)' : 'AI lập dàn ý chính'}
                    </>
                  )}
                </button>
                {!user && (
                  <button
                    type="button"
                    className="icon-btn bordered"
                    style={{ color: 'var(--accent)', borderColor: 'var(--border-gold)' }}
                    onClick={onOpenAuth}
                  >
                    Đăng nhập
                  </button>
                )}
              </div>

              <div className="outline-grid">
                <div className="outline-field outline-field-full">
                  <label className="outline-label">Ý tưởng & Tiền đề (Premise)</label>
                  <AutoGrowTextarea
                    className="outline-textarea"
                    rows={3}
                    readOnly={locked}
                    value={outline.premise}
                    onChange={(e) =>
                      onUpdateProjectOutline({
                        premise: e.target.value,
                        storyFramework: e.target.value,
                      })
                    }
                    placeholder="Nêu bật mâu thuẫn chính, câu hỏi trung tâm hoặc 'cú móc' (hook) hấp dẫn nhất của câu chuyện..."
                  />
                </div>

                <div className="outline-field">
                  <label className="outline-label">Bối cảnh & Phương hướng (Setting & Tone)</label>
                  <AutoGrowTextarea
                    className="outline-textarea"
                    rows={3}
                    readOnly={locked}
                    value={outline.worldSetting}
                    onChange={(e) => onUpdateProjectOutline({ worldSetting: e.target.value })}
                    placeholder="Không gian, thời gian và bầu không khí chủ đạo (đen tối, trong sáng, bình thường, thăng trầm, hài hước châm biếm...)"
                  />
                </div>

                <div className="outline-field">
                  <label className="outline-label">Giọng văn & Ngôi kể (Voice & POV)</label>
                  <AutoGrowTextarea
                    className="outline-textarea"
                    rows={3}
                    readOnly={locked}
                    value={outline.writingStyle}
                    onChange={(e) => onUpdateProjectOutline({ writingStyle: e.target.value })}
                    placeholder="Ngôi thứ nhất, ngôi thứ ba giới hạn hay toàn tri; nhịp điệu văn phong (gấp gáp, chậm rãi, thiên về nội tâm hay hành động)..."
                  />
                </div>

                <div className="outline-field outline-field-full">
                  <label className="outline-label">
                    Luật lệ thế giới & Thuật ngữ (Quy tắc bất di bất dịch)
                  </label>
                  <AutoGrowTextarea
                    className="outline-textarea"
                    rows={3}
                    readOnly={locked}
                    value={outline.storyLogic}
                    onChange={(e) => onUpdateProjectOutline({ storyLogic: e.target.value })}
                    placeholder="Hệ thống sức mạnh, luật pháp, công nghệ, địa lý và GIỚI HẠN của chúng — giúp AI không tự bịa thêm sức mạnh hay phá vỡ logic thế giới..."
                  />
                </div>
              </div>
            </>
          )}
        </section>

        {/* ============================================================ */}
        {/* SECTION 2: KHỞI TẠO NODE TRỌNG TÂM & QUAN HỆ (NHÁP CHƯA LƯU) */}
        {/* ============================================================ */}
        <section className="outline-section-card">
          <button
            type="button"
            className="outline-section-header"
            onClick={() => setShowSection2((v) => !v)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Users size={16} color="var(--accent)" />
              <span style={{ fontSize: 14.5, fontWeight: 700 }}>
                2. Tạo Node trọng tâm & Mối quan hệ (Bản nháp)
              </span>
              <span className="brand-badge">
                {draftNodes.length} node nháp · {draftLinks.length} quan hệ nháp
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                ({nodes.length} đã lưu DB)
              </span>
            </div>
            {showSection2 ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>

          {showSection2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
              {/* AI Generate into Staging */}
              <div className="ai-outline-bar" style={{ marginTop: 0 }}>
                <input
                  className="text-input"
                  style={{ flex: 1, minWidth: 220 }}
                  value={castAiPrompt}
                  disabled={!user || generatingCast || savingCast || locked}
                  onChange={(e) => setCastAiPrompt(e.target.value)}
                  placeholder={
                    !user
                      ? 'Chế độ ngoại tuyến không hỗ trợ AI tạo Node nháp — vui lòng đăng nhập.'
                      : 'Gợi ý cho AI (tùy chọn) — VD: Tạo 4 nhân vật chính/phản diện, 2 phe phái đối lập và các quan hệ...'
                  }
                />
                <button
                  type="button"
                  className="primary-btn"
                  disabled={!user || generatingCast || savingCast || locked}
                  onClick={() => void handleGenerateWorldCast()}
                  title={
                    !user
                      ? 'Chế độ ngoại tuyến không hỗ trợ AI tạo Node nháp — vui lòng đăng nhập'
                      : 'AI tạo bản nháp Nhân vật, Phe phái và Quan hệ (chưa lưu vào Database)'
                  }
                >
                  {generatingCast ? (
                    <>
                      <Loader2 size={14} className="spin" /> Đang tạo nháp...
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> {!user ? 'AI tạo Node (cần đăng nhập)' : 'AI tạo Node nháp'}
                    </>
                  )}
                </button>
                {!user && (
                  <button
                    type="button"
                    className="icon-btn bordered"
                    style={{ color: 'var(--accent)', borderColor: 'var(--border-gold)' }}
                    onClick={onOpenAuth}
                  >
                    Đăng nhập
                  </button>
                )}
              </div>

              {/* Manual Add Draft Node Buttons */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className="outline-label" style={{ marginRight: 4 }}>Tự thêm node nháp:</span>
                  {(['character', 'faction', 'location', 'item'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      className="icon-btn bordered"
                      style={{ height: 28, fontSize: 12, borderColor: `${DRAFT_NODE_TYPE_META[t].color}55` }}
                      disabled={locked || savingCast}
                      onClick={() => handleAddDraftNode(t)}
                    >
                      <Plus size={12} color={DRAFT_NODE_TYPE_META[t].color} />
                      <span>{DRAFT_NODE_TYPE_META[t].label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Staged Draft Nodes List (Full App-Parity NodeFormFields) */}
              {draftNodes.length === 0 ? (
                <div className="scene-empty-box">
                  Chưa có node trọng tâm nào trong khu vực nháp. Bạn có thể bấm <strong>AI tạo Node nháp</strong> hoặc <strong>+ Nhân vật / Phe phái / Địa điểm / Vật phẩm</strong> để tạo và chỉnh sửa chi tiết trước khi lưu vào Database.
                </div>
              ) : (
                (() => {
                  const combinedNodesForPicker: StoryNode[] = [
                    ...nodes,
                    ...draftNodes
                      .filter((d) => d.name.trim())
                      .map((d) => ({
                        id: d.id,
                        name: d.name.trim(),
                        type: d.type,
                        role: d.role,
                        desc: d.desc,
                        region: d.region,
                        alignment: d.alignment,
                      })),
                  ];
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {draftNodes.map((dn, idx) => {
                        const meta = DRAFT_NODE_TYPE_META[dn.type];
                        const isNodeCollapsed = Boolean(collapsedDraftNodes[dn.id]);
                        return (
                          <div
                            key={dn.id}
                            className="scene-card"
                            style={{ borderLeft: `3px solid ${meta.color}` }}
                          >
                            <div className="scene-card-head" style={{ flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ height: 24, padding: '0 4px' }}
                                onClick={() =>
                                  setCollapsedDraftNodes((prev) => ({
                                    ...prev,
                                    [dn.id]: !prev[dn.id],
                                  }))
                                }
                                aria-label={isNodeCollapsed ? 'Mở rộng node nháp' : 'Thu gọn node nháp'}
                              >
                                {isNodeCollapsed ? (
                                  <ChevronRight size={14} />
                                ) : (
                                  <ChevronDown size={14} />
                                )}
                              </button>
                              <span
                                className="scene-index-badge"
                                style={{ color: meta.color, borderColor: `${meta.color}55` }}
                              >
                                #{idx + 1} · {meta.label}
                              </span>
                              <strong style={{ fontSize: 13.5, flex: 1, minWidth: 120 }}>
                                {dn.name.trim() || `(Chưa đặt tên ${meta.label.toLowerCase()})`}
                              </strong>
                              {dn.role && (
                                <span className="brand-badge" style={{ fontSize: 11 }}>
                                  {dn.role}
                                </span>
                              )}
                              {dn.type === 'character' && (dn.dob || dn.age) && (
                                <span className="brand-badge" style={{ fontSize: 11 }}>
                                  {[
                                    dn.dob ? `🎂 ${dn.dob}` : '',
                                    dn.age ? `${dn.age} tuổi` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              )}
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ height: 26, padding: '0 6px', color: 'var(--danger)' }}
                                disabled={locked || savingCast}
                                title="Xóa node nháp này"
                                onClick={() => handleDeleteDraftNode(dn.id)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>

                            {!isNodeCollapsed && (
                              <div style={{ marginTop: 10 }}>
                                <NodeFormFields
                                  form={draftNodeToFormValues(dn, draftLinks, combinedNodesForPicker)}
                                  onChange={(patch) =>
                                    handleUpdateDraftNode(dn.id, formPatchToDraftNodePatch(patch))
                                  }
                                  allNodes={combinedNodesForPicker}
                                  chapters={chapters}
                                  editingNodeId={dn.id}
                                  allowTypeChange
                                  allowedTypes={['character', 'faction', 'location', 'item']}
                                  outlineMode
                                  disabled={locked || savingCast}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()
              )}

              {/* Staged Draft Links Builder */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div className="outline-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Link2 size={12} color="var(--accent)" />
                  Mối quan hệ nháp ({draftLinks.length})
                </div>

                {(() => {
                  const savedTypeLabels: Record<StoryNode['type'], string> = {
                    character: 'Nhân vật',
                    faction: 'Tổ chức',
                    location: 'Địa điểm',
                    item: 'Vật phẩm',
                    event: 'Sự kiện',
                  };
                  const rawEndpoints = [
                    ...draftNodes
                      .filter((n) => n.name.trim())
                      .map((n) => ({
                        value: `draft:${n.id}`,
                        id: n.id,
                        name: n.name.trim(),
                        type: n.type,
                        typeLabel: DRAFT_NODE_TYPE_META[n.type].label,
                        isDraft: true,
                      })),
                    ...nodes
                      .filter((n) => n.name.trim())
                      .map((n) => ({
                        value: `node:${n.id}`,
                        id: n.id,
                        name: n.name.trim(),
                        type: n.type,
                        typeLabel: savedTypeLabels[n.type] || n.type,
                        isDraft: false,
                      })),
                  ];
                  const nameTypeCounts = new Map<string, number>();
                  rawEndpoints.forEach((ep) => {
                    const key = `${ep.name.toLowerCase()}::${ep.type}`;
                    nameTypeCounts.set(key, (nameTypeCounts.get(key) || 0) + 1);
                  });
                  const selectableEndpoints = rawEndpoints.map((ep) => {
                    const key = `${ep.name.toLowerCase()}::${ep.type}`;
                    const duplicate = (nameTypeCounts.get(key) || 0) > 1;
                    const suffix = [
                      ep.typeLabel,
                      ep.isDraft ? 'nháp' : '',
                      duplicate ? `#${ep.id.slice(-4)}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return {
                      value: ep.value,
                      label: `${ep.name} (${suffix})`,
                    };
                  });
                  return (
                    <form
                      onSubmit={handleAddDraftLink}
                      style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}
                    >
                      <select
                        className="select-input"
                        style={{ flex: 1, minWidth: 140, height: 32, fontSize: 12.5 }}
                        disabled={locked || savingCast}
                        value={newDraftLinkSource}
                        onChange={(e) => setNewDraftLinkSource(e.target.value)}
                      >
                        <option value="">-- Nguồn --</option>
                        {selectableEndpoints.map((ep) => (
                          <option key={`src-${ep.value}`} value={ep.value}>
                            {ep.label}
                          </option>
                        ))}
                      </select>
                      <input
                        className="text-input"
                        style={{ flex: 1, minWidth: 150, height: 32, fontSize: 12.5 }}
                        disabled={locked || savingCast}
                        value={newDraftLinkLabel}
                        onChange={(e) => setNewDraftLinkLabel(e.target.value)}
                        placeholder="Quan hệ (Đồng minh, Kẻ thù...)"
                      />
                      <select
                        className="select-input"
                        style={{ width: 120, height: 32, fontSize: 12 }}
                        disabled={locked || savingCast}
                        value={newDraftLinkTone}
                        onChange={(e) => setNewDraftLinkTone(e.target.value)}
                      >
                        <option value="loyalty">Vàng (Gắn kết)</option>
                        <option value="hostile">Đỏ (Đối địch)</option>
                        <option value="sect">Cam (Phe phái)</option>
                        <option value="possession">Xanh lá (Sở hữu)</option>
                        <option value="location">Tím (Địa điểm)</option>
                      </select>
                      <select
                        className="select-input"
                        style={{ flex: 1, minWidth: 140, height: 32, fontSize: 12.5 }}
                        disabled={locked || savingCast}
                        value={newDraftLinkTarget}
                        onChange={(e) => setNewDraftLinkTarget(e.target.value)}
                      >
                        <option value="">-- Đích --</option>
                        {selectableEndpoints.map((ep) => (
                          <option key={`tgt-${ep.value}`} value={ep.value}>
                            {ep.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        className="icon-btn bordered"
                        style={{ height: 32, fontSize: 12 }}
                        disabled={locked || savingCast}
                      >
                        <Plus size={13} /> Thêm
                      </button>
                    </form>
                  );
                })()}

                {draftLinks.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {draftLinks.map((dl) => (
                      <div
                        key={dl.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: 'var(--bg-paper)',
                          border: '1px solid var(--border-subtle)',
                          fontSize: 12.5,
                        }}
                      >
                        <span>
                          <strong>{dl.sourceName}</strong>{' '}
                          <span className="brand-badge">— {dl.label} →</span>{' '}
                          <strong>{dl.targetName}</strong>
                        </span>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ height: 22, padding: '0 4px', color: 'var(--danger)' }}
                          disabled={locked || savingCast}
                          onClick={() => handleDeleteDraftLink(dl.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Commit to Database Action Bar */}
              {(draftNodes.length > 0 || draftLinks.length > 0) && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--accent-soft)',
                    border: '1px solid var(--border-gold)',
                  }}
                >
                  <span style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                    <strong>Chưa lưu vào Database:</strong> {draftNodes.length} node nháp ·{' '}
                    {draftLinks.length} quan hệ nháp
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      style={{ color: 'var(--danger)' }}
                      disabled={savingCast || locked}
                      onClick={() => {
                        if (window.confirm('Xóa toàn bộ node và quan hệ nháp chưa lưu?')) {
                          castClearGenRef.current += 1;
                          onUpdateProjectOutline({ draftNodes: [], draftLinks: [] });
                        }
                      }}
                    >
                      <Trash2 size={13} /> Xóa nháp
                    </button>
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={savingCast || generatingCast || locked}
                      onClick={() => void handleCommitDraftCastToDB()}
                    >
                      {savingCast ? (
                        <>
                          <Loader2 size={14} className="spin" /> Đang lưu vào Database...
                        </>
                      ) : (
                        <>
                          <Database size={14} /> Lưu vào Database ({draftNodes.length} node · {draftLinks.length} quan hệ)
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ============================================================ */}
        {/* SECTION 3: CẤU TRÚC CHƯƠNG & KIỂM SOÁT MẠCH TRUYỆN           */}
        {/* ============================================================ */}
        <div className="outline-chapters-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={16} color="var(--accent)" />
            <span style={{ fontSize: 14.5, fontWeight: 700 }}>
              3. Cấu trúc chương & Kiểm soát mạch truyện ({chapters.length} chương)
            </span>
          </div>
          <button
            type="button"
            className="primary-btn"
            disabled={locked}
            onClick={() => void onCreateChapter()}
          >
            <Plus size={14} /> Thêm khung chương mới
          </button>
        </div>

        <div className="outline-chapter-list">
          {chapters.map((ch, chIdx) => {
            const chOutline: ChapterOutline = {
              ...EMPTY_CHAPTER_OUTLINE,
              ...(outline.chapters[ch.id] || {}),
            };
            const scenes = getChapterScenes(chOutline);
            const isCollapsed = Boolean(activeChapterUiState.collapsedChapters[ch.id]);
            const isCurrent = ch.id === activeChapterId;
            const isGeneratingThis = generatingChapterId === ch.id;
            const isSavingThis = syncingChapterId === ch.id;
            const chapterSaveKey = `${project.id}:${ch.id}`;
            const chapterEventsAlreadySaved =
              activeChapterUiState.savedChapterEventSignatures[chapterSaveKey] ===
              JSON.stringify({
                chapterNumber: ch.chapterNumber,
                chapterTitle: ch.title,
                scenes,
              });
            const chapterLocked = locked || isGeneratingThis || isSavingThis;
            const selectedAxisMeta = AXIS_OPTIONS.find((a) => a.value === chOutline.axisType);

            return (
              <article
                key={ch.id}
                className={`outline-chapter-card ${isCurrent ? 'active' : ''}`}
                style={isGeneratingThis ? { borderColor: 'var(--border-gold)' } : undefined}
              >
                <div className="outline-chapter-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flex: 1, minWidth: 200 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ height: 28, padding: '0 4px' }}
                      onClick={() => toggleChapterCard(ch.id)}
                      aria-label={isCollapsed ? 'Mở rộng khung chương' : 'Thu gọn khung chương'}
                    >
                      {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                    </button>
                    <span className="outline-chapter-badge">C{ch.chapterNumber}</span>
                    <input
                      className="outline-chapter-title-input"
                      value={ch.title}
                      readOnly={chapterLocked}
                      disabled={chapterLocked}
                      onChange={(e) => onRenameChapter(ch.id, e.target.value)}
                      placeholder={`Chương ${ch.chapterNumber}...`}
                      aria-label={`Tên chương ${ch.chapterNumber}`}
                    />
                    {isGeneratingThis && (
                      <span
                        className="brand-badge"
                        style={{
                          flexShrink: 0,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          color: 'var(--accent)',
                        }}
                      >
                        <Lock size={11} /> Đang khóa · AI đang lập...
                      </span>
                    )}
                    {!isGeneratingThis && scenes.length > 0 && (
                      <span className="brand-badge" style={{ flexShrink: 0 }}>
                        {scenes.length} cảnh
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      disabled={chapterLocked}
                      onClick={() => onOpenChapterDraft(ch.id)}
                      title="Mở phòng viết nháp (AI v1 → v2 → Lưu bản chính) cho chương này"
                    >
                      <Sparkles size={13} color="var(--accent)" />
                      <span>Viết nháp</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      disabled={chapterLocked}
                      onClick={() => onOpenChapterManuscript(ch.id)}
                      title="Mở bản thảo chính thức của chương này"
                    >
                      <BookOpen size={13} />
                      <span>Bản chính</span>
                    </button>
                  </div>
                </div>

                {!isCollapsed && (
                  <>
                    <div className="ai-outline-bar" style={{ marginTop: 12 }}>
                      <input
                        className="text-input"
                        style={{ flex: 1, minWidth: 180, height: 32, fontSize: 12.5 }}
                        value={chapterAiPrompts[ch.id] || ''}
                        disabled={!user || Boolean(generatingChapterId) || locked}
                        onChange={(e) =>
                          setChapterAiPrompts((prev) => ({ ...prev, [ch.id]: e.target.value }))
                        }
                        placeholder={
                          !user
                            ? 'Chế độ ngoại tuyến không hỗ trợ AI lập trục & chia cảnh — vui lòng đăng nhập.'
                            : 'Ý tưởng cho chương này để AI đặt Trục liên kết, chia Cảnh (Input→Output) & Kết quả tổng...'
                        }
                      />
                      <button
                        type="button"
                        className="icon-btn bordered"
                        style={{ height: 32, color: 'var(--accent)', borderColor: 'var(--border-gold)' }}
                        disabled={!user || Boolean(generatingChapterId) || aiBusy || locked}
                        title={!user ? 'Chế độ ngoại tuyến không hỗ trợ AI lập trục & chia cảnh — vui lòng đăng nhập' : undefined}
                        onClick={() => void handleGenerateChapterOutline(ch)}
                      >
                        {isGeneratingThis ? (
                          <>
                            <Loader2 size={13} className="spin" /> Đang lập...
                          </>
                        ) : (
                          <>
                            <Sparkles size={13} /> {!user ? 'AI lập trục (cần đăng nhập)' : 'AI lập trục & chia cảnh'}
                          </>
                        )}
                      </button>
                      {!user && (
                        <button
                          type="button"
                          className="icon-btn bordered"
                          style={{ height: 32, color: 'var(--accent)', borderColor: 'var(--border-gold)' }}
                          onClick={onOpenAuth}
                        >
                          Đăng nhập
                        </button>
                      )}
                    </div>

                    {isGeneratingThis && (
                      <div
                        style={{
                          marginTop: 10,
                          padding: '8px 12px',
                          borderRadius: 8,
                          background: 'var(--accent-soft)',
                          border: '1px solid var(--border-gold)',
                          fontSize: 12.5,
                          color: 'var(--text-primary)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                        }}
                      >
                        <Lock size={13} color="var(--accent)" />
                        <span>
                          AI đang tổng hợp thông tin bạn đã ghi và lập dàn ý cho Chương {ch.chapterNumber}. Toàn bộ trường trong chương này tạm khóa cho đến khi hoàn tất.
                        </span>
                      </div>
                    )}

                    {/* 3.1 Trục liên kết cho cả chương */}
                    <div
                      className="outline-grid"
                      style={{ marginTop: 12, opacity: isGeneratingThis ? 0.65 : 1 }}
                    >
                      <div className="outline-field">
                        <label className="outline-label">3.1 Kiểu trục liên kết chương</label>
                        <select
                          className="select-input"
                          disabled={chapterLocked}
                          value={chOutline.axisType}
                          onChange={(e) =>
                            onUpdateChapterOutline(ch.id, {
                              axisType: e.target.value as ChapterAxisType,
                            })
                          }
                        >
                          {AXIS_OPTIONS.map((opt) => (
                            <option key={opt.value || 'none'} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="outline-field">
                        <label className="outline-label">Sợi dây liên kết của chương</label>
                        <AutoGrowTextarea
                          className="outline-textarea"
                          rows={2}
                          readOnly={chapterLocked}
                          disabled={chapterLocked}
                          value={chOutline.chapterAxis}
                          onChange={(e) =>
                            onUpdateChapterOutline(ch.id, { chapterAxis: e.target.value })
                          }
                          placeholder={
                            selectedAxisMeta?.hint ||
                            'Gom các sự kiện nhỏ thành một khối thống nhất (VD: Chuyến đi tàu 12 tiếng, sự bất an lớn dần...)'
                          }
                        />
                      </div>

                      {/* 3.2 Cấu trúc Input -> Output cấp Cảnh (Scene) */}
                      <div className="outline-field outline-field-full">
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <label className="outline-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Clapperboard size={13} color="var(--accent)" />
                            3.2 Danh sách Cảnh / Sự kiện — Input → Output ({scenes.length} cảnh)
                          </label>
                          <button
                            type="button"
                            className="icon-btn bordered"
                            style={{ height: 26, fontSize: 12 }}
                            disabled={chapterLocked}
                            onClick={() => handleAddScene(ch.id, chOutline)}
                          >
                            <Plus size={12} /> Thêm cảnh
                          </button>
                        </div>

                        {scenes.length === 0 ? (
                          <div className="scene-empty-box">
                            Chưa có cảnh nào. Bấm <strong>+ Thêm cảnh</strong> hoặc dùng{' '}
                            <strong>AI lập trục & chia cảnh</strong> ở trên để tách chương thành các cảnh Input → Output.
                          </div>
                        ) : (
                          <div className="scene-list">
                            {scenes.map((scene, idx) => (
                              <div key={scene.id} className="scene-card">
                                <div className="scene-card-head">
                                  <span className="scene-index-badge">Cảnh {idx + 1}</span>
                                  <input
                                    className="scene-title-input"
                                    value={scene.title}
                                    readOnly={chapterLocked}
                                    disabled={chapterLocked}
                                    onChange={(e) =>
                                      handleUpdateScene(ch.id, chOutline, scene.id, {
                                        title: e.target.value,
                                      })
                                    }
                                    placeholder={`Tên cảnh ${idx + 1}...`}
                                  />
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      style={{ height: 24, padding: '0 4px' }}
                                      disabled={chapterLocked || idx === 0}
                                      title="Đẩy cảnh lên"
                                      onClick={() => handleMoveScene(ch.id, chOutline, idx, -1)}
                                    >
                                      <ArrowUp size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      style={{ height: 24, padding: '0 4px' }}
                                      disabled={chapterLocked || idx === scenes.length - 1}
                                      title="Đẩy cảnh xuống"
                                      onClick={() => handleMoveScene(ch.id, chOutline, idx, 1)}
                                    >
                                      <ArrowDown size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      style={{ height: 24, padding: '0 4px', color: 'var(--danger)' }}
                                      disabled={chapterLocked}
                                      title="Xóa cảnh"
                                      onClick={() => handleDeleteScene(ch.id, chOutline, scene.id)}
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>

                                <div className="outline-grid" style={{ marginTop: 4 }}>
                                  <div className="outline-field">
                                    <label className="outline-label">Bối cảnh (Địa điểm, thời điểm, không khí)</label>
                                    <AutoGrowTextarea
                                      className="outline-textarea"
                                      rows={2}
                                      readOnly={chapterLocked}
                                      disabled={chapterLocked}
                                      value={scene.setting ?? scene.settingAndCast ?? ''}
                                      onChange={(e) =>
                                        handleUpdateScene(ch.id, chOutline, scene.id, {
                                          setting: e.target.value,
                                        })
                                      }
                                      placeholder="Diễn ra ở đâu, lúc nào, bầu không khí thế nào?"
                                    />
                                  </div>

                                  <div className="outline-field">
                                    <label className="outline-label">Góc nhìn (POV)</label>
                                    {(() => {
                                      const sceneChars = Array.isArray(scene.characters)
                                        ? scene.characters
                                        : [];
                                      const pov = scene.povCharacter || '';
                                      const inSceneLower = new Set(
                                        sceneChars.map((c) => c.trim().toLowerCase())
                                      );
                                      const otherChars = availableCharacterNames.filter(
                                        (name) => !inSceneLower.has(name.trim().toLowerCase())
                                      );
                                      const povKnown =
                                        !pov ||
                                        inSceneLower.has(pov.trim().toLowerCase()) ||
                                        availableCharacterNames.some(
                                          (n) => n.trim().toLowerCase() === pov.trim().toLowerCase()
                                        );
                                      return (
                                        <select
                                          className="select-input"
                                          disabled={chapterLocked}
                                          value={pov}
                                          onChange={(e) => {
                                            const chosen = e.target.value;
                                            if (
                                              chosen &&
                                              !inSceneLower.has(chosen.trim().toLowerCase())
                                            ) {
                                              handleUpdateScene(ch.id, chOutline, scene.id, {
                                                povCharacter: chosen,
                                                characters: [...sceneChars, chosen],
                                              });
                                            } else {
                                              handleUpdateScene(ch.id, chOutline, scene.id, {
                                                povCharacter: chosen,
                                              });
                                            }
                                          }}
                                        >
                                          <option value="">-- Toàn tri / Không cố định POV --</option>
                                          {sceneChars.length > 0 && (
                                            <optgroup label="Nhân vật trong cảnh">
                                              {sceneChars.map((c) => (
                                                <option key={`in-${c}`} value={c}>
                                                  {c}
                                                </option>
                                              ))}
                                            </optgroup>
                                          )}
                                          {otherChars.length > 0 && (
                                            <optgroup label="Nhân vật khác (sẽ tự thêm vào cảnh)">
                                              {otherChars.map((c) => (
                                                <option key={`other-${c}`} value={c}>
                                                  {c}
                                                </option>
                                              ))}
                                            </optgroup>
                                          )}
                                          {!povKnown && (
                                            <option value={pov}>{pov}</option>
                                          )}
                                        </select>
                                      );
                                    })()}
                                  </div>

                                  <div className="outline-field outline-field-full">
                                    <label className="outline-label">
                                      Nhân vật tham gia cảnh (bấm biểu tượng mắt để chọn nhanh POV)
                                    </label>
                                    <SceneCastPicker
                                      selectedCharacters={
                                        Array.isArray(scene.characters) ? scene.characters : []
                                      }
                                      povCharacter={scene.povCharacter || ''}
                                      availableCharacters={availableCharacterNames}
                                      disabled={chapterLocked}
                                      onChangeCharacters={(nextChars, nextPov) =>
                                        handleUpdateScene(ch.id, chOutline, scene.id, {
                                          characters: nextChars,
                                          characterRoles: serializeSceneCharacterRoles(
                                            scene.characterRoles,
                                            nextChars
                                          ),
                                          ...(nextPov !== undefined ? { povCharacter: nextPov } : {}),
                                        })
                                      }
                                      onChangePov={(nextPov) =>
                                        handleUpdateScene(ch.id, chOutline, scene.id, {
                                          povCharacter: nextPov,
                                        })
                                      }
                                    />
                                  </div>

                                  <div className="outline-field">
                                    <label className="outline-label">Sự kiện & Mục đích cảnh</label>
                                    <AutoGrowTextarea
                                      className="outline-textarea"
                                      rows={2}
                                      readOnly={chapterLocked}
                                      disabled={chapterLocked}
                                      value={scene.eventAndPurpose}
                                      onChange={(e) =>
                                        handleUpdateScene(ch.id, chOutline, scene.id, {
                                          eventAndPurpose: e.target.value,
                                        })
                                      }
                                      placeholder="Chuyện gì xảy ra? Hé lộ tính cách, gieo manh mối hay tạo xung đột nhỏ?"
                                    />
                                  </div>

                                  <div className="outline-field">
                                    <label className="outline-label">Kết quả nhỏ (Micro-result)</label>
                                    <AutoGrowTextarea
                                      className="outline-textarea"
                                      rows={2}
                                      readOnly={chapterLocked}
                                      disabled={chapterLocked}
                                      value={scene.microResult}
                                      onChange={(e) =>
                                        handleUpdateScene(ch.id, chOutline, scene.id, {
                                          microResult: e.target.value,
                                        })
                                      }
                                      placeholder="Nhân vật thu được thông tin gì, tâm trạng thay đổi ra sao sau cảnh này?"
                                    />
                                  </div>

                                  <div className="outline-field">
                                    <label className="outline-label">Cách chuyển cảnh (Transition)</label>
                                    <AutoGrowTextarea
                                      className="outline-textarea"
                                      rows={2}
                                      readOnly={chapterLocked}
                                      disabled={chapterLocked}
                                      value={scene.transition}
                                      onChange={(e) =>
                                        handleUpdateScene(ch.id, chOutline, scene.id, {
                                          transition: e.target.value,
                                        })
                                      }
                                      placeholder="Chuyển sang cảnh sau bằng cách nào (nhảy thời gian, đổi POV, chi tiết bắc cầu)?"
                                    />
                                  </div>
                                </div>

                                <details open className="outline-field outline-field-full" style={{ marginTop: 10 }}>
                                  <summary
                                    className="outline-label"
                                    style={{ cursor: 'pointer', color: 'var(--accent)' }}
                                  >
                                    Thông tin sự kiện (được lưu cùng cảnh)
                                  </summary>
                                  <div className="outline-grid" style={{ marginTop: 8 }}>
                                    <div className="outline-field">
                                      <label className="outline-label">Phân loại sự kiện</label>
                                      <select
                                        className="select-input"
                                        disabled={chapterLocked}
                                        value={scene.eventType || ''}
                                        onChange={(e) =>
                                          handleUpdateScene(ch.id, chOutline, scene.id, {
                                            eventType: e.target.value,
                                          })
                                        }
                                      >
                                        <option value="">-- Chọn phân loại --</option>
                                        {EVENT_TYPE_OPTIONS.map((option) => (
                                          <option key={option.value} value={option.value}>
                                            {option.label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>

                                    <div className="outline-field">
                                      <label className="outline-label">Mức độ quan trọng</label>
                                      <select
                                        className="select-input"
                                        disabled={chapterLocked}
                                        value={scene.importance || ''}
                                        onChange={(e) =>
                                          handleUpdateScene(ch.id, chOutline, scene.id, {
                                            importance: e.target.value,
                                          })
                                        }
                                      >
                                        <option value="">-- Chọn mức độ --</option>
                                        {EVENT_IMPORTANCE_OPTIONS.map((option) => (
                                          <option key={option.value} value={option.value}>
                                            {option.label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>

                                    <div className="outline-field">
                                      <label className="outline-label">Ngày diễn ra (DD/MM/YYYY)</label>
                                      <input
                                        className="text-input"
                                        disabled={chapterLocked}
                                        value={scene.time || ''}
                                        onChange={(e) =>
                                          handleUpdateScene(ch.id, chOutline, scene.id, {
                                            time: e.target.value,
                                          })
                                        }
                                        onBlur={(e) => {
                                          const normalizedTime = formatDateDDMMYYYY(
                                            e.currentTarget.value
                                          );
                                          if (normalizedTime !== scene.time) {
                                            handleUpdateScene(ch.id, chOutline, scene.id, {
                                              time: normalizedTime,
                                            });
                                          }
                                        }}
                                        inputMode="numeric"
                                        placeholder="Để trống nếu chưa xác định"
                                      />
                                    </div>

                                    <div className="outline-field">
                                      <label className="outline-label">Địa điểm sự kiện</label>
                                      {(() => {
                                        const currentLocationName = (scene.location || '').trim();
                                        const currentExists = availableLocationNames.some(
                                          (name) =>
                                            name.toLocaleLowerCase() ===
                                            currentLocationName.toLocaleLowerCase()
                                        );
                                        const selectedLocation =
                                          availableLocationNames.find(
                                            (name) =>
                                              name.toLocaleLowerCase() ===
                                              currentLocationName.toLocaleLowerCase()
                                          ) || currentLocationName;
                                        return (
                                          <select
                                            className="select-input"
                                            disabled={chapterLocked}
                                            value={selectedLocation}
                                            onChange={(e) =>
                                              handleUpdateScene(ch.id, chOutline, scene.id, {
                                                location: e.target.value,
                                              })
                                            }
                                          >
                                            <option value="">-- Chọn địa điểm đã có --</option>
                                            {scene.location && !currentExists && (
                                              <option value={scene.location} disabled>
                                                {scene.location} (không còn node, hãy chọn lại)
                                              </option>
                                            )}
                                            {availableLocationNames.map((name) => (
                                              <option key={name} value={name}>
                                                {name}
                                              </option>
                                            ))}
                                          </select>
                                        );
                                      })()}
                                    </div>

                                    <div className="outline-field">
                                      <label className="outline-label">Cung truyện (Arc)</label>
                                      <input
                                        className="text-input"
                                        disabled={chapterLocked}
                                        value={scene.arcName || ''}
                                        onChange={(e) =>
                                          handleUpdateScene(ch.id, chOutline, scene.id, {
                                            arcName: e.target.value,
                                          })
                                        }
                                        placeholder={ch.title}
                                      />
                                    </div>

                                    <div className="outline-field">
                                      <label className="outline-label">Loại dòng thời gian</label>
                                      <select
                                        className="select-input"
                                        disabled={chapterLocked}
                                        value={scene.timelineType || ''}
                                        onChange={(e) =>
                                          handleUpdateScene(ch.id, chOutline, scene.id, {
                                            timelineType: e.target.value,
                                          })
                                        }
                                      >
                                        <option value="">-- Chọn dòng thời gian --</option>
                                        {scene.timelineType &&
                                          !TIMELINE_TYPE_OPTIONS.some(
                                            (option) => option.value === scene.timelineType
                                          ) && (
                                            <option value={scene.timelineType}>
                                              {scene.timelineType} (giá trị cũ)
                                            </option>
                                          )}
                                        {TIMELINE_TYPE_OPTIONS.map((option) => (
                                          <option key={option.value} value={option.value}>
                                            {option.label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>

                                    {([
                                      ['conflict', 'Xung đột chính', 'Mục tiêu hoặc lực lượng đối đầu trong sự kiện'],
                                      ['outcome', 'Kết quả trực tiếp', 'Kết quả cụ thể của sự kiện'],
                                      ['consequences', 'Hệ quả / Thay đổi trạng thái', 'Điều gì thay đổi sau sự kiện?'],
                                      ['impact', 'Tác động lâu dài', 'Ảnh hưởng đến mạch truyện về sau'],
                                    ] as const).map(([field, label, placeholder]) => (
                                      <div className="outline-field" key={field}>
                                        <label className="outline-label">{label}</label>
                                        <AutoGrowTextarea
                                          className="outline-textarea"
                                          rows={2}
                                          readOnly={chapterLocked}
                                          disabled={chapterLocked}
                                          value={scene[field] || ''}
                                          onChange={(e) =>
                                            handleUpdateScene(ch.id, chOutline, scene.id, {
                                              [field]: e.target.value,
                                            })
                                          }
                                          placeholder={placeholder}
                                        />
                                      </div>
                                    ))}

                                    <div className="outline-field outline-field-full">
                                      <label className="outline-label">Nguyên nhân / Ngòi nổ</label>
                                      <input
                                        className="text-input"
                                        list={`scene-causes-${scene.id}`}
                                        disabled={chapterLocked}
                                        value={scene.cause || ''}
                                        onChange={(e) =>
                                          handleUpdateScene(ch.id, chOutline, scene.id, {
                                            cause: e.target.value,
                                          })
                                        }
                                        placeholder="Chọn sự kiện trước hoặc nhập nguyên nhân"
                                      />
                                      <datalist id={`scene-causes-${scene.id}`}>
                                        {Array.from(
                                          new Map(
                                            [
                                              ...nodes
                                                .filter(
                                                  (node) =>
                                                    node.type === 'event' &&
                                                    node.id !== scene.id &&
                                                    node.outlineSceneId !== scene.id &&
                                                    node.name.trim()
                                                )
                                                .map((node) => node.name.trim()),
                                              ...(chOutline.scenes || [])
                                                .filter((plannedScene) => plannedScene.id !== scene.id)
                                                .map(
                                                  (plannedScene) =>
                                                    plannedScene.title.trim() ||
                                                    plannedScene.eventAndPurpose.trim()
                                                )
                                                .filter(Boolean),
                                            ].map((name) => [name.toLowerCase(), name] as const)
                                          ).values()
                                        ).map((name) => (
                                          <option key={name} value={name} />
                                        ))}
                                      </datalist>
                                    </div>

                                    <div className="outline-field outline-field-full">
                                      <label className="outline-label">Vai trò nhân vật trong sự kiện</label>
                                      {(() => {
                                        const selectedCharacters = Array.isArray(scene.characters)
                                          ? scene.characters
                                          : [];
                                        const roles = normalizeSceneCharacterRoles(
                                          scene.characterRoles,
                                          selectedCharacters
                                        );
                                        return selectedCharacters.length > 0 ? (
                                          <div className="outline-grid">
                                            {selectedCharacters.map((character) => (
                                              <div className="outline-field" key={character}>
                                                <label className="outline-label">{character}</label>
                                                <input
                                                  className="text-input"
                                                  disabled={chapterLocked}
                                                  value={roles[character] || ''}
                                                  onChange={(e) =>
                                                    handleUpdateScene(ch.id, chOutline, scene.id, {
                                                      characterRoles: JSON.stringify({
                                                        ...roles,
                                                        [character]: e.target.value,
                                                      }),
                                                    })
                                                  }
                                                  onBlur={(e) =>
                                                    handleUpdateScene(ch.id, chOutline, scene.id, {
                                                      characterRoles: serializeSceneCharacterRoles(
                                                        JSON.stringify({
                                                          ...roles,
                                                          [character]: e.currentTarget.value,
                                                        }),
                                                        selectedCharacters
                                                      ),
                                                    })
                                                  }
                                                  placeholder={`Vai trò của ${character} trong sự kiện`}
                                                />
                                              </div>
                                            ))}
                                          </div>
                                        ) : (
                                          <div className="outline-hint">
                                            Chọn nhân vật tham gia cảnh để nhập vai trò cho từng người.
                                          </div>
                                        );
                                      })()}
                                    </div>

                                    <div className="outline-field">
                                      <label className="outline-label">Vật phẩm liên quan</label>
                                      <SceneEntityPicker
                                        selectedNames={scene.itemsInvolved || []}
                                        availableNames={availableItemNames}
                                        placeholder="+ Chọn vật phẩm..."
                                        disabled={chapterLocked}
                                        onChange={(itemsInvolved) =>
                                          handleUpdateScene(ch.id, chOutline, scene.id, {
                                            itemsInvolved,
                                          })
                                        }
                                      />
                                    </div>

                                    <div className="outline-field">
                                      <label className="outline-label">Tổ chức / Phe phái liên quan</label>
                                      <SceneEntityPicker
                                        selectedNames={scene.factionsInvolved || []}
                                        availableNames={availableFactionNames}
                                        placeholder="+ Chọn tổ chức / phe phái..."
                                        disabled={chapterLocked}
                                        onChange={(factionsInvolved) =>
                                          handleUpdateScene(ch.id, chOutline, scene.id, {
                                            factionsInvolved,
                                          })
                                        }
                                      />
                                    </div>
                                  </div>
                                </details>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* 3.3 Kết quả tổng của Chương (Chapter Summary) */}
                      <div className="outline-field outline-field-full">
                        <label className="outline-label">
                          3.3 Kết quả tổng cuối chương (Chapter Summary)
                        </label>
                        <AutoGrowTextarea
                          className="outline-textarea"
                          rows={2}
                          readOnly={chapterLocked}
                          disabled={chapterLocked}
                          value={chOutline.chapterSummary}
                          onChange={(e) => {
                            summaryEditRevRef.current[ch.id] =
                              (summaryEditRevRef.current[ch.id] || 0) + 1;
                            onUpdateChapterOutline(ch.id, { chapterSummary: e.target.value });
                          }}
                          placeholder="Tóm tắt những thay đổi thực sự quan trọng cần mang sang chương tiếp theo (lọc bỏ chi tiết vụn vặt)..."
                        />
                      </div>
                    </div>
                  </>
                )}

                {scenes.length > 0 && (
                  <div
                    style={{
                      marginTop: 12,
                      paddingTop: 10,
                      borderTop: '1px dashed var(--border-subtle)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    {scenes.length > 0 && (
                      <button
                        type="button"
                        className="primary-btn"
                        disabled={
                          locked ||
                          Boolean(generatingChapterId) ||
                          Boolean(syncingChapterId) ||
                          !user ||
                          Boolean(project?.isLocalOnly) ||
                          chapterEventsAlreadySaved
                        }
                        title={
                          chapterEventsAlreadySaved
                            ? 'Các sự kiện của phiên bản cảnh này đã được lưu'
                            : !user || project?.isLocalOnly
                              ? 'Đăng nhập và mở dự án đã đồng bộ để lưu event node'
                              : 'Mỗi cảnh sẽ được lưu thành một event node gắn với chương này'
                        }
                        onClick={() => void handleSyncChapterEvents(ch, chOutline)}
                      >
                        {syncingChapterId === ch.id ? (
                          <>
                            <Loader2 size={14} className="spin" /> Đang lưu sự kiện...
                          </>
                        ) : chapterEventsAlreadySaved ? (
                          <>
                            <Database size={14} /> Đã lưu {scenes.length} sự kiện vào thế giới
                          </>
                        ) : (
                          <>
                            <Database size={14} /> Lưu {scenes.length} sự kiện vào thế giới
                          </>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {chapters.length === 0 && (
            <div className="card" style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
              <FileEdit size={24} style={{ marginBottom: 8, opacity: 0.6 }} />
              <div style={{ marginBottom: 12 }}>
                Chưa có chương nào. Bấm nút bên dưới để tạo khung Chương 1.
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 12 }}>
            <button
              type="button"
              className="primary-btn"
              disabled={locked}
              onClick={() => void onCreateChapter()}
            >
              <Plus size={14} />{' '}
              {chapters.length > 0
                ? `Thêm khung Chương ${chapters[chapters.length - 1].chapterNumber + 1}`
                : 'Thêm khung Chương 1'}
            </button>
          </div>
        </div>

        {/* ============================================================ */}
        {/* SECTION 4: TÀI LIỆU THAM KHẢO (REFERENCES)                   */}
        {/* ============================================================ */}
        <section className="outline-section-card" style={{ marginTop: 4 }}>
          <button
            type="button"
            className="outline-section-header"
            onClick={() => setShowSection4((v) => !v)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <BookMarked size={16} color="var(--accent)" />
              <span style={{ fontSize: 14.5, fontWeight: 700 }}>
                4. Tài liệu tham khảo (References)
              </span>
              {referenceItems.length > 0 && (
                <span className="outline-chapter-badge">{referenceItems.length} nguồn</span>
              )}
            </div>
            {showSection4 ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>

          {showSection4 && (
            <div>
              <div className="outline-ref-toolbar">
                <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  Lưu từng tài liệu tham khảo kèm <strong>nguồn lấy ref</strong>,{' '}
                  <strong>đường dẫn (link)</strong> và ghi chú để tra cứu nhanh khi viết.
                </span>
                <div className="outline-ref-actions">
                  <button
                    type="button"
                    className="icon-btn bordered"
                    disabled={locked}
                    onClick={() => handleAddReferenceItem('real_world')}
                  >
                    <Plus size={13} /> Thêm Ref ngoài đời
                  </button>
                  <button
                    type="button"
                    className="icon-btn bordered"
                    disabled={locked}
                    onClick={() => handleAddReferenceItem('inspiration')}
                  >
                    <Plus size={13} /> Thêm Ref tác phẩm khác
                  </button>
                </div>
              </div>

              <div className="outline-ref-list">
                {referenceItems.length === 0 ? (
                  <div className="scene-empty-box">
                    Chưa có tài liệu tham khảo nào. Bấm nút thêm ở trên để lưu nguồn lấy ref, đường dẫn (link) và ghi chú.
                  </div>
                ) : (
                  referenceItems.map((item) => {
                    const safeUrl = normalizeSafeHttpUrl(item.url);
                    const hasInvalidUrl = Boolean(item.url.trim()) && !safeUrl;
                    return (
                      <div key={item.id} className="outline-ref-card">
                        <div className="outline-ref-card-head">
                          <select
                            className="outline-ref-cat-select"
                            disabled={locked}
                            value={item.category}
                            onChange={(e) =>
                              handleUpdateReferenceItem(item.id, {
                                category: e.target.value as OutlineReferenceCategory,
                              })
                            }
                          >
                            <option value="real_world">Sự kiện / Kiến thức ngoài đời</option>
                            <option value="inspiration">Ref từ tác phẩm khác</option>
                          </select>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="outline-ref-open-link"
                                title={safeUrl}
                              >
                                <ExternalLink size={13} /> Mở link
                              </a>
                            )}
                            <button
                              type="button"
                              className="icon-btn"
                              disabled={locked}
                              onClick={() => handleRemoveReferenceItem(item.id)}
                              title="Xóa tài liệu tham khảo"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        <div className="outline-ref-meta-grid">
                          <div className="outline-field">
                            <label className="outline-label">Nguồn lấy ref</label>
                            <input
                              type="text"
                              className="text-input"
                              readOnly={locked}
                              value={item.source}
                              onChange={(e) =>
                                handleUpdateReferenceItem(item.id, { source: e.target.value })
                              }
                              placeholder="VD: Wikipedia, Sách Đại Việt sử ký, Phim Dune, YouTube..."
                            />
                          </div>

                          <div className="outline-field">
                            <label className="outline-label">Đường dẫn / Link</label>
                            <input
                              type="url"
                              className="text-input"
                              readOnly={locked}
                              value={item.url}
                              onChange={(e) =>
                                handleUpdateReferenceItem(item.id, { url: e.target.value })
                              }
                              placeholder="https://..."
                            />
                            {hasInvalidUrl && (
                              <span className="outline-ref-url-hint">
                                Link chưa hợp lệ (chỉ mở được đường dẫn http:// hoặc https://)
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="outline-field">
                          <label className="outline-label">Nội dung / Ghi chú tham khảo</label>
                          <AutoGrowTextarea
                            className="outline-textarea"
                            rows={2}
                            readOnly={locked}
                            value={item.note}
                            onChange={(e) =>
                              handleUpdateReferenceItem(item.id, { note: e.target.value })
                            }
                            placeholder="Ghi rõ chi tiết kiến thức, hình ảnh, không khí hoặc yếu tố bạn tham khảo từ nguồn này..."
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <details
                className="outline-ref-legacy-box"
                open={Boolean(outline.realWorldRefs.trim() || outline.inspirationRefs.trim())}
              >
                <summary
                  style={{
                    cursor: 'pointer',
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                  }}
                >
                  Ghi chú tham khảo tổng quát (AI / Nhanh)
                </summary>
                <div className="outline-grid">
                  <div className="outline-field">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <label className="outline-label">Sự kiện / Kiến thức ngoài đời</label>
                      {outline.realWorldRefs.trim() && !locked && (
                        <button
                          type="button"
                          className="icon-btn bordered"
                          style={{ height: 24, fontSize: 11.5, padding: '0 8px' }}
                          onClick={() => handleConvertLegacyRefToItem('real_world')}
                        >
                          Chuyển thành thẻ Ref
                        </button>
                      )}
                    </div>
                    <AutoGrowTextarea
                      className="outline-textarea"
                      rows={3}
                      readOnly={locked}
                      value={outline.realWorldRefs}
                      onChange={(e) => onUpdateProjectOutline({ realWorldRefs: e.target.value })}
                      placeholder="Ghi chú nguồn lịch sử, khoa học, văn hóa được mượn và mức độ áp dụng (bám sát thực tế 100% hay chỉ lấy cảm hứng)..."
                    />
                  </div>

                  <div className="outline-field">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <label className="outline-label">Ref từ tác phẩm khác</label>
                      {outline.inspirationRefs.trim() && !locked && (
                        <button
                          type="button"
                          className="icon-btn bordered"
                          style={{ height: 24, fontSize: 11.5, padding: '0 8px' }}
                          onClick={() => handleConvertLegacyRefToItem('inspiration')}
                        >
                          Chuyển thành thẻ Ref
                        </button>
                      )}
                    </div>
                    <AutoGrowTextarea
                      className="outline-textarea"
                      rows={3}
                      readOnly={locked}
                      value={outline.inspirationRefs}
                      onChange={(e) => onUpdateProjectOutline({ inspirationRefs: e.target.value })}
                      placeholder="Ghi rõ bạn mượn yếu tố nào (cấu trúc, không khí, mô-típ nhân vật, góc quay/cách miêu tả) để giữ đúng 'vibe' mà không trùng lặp ý tưởng..."
                    />
                  </div>
                </div>
              </details>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
