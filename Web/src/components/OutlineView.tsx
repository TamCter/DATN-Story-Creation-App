import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Compass,
  FileEdit,
  Layers,
  Link2,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { webApi } from '../services/api';
import { EMPTY_CHAPTER_OUTLINE } from '../services/storage';
import type {
  AuthUser,
  ChapterAxisType,
  ChapterOutline,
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

interface SuggestedCharacter {
  name: string;
  role: string;
  gender?: string;
  personality?: string;
  status?: string;
  desc?: string;
}

interface SuggestedFaction {
  name: string;
  subType?: string;
  alignment?: string;
  status?: string;
  leader?: string;
  motto?: string;
  desc?: string;
}

interface SuggestedCastLink {
  sourceName: string;
  targetName: string;
  label: string;
  tone?: string;
  type?: 'solid' | 'dashed';
}

interface GeneratedCastProposal {
  projectId: string;
  characters: SuggestedCharacter[];
  factions: SuggestedFaction[];
  links: SuggestedCastLink[];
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
  onRefreshGraph: () => Promise<void>;
  onOpenChapterDraft: (chapterId: string) => void;
  onOpenChapterManuscript: (chapterId: string) => void;
  onOpenAuth: () => void;
  onNotify: (msg: string) => void;
  outlineSaveError?: boolean;
  onRetrySaveOutline?: () => void;
  locked?: boolean;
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

function getChapterScenes(chOutline: ChapterOutline): OutlineScene[] {
  if (Array.isArray(chOutline.scenes) && chOutline.scenes.length > 0) {
    return chOutline.scenes;
  }
  const legacy = (chOutline.roughEvents || '').trim();
  if (!legacy) return [];
  const lines = legacy
    .split(/\n+/)
    .map((l) => l.replace(/^[-•*\d.)\s]+/, '').trim())
    .filter(Boolean);
  return lines.map((line, idx) => ({
    id: `legacy-${idx}`,
    title: `Cảnh ${idx + 1}`,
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
  onRefreshGraph,
  onOpenChapterDraft,
  onOpenChapterManuscript,
  onOpenAuth,
  onNotify,
  outlineSaveError = false,
  onRetrySaveOutline,
  locked = false,
}) => {
  // Collapsible section toggles
  const [showSection1, setShowSection1] = useState(true);
  const [showSection2, setShowSection2] = useState(true);
  const [showSection4, setShowSection4] = useState(false);
  const [collapsedChapters, setCollapsedChapters] = useState<Record<string, boolean>>({});

  // AI prompts & loading states
  const [storyAiPrompt, setStoryAiPrompt] = useState('');
  const [generatingStoryOutline, setGeneratingStoryOutline] = useState(false);

  const [castAiPrompt, setCastAiPrompt] = useState('');
  const [generatingCast, setGeneratingCast] = useState(false);
  const [castProposal, setCastProposal] = useState<GeneratedCastProposal | null>(null);
  const [selectedCharIndices, setSelectedCharIndices] = useState<Record<number, boolean>>({});
  const [selectedFactionIndices, setSelectedFactionIndices] = useState<Record<number, boolean>>({});
  const [selectedLinkIndices, setSelectedLinkIndices] = useState<Record<number, boolean>>({});
  const [savingCast, setSavingCast] = useState(false);

  const [chapterAiPrompts, setChapterAiPrompts] = useState<Record<string, string>>({});
  const [generatingChapterId, setGeneratingChapterId] = useState<string | null>(null);

  const activeProjectIdRef = useRef<string | null>(project?.id ?? null);
  activeProjectIdRef.current = project?.id ?? null;
  const chaptersRef = useRef<StoryChapter[]>(chapters);
  chaptersRef.current = chapters;

  // Clear cast proposal when switching projects
  useEffect(() => {
    setCastProposal(null);
  }, [project?.id]);

  if (!project) {
    return (
      <div className="editor-scroll-area">
        <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-muted)' }}>
          Chưa có dự án nào được chọn để lập dàn ý.
        </div>
      </div>
    );
  }

  const toggleChapterCard = (chapterId: string) => {
    setCollapsedChapters((prev) => ({ ...prev, [chapterId]: !prev[chapterId] }));
  };

  const updateChapterScenes = (chapterId: string, nextScenes: OutlineScene[]) => {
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
      settingAndCast: '',
      eventAndPurpose: '',
      microResult: '',
      transition: '',
      summary: '',
    };
    updateChapterScenes(chapterId, [...current, newScene]);
  };

  const handleUpdateScene = (
    chapterId: string,
    chOutline: ChapterOutline,
    sceneId: string,
    patch: Partial<Pick<OutlineScene, 'title' | 'settingAndCast' | 'eventAndPurpose' | 'microResult' | 'transition'>>
  ) => {
    const current = getChapterScenes(chOutline);
    const next = current.map((sc) =>
      sc.id === sceneId
        ? {
            ...sc,
            ...patch,
            ...(patch.eventAndPurpose !== undefined ? { summary: patch.eventAndPurpose } : {}),
          }
        : sc
    );
    updateChapterScenes(chapterId, next);
  };

  const handleDeleteScene = (chapterId: string, chOutline: ChapterOutline, sceneId: string) => {
    const current = getChapterScenes(chOutline);
    updateChapterScenes(
      chapterId,
      current.filter((sc) => sc.id !== sceneId)
    );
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

  const buildMasterOutlineText = () => {
    const lines: string[] = [];
    if (outline.premise.trim()) lines.push(`- Ý tưởng & Tiền đề (Premise): ${outline.premise.trim()}`);
    if (outline.worldSetting.trim())
      lines.push(`- Bối cảnh & Phương hướng (Setting & Tone): ${outline.worldSetting.trim()}`);
    if (outline.writingStyle.trim())
      lines.push(`- Giọng văn & Ngôi kể (Voice & POV): ${outline.writingStyle.trim()}`);
    if (outline.storyLogic.trim())
      lines.push(`- Luật lệ thế giới & Thuật ngữ: ${outline.storyLogic.trim()}`);
    if (outline.characterProfiles.trim())
      lines.push(`- Hồ sơ nhân vật & Vai trò: ${outline.characterProfiles.trim()}`);
    if (outline.characterGoals.trim())
      lines.push(`- Mục tiêu động nhân vật: ${outline.characterGoals.trim()}`);
    if (outline.relationshipsAndFactions.trim())
      lines.push(`- Sơ đồ mối quan hệ & Phe phái: ${outline.relationshipsAndFactions.trim()}`);
    if (outline.realWorldRefs.trim())
      lines.push(`- Tham khảo ngoài đời: ${outline.realWorldRefs.trim()}`);
    if (outline.inspirationRefs.trim())
      lines.push(`- Ref tác phẩm khác: ${outline.inspirationRefs.trim()}`);
    return lines.join('\n');
  };

  // AI 1: Generate/refine Story Core + Characters + References (Sections 1, 2, 4)
  const handleGenerateStoryOutline = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (generatingStoryOutline || locked) return;
    const originProjectId = project.id;
    const existingText = buildMasterOutlineText();
    const prompt =
      `Dự án truyện: "${project.title}"${project.genre ? ` (Thể loại: ${project.genre})` : ''}.\n` +
      `${storyAiPrompt.trim() ? `Ý tưởng / yêu cầu của tác giả: ${storyAiPrompt.trim()}\n` : ''}` +
      `${existingText ? `\n[DÀN Ý HIỆN CÓ — hãy giữ ý tốt và phát triển hoàn thiện hơn]\n${existingText}\n` : ''}` +
      `\nHãy xây dựng trọn bộ 9 mục dàn ý chính (Khung cốt lõi, Hệ thống nhân vật & Mối quan hệ, Tài liệu tham khảo) theo đúng cấu trúc JSON quy định.`;

    if (prompt.length > MAX_OUTLINE_PROMPT_CHARS) {
      onNotify(
        `Nội dung gửi AI (${prompt.length.toLocaleString('vi-VN')} ký tự) vượt giới hạn ${MAX_OUTLINE_PROMPT_CHARS.toLocaleString('vi-VN')} ký tự. Hãy rút gọn bớt trước khi gửi.`
      );
      return;
    }

    setGeneratingStoryOutline(true);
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
      if (!parsed) {
        onNotify('AI trả về định dạng chưa hợp lệ. Hãy thử bấm lại.');
        return;
      }

      const str = (key: string, fallback: string) =>
        typeof parsed[key] === 'string' && (parsed[key] as string).trim()
          ? (parsed[key] as string).trim()
          : fallback;

      const nextPremise = str('premise', outline.premise);
      const nextCharProfiles = str('characterProfiles', outline.characterProfiles);
      onUpdateProjectOutline({
        premise: nextPremise,
        storyFramework: nextPremise,
        worldSetting: str('worldSetting', outline.worldSetting),
        writingStyle: str('writingStyle', outline.writingStyle),
        storyLogic: str('storyLogic', outline.storyLogic),
        characterProfiles: nextCharProfiles,
        characterOverview: nextCharProfiles,
        characterGoals: str('characterGoals', outline.characterGoals),
        relationshipsAndFactions: str('relationshipsAndFactions', outline.relationshipsAndFactions),
        realWorldRefs: str('realWorldRefs', outline.realWorldRefs),
        inspirationRefs: str('inspirationRefs', outline.inspirationRefs),
      });
      setStoryAiPrompt('');
      setShowSection1(true);
      setShowSection2(true);
      onNotify('AI đã lập xong Khung cốt lõi & Hệ thống nhân vật.');
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể gọi AI lập khung truyện lúc này.');
    } finally {
      setGeneratingStoryOutline(false);
    }
  };

  // AI 2: Generate structured Characters, Factions & Relationships to save into World Graph
  const handleGenerateWorldCast = async () => {
    if (!user || project.isLocalOnly) {
      onOpenAuth();
      return;
    }
    if (generatingCast || locked) return;

    const originProjectId = project.id;
    const masterText = buildMasterOutlineText();
    if (!masterText && !castAiPrompt.trim()) {
      onNotify('Hãy điền sơ bộ Khung cốt lõi hoặc nhập vài dòng mô tả để AI tạo nhân vật & phe phái.');
      return;
    }

    const prompt =
      `Dự án truyện: "${project.title}"${project.genre ? ` (Thể loại: ${project.genre})` : ''}.\n` +
      `${masterText ? `\n[DÀN Ý CHÍNH CỦA TRUYỆN]\n${masterText}\n` : ''}` +
      `${castAiPrompt.trim() ? `\nYêu cầu bổ sung của tác giả: ${castAiPrompt.trim()}\n` : ''}` +
      `\nHãy khởi tạo danh sách Nhân vật cốt lõi, Phe phái/Tổ chức và Mối quan hệ giữa họ để lưu vào đồ thị thế giới truyện (không trùng với thực thể đã có).`;

    if (prompt.length > MAX_OUTLINE_PROMPT_CHARS) {
      onNotify(
        `Nội dung gửi AI (${prompt.length.toLocaleString('vi-VN')} ký tự) vượt giới hạn ${MAX_OUTLINE_PROMPT_CHARS.toLocaleString('vi-VN')} ký tự.`
      );
      return;
    }

    setGeneratingCast(true);
    try {
      const res = await webApi.chatWithAI({
        mode: 'web_outline_cast',
        messages: [{ role: 'user', content: prompt }],
        projectContext: {
          projectId: project.id,
          projectTitle: project.title,
          nodes: nodes.slice(0, 60),
        },
      });
      if (activeProjectIdRef.current !== originProjectId) return;

      const parsed = parseJsonObjectFromAI(res.data?.message || '');
      if (!parsed) {
        onNotify('AI trả về định dạng chưa hợp lệ. Vui lòng thử lại.');
        return;
      }

      const existingNames = new Set(nodes.map((n) => n.name.trim().toLowerCase()));
      const rawChars = Array.isArray(parsed.characters) ? parsed.characters : [];
      const characters: SuggestedCharacter[] = rawChars
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          name: typeof c.name === 'string' ? c.name.trim() : '',
          role: typeof c.role === 'string' && c.role.trim() ? c.role.trim() : 'NHÂN VẬT PHỤ',
          gender: typeof c.gender === 'string' ? c.gender.trim() : '',
          personality: typeof c.personality === 'string' ? c.personality.trim() : '',
          status: typeof c.status === 'string' && c.status.trim() ? c.status.trim() : 'Còn sống',
          desc: typeof c.desc === 'string' ? c.desc.trim() : '',
        }))
        .filter((c) => c.name && !existingNames.has(c.name.toLowerCase()));

      const rawFactions = Array.isArray(parsed.factions) ? parsed.factions : [];
      const factions: SuggestedFaction[] = rawFactions
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          name: typeof f.name === 'string' ? f.name.trim() : '',
          subType: typeof f.subType === 'string' ? f.subType.trim() : 'Trung lập',
          alignment: typeof f.alignment === 'string' ? f.alignment.trim() : 'TRUNG LẬP',
          status: typeof f.status === 'string' && f.status.trim() ? f.status.trim() : 'Đang hoạt động',
          leader: typeof f.leader === 'string' ? f.leader.trim() : '',
          motto: typeof f.motto === 'string' ? f.motto.trim() : '',
          desc: typeof f.desc === 'string' ? f.desc.trim() : '',
        }))
        .filter((f) => f.name && !existingNames.has(f.name.toLowerCase()));

      const rawLinks = Array.isArray(parsed.links) ? parsed.links : [];
      const linksList: SuggestedCastLink[] = rawLinks
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
        .map((l) => ({
          sourceName: typeof l.sourceName === 'string' ? l.sourceName.trim() : '',
          targetName: typeof l.targetName === 'string' ? l.targetName.trim() : '',
          label: typeof l.label === 'string' && l.label.trim() ? l.label.trim() : 'Liên quan',
          tone: typeof l.tone === 'string' && l.tone.trim() ? l.tone.trim() : 'loyalty',
          type: l.type === 'dashed' ? ('dashed' as const) : ('solid' as const),
        }))
        .filter((l) => l.sourceName && l.targetName && l.sourceName !== l.targetName);

      if (characters.length === 0 && factions.length === 0 && linksList.length === 0) {
        onNotify('AI chưa đề xuất được thực thể mới nào (có thể các nhân vật đã tồn tại trong Thế giới).');
        return;
      }

      setCastProposal({ projectId: originProjectId, characters, factions, links: linksList });
      setSelectedCharIndices(Object.fromEntries(characters.map((_, i) => [i, true])));
      setSelectedFactionIndices(Object.fromEntries(factions.map((_, i) => [i, true])));
      setSelectedLinkIndices(Object.fromEntries(linksList.map((_, i) => [i, true])));
      onNotify(
        `AI đề xuất ${characters.length} nhân vật, ${factions.length} phe phái và ${linksList.length} mối quan hệ. Hãy duyệt và bấm Lưu vào Thế giới.`
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể gọi AI tạo nhân vật & phe phái.');
    } finally {
      setGeneratingCast(false);
    }
  };

  // Save selected proposed Characters, Factions & Links into Neo4j World Graph
  const handleSaveProposedCast = async () => {
    if (!user || !project || project.isLocalOnly || !castProposal || savingCast) return;
    if (castProposal.projectId !== project.id) {
      setCastProposal(null);
      return;
    }

    const originProjectId = project.id;
    const chosenChars = castProposal.characters.filter((_, i) => selectedCharIndices[i]);
    const chosenFactions = castProposal.factions.filter((_, i) => selectedFactionIndices[i]);
    const chosenLinks = castProposal.links.filter((_, i) => selectedLinkIndices[i]);

    if (chosenChars.length === 0 && chosenFactions.length === 0 && chosenLinks.length === 0) {
      onNotify('Hãy tick chọn ít nhất một mục để lưu.');
      return;
    }

    setSavingCast(true);
    try {
      const nameToId = new Map<string, string>();
      nodes.forEach((n) => nameToId.set(n.name.trim().toLowerCase(), n.id));

      let createdChars = 0;
      for (const ch of chosenChars) {
        const res = await webApi.createNode(originProjectId, {
          type: 'character',
          name: ch.name,
          role: ch.role,
          gender: ch.gender || '',
          personality: ch.personality || '',
          status: ch.status || 'Còn sống',
          desc: ch.desc || '',
        });
        if (res.data?.id) {
          nameToId.set(ch.name.trim().toLowerCase(), res.data.id);
          createdChars += 1;
        }
      }

      let createdFactions = 0;
      for (const fac of chosenFactions) {
        const res = await webApi.createNode(originProjectId, {
          type: 'faction',
          name: fac.name,
          subType: fac.subType || 'Trung lập',
          alignment: fac.alignment || 'TRUNG LẬP',
          status: fac.status || 'Đang hoạt động',
          leader: fac.leader || '',
          motto: fac.motto || '',
          desc: fac.desc || '',
        });
        if (res.data?.id) {
          nameToId.set(fac.name.trim().toLowerCase(), res.data.id);
          createdFactions += 1;
        }
      }

      let createdLinks = 0;
      for (const lk of chosenLinks) {
        const srcId = nameToId.get(lk.sourceName.trim().toLowerCase());
        const tgtId = nameToId.get(lk.targetName.trim().toLowerCase());
        if (!srcId || !tgtId || srcId === tgtId) continue;
        try {
          await webApi.createLink({
            source: srcId,
            target: tgtId,
            label: lk.label,
            tone: lk.tone || 'loyalty',
            type: lk.type || 'solid',
            category: 'RELATED',
          });
          createdLinks += 1;
        } catch {
          // skip duplicate or failed individual link
        }
      }

      if (activeProjectIdRef.current === originProjectId) {
        // Also enrich Section 2 text fields if currently empty so the outline stays synchronized
        const outlinePatch: Partial<Omit<ProjectOutline, 'chapters'>> = {};
        if (!outline.characterProfiles.trim() && chosenChars.length > 0) {
          outlinePatch.characterProfiles = chosenChars
            .map(
              (c) =>
                `- ${c.name} (${c.role}): ${[c.personality, c.desc].filter(Boolean).join(' — ')}`
            )
            .join('\n');
          outlinePatch.characterOverview = outlinePatch.characterProfiles;
        }
        if (!outline.relationshipsAndFactions.trim() && (chosenFactions.length > 0 || chosenLinks.length > 0)) {
          const lines: string[] = [];
          chosenFactions.forEach((f) =>
            lines.push(`- Phe phái ${f.name} (${f.alignment || 'Trung lập'}): ${f.desc || f.motto || ''}`)
          );
          chosenLinks.forEach((l) =>
            lines.push(`- ${l.sourceName} —[${l.label}]→ ${l.targetName}`)
          );
          outlinePatch.relationshipsAndFactions = lines.join('\n');
        }
        if (Object.keys(outlinePatch).length > 0) {
          onUpdateProjectOutline(outlinePatch);
        }

        setCastProposal(null);
        setCastAiPrompt('');
        await onRefreshGraph();
      }

      onNotify(
        `Đã lưu vào Thế giới: ${createdChars} nhân vật, ${createdFactions} phe phái, ${createdLinks} mối quan hệ.`
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu danh sách vào Thế giới.');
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

    const originProjectId = project.id;
    const capturedTitle = ch.title;
    const userNote = (chapterAiPrompts[ch.id] || '').trim();
    const masterText = buildMasterOutlineText();

    // Include concise Chapter Summaries of previous chapters so context stays sharp & unbloated
    const prevSummaries = chapters
      .filter((c) => c.chapterNumber < ch.chapterNumber)
      .map((c) => {
        const co = outline.chapters[c.id];
        const sum = co?.chapterSummary?.trim() || c.desc?.trim();
        return sum ? `- Chương ${c.chapterNumber} (${c.title}): ${sum}` : null;
      })
      .filter(Boolean)
      .join('\n');

    const prompt =
      `Dự án: "${project.title}"\n` +
      `Đang lập dàn ý cho: Chương ${ch.chapterNumber} — "${ch.title || `Chương ${ch.chapterNumber}`}"\n` +
      `${masterText ? `\n[DÀN Ý CHÍNH CỦA TRUYỆN]\n${masterText}\n` : ''}` +
      `${prevSummaries ? `\n[KẾT QUẢ TỔNG CÁC CHƯƠNG TRƯỚC]\n${prevSummaries}\n` : ''}` +
      `${userNote ? `\nYêu cầu cụ thể của tác giả cho chương này: ${userNote}\n` : ''}` +
      `\nHãy đặt Trục liên kết cho chương, chia thành 3-5 Cảnh theo công thức Input → Output (Bối cảnh & Nhân vật, Sự kiện & Mục đích, Kết quả nhỏ, Chuyển cảnh) và viết Kết quả tổng cuối chương theo đúng định dạng JSON.`;

    if (prompt.length > MAX_OUTLINE_PROMPT_CHARS) {
      onNotify(
        `Nội dung gửi AI (${prompt.length.toLocaleString('vi-VN')} ký tự) vượt giới hạn ${MAX_OUTLINE_PROMPT_CHARS.toLocaleString('vi-VN')} ký tự.`
      );
      return;
    }

    setGeneratingChapterId(ch.id);
    try {
      const res = await webApi.chatWithAI({
        mode: 'web_outline_chapter',
        messages: [{ role: 'user', content: prompt }],
        projectContext: {
          projectId: project.isLocalOnly ? undefined : project.id,
          projectTitle: project.title,
          chapterNumber: ch.chapterNumber,
          chapterTitle: ch.title,
          nodes: nodes.slice(0, 60),
        },
      });
      if (activeProjectIdRef.current !== originProjectId) return;

      const parsed = parseJsonObjectFromAI(res.data?.message || '');
      if (!parsed) {
        onNotify('AI trả về định dạng chưa hợp lệ. Hãy thử bấm lại.');
        return;
      }

      const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
      const mappedScenes: OutlineScene[] = rawScenes
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s, idx) => {
          const eventAndPurpose =
            typeof s.eventAndPurpose === 'string'
              ? s.eventAndPurpose.trim()
              : typeof s.summary === 'string'
                ? s.summary.trim()
                : '';
          return {
            id: `sc-${Date.now()}-${idx}`,
            title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : `Cảnh ${idx + 1}`,
            settingAndCast: typeof s.settingAndCast === 'string' ? s.settingAndCast.trim() : '',
            eventAndPurpose,
            microResult: typeof s.microResult === 'string' ? s.microResult.trim() : '',
            transition: typeof s.transition === 'string' ? s.transition.trim() : '',
            summary: eventAndPurpose,
          };
        })
        .filter((s) => Boolean(s.eventAndPurpose || s.settingAndCast || s.microResult));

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
      if (typeof parsed.chapterSummary === 'string' && parsed.chapterSummary.trim()) {
        patch.chapterSummary = parsed.chapterSummary.trim();
      }
      if (mappedScenes.length > 0) {
        patch.scenes = mappedScenes;
        patch.roughEvents = scenesToRoughEventsText(mappedScenes);
      }

      if (Object.keys(patch).length === 0) {
        onNotify('AI chưa trả về nội dung dàn ý chương hợp lệ. Dàn ý hiện tại vẫn được giữ nguyên.');
        return;
      }

      onUpdateChapterOutline(ch.id, patch);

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
      setCollapsedChapters((prev) => ({ ...prev, [ch.id]: false }));
      onNotify(
        mappedScenes.length > 0
          ? `AI đã lập trục liên kết & ${mappedScenes.length} cảnh cho Chương ${ch.chapterNumber}.`
          : `AI đã cập nhật dàn ý Chương ${ch.chapterNumber}.`
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể gọi AI lập dàn ý chương lúc này.');
    } finally {
      setGeneratingChapterId(null);
    }
  };

  return (
    <div className="editor-scroll-area">
      <div className="outline-container">
        {outlineSaveError && (
          <div className="auth-error" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span>
              Không thể lưu dàn ý vào bộ nhớ trình duyệt (bộ nhớ đầy hoặc bị chặn). Các chỉnh sửa vẫn được giữ tạm.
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
                  disabled={generatingStoryOutline || locked}
                  onChange={(e) => setStoryAiPrompt(e.target.value)}
                  placeholder="Nhập ý tưởng cốt lõi để AI lập trọn bộ Khung cốt lõi, Nhân vật & Tham khảo..."
                />
                <button
                  type="button"
                  className="primary-btn"
                  disabled={generatingStoryOutline || locked}
                  onClick={() => void handleGenerateStoryOutline()}
                >
                  {generatingStoryOutline ? (
                    <>
                      <Loader2 size={14} className="spin" /> Đang lập dàn ý...
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> AI lập dàn ý chính
                    </>
                  )}
                </button>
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
        {/* SECTION 2: HỆ THỐNG NHÂN VẬT & MỐI QUAN HỆ                   */}
        {/* ============================================================ */}
        <section className="outline-section-card">
          <button
            type="button"
            className="outline-section-header"
            onClick={() => setShowSection2((v) => !v)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={16} color="var(--accent)" />
              <span style={{ fontSize: 14.5, fontWeight: 700 }}>
                2. Hệ thống nhân vật & Mối quan hệ
              </span>
              <span className="brand-badge">{nodes.length} thực thể trong Thế giới</span>
            </div>
            {showSection2 ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>

          {showSection2 && (
            <>
              <div className="ai-outline-bar">
                <input
                  className="text-input"
                  style={{ flex: 1, minWidth: 220 }}
                  value={castAiPrompt}
                  disabled={generatingCast || savingCast || locked}
                  onChange={(e) => setCastAiPrompt(e.target.value)}
                  placeholder="Gợi ý thêm (tùy chọn) — VD: Tạo 4 nhân vật chính/phản diện, 2 phe phái đối lập và các quan hệ ràng buộc..."
                />
                <button
                  type="button"
                  className="primary-btn"
                  disabled={generatingCast || savingCast || locked}
                  onClick={() => void handleGenerateWorldCast()}
                  title="AI đề xuất Nhân vật, Phe phái và Mối quan hệ để lưu trực tiếp vào đồ thị Thế giới"
                >
                  {generatingCast ? (
                    <>
                      <Loader2 size={14} className="spin" /> Đang tạo tuyến nhân vật...
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> AI tạo Nhân vật, Phe phái & Quan hệ
                    </>
                  )}
                </button>
              </div>

              {/* AI Cast Proposal Review Box */}
              {castProposal && (
                <div className="card" style={{ marginTop: 12, borderColor: 'var(--border-gold)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: 13.5, color: 'var(--accent)' }}>
                      Đề xuất từ AI — Tick chọn mục muốn lưu vào Thế giới (Đồ thị)
                    </strong>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ height: 24, padding: '0 4px' }}
                      onClick={() => setCastProposal(null)}
                    >
                      <X size={14} />
                    </button>
                  </div>

                  {castProposal.characters.length > 0 && (
                    <div>
                      <div className="outline-label" style={{ marginBottom: 6 }}>
                        Nhân vật ({castProposal.characters.length})
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {castProposal.characters.map((ch, idx) => (
                          <label
                            key={`char-${idx}`}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 8,
                              padding: '7px 10px',
                              borderRadius: 8,
                              background: 'var(--bg-elevated)',
                              border: '1px solid var(--border-subtle)',
                              cursor: 'pointer',
                              fontSize: 12.5,
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(selectedCharIndices[idx])}
                              onChange={(e) =>
                                setSelectedCharIndices((prev) => ({ ...prev, [idx]: e.target.checked }))
                              }
                            />
                            <div style={{ flex: 1 }}>
                              <strong>{ch.name}</strong>{' '}
                              <span className="node-pill" style={{ color: 'var(--node-character)' }}>
                                {ch.role}
                              </span>
                              {ch.personality && (
                                <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>
                                  <em>Tính cách / ăn nói:</em> {ch.personality}
                                </div>
                              )}
                              {ch.desc && (
                                <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>{ch.desc}</div>
                              )}
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {castProposal.factions.length > 0 && (
                    <div>
                      <div className="outline-label" style={{ marginBottom: 6 }}>
                        Phe phái / Tổ chức ({castProposal.factions.length})
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {castProposal.factions.map((fac, idx) => (
                          <label
                            key={`fac-${idx}`}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 8,
                              padding: '7px 10px',
                              borderRadius: 8,
                              background: 'var(--bg-elevated)',
                              border: '1px solid var(--border-subtle)',
                              cursor: 'pointer',
                              fontSize: 12.5,
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(selectedFactionIndices[idx])}
                              onChange={(e) =>
                                setSelectedFactionIndices((prev) => ({
                                  ...prev,
                                  [idx]: e.target.checked,
                                }))
                              }
                            />
                            <div style={{ flex: 1 }}>
                              <strong>{fac.name}</strong>{' '}
                              <span className="node-pill" style={{ color: 'var(--node-faction)' }}>
                                {fac.alignment || fac.subType || 'Tổ chức'}
                              </span>
                              {fac.leader && (
                                <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 6 }}>
                                  Thủ lĩnh: {fac.leader}
                                </span>
                              )}
                              {fac.desc && (
                                <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>{fac.desc}</div>
                              )}
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {castProposal.links.length > 0 && (
                    <div>
                      <div className="outline-label" style={{ marginBottom: 6 }}>
                        Mối quan hệ ({castProposal.links.length})
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        {castProposal.links.map((lk, idx) => (
                          <label
                            key={`lk-${idx}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              padding: '6px 10px',
                              borderRadius: 8,
                              background: 'var(--bg-elevated)',
                              border: '1px solid var(--border-subtle)',
                              cursor: 'pointer',
                              fontSize: 12.5,
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(selectedLinkIndices[idx])}
                              onChange={(e) =>
                                setSelectedLinkIndices((prev) => ({ ...prev, [idx]: e.target.checked }))
                              }
                            />
                            <Link2 size={12} color="var(--accent)" />
                            <span>
                              <strong>{lk.sourceName}</strong> —[{lk.label}]→{' '}
                              <strong>{lk.targetName}</strong>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      disabled={savingCast}
                      onClick={() => setCastProposal(null)}
                    >
                      Bỏ qua
                    </button>
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={savingCast}
                      onClick={() => void handleSaveProposedCast()}
                    >
                      {savingCast ? (
                        <>
                          <Loader2 size={14} className="spin" /> Đang lưu vào Thế giới...
                        </>
                      ) : (
                        <>
                          <Check size={14} /> Lưu các mục đã chọn vào Thế giới
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="outline-grid">
                <div className="outline-field outline-field-full">
                  <label className="outline-label">Hồ sơ nhân vật & Phân vai</label>
                  <AutoGrowTextarea
                    className="outline-textarea"
                    rows={3}
                    readOnly={locked}
                    value={outline.characterProfiles}
                    onChange={(e) =>
                      onUpdateProjectOutline({
                        characterProfiles: e.target.value,
                        characterOverview: e.target.value,
                      })
                    }
                    placeholder="Tính cách, ngoại hình/đặc điểm nhận dạng, thông tin nền, cách ăn nói (khẩu ngữ, thái độ, xưng hô), điểm mạnh/yếu; phân rõ nhân vật chính, phụ, phản diện, bạn thân, đối thủ..."
                  />
                </div>

                <div className="outline-field">
                  <label className="outline-label">Mục tiêu động theo từng chương</label>
                  <AutoGrowTextarea
                    className="outline-textarea"
                    rows={3}
                    readOnly={locked}
                    value={outline.characterGoals}
                    onChange={(e) => onUpdateProjectOutline({ characterGoals: e.target.value })}
                    placeholder="Mục tiêu dài hạn (xuyên suốt truyện) và mục tiêu ngắn hạn (thay đổi theo từng chương/giai đoạn)..."
                  />
                </div>

                <div className="outline-field">
                  <label className="outline-label">Sơ đồ mối quan hệ & Phe phái</label>
                  <AutoGrowTextarea
                    className="outline-textarea"
                    rows={3}
                    readOnly={locked}
                    value={outline.relationshipsAndFactions}
                    onChange={(e) =>
                      onUpdateProjectOutline({ relationshipsAndFactions: e.target.value })
                    }
                    placeholder="Đồng minh, kẻ thù, lợi dụng lẫn nhau và trạng thái lòng tin/thù hận hiện tại qua từng giai đoạn..."
                  />
                </div>
              </div>
            </>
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
          {chapters.map((ch) => {
            const chOutline: ChapterOutline = {
              ...EMPTY_CHAPTER_OUTLINE,
              ...(outline.chapters[ch.id] || {}),
            };
            const scenes = getChapterScenes(chOutline);
            const isCollapsed = Boolean(collapsedChapters[ch.id]);
            const isCurrent = ch.id === activeChapterId;
            const isGeneratingThis = generatingChapterId === ch.id;
            const selectedAxisMeta = AXIS_OPTIONS.find((a) => a.value === chOutline.axisType);

            return (
              <article
                key={ch.id}
                className={`outline-chapter-card ${isCurrent ? 'active' : ''}`}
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
                      readOnly={locked}
                      onChange={(e) => onRenameChapter(ch.id, e.target.value)}
                      placeholder={`Chương ${ch.chapterNumber}...`}
                      aria-label={`Tên chương ${ch.chapterNumber}`}
                    />
                    {scenes.length > 0 && (
                      <span className="brand-badge" style={{ flexShrink: 0 }}>
                        {scenes.length} cảnh
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      disabled={locked}
                      onClick={() => onOpenChapterDraft(ch.id)}
                      title="Mở phòng viết nháp (AI v1 → v2 → Lưu bản chính) cho chương này"
                    >
                      <Sparkles size={13} color="var(--accent)" />
                      <span>Viết nháp</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      disabled={locked}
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
                        disabled={Boolean(generatingChapterId) || locked}
                        onChange={(e) =>
                          setChapterAiPrompts((prev) => ({ ...prev, [ch.id]: e.target.value }))
                        }
                        placeholder="Ý tưởng cho chương này để AI đặt Trục liên kết, chia Cảnh (Input→Output) & Kết quả tổng..."
                      />
                      <button
                        type="button"
                        className="icon-btn bordered"
                        style={{ height: 32, color: 'var(--accent)', borderColor: 'var(--border-gold)' }}
                        disabled={Boolean(generatingChapterId) || locked}
                        onClick={() => void handleGenerateChapterOutline(ch)}
                      >
                        {isGeneratingThis ? (
                          <>
                            <Loader2 size={13} className="spin" /> Đang lập...
                          </>
                        ) : (
                          <>
                            <Sparkles size={13} /> AI lập trục & chia cảnh
                          </>
                        )}
                      </button>
                    </div>

                    {/* 3.1 Trục liên kết cho cả chương */}
                    <div className="outline-grid" style={{ marginTop: 12 }}>
                      <div className="outline-field">
                        <label className="outline-label">3.1 Kiểu trục liên kết chương</label>
                        <select
                          className="select-input"
                          disabled={locked}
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
                          readOnly={locked}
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
                            3.2 Danh sách Cảnh — Công thức Input → Output ({scenes.length} cảnh)
                          </label>
                          <button
                            type="button"
                            className="icon-btn bordered"
                            style={{ height: 26, fontSize: 12 }}
                            disabled={locked}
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
                                    readOnly={locked}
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
                                      disabled={locked || idx === 0}
                                      title="Đẩy cảnh lên"
                                      onClick={() => handleMoveScene(ch.id, chOutline, idx, -1)}
                                    >
                                      <ArrowUp size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      style={{ height: 24, padding: '0 4px' }}
                                      disabled={locked || idx === scenes.length - 1}
                                      title="Đẩy cảnh xuống"
                                      onClick={() => handleMoveScene(ch.id, chOutline, idx, 1)}
                                    >
                                      <ArrowDown size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      style={{ height: 24, padding: '0 4px', color: 'var(--danger)' }}
                                      disabled={locked}
                                      title="Xóa cảnh"
                                      onClick={() => handleDeleteScene(ch.id, chOutline, scene.id)}
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>

                                <div className="outline-grid" style={{ marginTop: 4 }}>
                                  <div className="outline-field">
                                    <label className="outline-label">Bối cảnh & Nhân vật tham gia (POV)</label>
                                    <AutoGrowTextarea
                                      className="outline-textarea"
                                      rows={2}
                                      readOnly={locked}
                                      value={scene.settingAndCast}
                                      onChange={(e) =>
                                        handleUpdateScene(ch.id, chOutline, scene.id, {
                                          settingAndCast: e.target.value,
                                        })
                                      }
                                      placeholder="Diễn ra ở đâu, lúc nào, có ai (góc nhìn POV của ai)?"
                                    />
                                  </div>

                                  <div className="outline-field">
                                    <label className="outline-label">Sự kiện & Mục đích cảnh</label>
                                    <AutoGrowTextarea
                                      className="outline-textarea"
                                      rows={2}
                                      readOnly={locked}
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
                                      readOnly={locked}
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
                                      readOnly={locked}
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
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* 3.3 Kết quả tổng của Chương (Chapter Summary) */}
                      <div className="outline-field outline-field-full">
                        <label className="outline-label">
                          3.3 Kết quả tổng cuối chương (Chapter Summary — nạp cho AI ở các chương sau)
                        </label>
                        <AutoGrowTextarea
                          className="outline-textarea"
                          rows={2}
                          readOnly={locked}
                          value={chOutline.chapterSummary}
                          onChange={(e) =>
                            onUpdateChapterOutline(ch.id, { chapterSummary: e.target.value })
                          }
                          placeholder="Tóm tắt những thay đổi thực sự quan trọng cần mang sang chương tiếp theo (lọc bỏ chi tiết vụn vặt)..."
                        />
                      </div>
                    </div>
                  </>
                )}
              </article>
            );
          })}

          {chapters.length === 0 && (
            <div className="card" style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
              <FileEdit size={24} style={{ marginBottom: 8, opacity: 0.6 }} />
              <div>Chưa có chương nào. Bấm “Thêm khung chương mới” để bắt đầu lập dàn ý.</div>
            </div>
          )}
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
            </div>
            {showSection4 ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>

          {showSection4 && (
            <div className="outline-grid">
              <div className="outline-field">
                <label className="outline-label">Sự kiện / Kiến thức ngoài đời</label>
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
                <label className="outline-label">Ref từ tác phẩm khác</label>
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
          )}
        </section>
      </div>
    </div>
  );
};
