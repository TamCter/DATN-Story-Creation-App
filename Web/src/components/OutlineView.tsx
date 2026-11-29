import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  FileEdit,
  Layers,
  Link2,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { webApi } from '../services/api';
import { EMPTY_CHAPTER_OUTLINE } from '../services/storage';
import type {
  AuthUser,
  ChapterAxisType,
  ChapterOutline,
  OutlineDraftLink,
  OutlineDraftNode,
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
  const [savingCast, setSavingCast] = useState(false);

  // Manual draft link creation inputs (Section 2 staging)
  const [newDraftLinkSource, setNewDraftLinkSource] = useState('');
  const [newDraftLinkTarget, setNewDraftLinkTarget] = useState('');
  const [newDraftLinkLabel, setNewDraftLinkLabel] = useState('');
  const [newDraftLinkTone, setNewDraftLinkTone] = useState('loyalty');

  const [chapterAiPrompts, setChapterAiPrompts] = useState<Record<string, string>>({});
  const [generatingChapterId, setGeneratingChapterId] = useState<string | null>(null);

  const activeProjectIdRef = useRef<string | null>(project?.id ?? null);
  activeProjectIdRef.current = project?.id ?? null;
  const chaptersRef = useRef<StoryChapter[]>(chapters);
  chaptersRef.current = chapters;

  // Reset link builder inputs when switching projects
  useEffect(() => {
    setNewDraftLinkSource('');
    setNewDraftLinkTarget('');
    setNewDraftLinkLabel('');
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

  const draftNodes = Array.isArray(outline.draftNodes) ? outline.draftNodes : [];
  const draftLinks = Array.isArray(outline.draftLinks) ? outline.draftLinks : [];

  const handleAddDraftNode = (type: OutlineDraftNode['type']) => {
    const meta = DRAFT_NODE_TYPE_META[type];
    const nextNode: OutlineDraftNode = {
      id: `dn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      name: '',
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
    onUpdateProjectOutline({ draftNodes: [...draftNodes, nextNode] });
  };

  const handleUpdateDraftNode = (id: string, patch: Partial<OutlineDraftNode>) => {
    onUpdateProjectOutline({
      draftNodes: draftNodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    });
  };

  const handleDeleteDraftNode = (id: string) => {
    const removed = draftNodes.find((n) => n.id === id);
    const removedNameLower = removed?.name.trim().toLowerCase();
    onUpdateProjectOutline({
      draftNodes: draftNodes.filter((n) => n.id !== id),
      draftLinks: removedNameLower
        ? draftLinks.filter(
            (l) =>
              l.sourceName.trim().toLowerCase() !== removedNameLower &&
              l.targetName.trim().toLowerCase() !== removedNameLower
          )
        : draftLinks,
    });
  };

  const handleAddDraftLink = (e: React.FormEvent) => {
    e.preventDefault();
    const src = newDraftLinkSource.trim();
    const tgt = newDraftLinkTarget.trim();
    const lbl = newDraftLinkLabel.trim();
    if (!src || !tgt || src.toLowerCase() === tgt.toLowerCase()) {
      onNotify('Hãy chọn 2 thực thể nguồn và đích khác nhau.');
      return;
    }
    if (!lbl) {
      onNotify('Vui lòng nhập nhãn mối quan hệ.');
      return;
    }
    const nextLink: OutlineDraftLink = {
      id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceName: src,
      targetName: tgt,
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
          const parts = [n.role, n.personality, n.goals ? `Mục tiêu: ${n.goals}` : '', n.desc].filter(
            Boolean
          );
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

  // AI 2: Generate structured core Nodes & Relationships into local staging (NOT saved to DB yet)
  const handleGenerateWorldCast = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (generatingCast || locked) return;

    const originProjectId = project.id;
    const masterText = buildMasterOutlineText();
    if (!masterText && !castAiPrompt.trim()) {
      onNotify('Hãy điền sơ bộ Khung cốt lõi hoặc nhập vài dòng mô tả để AI tạo node trọng tâm.');
      return;
    }

    const prompt =
      `Dự án truyện: "${project.title}"${project.genre ? ` (Thể loại: ${project.genre})` : ''}.\n` +
      `${masterText ? `\n[DÀN Ý CHÍNH CỦA TRUYỆN]\n${masterText}\n` : ''}` +
      `${castAiPrompt.trim() ? `\nYêu cầu bổ sung của tác giả: ${castAiPrompt.trim()}\n` : ''}` +
      `\nHãy khởi tạo danh sách Nhân vật cốt lõi, Phe phái/Tổ chức và Mối quan hệ giữa họ để làm bản nháp trước khi lưu vào database (không trùng tên với thực thể đã có).`;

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
          projectId: project.isLocalOnly ? undefined : project.id,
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

      const existingNames = new Set([
        ...nodes.map((n) => n.name.trim().toLowerCase()),
        ...draftNodes.map((n) => n.name.trim().toLowerCase()),
      ]);
      const now = Date.now();
      const addedNodes: OutlineDraftNode[] = [];

      const rawChars = Array.isArray(parsed.characters) ? parsed.characters : [];
      rawChars.forEach((c, idx) => {
        if (!c || typeof c !== 'object') return;
        const obj = c as Record<string, unknown>;
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        if (!name || existingNames.has(name.toLowerCase())) return;
        existingNames.add(name.toLowerCase());
        addedNodes.push({
          id: `dn-ai-c-${now}-${idx}`,
          type: 'character',
          name,
          role: typeof obj.role === 'string' && obj.role.trim() ? obj.role.trim() : 'NHÂN VẬT PHỤ',
          gender: typeof obj.gender === 'string' ? obj.gender.trim() : '',
          personality: typeof obj.personality === 'string' ? obj.personality.trim() : '',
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
        if (!name || existingNames.has(name.toLowerCase())) return;
        existingNames.add(name.toLowerCase());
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
          personality: typeof obj.motto === 'string' ? obj.motto.trim() : '',
          goals: typeof obj.leader === 'string' && obj.leader.trim() ? `Thủ lĩnh: ${obj.leader.trim()}` : '',
          alignment: typeof obj.alignment === 'string' ? obj.alignment.trim() : 'TRUNG LẬP',
          leader: typeof obj.leader === 'string' ? obj.leader.trim() : '',
          motto: typeof obj.motto === 'string' ? obj.motto.trim() : '',
          status:
            typeof obj.status === 'string' && obj.status.trim() ? obj.status.trim() : 'Đang hoạt động',
          desc: typeof obj.desc === 'string' ? obj.desc.trim() : '',
        });
      });

      const rawLinks = Array.isArray(parsed.links) ? parsed.links : [];
      const addedLinks: OutlineDraftLink[] = rawLinks
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
        .map((l, idx) => ({
          id: `dl-ai-${now}-${idx}`,
          sourceName: typeof l.sourceName === 'string' ? l.sourceName.trim() : '',
          targetName: typeof l.targetName === 'string' ? l.targetName.trim() : '',
          label: typeof l.label === 'string' && l.label.trim() ? l.label.trim() : 'Liên quan',
          tone: typeof l.tone === 'string' && l.tone.trim() ? l.tone.trim() : 'loyalty',
          type: l.type === 'dashed' ? ('dashed' as const) : ('solid' as const),
        }))
        .filter((l) => l.sourceName && l.targetName && l.sourceName !== l.targetName);

      if (addedNodes.length === 0 && addedLinks.length === 0) {
        onNotify('AI chưa tạo thêm được node mới nào (có thể các tên đã tồn tại).');
        return;
      }

      onUpdateProjectOutline({
        draftNodes: [...draftNodes, ...addedNodes],
        draftLinks: [...draftLinks, ...addedLinks],
      });
      setCastAiPrompt('');
      onNotify(
        `AI đã tạo nháp ${addedNodes.length} node và ${addedLinks.length} quan hệ (chưa lưu DB). Bạn có thể sửa thoải mái rồi bấm "Lưu vào Database".`
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể gọi AI tạo node trọng tâm.');
    } finally {
      setGeneratingCast(false);
    }
  };

  // Persist all staged Draft Nodes & Links into Neo4j Database when user clicks "Lưu vào Database"
  const handleCommitDraftCastToDB = async () => {
    if (!user || !project || project.isLocalOnly) {
      onOpenAuth();
      return;
    }
    if (savingCast) return;

    const validNodes = draftNodes.filter((n) => n.name.trim());
    const validLinks = draftLinks.filter(
      (l) => l.sourceName.trim() && l.targetName.trim() && l.label.trim()
    );
    if (validNodes.length === 0 && validLinks.length === 0) {
      onNotify('Chưa có node hoặc quan hệ nháp hợp lệ nào để lưu.');
      return;
    }

    const originProjectId = project.id;
    setSavingCast(true);
    try {
      const nameToId = new Map<string, string>();
      nodes.forEach((n) => nameToId.set(n.name.trim().toLowerCase(), n.id));

      const remainingNodes: OutlineDraftNode[] = [];
      let savedNodeCount = 0;

      for (const dn of draftNodes) {
        const trimmedName = dn.name.trim();
        if (!trimmedName) {
          remainingNodes.push(dn);
          continue;
        }
        const key = trimmedName.toLowerCase();
        if (nameToId.has(key)) {
          // Already exists in DB — skip duplicate create so links can still reference it
          continue;
        }
        try {
          const fullDesc = [
            dn.desc.trim(),
            dn.goals.trim() ? `Mục tiêu: ${dn.goals.trim()}` : '',
            dn.speechStyle?.trim() ? `Cách ăn nói: ${dn.speechStyle.trim()}` : '',
          ]
            .filter(Boolean)
            .join('\n');
          const payload: Record<string, unknown> = {
            type: dn.type,
            name: trimmedName,
            role: dn.role.trim(),
            desc: fullDesc,
            status: dn.status?.trim() || (dn.type === 'character' ? 'Còn sống' : 'Đang hoạt động'),
          };
          if (dn.type === 'character') {
            payload.gender = (dn.gender || '').trim();
            payload.dob = (dn.dob || '').trim();
            payload.age = (dn.age || '').trim();
            payload.birthplace = (dn.birthplace || '').trim();
            payload.weapon = (dn.weapon || '').trim();
            payload.personality = [dn.personality.trim(), dn.speechStyle?.trim()]
              .filter(Boolean)
              .join(' · ');
          } else if (dn.type === 'faction') {
            payload.alignment = (dn.alignment || dn.role || 'TRUNG LẬP').trim();
            payload.leader = (dn.leader || '').trim();
            payload.headquarters = (dn.headquarters || '').trim();
            payload.seniorMembers = (dn.seniorMembers || '').trim();
            payload.members = (dn.members || '').trim();
            payload.subFactions = (dn.subFactions || '').trim();
            payload.motto = (dn.motto || '').trim();
          } else if (dn.type === 'location') {
            payload.region = (dn.region || '').trim();
            payload.ruler = (dn.ruler || '').trim();
            payload.climate = (dn.climate || '').trim();
            payload.terrain = (dn.terrain || '').trim();
            payload.dangerLevel = (dn.dangerLevel || '').trim();
          } else if (dn.type === 'item') {
            payload.rarity = (dn.rarity || '').trim();
            payload.holderOrLocation = (dn.holderOrLocation || '').trim();
            payload.origin = (dn.origin || '').trim();
            payload.element = (dn.element || '').trim();
          }
          const res = await webApi.createNode(originProjectId, payload);
          if (res.data?.id) {
            nameToId.set(key, res.data.id);
            savedNodeCount += 1;
          } else {
            remainingNodes.push(dn);
          }
        } catch {
          remainingNodes.push(dn);
        }
      }

      const remainingLinks: OutlineDraftLink[] = [];
      let savedLinkCount = 0;

      for (const dl of draftLinks) {
        const srcId = nameToId.get(dl.sourceName.trim().toLowerCase());
        const tgtId = nameToId.get(dl.targetName.trim().toLowerCase());
        if (!srcId || !tgtId || srcId === tgtId || !dl.label.trim()) {
          remainingLinks.push(dl);
          continue;
        }
        try {
          await webApi.createLink({
            source: srcId,
            target: tgtId,
            label: dl.label.trim(),
            tone: dl.tone || 'loyalty',
            type: dl.type || 'solid',
            category: 'RELATED',
          });
          savedLinkCount += 1;
        } catch {
          remainingLinks.push(dl);
        }
      }

      if (activeProjectIdRef.current === originProjectId) {
        onUpdateProjectOutline({
          draftNodes: remainingNodes,
          draftLinks: remainingLinks,
        });
        await onRefreshGraph();
      }

      const failedCount = remainingNodes.length + remainingLinks.length;
      onNotify(
        failedCount === 0
          ? `Đã lưu thành công ${savedNodeCount} node và ${savedLinkCount} quan hệ vào Database!`
          : `Đã lưu ${savedNodeCount} node, ${savedLinkCount} quan hệ (còn ${failedCount} mục chưa lưu được, vẫn giữ lại trong nháp).`
      );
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
                  disabled={generatingCast || savingCast || locked}
                  onChange={(e) => setCastAiPrompt(e.target.value)}
                  placeholder="Gợi ý cho AI (tùy chọn) — VD: Tạo 4 nhân vật chính/phản diện, 2 phe phái đối lập và các quan hệ..."
                />
                <button
                  type="button"
                  className="primary-btn"
                  disabled={generatingCast || savingCast || locked}
                  onClick={() => void handleGenerateWorldCast()}
                  title="AI tạo bản nháp Nhân vật, Phe phái và Quan hệ (chưa lưu vào Database)"
                >
                  {generatingCast ? (
                    <>
                      <Loader2 size={14} className="spin" /> Đang tạo nháp...
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> AI tạo Node nháp
                    </>
                  )}
                </button>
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

              {/* Staged Draft Nodes List */}
              {draftNodes.length === 0 ? (
                <div className="scene-empty-box">
                  Chưa có node trọng tâm nào trong khu vực nháp. Bạn có thể bấm <strong>AI tạo Node nháp</strong> hoặc <strong>+ Nhân vật / Phe phái / Địa điểm / Vật phẩm</strong> để tạo và chỉnh sửa trước khi lưu vào Database.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {draftNodes.map((dn, idx) => {
                    const meta = DRAFT_NODE_TYPE_META[dn.type];
                    return (
                      <div
                        key={dn.id}
                        className="scene-card"
                        style={{ borderLeft: `3px solid ${meta.color}` }}
                      >
                        <div className="scene-card-head" style={{ flexWrap: 'wrap' }}>
                          <span
                            className="scene-index-badge"
                            style={{ color: meta.color, borderColor: `${meta.color}55` }}
                          >
                            #{idx + 1} · {meta.label}
                          </span>
                          <select
                            className="select-input"
                            style={{ width: 145, height: 28, fontSize: 12 }}
                            disabled={locked || savingCast}
                            value={dn.type}
                            onChange={(e) =>
                              handleUpdateDraftNode(dn.id, {
                                type: e.target.value as OutlineDraftNode['type'],
                              })
                            }
                          >
                            <option value="character">Nhân vật</option>
                            <option value="faction">Phe phái / Tổ chức</option>
                            <option value="location">Địa điểm</option>
                            <option value="item">Vật phẩm</option>
                          </select>
                          <input
                            className="scene-title-input"
                            style={{ flex: 1, minWidth: 160 }}
                            readOnly={locked || savingCast}
                            value={dn.name}
                            onChange={(e) => handleUpdateDraftNode(dn.id, { name: e.target.value })}
                            placeholder={`Tên ${meta.label.toLowerCase()}...`}
                          />
                          <input
                            className="scene-title-input"
                            style={{ width: 170 }}
                            readOnly={locked || savingCast}
                            value={dn.role}
                            onChange={(e) => handleUpdateDraftNode(dn.id, { role: e.target.value })}
                            placeholder="Vai trò (Chính, Phản diện...)"
                          />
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

                        <div className="outline-grid" style={{ marginTop: 6 }}>
                          <div className="outline-field">
                            <label className="outline-label">Trạng thái</label>
                            <input
                              className="text-input"
                              readOnly={locked || savingCast}
                              value={dn.status || ''}
                              onChange={(e) => handleUpdateDraftNode(dn.id, { status: e.target.value })}
                              placeholder="VD: Còn sống / Đang hoạt động"
                            />
                          </div>

                          <div className="outline-field">
                            <label className="outline-label">
                              {dn.type === 'character'
                                ? 'Mục tiêu động (Dài hạn & Ngắn hạn)'
                                : 'Mục tiêu / Vai trò trong cốt truyện'}
                            </label>
                            <input
                              className="text-input"
                              readOnly={locked || savingCast}
                              value={dn.goals}
                              onChange={(e) => handleUpdateDraftNode(dn.id, { goals: e.target.value })}
                              placeholder="Mục tiêu xuyên suốt truyện và mục tiêu ngắn hạn..."
                            />
                          </div>

                          {dn.type === 'character' && (
                            <>
                              <div className="outline-field">
                                <label className="outline-label">Giới tính</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.gender || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { gender: e.target.value })}
                                  placeholder="Nam / Nữ / Khác"
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Ngày sinh (DD/MM/YYYY)</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.dob || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { dob: e.target.value })}
                                  placeholder="VD: 15/08/1998"
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Tuổi</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.age || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { age: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Nơi sinh</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.birthplace || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { birthplace: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Vật phẩm / Vũ khí (phân tách bằng dấu phẩy)</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.weapon || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { weapon: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Tính cách</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.personality}
                                  onChange={(e) =>
                                    handleUpdateDraftNode(dn.id, { personality: e.target.value })
                                  }
                                  placeholder="Trầm tĩnh, quyết đoán, đa nghi..."
                                />
                              </div>
                              <div className="outline-field outline-field-full">
                                <label className="outline-label">Cách ăn nói (Khẩu ngữ, thái độ, xưng hô)</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.speechStyle || ''}
                                  onChange={(e) =>
                                    handleUpdateDraftNode(dn.id, { speechStyle: e.target.value })
                                  }
                                  placeholder="VD: Nói ngắn gọn, hay mỉa mai, xưng 'tôi - cậu'..."
                                />
                              </div>
                            </>
                          )}

                          {dn.type === 'faction' && (
                            <>
                              <div className="outline-field">
                                <label className="outline-label">Thủ lĩnh / Đại diện</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.leader || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { leader: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Trụ sở</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.headquarters || ''}
                                  onChange={(e) =>
                                    handleUpdateDraftNode(dn.id, { headquarters: e.target.value })
                                  }
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Thành viên cấp cao</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.seniorMembers || ''}
                                  onChange={(e) =>
                                    handleUpdateDraftNode(dn.id, { seniorMembers: e.target.value })
                                  }
                                  placeholder="Phân tách bằng dấu phẩy"
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Thành viên</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.members || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { members: e.target.value })}
                                  placeholder="Phân tách bằng dấu phẩy"
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Tổ chức trực thuộc</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.subFactions || ''}
                                  onChange={(e) =>
                                    handleUpdateDraftNode(dn.id, { subFactions: e.target.value })
                                  }
                                  placeholder="Phân tách bằng dấu phẩy"
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Tôn chỉ / Khẩu hiệu</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.motto || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { motto: e.target.value })}
                                />
                              </div>
                            </>
                          )}

                          {dn.type === 'location' && (
                            <>
                              <div className="outline-field">
                                <label className="outline-label">Khu vực</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.region || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { region: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Thế lực cai quản</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.ruler || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { ruler: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Khí hậu</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.climate || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { climate: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Địa hình</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.terrain || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { terrain: e.target.value })}
                                />
                              </div>
                            </>
                          )}

                          {dn.type === 'item' && (
                            <>
                              <div className="outline-field">
                                <label className="outline-label">Độ hiếm</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.rarity || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { rarity: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Người nắm giữ</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.holderOrLocation || ''}
                                  onChange={(e) =>
                                    handleUpdateDraftNode(dn.id, { holderOrLocation: e.target.value })
                                  }
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Nguồn gốc</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.origin || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { origin: e.target.value })}
                                />
                              </div>
                              <div className="outline-field">
                                <label className="outline-label">Thuộc tính / Nguyên tố</label>
                                <input
                                  className="text-input"
                                  readOnly={locked || savingCast}
                                  value={dn.element || ''}
                                  onChange={(e) => handleUpdateDraftNode(dn.id, { element: e.target.value })}
                                />
                              </div>
                            </>
                          )}

                          <div className="outline-field outline-field-full">
                            <label className="outline-label">Mô tả chi tiết (Ngoại hình, nền tảng, điểm mạnh/yếu)</label>
                            <AutoGrowTextarea
                              className="outline-textarea"
                              rows={2}
                              readOnly={locked || savingCast}
                              value={dn.desc}
                              onChange={(e) => handleUpdateDraftNode(dn.id, { desc: e.target.value })}
                              placeholder="Ngoại hình/đặc điểm nhận dạng, tiểu sử, điểm mạnh và điểm yếu..."
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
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
                  const selectableNames = Array.from(
                    new Set([
                      ...draftNodes.map((n) => n.name.trim()).filter(Boolean),
                      ...nodes.map((n) => n.name.trim()).filter(Boolean),
                    ])
                  );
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
                        {selectableNames.map((name) => (
                          <option key={`src-${name}`} value={name}>
                            {name}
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
                        {selectableNames.map((name) => (
                          <option key={`tgt-${name}`} value={name}>
                            {name}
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
                          onUpdateProjectOutline({ draftNodes: [], draftLinks: [] });
                        }
                      }}
                    >
                      <Trash2 size={13} /> Xóa nháp
                    </button>
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={savingCast || locked}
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
