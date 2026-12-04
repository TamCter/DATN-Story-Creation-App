import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  GitBranch,
  Highlighter,
  History,
  Loader2,
  PenLine,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { webApi } from '../services/api';
import { EMPTY_CHAPTER_OUTLINE, webStorage } from '../services/storage';
import type {
  AuthUser,
  ChapterDraftStore,
  ChapterDraftVersion,
  ChapterOutline,
  DraftRevisionNote,
  EditorPreferences,
  ProjectOutline,
  StoryChapter,
  StoryNode,
  StoryProject,
} from '../types/story';
import {
  buildCompressedChapterHistory,
  buildStoryCorePayload,
  extractTrailingWords,
  formatOutlineReferencesForPrompt,
  selectRelevantNodesForChapter,
} from '../utils/outlineAiGuard';
import { htmlToPlainText } from '../utils/richText';
import { formatSceneCharacterRoles } from '../utils/sceneEventFields';
import { countWords } from '../utils/text';

interface DraftingViewProps {
  user: AuthUser | null;
  project: StoryProject | null;
  chapter: StoryChapter | null;
  chapters?: StoryChapter[];
  nodes: StoryNode[];
  outline: ProjectOutline;
  prefs: EditorPreferences;
  locked?: boolean;
  aiBusy?: boolean;
  activeAiTask?: string | null;
  onAiTaskChange?: (task: string | null) => void;
  onPublishToManuscript: (content: string, chapterId: string) => Promise<void>;
  onOpenOutline: () => void;
  onOpenAuth: () => void;
  onNotify: (msg: string) => void;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

interface ResolvedSpan {
  annotation: DraftRevisionNote;
  index: number; // 1-based display number
  start: number;
  end: number;
}

interface TextEditHint {
  prevStart: number;
  prevEnd: number;
  nextEnd: number;
}

function rebaseAnnotationsForEdit(
  prevContent: string,
  nextContent: string,
  annotations: DraftRevisionNote[],
  editHint?: TextEditHint | null
): DraftRevisionNote[] {
  if (!annotations.length || prevContent === nextContent) return annotations;

  const delta = nextContent.length - prevContent.length;
  let editStart: number;
  let prevEditEnd: number;
  let hasExactRange = false;

  if (
    editHint &&
    editHint.prevStart >= 0 &&
    editHint.prevEnd >= editHint.prevStart &&
    editHint.prevEnd <= prevContent.length &&
    editHint.nextEnd >= editHint.prevStart &&
    editHint.nextEnd <= nextContent.length &&
    prevContent.slice(0, editHint.prevStart) === nextContent.slice(0, editHint.prevStart) &&
    prevContent.slice(editHint.prevEnd) === nextContent.slice(editHint.nextEnd)
  ) {
    editStart = editHint.prevStart;
    prevEditEnd = editHint.prevEnd;
    hasExactRange = true;
  } else {
    // Fallback for undo/redo or programmatic edits: compute conservative common prefix/suffix
    let prefix = 0;
    const minLen = Math.min(prevContent.length, nextContent.length);
    while (prefix < minLen && prevContent.charCodeAt(prefix) === nextContent.charCodeAt(prefix)) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < minLen - prefix &&
      prevContent.charCodeAt(prevContent.length - 1 - suffix) ===
      nextContent.charCodeAt(nextContent.length - 1 - suffix)
    ) {
      suffix += 1;
    }
    editStart = prefix;
    prevEditEnd = prevContent.length - suffix;
  }

  // When the edit range was inferred via common prefix/suffix (not an exact textarea range),
  // compute the maximal ambiguous deletion window in prevContent so ambiguous deletions
  // cannot silently preserve/shift an annotation onto another occurrence.
  let ambigDelStart = editStart;
  let ambigDelEnd = prevEditEnd;
  if (!hasExactRange && delta < 0 && prevEditEnd > editStart) {
    const delLen = prevEditEnd - editStart;
    while (
      ambigDelStart > 0 &&
      prevContent.charCodeAt(ambigDelStart - 1) ===
      prevContent.charCodeAt(ambigDelStart - 1 + delLen)
    ) {
      ambigDelStart -= 1;
    }
    while (
      ambigDelEnd < prevContent.length &&
      prevContent.charCodeAt(ambigDelEnd) === prevContent.charCodeAt(ambigDelEnd - delLen)
    ) {
      ambigDelEnd += 1;
    }
  }

  return annotations.map((ann) => {
    if (ann.invalidated || typeof ann.start !== 'number' || typeof ann.end !== 'number') {
      return ann;
    }
    // Without an exact textarea replacement range, invalidate annotations affected by
    // ambiguous insertions or ambiguous deletions.
    if (!hasExactRange) {
      if (editStart === prevEditEnd && delta > 0) {
        const inserted = nextContent.slice(editStart, editStart + delta);
        if (inserted && ann.quote.includes(inserted)) {
          return { ...ann, start: undefined, end: undefined, invalidated: true };
        }
      } else if (delta < 0 && ambigDelStart < ann.end && ambigDelEnd > ann.start) {
        return { ...ann, start: undefined, end: undefined, invalidated: true };
      }
    }
    // Edit strictly after annotation
    if (editStart >= ann.end) {
      return nextContent.slice(ann.start, ann.end) === ann.quote
        ? ann
        : { ...ann, start: undefined, end: undefined, invalidated: true };
    }
    // Edit strictly before annotation
    if (prevEditEnd <= ann.start) {
      const nextStart = ann.start + delta;
      const nextEnd = ann.end + delta;
      if (
        nextStart >= 0 &&
        nextEnd <= nextContent.length &&
        nextContent.slice(nextStart, nextEnd) === ann.quote
      ) {
        return { ...ann, start: nextStart, end: nextEnd };
      }
      return { ...ann, start: undefined, end: undefined, invalidated: true };
    }
    // Edit touched inside annotation range -> explicitly invalidate so quote-only fallback never re-attaches it
    return { ...ann, start: undefined, end: undefined, invalidated: true };
  });
}

function resolveAnnotationSpans(
  content: string,
  annotations: DraftRevisionNote[]
): { spans: ResolvedSpan[]; unresolvedIds: Set<string> } {
  const spans: ResolvedSpan[] = [];
  const unresolvedIds = new Set<string>();

  annotations.forEach((ann, idx) => {
    if (!ann.quote || ann.invalidated) {
      unresolvedIds.add(ann.id);
      return;
    }
    let start = -1;
    let end = -1;
    if (
      typeof ann.start === 'number' &&
      typeof ann.end === 'number' &&
      ann.start >= 0 &&
      ann.end <= content.length &&
      content.slice(ann.start, ann.end) === ann.quote
    ) {
      start = ann.start;
      end = ann.end;
    } else if (ann.start === undefined && ann.end === undefined) {
      // Legacy annotations that never had offsets: only attach when quote occurs uniquely in content
      const first = content.indexOf(ann.quote);
      if (first >= 0 && content.indexOf(ann.quote, first + 1) === -1) {
        start = first;
        end = first + ann.quote.length;
      }
    }
    if (start >= 0 && end > start) {
      spans.push({ annotation: ann, index: idx + 1, start, end });
    } else {
      unresolvedIds.add(ann.id);
    }
  });

  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  // Safeguard for any legacy saved overlapping spans
  const nonOverlapping: ResolvedSpan[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start >= cursor) {
      nonOverlapping.push(span);
      cursor = span.end;
    } else {
      unresolvedIds.add(span.annotation.id);
    }
  }
  return { spans: nonOverlapping, unresolvedIds };
}

function buildAnnotatedDraftForAI(
  content: string,
  annotations: DraftRevisionNote[]
): { markedDraft: string; notesBlock: string } {
  if (!annotations.length) {
    return { markedDraft: content, notesBlock: '' };
  }
  const { spans } = resolveAnnotationSpans(content, annotations);
  let markedDraft = content;
  // Insert markers from back to front so earlier offsets stay valid
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const sp = spans[i];
    markedDraft =
      markedDraft.slice(0, sp.start) +
      `<<<SỬA #${sp.index}>>>` +
      markedDraft.slice(sp.start, sp.end) +
      `<<<HẾT #${sp.index}>>>` +
      markedDraft.slice(sp.end);
  }

  const notesBlock = annotations
    .map(
      (ann, idx) =>
        `#${idx + 1}.\n- Đoạn văn gốc cần sửa: "${ann.quote}"\n- Ghi chú chỉnh sửa của tác giả: ${ann.note}`
    )
    .join('\n\n');

  return { markedDraft, notesBlock };
}

function stripRewriteMarkers(text: string): string {
  return text.replace(/<<<(?:SỬA|HẾT)\s*#\d+>>>/g, '').trim();
}

const AXIS_LABELS: Record<string, string> = {
  time_space: 'Trục thời gian / không gian',
  emotion_theme: 'Trục cảm xúc / chủ đề',
  hidden_causality: 'Trục nhân quả ngầm',
};

function buildOutlineContextBlock(
  project: StoryProject,
  chapter: StoryChapter,
  projectOutline: ProjectOutline,
  chapterOutline: ChapterOutline,
  chapterEvents: StoryNode[],
  options?: { maxRefChars?: number }
): string {
  const parts: string[] = [];
  parts.push(`Dự án: ${project.title}`);
  parts.push(`Chương: ${chapter.title || `Chương ${chapter.chapterNumber}`}`);
  if (chapter.desc?.trim()) parts.push(`Tóm tắt chương: ${chapter.desc.trim()}`);

  // Layer 1 (Section 1 Story Core: premise, worldSetting, writingStyle, storyLogic) is sent in
  // projectContext.storyCore (cached System Prompt) to avoid repeating it on every chapter draft!
  const globalParts: string[] = [];
  if (Array.isArray(projectOutline.draftNodes) && projectOutline.draftNodes.length > 0) {
    const dnLines = projectOutline.draftNodes
      .filter((n) => n.name.trim())
      .map((n) => {
        const meta = [
          n.role,
          n.subType ? `Phân loại: ${n.subType}` : '',
          n.personality,
          n.speechStyle ? `Cách ăn nói: ${n.speechStyle}` : '',
          n.goals ? `Mục tiêu: ${n.goals}` : '',
          n.desc,
        ].filter(Boolean);
        return `  · ${n.name.trim()} (${n.type}): ${meta.join(' | ')}`;
      })
      .join('\n');
    if (dnLines) globalParts.push(`- Node trọng tâm (nháp):\n${dnLines}`);
  }
  if (Array.isArray(projectOutline.draftLinks) && projectOutline.draftLinks.length > 0) {
    const dlLines = projectOutline.draftLinks
      .filter((l) => l.sourceName.trim() && l.targetName.trim())
      .map((l) => `  · ${l.sourceName} —[${l.label}]→ ${l.targetName}`)
      .join('\n');
    if (dlLines) globalParts.push(`- Quan hệ trọng tâm (nháp):\n${dlLines}`);
  }
  if (projectOutline.characterProfiles.trim())
    globalParts.push(`- Hồ sơ nhân vật & Vai trò: ${projectOutline.characterProfiles.trim()}`);
  if (projectOutline.characterGoals.trim())
    globalParts.push(`- Mục tiêu động nhân vật: ${projectOutline.characterGoals.trim()}`);
  if (projectOutline.relationshipsAndFactions.trim())
    globalParts.push(`- Sơ đồ mối quan hệ & Phe phái: ${projectOutline.relationshipsAndFactions.trim()}`);

  const maxRefChars = options?.maxRefChars;
  const includeRefs = maxRefChars === undefined || maxRefChars > 0;
  if (includeRefs) {
    const refEntries = formatOutlineReferencesForPrompt(projectOutline);
    if (refEntries.length > 0) {
      let remaining = maxRefChars ?? Number.POSITIVE_INFINITY;
      for (const entry of refEntries) {
        if (remaining <= 0) break;
        const needed = entry.length + 1; // +1 for leading newline
        if (needed <= remaining) {
          globalParts.push(entry);
          remaining -= needed;
        } else if (remaining > 40) {
          globalParts.push(`${entry.slice(0, remaining - 4).trimEnd()}...`);
          remaining = 0;
        } else {
          break;
        }
      }
    }
  }
  if (globalParts.length > 0) {
    parts.push(`\n[DÀN Ý CHÍNH & THIẾT LẬP THẾ GIỚI]\n${globalParts.join('\n')}`);
  }

  const chParts: string[] = [];
  if (chapterOutline.chapterAxis.trim() || chapterOutline.axisType) {
    const axisTag = chapterOutline.axisType ? `${AXIS_LABELS[chapterOutline.axisType] || chapterOutline.axisType}: ` : '';
    chParts.push(`- Trục liên kết chương: ${axisTag}${chapterOutline.chapterAxis.trim()}`);
  }
  if (chapterOutline.setting.trim()) chParts.push(`- Bối cảnh chương: ${chapterOutline.setting.trim()}`);
  if (chapterOutline.style.trim()) chParts.push(`- Văn phong/nhịp điệu chương: ${chapterOutline.style.trim()}`);
  if (chapterOutline.characters.trim()) chParts.push(`- Nhân vật xuất hiện: ${chapterOutline.characters.trim()}`);
  if (Array.isArray(chapterOutline.scenes) && chapterOutline.scenes.length > 0) {
    const scenesBlock = chapterOutline.scenes
      .map((sc, idx) => {
        const sub: string[] = [];
        const settingText = (sc.setting ?? '').trim();
        const castList = Array.isArray(sc.characters) ? sc.characters.filter(Boolean) : [];
        const povText = (sc.povCharacter ?? '').trim();
        if (settingText) {
          sub.push(`Bối cảnh: ${settingText}`);
        } else if (sc.settingAndCast?.trim() && castList.length === 0 && !povText) {
          sub.push(`Bối cảnh & POV: ${sc.settingAndCast.trim()}`);
        }
        if (castList.length > 0) sub.push(`Nhân vật tham gia: ${castList.join(', ')}`);
        if (povText) sub.push(`Góc nhìn POV: ${povText}`);
        const ev = (sc.eventAndPurpose || sc.summary || '').trim();
        if (ev) sub.push(`Sự kiện & Mục đích: ${ev}`);
        if (sc.microResult?.trim()) sub.push(`Kết quả nhỏ: ${sc.microResult.trim()}`);
        if (sc.transition?.trim()) sub.push(`Chuyển cảnh: ${sc.transition.trim()}`);
        if (sc.eventType?.trim()) sub.push(`Loại sự kiện: ${sc.eventType.trim()}`);
        if (sc.importance?.trim()) sub.push(`Mức độ: ${sc.importance.trim()}`);
        if (sc.time?.trim()) sub.push(`Thời gian: ${sc.time.trim()}`);
        if (sc.location?.trim()) sub.push(`Địa điểm sự kiện: ${sc.location.trim()}`);
        if (sc.arcName?.trim()) sub.push(`Cung truyện: ${sc.arcName.trim()}`);
        if (sc.cause?.trim()) sub.push(`Nguyên nhân: ${sc.cause.trim()}`);
        if (sc.conflict?.trim()) sub.push(`Xung đột: ${sc.conflict.trim()}`);
        if (sc.outcome?.trim()) sub.push(`Kết quả trực tiếp: ${sc.outcome.trim()}`);
        if (sc.consequences?.trim()) sub.push(`Hệ quả: ${sc.consequences.trim()}`);
        if (sc.impact?.trim()) sub.push(`Tác động: ${sc.impact.trim()}`);
        const characterRoles = formatSceneCharacterRoles(
          sc.characterRoles,
          sc.characters || []
        );
        if (characterRoles) sub.push(`Vai trò nhân vật: ${characterRoles}`);
        if (sc.itemsInvolved?.length) sub.push(`Vật phẩm: ${sc.itemsInvolved.join(', ')}`);
        if (sc.factionsInvolved?.length) sub.push(`Tổ chức: ${sc.factionsInvolved.join(', ')}`);
        if (sc.timelineType?.trim()) sub.push(`Dòng thời gian: ${sc.timelineType.trim()}`);
        return `  ${idx + 1}. ${sc.title || `Cảnh ${idx + 1}`}${sub.length ? `\n     - ${sub.join('\n     - ')}` : ''}`;
      })
      .join('\n');
    chParts.push(`- Danh sách từng cảnh (Input → Output):\n${scenesBlock}`);
  } else if (chapterOutline.roughEvents.trim()) {
    chParts.push(`- Sự kiện thô / diễn biến:\n${chapterOutline.roughEvents.trim()}`);
  }
  if (chapterOutline.chapterSummary.trim()) {
    chParts.push(`- Kết quả tổng cuối chương: ${chapterOutline.chapterSummary.trim()}`);
  }
  if (chapterOutline.logicNotes.trim()) chParts.push(`- Móc nối logic & mục tiêu: ${chapterOutline.logicNotes.trim()}`);
  if (chapterEvents.length > 0) {
    const eventLines = chapterEvents.map((event, idx) =>
      [
        `  ${idx + 1}. ${event.name}`,
        event.sequenceOrder && `thứ tự: ${event.sequenceOrder}`,
        event.eventType && `loại: ${event.eventType}`,
        event.importance && `mức độ: ${event.importance}`,
        event.time && `thời gian: ${event.time}`,
        event.arcName && `arc: ${event.arcName}`,
        event.timelineType && `dòng thời gian: ${event.timelineType}`,
        !event.outlineSceneId && event.desc && `diễn biến: ${event.desc}`,
        event.charactersInvolved && `nhân vật: ${event.charactersInvolved}`,
        event.characterRoles &&
          `vai trò: ${formatSceneCharacterRoles(event.characterRoles, parseNodeList(event.charactersInvolved || event.characters)) || event.characterRoles}`,
        event.itemsInvolved && `vật phẩm: ${event.itemsInvolved}`,
        event.factionsInvolved && `tổ chức: ${event.factionsInvolved}`,
        event.location && `địa điểm: ${event.location}`,
        event.cause && `nguyên nhân: ${event.cause}`,
        event.conflict && `xung đột: ${event.conflict}`,
        event.outcome && `kết quả: ${event.outcome}`,
        event.consequences && `hệ quả: ${event.consequences}`,
        event.impact && `tác động: ${event.impact}`,
      ]
        .filter(Boolean)
        .join(' | ')
    );
    chParts.push(`- Event node đã lưu cho chương này:\n${eventLines.join('\n')}`);
  }
  if (chParts.length > 0) {
    parts.push(`\n[DÀN Ý CHƯƠNG NÀY]\n${chParts.join('\n')}`);
  }

  return parts.join('\n');
}

function parseNodeList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean);
    }
  } catch {
    return value
      .split(/[,;\n]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return value
    .split(/[,;\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export const DraftingView: React.FC<DraftingViewProps> = ({
  user,
  project,
  chapter,
  chapters = [],
  nodes,
  outline,
  prefs,
  locked = false,
  aiBusy = false,
  activeAiTask = null,
  onAiTaskChange,
  onPublishToManuscript,
  onOpenOutline,
  onOpenAuth,
  onNotify,
}) => {
  const chapterId = chapter?.id || null;
  const [draftStore, setDraftStore] = useState<ChapterDraftStore>({
    activeVersionId: null,
    versions: [],
  });
  const [aiPrompt, setAiPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [showOutlinePreview, setShowOutlinePreview] = useState(true);
  const [draftSaveError, setDraftSaveError] = useState(false);
  const [paperMode, setPaperMode] = useState<'edit' | 'review'>('edit');
  const [selectionPopover, setSelectionPopover] = useState<{
    sourceVersionId: string;
    quote: string;
    start?: number;
    end?: number;
    top: number;
    left: number;
    editingId?: string;
  } | null>(null);
  const [popoverNote, setPopoverNote] = useState('');

  const activeChapterIdRef = useRef<string | null>(chapterId);
  activeChapterIdRef.current = chapterId;
  const draftTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const readSurfaceRef = useRef<HTMLDivElement | null>(null);
  const lastTextareaSelRef = useRef<{ start: number; end: number } | null>(null);

  // Load saved versions for current chapter (resuming at latest version automatically)
  useEffect(() => {
    setDraftSaveError(false);
    if (!chapterId) {
      setDraftStore({ activeVersionId: null, versions: [] });
      return;
    }
    const loaded = webStorage.getChapterDraftVersions(chapterId);
    // Always default to latest version when returning to a chapter so unfinished work resumes seamlessly
    const latestId =
      loaded.versions.length > 0 ? loaded.versions[loaded.versions.length - 1].id : null;
    setDraftStore({
      versions: loaded.versions,
      activeVersionId: latestId,
    });
    setAiPrompt('');
    setSelectionPopover(null);
    setPopoverNote('');
  }, [chapterId]);

  const mergeStoredWithMemory = (
    targetChapterId: string,
    memoryVersions: ChapterDraftVersion[]
  ): ChapterDraftVersion[] => {
    const stored = webStorage.getChapterDraftVersions(targetChapterId).versions;
    const byId = new Map<string, ChapterDraftVersion>();
    for (const v of stored) byId.set(v.id, v);
    for (const v of memoryVersions) {
      const existing = byId.get(v.id);
      if (!existing || v.updatedAt >= existing.updatedAt) {
        byId.set(v.id, v);
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.versionNumber - b.versionNumber);
  };

  const persistStore = (targetChapterId: string, next: ChapterDraftStore): boolean => {
    const ok = webStorage.saveChapterDraftVersions(targetChapterId, next);
    if (activeChapterIdRef.current === targetChapterId) {
      setDraftStore(next);
      setDraftSaveError(!ok);
    }
    return ok;
  };

  const activeVersion = useMemo(
    () => draftStore.versions.find((v) => v.id === draftStore.activeVersionId) || null,
    [draftStore]
  );

  const activeAnnotations = useMemo(
    () => (Array.isArray(activeVersion?.annotations) ? activeVersion!.annotations! : []),
    [activeVersion]
  );

  const { spans: resolvedSpans, unresolvedIds: unresolvedAnnotationIds } = useMemo(
    () =>
      activeVersion
        ? resolveAnnotationSpans(activeVersion.content || '', activeAnnotations)
        : { spans: [], unresolvedIds: new Set<string>() },
    [activeVersion, activeAnnotations]
  );

  // Clear pending selection popover whenever active version changes
  useEffect(() => {
    setSelectionPopover(null);
    setPopoverNote('');
  }, [activeVersion?.id]);

  const updateVersionAnnotations = (
    targetVersionId: string,
    updater: (prev: DraftRevisionNote[]) => DraftRevisionNote[]
  ) => {
    if (!chapter || locked) return;
    const baseVersions = mergeStoredWithMemory(chapter.id, draftStore.versions);
    if (!baseVersions.some((v) => v.id === targetVersionId)) return;
    const now = Date.now();
    const nextStore: ChapterDraftStore = {
      activeVersionId: draftStore.activeVersionId,
      versions: baseVersions.map((v) =>
        v.id === targetVersionId
          ? {
            ...v,
            annotations: updater(Array.isArray(v.annotations) ? v.annotations : []),
            updatedAt: now,
          }
          : v
      ),
    };
    persistStore(chapter.id, nextStore);
  };

  const updateActiveVersionAnnotations = (
    updater: (prev: DraftRevisionNote[]) => DraftRevisionNote[]
  ) => {
    if (!activeVersion) return;
    updateVersionAnnotations(activeVersion.id, updater);
  };

  const clampPopoverCoords = (rawLeft: number, rawTop: number) => {
    const popWidth = Math.min(350, window.innerWidth - 24);
    const popHeight = 230;
    const left = Math.max(12, Math.min(rawLeft, window.innerWidth - popWidth - 12));
    const top =
      rawTop + popHeight > window.innerHeight - 12
        ? Math.max(12, rawTop - popHeight - 16)
        : Math.max(12, rawTop + 12);
    return { left, top };
  };

  const getRangeOffsetsInSurface = (
    root: HTMLElement,
    range: Range
  ): { start: number; end: number } | null => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (parent && parent.closest('[data-ignore-selection="true"]')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const isBeforePoint = (node: Text, targetContainer: Node, targetOffset: number): number => {
      if (node === targetContainer) return Math.min(targetOffset, node.length);
      const cmp = document.createRange();
      cmp.setStart(node, 0);
      cmp.setEnd(node, 0);
      const targetRange = document.createRange();
      targetRange.setStart(targetContainer, targetOffset);
      targetRange.setEnd(targetContainer, targetOffset);
      const startCmp = cmp.compareBoundaryPoints(Range.START_TO_START, targetRange);
      if (startCmp >= 0) return 0;
      cmp.setStart(node, node.length);
      cmp.setEnd(node, node.length);
      const endCmp = cmp.compareBoundaryPoints(Range.START_TO_START, targetRange);
      if (endCmp <= 0) return node.length;
      return node.length;
    };

    let offset = 0;
    let startOffset = 0;
    let endOffset = 0;
    let foundAny = false;
    let current = walker.nextNode() as Text | null;
    while (current) {
      foundAny = true;
      startOffset += isBeforePoint(current, range.startContainer, range.startOffset);
      endOffset += isBeforePoint(current, range.endContainer, range.endOffset);
      offset += current.length;
      current = walker.nextNode() as Text | null;
    }

    if (!foundAny) return null;
    const clampedStart = Math.max(0, Math.min(startOffset, offset));
    const clampedEnd = Math.max(clampedStart, Math.min(endOffset, offset));
    return clampedEnd > clampedStart ? { start: clampedStart, end: clampedEnd } : null;
  };

  const handleTextareaSelection = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    if (locked || generating || !activeVersion) return;
    const el = e.currentTarget;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end - start < 2) return;
    const quote = el.value.slice(start, end).trim();
    if (quote.length < 2) return;
    const trimmedStart = el.value.indexOf(quote, start);
    const finalStart = trimmedStart >= start && trimmedStart <= end ? trimmedStart : start;
    const finalEnd = finalStart + quote.length;
    const coords = clampPopoverCoords(e.clientX - 40, e.clientY);
    setPopoverNote('');
    setSelectionPopover({
      sourceVersionId: activeVersion.id,
      quote,
      start: finalStart,
      end: finalEnd,
      top: coords.top,
      left: coords.left,
    });
  };

  const handleReadSurfaceSelection = (e: React.MouseEvent<HTMLDivElement>) => {
    if (locked || generating || !activeVersion) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const root = readSurfaceRef.current;
    if (!root || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return;

    const range = sel.getRangeAt(0);
    const offsets = getRangeOffsetsInSurface(root, range);
    if (!offsets) return;

    const rawSlice = activeVersion.content.slice(offsets.start, offsets.end);
    const quote = rawSlice.trim();
    if (quote.length < 2) return;
    const leadingWs = rawSlice.indexOf(quote);
    const finalStart = offsets.start + (leadingWs >= 0 ? leadingWs : 0);
    const finalEnd = finalStart + quote.length;

    const rect = range.getBoundingClientRect();
    const coords = clampPopoverCoords(
      rect.width > 0 ? rect.left : e.clientX - 40,
      rect.height > 0 ? rect.bottom : e.clientY
    );
    setPopoverNote('');
    setSelectionPopover({
      sourceVersionId: activeVersion.id,
      quote,
      start: finalStart,
      end: finalEnd,
      top: coords.top,
      left: coords.left,
    });
  };

  const handleSavePopoverAnnotation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectionPopover) return;
    if (!activeVersion || selectionPopover.sourceVersionId !== activeVersion.id) {
      setSelectionPopover(null);
      setPopoverNote('');
      onNotify('Phiên bản nháp đã thay đổi, vui lòng đánh dấu lại trên phiên bản hiện tại.');
      return;
    }
    const note = popoverNote.trim();
    if (!note) {
      onNotify('Hãy nhập ghi chú muốn AI sửa đoạn này như thế nào.');
      return;
    }

    const targetVersionId = selectionPopover.sourceVersionId;
    if (selectionPopover.editingId) {
      updateVersionAnnotations(targetVersionId, (prev) =>
        prev.map((a) => (a.id === selectionPopover.editingId ? { ...a, note } : a))
      );
      onNotify('Đã cập nhật ghi chú chỉnh sửa.');
    } else {
      // Reject overlapping spans (adjacent spans where start === existing.end or end === existing.start are allowed)
      if (
        typeof selectionPopover.start === 'number' &&
        typeof selectionPopover.end === 'number'
      ) {
        const overlapping = resolvedSpans.find(
          (sp) =>
            selectionPopover.start! < sp.end && selectionPopover.end! > sp.start
        );
        if (overlapping) {
          onNotify(
            `Đoạn vừa chọn bị chồng lên đánh dấu #${overlapping.index}. Hãy chọn đoạn không trùng lặp (có thể sát kề nhau) hoặc sửa trực tiếp đánh dấu #${overlapping.index}.`
          );
          return;
        }
      }
      const createdNote: DraftRevisionNote = {
        id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        quote: selectionPopover.quote,
        note,
        start: selectionPopover.start,
        end: selectionPopover.end,
        createdAt: Date.now(),
      };
      updateVersionAnnotations(targetVersionId, (prev) => [...prev, createdNote]);
      onNotify('Đã đánh dấu đoạn văn & lưu ghi chú cho AI.');
    }

    setSelectionPopover(null);
    setPopoverNote('');
    window.getSelection()?.removeAllRanges();
  };

  const handleDeleteAnnotation = (annId: string) => {
    updateActiveVersionAnnotations((prev) => prev.filter((a) => a.id !== annId));
    if (selectionPopover?.editingId === annId) {
      setSelectionPopover(null);
      setPopoverNote('');
    }
  };

  // Auto-grow draft textarea so text never overflows outside the paper sheet
  useEffect(() => {
    const el = draftTextareaRef.current;
    if (!el) return;
    const resize = () => {
      el.style.height = 'auto';
      el.style.height = `${Math.max(460, el.scrollHeight)}px`;
    };
    resize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [
    activeVersion?.id,
    activeVersion?.content,
    paperMode,
    prefs.font,
    prefs.fontSize,
    prefs.lineHeight,
    prefs.pageWidth,
  ]);

  const nextVersionNumber = useMemo(() => {
    if (draftStore.versions.length === 0) return 1;
    return Math.max(...draftStore.versions.map((v) => v.versionNumber)) + 1;
  }, [draftStore.versions]);

  const chapterOutline: ChapterOutline = useMemo(
    () => ({
      ...EMPTY_CHAPTER_OUTLINE,
      ...(chapterId ? outline.chapters[chapterId] || {} : {}),
    }),
    [chapterId, outline.chapters]
  );

  const axisDisplay = useMemo(() => {
    const typeLabel = chapterOutline.axisType
      ? AXIS_LABELS[chapterOutline.axisType] || chapterOutline.axisType
      : '';
    const text = chapterOutline.chapterAxis.trim();
    if (typeLabel && text) return `${typeLabel}: ${text}`;
    return text || typeLabel;
  }, [chapterOutline.axisType, chapterOutline.chapterAxis]);

  const hasChapterPreview = Boolean(
    axisDisplay ||
    (Array.isArray(chapterOutline.scenes) && chapterOutline.scenes.length > 0) ||
    chapterOutline.roughEvents.trim() ||
    chapterOutline.setting.trim() ||
    chapterOutline.style.trim() ||
    chapterOutline.characters.trim() ||
    chapterOutline.logicNotes.trim() ||
    chapterOutline.chapterSummary.trim()
  );

  const fallbackPremisePreview =
    outline.premise.trim() || outline.worldSetting.trim() || outline.storyFramework.trim();

  const hasOutline = Boolean(hasChapterPreview || fallbackPremisePreview);

  // Create manual Version (empty, seeded from manuscript, or snapshot of current draft)
  const handleCreateManualVersion = (seedFromManuscript: boolean) => {
    if (!chapter) return;
    const baseVersions = mergeStoredWithMemory(chapter.id, draftStore.versions);
    const nextNum =
      baseVersions.length > 0
        ? Math.max(...baseVersions.map((v) => v.versionNumber)) + 1
        : 1;
    const now = Date.now();
    const newVersion: ChapterDraftVersion = {
      id: `v-${now}-${Math.random().toString(36).slice(2, 6)}`,
      versionNumber: nextNum,
      label: seedFromManuscript
        ? `Version ${nextNum} — Lấy từ bản chính`
        : `Version ${nextNum} — Tự viết`,
      source: 'user',
      content: seedFromManuscript
        ? htmlToPlainText(chapter.content || '')
        : activeVersion?.content || '',
      createdAt: now,
      updatedAt: now,
    };
    const nextStore: ChapterDraftStore = {
      activeVersionId: newVersion.id,
      versions: [...baseVersions, newVersion],
    };
    const ok = persistStore(chapter.id, nextStore);
    if (ok) {
      onNotify(`Đã tạo ${newVersion.label}.`);
    } else {
      onNotify('Đã tạo phiên bản trong bộ nhớ tạm nhưng không thể lưu vào bộ nhớ trình duyệt.');
    }
  };

  // Auto-save edits directly to the currently opened version, rebasing annotation offsets
  const handleEditActiveVersion = (nextContent: string, nextSelectionEnd?: number | null) => {
    if (!chapter || !activeVersion || locked) return;
    // Clear any pending selection popover so it cannot save stale offsets after text edits
    if (selectionPopover) {
      setSelectionPopover(null);
      setPopoverNote('');
    }
    const prevSel = lastTextareaSelRef.current;
    const editHint: TextEditHint | null =
      prevSel && typeof nextSelectionEnd === 'number'
        ? { prevStart: prevSel.start, prevEnd: prevSel.end, nextEnd: nextSelectionEnd }
        : null;
    if (typeof nextSelectionEnd === 'number') {
      lastTextareaSelRef.current = { start: nextSelectionEnd, end: nextSelectionEnd };
    }
    const baseVersions = mergeStoredWithMemory(chapter.id, draftStore.versions);
    const now = Date.now();
    const nextStore: ChapterDraftStore = {
      activeVersionId: activeVersion.id,
      versions: baseVersions.map((v) =>
        v.id === activeVersion.id
          ? {
            ...v,
            content: nextContent,
            annotations: Array.isArray(v.annotations)
              ? rebaseAnnotationsForEdit(v.content, nextContent, v.annotations, editHint)
              : v.annotations,
            updatedAt: now,
          }
          : v
      ),
    };
    persistStore(chapter.id, nextStore);
  };

  // Ask AI to write Version 1 (from outline) OR rewrite current draft -> Version N+1
  const handleAIGenerateOrRewrite = async (mode: 'generate_v1' | 'rewrite') => {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!project || !chapter || generating || locked) return;
    if (aiBusy) {
      onNotify(`Đang có tác vụ AI khác chạy (${activeAiTask || 'AI'}). Vui lòng chờ hoàn tất.`);
      return;
    }

    const MAX_DRAFT_PROMPT_CHARS = 20000;
    const targetChapterId = chapter.id;
    const baseVersion = activeVersion;
    const baseAnnotations = Array.isArray(baseVersion?.annotations) ? baseVersion!.annotations! : [];
    const instruction = aiPrompt.trim();

    if (mode === 'rewrite' && !instruction && baseAnnotations.length === 0) {
      onNotify('Hãy bôi đen đoạn cần sửa để gắn ghi chú, hoặc nhập yêu cầu chỉnh sửa cho AI.');
      return;
    }

    const chapterEvents = nodes.filter(
      (node) => node.type === 'event' && node.chapter === chapter.id
    );
    const referencedNodeNames = new Set<string>();
    const referencedNodeIds = new Set<string>();
    chapterEvents.forEach((event) => {
      [
        ...parseNodeList(event.charactersInvolved || event.characters),
        ...parseNodeList(event.itemsInvolved),
        ...parseNodeList(event.factionsInvolved),
        ...parseNodeList(event.location),
      ].forEach((value) => {
        referencedNodeNames.add(value.toLocaleLowerCase());
        referencedNodeIds.add(value);
      });
    });
    chapterOutline.scenes.forEach((scene) => {
      [
        ...(Array.isArray(scene.characters) ? scene.characters : []),
        scene.povCharacter || '',
        scene.setting || '',
      ]
        .filter(Boolean)
        .forEach((value) => referencedNodeNames.add(value.toLocaleLowerCase()));
    });
    const chapterRelatedNodes = nodes.filter(
      (node) =>
        referencedNodeNames.has(node.name.trim().toLocaleLowerCase()) ||
        referencedNodeIds.has(node.id)
    );

    // Extract characters participating in Chapter N scenes for Layer 3 character-tag filtering
    const chapterCastNames: string[] = [];
    if (Array.isArray(chapterOutline.scenes)) {
      chapterOutline.scenes.forEach((sc) => {
        if (Array.isArray(sc.characters)) chapterCastNames.push(...sc.characters);
        if (sc.povCharacter?.trim()) chapterCastNames.push(sc.povCharacter.trim());
      });
    }

    // Layer 2 (Micro-Results + Transition of N-1) & Layer 3 (Character-tag filtered history)
    const compressedHistory = buildCompressedChapterHistory(
      chapters,
      outline,
      chapter.chapterNumber,
      chapterCastNames,
      1500
    );

    // Style Primer: last ~250 words of Chapter N-1 (manuscript or latest draft) for smooth transition on v1
    let stylePrimerBlock = '';
    if (mode === 'generate_v1' && chapters.length > 0) {
      const prevChapter = chapters
        .filter((c) => c.chapterNumber < chapter.chapterNumber)
        .sort((a, b) => a.chapterNumber - b.chapterNumber)
        .pop();
      if (prevChapter) {
        let prevText = htmlToPlainText(prevChapter.content || '').trim();
        if (!prevText) {
          const prevStore = webStorage.getChapterDraftVersions(prevChapter.id);
          const latestPrevDraft = prevStore.versions[prevStore.versions.length - 1];
          prevText = (latestPrevDraft?.content || '').trim();
        }
        const trailing = extractTrailingWords(prevText, 250);
        if (trailing) {
          stylePrimerBlock =
            `\n\n[ĐOẠN MỒI VĂN PHONG — ~250 TỪ CUỐI CHƯƠNG ${prevChapter.chapterNumber} (để bắt nhịp chuyển cảnh mượt mà)]\n"""\n${trailing}\n"""`;
        }
      }
    }

    const historySection = compressedHistory
      ? `\n\n[LỊCH SỬ NÉN — KẾT QUẢ NHỎ & ĐIỂM NỐI CÁC CHƯƠNG TRƯỚC]\n${compressedHistory}`
      : '';

    const buildPromptWithOutline = (outlineText: string): string => {
      if (mode === 'generate_v1') {
        return (
          `${outlineText}${historySection}${stylePrimerBlock}\n\n` +
          `YÊU CẦU: Hãy dựa vào Khung cốt lõi (trong System Prompt), Lịch sử nén, Đoạn mồi văn phong (nếu có) và Dàn ý chương ở trên để viết bản nháp hoàn chỉnh (Version ${nextVersionNumber}) cho chương này.` +
          `${instruction ? `\nYêu cầu bổ sung của tác giả: ${instruction}` : ''}` +
          `\nHãy viết thẳng nội dung truyện hoàn chỉnh bằng tiếng Việt mượt mà, không thêm lời bình luận mở đầu hay kết thúc.`
        );
      }
      if (baseAnnotations.length > 0) {
        const { markedDraft, notesBlock } = buildAnnotatedDraftForAI(
          baseVersion?.content || '',
          baseAnnotations
        );
        return (
          `${outlineText}${historySection}\n\n` +
          `[BẢN NHÁP HIỆN TẠI — Version ${baseVersion?.versionNumber || 1}]\n"""\n${markedDraft}\n"""\n\n` +
          `[DANH SÁCH ĐOẠN ĐÁNH DẤU & GHI CHÚ SỬA (${baseAnnotations.length} đoạn)]\n${notesBlock}\n\n` +
          `${instruction ? `[YÊU CẦU CHUNG BỔ SUNG TỪ TÁC GIẢ]\n${instruction}\n\n` : ''}` +
          `YÊU CẦU: Hãy xem kỹ từng đoạn được đánh dấu <<<SỬA #i>>> ... <<<HẾT #i>>> cùng ghi chú chỉnh sửa tương ứng và viết lại thành phiên bản hoàn chỉnh mới. ` +
          `Giữ nguyên các đoạn không bị đánh dấu (chỉ chỉnh nhẹ câu nối nếu cần cho mượt), xóa sạch mọi thẻ <<<SỬA #i>>> / <<<HẾT #i>>> và trả thẳng toàn văn bản truyện hoàn chỉnh.`
        );
      }
      return (
        `${outlineText}${historySection}\n\n` +
        `[BẢN NHÁP HIỆN TẠI — Version ${baseVersion?.versionNumber || 1}]\n"""\n${baseVersion?.content || ''}\n"""\n\n` +
        `YÊU CẦU VIẾT LẠI TỪ TÁC GIẢ: ${instruction}\n` +
        `Hãy viết lại toàn bộ bản nháp thành phiên bản mới hoàn chỉnh (giữ nguyên các đoạn đã ổn và sửa sâu những chỗ tác giả yêu cầu), trả thẳng nội dung chương truyện không rào đón.`
      );
    };

    const savedInstructionSummary =
      mode === 'rewrite' && baseAnnotations.length > 0
        ? instruction
          ? `Sửa ${baseAnnotations.length} đoạn đánh dấu · ${instruction}`
          : `Sửa ${baseAnnotations.length} đoạn đã đánh dấu`
        : instruction;

    // Reserve budget for current chapter, draft, and revision instructions before adding optional references
    const coreOutlineBlock = buildOutlineContextBlock(
      project,
      chapter,
      outline,
      chapterOutline,
      chapterEvents,
      { maxRefChars: 0 }
    );
    const basePrompt = buildPromptWithOutline(coreOutlineBlock);
    const remainingRefBudget = Math.max(0, MAX_DRAFT_PROMPT_CHARS - basePrompt.length);
    const fullOutlineBlock =
      remainingRefBudget > 0
        ? buildOutlineContextBlock(
            project,
            chapter,
            outline,
            chapterOutline,
            chapterEvents,
            { maxRefChars: remainingRefBudget }
          )
        : coreOutlineBlock;
    const promptText = buildPromptWithOutline(fullOutlineBlock);

    if (promptText.length > MAX_DRAFT_PROMPT_CHARS) {
      onNotify(
        `Nội dung gửi AI (${promptText.length.toLocaleString('vi-VN')} ký tự) vượt giới hạn ${MAX_DRAFT_PROMPT_CHARS.toLocaleString('vi-VN')} ký tự. Hãy rút gọn bớt bản nháp hoặc dàn ý trước khi gửi.`
      );
      return;
    }

    // Layer 3 node relevance filter + Layer 1 cached storyCore
    const relevantNodes = selectRelevantNodesForChapter(
      nodes,
      chapterCastNames,
      `${chapter.title} ${fullOutlineBlock} ${compressedHistory} ${instruction}`
    );
    const contextualNodesById = new Map<string, StoryNode>();
    [...chapterEvents, ...chapterRelatedNodes, ...relevantNodes].forEach((node) => {
      contextualNodesById.set(node.id, node);
    });
    const storyCorePayload = buildStoryCorePayload(outline);

    setGenerating(true);
    onAiTaskChange?.(mode === 'generate_v1' ? 'Viết nháp v1' : 'AI viết lại nháp');
    try {
      const res = await webApi.chatWithAI({
        mode: mode === 'generate_v1' ? 'web_draft_write' : 'web_draft_rewrite',
        messages: [{ role: 'user', content: promptText }],
        projectContext: {
          projectId: project.isLocalOnly ? undefined : project.id,
          projectTitle: project.title,
          chapterNumber: chapter.chapterNumber,
          chapterTitle: chapter.title,
          chapterDesc: chapter.desc,
          storyCore: storyCorePayload,
          nodes: Array.from(contextualNodesById.values()),
        },
      });

      const generatedText = stripRewriteMarkers(res.data?.message || '');
      if (!generatedText) {
        onNotify('AI chưa trả về nội dung bản nháp. Vui lòng thử lại.');
        return;
      }

      const latestVersions =
        activeChapterIdRef.current === targetChapterId
          ? mergeStoredWithMemory(targetChapterId, draftStore.versions)
          : webStorage.getChapterDraftVersions(targetChapterId).versions;
      const nextNum =
        latestVersions.length > 0
          ? Math.max(...latestVersions.map((v) => v.versionNumber)) + 1
          : 1;
      const now = Date.now();
      const created: ChapterDraftVersion = {
        id: `v-${now}-${Math.random().toString(36).slice(2, 6)}`,
        versionNumber: nextNum,
        label:
          mode === 'generate_v1'
            ? `Version ${nextNum} — AI khởi tạo`
            : `Version ${nextNum} — AI viết lại`,
        source: mode === 'generate_v1' ? 'ai' : 'ai-rewrite',
        instruction: savedInstructionSummary || undefined,
        annotations: [],
        content: generatedText,
        createdAt: now,
        updatedAt: now,
      };
      const nextStore: ChapterDraftStore = {
        activeVersionId: created.id,
        versions: [...latestVersions, created],
      };
      const ok = persistStore(targetChapterId, nextStore);
      if (activeChapterIdRef.current === targetChapterId) {
        setAiPrompt('');
      }
      if (ok) {
        onNotify(`Đã tạo ${created.label} (${countWords(generatedText).toLocaleString('vi-VN')} từ).`);
      } else {
        onNotify(`Đã tạo ${created.label} trong bộ nhớ tạm nhưng không thể lưu vào trình duyệt.`);
      }
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Không thể gọi AI viết nháp lúc này.');
    } finally {
      setGenerating(false);
      onAiTaskChange?.(null);
    }
  };

  const handleDeleteVersion = (versionId: string) => {
    if (!chapter || locked) return;
    const baseVersions = mergeStoredWithMemory(chapter.id, draftStore.versions);
    const remaining = baseVersions.filter((v) => v.id !== versionId);
    const nextActive =
      draftStore.activeVersionId === versionId
        ? remaining.length > 0
          ? remaining[remaining.length - 1].id
          : null
        : draftStore.activeVersionId;
    const ok = persistStore(chapter.id, { activeVersionId: nextActive, versions: remaining });
    onNotify(ok ? 'Đã xóa phiên bản nháp.' : 'Đã xóa tạm nhưng không thể cập nhật bộ nhớ trình duyệt.');
  };

  const handlePublish = async () => {
    if (!chapter || !activeVersion || publishing || locked) return;
    if (!activeVersion.content.trim()) {
      onNotify('Bản nháp đang trống, chưa có nội dung để lưu vào bản chính.');
      return;
    }
    if (
      htmlToPlainText(chapter.content || '').trim().length > 0 &&
      !window.confirm(
        `Ghi đè nội dung Bản chính của "${chapter.title || `Chương ${chapter.chapterNumber}`}" bằng Version ${activeVersion.versionNumber}?`
      )
    ) {
      return;
    }
    setPublishing(true);
    try {
      await onPublishToManuscript(activeVersion.content, chapter.id);
    } finally {
      setPublishing(false);
    }
  };

  if (!project || !chapter) {
    return (
      <div className="editor-scroll-area">
        <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-muted)' }}>
          Chưa có chương nào được chọn để viết nháp.
        </div>
      </div>
    );
  }

  const sourceBadge = (src: ChapterDraftVersion['source']) => {
    if (src === 'ai') return 'AI';
    if (src === 'ai-rewrite') return 'AI sửa';
    return 'Tự sửa';
  };

  return (
    <div className="editor-scroll-area">
      <div className={`draft-workspace width-${prefs.pageWidth}`}>
        {/* TOP HEADER & OUTLINE SUMMARY */}
        <div className="card" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Phòng viết nháp · {chapter.title || `Chương ${chapter.chapterNumber}`}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                Tự động lưu phiên bản mới nhất khi bạn dừng giữa chừng. Khi hài lòng, bấm “Lưu vào bản chính”.
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="icon-btn bordered"
                onClick={() => setShowOutlinePreview((v) => !v)}
              >
                {showOutlinePreview ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                <span>Dàn ý chương</span>
              </button>
              <button type="button" className="icon-btn bordered" onClick={onOpenOutline}>
                <Compass size={14} /> Sửa dàn ý
              </button>
            </div>
          </div>

          {showOutlinePreview && (
            <div className="draft-outline-preview">
              {hasOutline ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  {axisDisplay && (
                    <div><strong>Trục liên kết:</strong> {axisDisplay}</div>
                  )}
                  {chapterOutline.setting.trim() && (
                    <div><strong>Bối cảnh (cũ):</strong> {chapterOutline.setting.trim()}</div>
                  )}
                  {chapterOutline.style.trim() && (
                    <div><strong>Văn phong (cũ):</strong> {chapterOutline.style.trim()}</div>
                  )}
                  {chapterOutline.characters.trim() && (
                    <div><strong>Nhân vật (cũ):</strong> {chapterOutline.characters.trim()}</div>
                  )}
                  {Array.isArray(chapterOutline.scenes) && chapterOutline.scenes.length > 0 ? (
                    <div>
                      <strong>Các cảnh ({chapterOutline.scenes.length}):</strong>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 3, paddingLeft: 8 }}>
                        {chapterOutline.scenes.map((sc, i) => {
                          const detail =
                            sc.eventAndPurpose || sc.summary || sc.setting || sc.settingAndCast || '';
                          const castList = Array.isArray(sc.characters) ? sc.characters.filter(Boolean) : [];
                          return (
                            <div key={sc.id}>
                              {i + 1}. <strong>{sc.title || `Cảnh ${i + 1}`}</strong>
                              {sc.povCharacter ? ` [POV: ${sc.povCharacter}]` : ''}
                              {castList.length > 0 ? ` (${castList.join(', ')})` : ''}
                              {detail ? ` — ${detail}` : ''}
                              {sc.microResult ? ` (Kết quả: ${sc.microResult})` : ''}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    chapterOutline.roughEvents.trim() && (
                      <div style={{ whiteSpace: 'pre-wrap' }}>
                        <strong>Sự kiện thô:</strong> {chapterOutline.roughEvents.trim()}
                      </div>
                    )
                  )}
                  {chapterOutline.chapterSummary.trim() && (
                    <div><strong>Kết quả tổng cuối chương:</strong> {chapterOutline.chapterSummary.trim()}</div>
                  )}
                  {chapterOutline.logicNotes.trim() && (
                    <div><strong>Ghi chú logic (cũ):</strong> {chapterOutline.logicNotes.trim()}</div>
                  )}
                  {!hasChapterPreview && fallbackPremisePreview && (
                    <div><strong>Tiền đề truyện:</strong> {fallbackPremisePreview}</div>
                  )}
                </div>
              ) : (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  Chưa có dàn ý cho chương này. Bạn có thể bấm “Sửa dàn ý” để điền trục liên kết, danh sách cảnh và kết quả tổng của chương trước khi nhờ AI viết Version 1.
                </div>
              )}
            </div>
          )}
        </div>

        {/* PERSISTENT SAVE ERROR BANNER */}
        {draftSaveError && (
          <div
            className="auth-error"
            style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}
          >
            <span>
              Không thể lưu bản nháp vào bộ nhớ trình duyệt (bộ nhớ đầy hoặc bị chặn). Dữ liệu vẫn được giữ trong bộ nhớ tạm.
            </span>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="icon-btn bordered"
                style={{ height: 28, fontSize: 12 }}
                onClick={() => {
                  const ok = persistStore(chapter.id, draftStore);
                  onNotify(
                    ok
                      ? 'Đã lưu bản nháp vào bộ nhớ trình duyệt.'
                      : 'Vẫn không thể lưu bản nháp.'
                  );
                }}
              >
                Thử lưu lại
              </button>
              {activeVersion && (
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ height: 28, fontSize: 12 }}
                  onClick={() => {
                    if (!navigator.clipboard?.writeText) {
                      onNotify('Trình duyệt không hỗ trợ sao chép tự động.');
                      return;
                    }
                    void navigator.clipboard
                      .writeText(activeVersion.content)
                      .then(() => onNotify('Đã sao chép bản nháp hiện tại.'))
                      .catch(() => onNotify('Không thể sao chép bản nháp.'));
                  }}
                >
                  Sao chép
                </button>
              )}
            </div>
          </div>
        )}

        {/* VERSION HISTORY BAR */}
        <div className="draft-version-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 1 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>
              <History size={13} /> Phiên bản:
            </span>
            {draftStore.versions.map((ver) => {
              const isSelected = ver.id === activeVersion?.id;
              return (
                <div key={ver.id} className={`version-pill ${isSelected ? 'active' : ''}`}>
                  <button
                    type="button"
                    className="version-pill-btn"
                    onClick={() =>
                      persistStore(chapter.id, { ...draftStore, activeVersionId: ver.id })
                    }
                  >
                    <strong>v{ver.versionNumber}</strong>
                    <span className="version-source-tag">{sourceBadge(ver.source)}</span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                      {countWords(ver.content)} từ · {formatTime(ver.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="version-del-btn"
                    title={`Xóa Version ${ver.versionNumber}`}
                    disabled={locked || generating}
                    onClick={() => {
                      if (window.confirm(`Xóa Version ${ver.versionNumber}?`)) {
                        handleDeleteVersion(ver.id);
                      }
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              );
            })}
            {draftStore.versions.length === 0 && (
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Chưa có bản nháp nào
              </span>
            )}
          </div>

          {activeVersion && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="icon-btn bordered"
                disabled={locked || generating}
                title="Lưu bản chỉnh sửa hiện tại thành một phiên bản mới"
                onClick={() => handleCreateManualVersion(false)}
              >
                <GitBranch size={13} /> Chốt thành v{nextVersionNumber}
              </button>
              <button
                type="button"
                className="primary-btn"
                disabled={locked || generating || publishing}
                onClick={() => void handlePublish()}
              >
                {publishing ? (
                  <>
                    <Loader2 size={14} className="spin" /> Đang lưu...
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} /> Lưu vào bản chính
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* AI GENERATE V1 / AI REWRITE -> VN+1 BAR */}
        <div className="card" style={{ marginBottom: 14 }}>
          {!activeVersion ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                Bắt đầu Version 1 cho {chapter.title || `Chương ${chapter.chapterNumber}`}
              </div>
              <textarea
                className="outline-textarea"
                rows={2}
                value={aiPrompt}
                disabled={!user || generating || locked}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder={
                  !user
                    ? 'Chế độ ngoại tuyến không hỗ trợ AI viết nháp. Hãy đăng nhập hoặc bấm "Tự viết Version 1".'
                    : 'Ghi chú thêm cho AI (tùy chọn) — VD: Viết khoảng 1000 từ, mở đầu bằng cảnh đối thoại căng thẳng...'
                }
              />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={!user || generating || locked}
                  title={!user ? 'Chế độ ngoại tuyến không hỗ trợ AI viết nháp — vui lòng đăng nhập' : undefined}
                  onClick={() => void handleAIGenerateOrRewrite('generate_v1')}
                >
                  {generating ? (
                    <>
                      <Loader2 size={14} className="spin" /> AI đang viết Version 1...
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> {!user ? 'AI viết nháp (cần đăng nhập)' : 'Nhờ AI viết nháp (Version 1)'}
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
                    Đăng nhập để dùng AI
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn bordered"
                  disabled={generating || locked}
                  onClick={() => handleCreateManualVersion(false)}
                >
                  <PenLine size={13} /> Tự viết Version 1
                </button>
                {htmlToPlainText(chapter.content || '').trim().length > 0 && (
                  <button
                    type="button"
                    className="icon-btn bordered"
                    disabled={generating || locked}
                    onClick={() => handleCreateManualVersion(true)}
                  >
                    Lấy từ bản chính làm Version 1
                  </button>
                )}
              </div>
            </div>
          ) : (
            <form
              style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
              onSubmit={(e) => {
                e.preventDefault();
                void handleAIGenerateOrRewrite('rewrite');
              }}
            >
              <input
                className="text-input"
                style={{ flex: 1, minWidth: 220 }}
                value={aiPrompt}
                disabled={!user || generating || locked}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder={
                  !user
                    ? 'Chế độ ngoại tuyến không hỗ trợ AI viết lại — vui lòng đăng nhập.'
                    : activeAnnotations.length > 0
                      ? `Đã có ${activeAnnotations.length} đoạn đánh dấu · Nhập thêm yêu cầu chung (tùy chọn) rồi bấm AI viết lại...`
                      : `Bôi đen đoạn cần sửa bên dưới hoặc nhập yêu cầu chung để AI viết lại thành v${nextVersionNumber}...`
                }
              />
              <button
                type="submit"
                className="primary-btn"
                disabled={!user || generating || locked || (!aiPrompt.trim() && activeAnnotations.length === 0)}
                title={!user ? 'Chế độ ngoại tuyến không hỗ trợ AI viết lại — vui lòng đăng nhập' : undefined}
              >
                {generating ? (
                  <>
                    <Loader2 size={14} className="spin" /> Đang viết lại...
                  </>
                ) : (
                  <>
                    <Send size={13} />{' '}
                    {activeAnnotations.length > 0
                      ? `AI sửa ${activeAnnotations.length} đoạn → v${nextVersionNumber}`
                      : `AI viết lại → v${nextVersionNumber}`}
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
            </form>
          )}
        </div>

        {/* ANNOTATIONS PANEL (HIGHLIGHTED PASSAGES + REVISION NOTES) */}
        {activeVersion && activeAnnotations.length > 0 && (
          <div className="draft-annotations-panel">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, color: 'var(--accent)' }}>
                <Highlighter size={14} />
                Đoạn đánh dấu cần AI sửa ở v{activeVersion.versionNumber} ({activeAnnotations.length})
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={() => setPaperMode((m) => (m === 'review' ? 'edit' : 'review'))}
                >
                  {paperMode === 'review' ? (
                    <>
                      <PenLine size={12} /> Quay lại sửa chữ
                    </>
                  ) : (
                    <>
                      <Eye size={12} /> Xem đoạn bôi vàng
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ height: 26, fontSize: 11.5, color: 'var(--danger)' }}
                  disabled={locked || generating}
                  onClick={() => updateActiveVersionAnnotations(() => [])}
                >
                  Xóa hết
                </button>
              </div>
            </div>

            {activeAnnotations.map((ann, idx) => (
              <div key={ann.id} className="draft-annotation-item">
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flex: 1, minWidth: 0 }}>
                    <span className="draft-annotation-badge">#{idx + 1}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="draft-annotation-quote">“{ann.quote}”</div>
                      {unresolvedAnnotationIds.has(ann.id) && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                          Vị trí gốc trong văn bản đã thay đổi (AI vẫn nhận trích đoạn & ghi chú này).
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 22, padding: '0 4px', color: 'var(--danger)' }}
                    disabled={locked || generating}
                    title="Xóa đánh dấu này"
                    onClick={() => handleDeleteAnnotation(ann.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <input
                  className="text-input"
                  style={{ height: 30, fontSize: 12.5 }}
                  value={ann.note}
                  readOnly={locked || generating}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateActiveVersionAnnotations((prev) =>
                      prev.map((item) => (item.id === ann.id ? { ...item, note: val } : item))
                    );
                  }}
                  placeholder="Ghi chú muốn AI sửa đoạn này như thế nào..."
                />
              </div>
            ))}
          </div>
        )}

        {/* DRAFT PAPER EDITOR */}
        {activeVersion && (
          <article
            className={`paper-sheet width-${prefs.pageWidth}${prefs.paperStyle !== 'auto' ? ` paper-${prefs.paperStyle}` : ''
              }`}
            style={{ maxWidth: '100%', minHeight: 460 }}
          >
            <div className="chapter-eyebrow" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span>
                {activeVersion.label} · {countWords(activeVersion.content).toLocaleString('vi-VN')} từ
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div className="mode-switcher" style={{ padding: 2 }}>
                  <button
                    type="button"
                    className={`mode-btn ${paperMode === 'edit' ? 'active' : ''}`}
                    style={{ height: 24, fontSize: 11.5, padding: '0 8px' }}
                    onClick={() => setPaperMode('edit')}
                  >
                    <PenLine size={11} /> Sửa chữ
                  </button>
                  <button
                    type="button"
                    className={`mode-btn ${paperMode === 'review' ? 'active' : ''}`}
                    style={{ height: 24, fontSize: 11.5, padding: '0 8px' }}
                    onClick={() => setPaperMode('review')}
                  >
                    <Highlighter size={11} /> Đọc & đánh dấu
                    {activeAnnotations.length > 0 ? ` (${activeAnnotations.length})` : ''}
                  </button>
                </div>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)', textTransform: 'none', letterSpacing: 0 }}>
                  Lưu lúc {formatTime(activeVersion.updatedAt)}
                </span>
              </div>
            </div>

            <div
              style={{
                fontSize: 12,
                color: 'var(--text-muted)',
                marginBottom: 10,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Highlighter size={12} color="var(--accent)" />
              <span>
                Bôi đen bất kỳ đoạn văn nào chưa ưng ý để mở hộp ghi chú sửa cho AI (hoạt động ở cả hai chế độ).
              </span>
            </div>

            {activeVersion.instruction && (
              <div
                style={{
                  fontSize: 12.5,
                  color: 'var(--text-secondary)',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 8,
                  padding: '6px 10px',
                  marginBottom: 12,
                }}
              >
                <strong>Yêu cầu phiên bản này:</strong> {activeVersion.instruction}
              </div>
            )}

            {paperMode === 'review' ? (
              <div
                ref={readSurfaceRef}
                className={`draft-read-surface font-${prefs.font}`}
                style={{
                  fontSize: `${prefs.fontSize}px`,
                  lineHeight: prefs.lineHeight,
                  opacity: generating ? 0.65 : 1,
                }}
                onMouseUp={handleReadSurfaceSelection}
              >
                {(() => {
                  const text = activeVersion.content || '';
                  if (!text) {
                    return (
                      <span style={{ color: 'var(--text-muted)' }}>
                        Chưa có nội dung bản nháp. Chuyển sang “Sửa chữ” hoặc nhờ AI tạo Version 1.
                      </span>
                    );
                  }
                  if (resolvedSpans.length === 0) return text;
                  const nodesList: React.ReactNode[] = [];
                  let cursor = 0;
                  resolvedSpans.forEach((sp) => {
                    if (sp.start > cursor) {
                      nodesList.push(
                        <React.Fragment key={`t-${cursor}`}>
                          {text.slice(cursor, sp.start)}
                        </React.Fragment>
                      );
                    }
                    nodesList.push(
                      <mark
                        key={sp.annotation.id}
                        className="draft-highlight-mark"
                        title={`Ghi chú #${sp.index}: ${sp.annotation.note}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          const coords = clampPopoverCoords(e.clientX - 40, e.clientY);
                          setPopoverNote(sp.annotation.note);
                          setSelectionPopover({
                            sourceVersionId: activeVersion.id,
                            quote: sp.annotation.quote,
                            start: sp.start,
                            end: sp.end,
                            top: coords.top,
                            left: coords.left,
                            editingId: sp.annotation.id,
                          });
                        }}
                      >
                        {text.slice(sp.start, sp.end)}
                        <span className="draft-highlight-num" data-ignore-selection="true">
                          #{sp.index}
                        </span>
                      </mark>
                    );
                    cursor = sp.end;
                  });
                  if (cursor < text.length) {
                    nodesList.push(
                      <React.Fragment key={`t-end`}>{text.slice(cursor)}</React.Fragment>
                    );
                  }
                  return nodesList;
                })()}
              </div>
            ) : (
              <textarea
                ref={draftTextareaRef}
                className={`manuscript-textarea font-${prefs.font}`}
                style={{
                  fontSize: `${prefs.fontSize}px`,
                  lineHeight: prefs.lineHeight,
                  opacity: generating ? 0.65 : 1,
                }}
                readOnly={locked || generating}
                value={activeVersion.content}
                onSelect={(e) => {
                  lastTextareaSelRef.current = {
                    start: e.currentTarget.selectionStart ?? 0,
                    end: e.currentTarget.selectionEnd ?? 0,
                  };
                }}
                onKeyDown={(e) => {
                  lastTextareaSelRef.current = {
                    start: e.currentTarget.selectionStart ?? 0,
                    end: e.currentTarget.selectionEnd ?? 0,
                  };
                }}
                onBeforeInput={(e) => {
                  lastTextareaSelRef.current = {
                    start: e.currentTarget.selectionStart ?? 0,
                    end: e.currentTarget.selectionEnd ?? 0,
                  };
                }}
                onChange={(e) =>
                  handleEditActiveVersion(e.target.value, e.currentTarget.selectionEnd)
                }
                onMouseUp={(e) => {
                  lastTextareaSelRef.current = {
                    start: e.currentTarget.selectionStart ?? 0,
                    end: e.currentTarget.selectionEnd ?? 0,
                  };
                  handleTextareaSelection(e);
                }}
                placeholder="Chỉnh sửa trực tiếp bản nháp tại đây. Bôi đen bất kỳ đoạn nào để gắn ghi chú sửa cho AI..."
                spellCheck
              />
            )}
          </article>
        )}

        {/* FLOATING HIGHLIGHT NOTE POPOVER */}
        {selectionPopover && (
          <form
            className="draft-selection-popover"
            style={{ top: selectionPopover.top, left: selectionPopover.left }}
            onSubmit={handleSavePopoverAnnotation}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 700, color: 'var(--accent)' }}>
                <Highlighter size={13} />
                {selectionPopover.editingId ? 'Sửa ghi chú đánh dấu' : 'Đánh dấu đoạn cần AI sửa'}
              </span>
              <button
                type="button"
                className="icon-btn"
                style={{ height: 22, padding: '0 4px' }}
                onClick={() => {
                  setSelectionPopover(null);
                  setPopoverNote('');
                }}
                aria-label="Đóng hộp ghi chú"
              >
                <X size={13} />
              </button>
            </div>

            <div className="draft-selection-quote">“{selectionPopover.quote}”</div>

            <textarea
              className="outline-textarea"
              rows={2}
              autoFocus
              value={popoverNote}
              onChange={(e) => setPopoverNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setSelectionPopover(null);
                  setPopoverNote('');
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  handleSavePopoverAnnotation(e);
                }
              }}
              placeholder="Bạn muốn AI sửa đoạn này như thế nào? (VD: Giảm kịch tính, thêm miêu tả ánh mắt, đổi lời thoại tự nhiên hơn...)"
            />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              {selectionPopover.editingId ? (
                <button
                  type="button"
                  className="icon-btn bordered"
                  style={{ height: 28, fontSize: 11.5, color: 'var(--danger)' }}
                  onClick={() => handleDeleteAnnotation(selectionPopover.editingId!)}
                >
                  <Trash2 size={12} /> Xóa
                </button>
              ) : (
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Ctrl+Enter để lưu</span>
              )}
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ height: 28, fontSize: 12 }}
                  onClick={() => {
                    setSelectionPopover(null);
                    setPopoverNote('');
                  }}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="primary-btn"
                  style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                  disabled={!popoverNote.trim()}
                >
                  {selectionPopover.editingId ? 'Cập nhật' : 'Lưu ghi chú'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
