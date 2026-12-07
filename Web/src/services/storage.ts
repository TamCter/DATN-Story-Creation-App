import type {
  AuthUser,
  ChapterDraftStore,
  ChapterOutline,
  DailyGoalState,
  EditorPreferences,
  OutlineReferenceItem,
  PersistedChapterAnalysis,
  ProjectOutline,
  StoryChapter,
  StoryProject,
} from '../types/story';
import { parseStringList } from '../constants/nodeOptions';
import { serializeSceneCharacterRoles } from '../utils/sceneEventFields';

const KEYS = {
  AUTH_TOKEN: 'story_web_auth_token',
  AUTH_USER: 'story_web_auth_user',
  PREFS: 'story_web_editor_prefs_v2',
  GOAL: 'story_web_daily_goal',
  LOCAL_PROJECTS: 'story_web_local_projects',
  LOCAL_CHAPTERS_PREFIX: 'story_web_local_chapters_',
  DRAFTS_PREFIX: 'story_web_draft_',
  OUTLINE_PREFIX: 'story_web_outline_',
  CHAPTER_VERSIONS_PREFIX: 'story_web_versions_',
  CHAPTER_ANALYSIS_PREFIX: 'story_web_analysis_',
  OUTLINE_CHAPTER_UI_PREFIX: 'story_web_outline_chapter_ui_',
  LAST_PROJECT_ID: 'story_web_last_project_id',
  LAST_CHAPTER_ID: 'story_web_last_chapter_id',
};

export interface OutlineChapterUiState {
  collapsedChapters: Record<string, boolean>;
  savedChapterEventSignatures: Record<string, string>;
}

export function serializeDraftNodeCanonical(n: {
  id?: string;
  savedNodeId?: string;
  type?: string;
  name?: string;
  role?: string;
  subType?: string;
  status?: string;
  statusEvent?: string;
  desc?: string;
  goals?: string;
  speechStyle?: string;
  gender?: string;
  dob?: string;
  age?: string;
  birthplace?: string;
  weapon?: string;
  personality?: string;
  alignment?: string;
  leader?: string;
  leaderOverride?: boolean;
  headquarters?: string;
  seniorMembers?: string;
  seniorMembersOverride?: boolean;
  members?: string;
  membersOverride?: boolean;
  subFactions?: string;
  motto?: string;
  region?: string;
  ruler?: string;
  climate?: string;
  terrain?: string;
  dangerLevel?: string;
  rarity?: string;
  holderOrLocation?: string;
  origin?: string;
  element?: string;
}): string {
  return JSON.stringify({
    id: n.id ?? '',
    savedNodeId: n.savedNodeId ?? '',
    type: n.type ?? 'character',
    name: n.name ?? '',
    role: n.role ?? '',
    subType: n.subType ?? '',
    status: n.status ?? '',
    statusEvent: n.statusEvent ?? '',
    desc: n.desc ?? '',
    goals: n.goals ?? '',
    speechStyle: n.speechStyle ?? '',
    gender: n.gender ?? '',
    dob: n.dob ?? '',
    age: n.age ?? '',
    birthplace: n.birthplace ?? '',
    weapon: n.weapon ?? '',
    personality: n.personality ?? '',
    alignment: n.alignment ?? '',
    leader: n.leader ?? '',
    leaderOverride: n.leaderOverride ?? false,
    headquarters: n.headquarters ?? '',
    seniorMembers: n.seniorMembers ?? '',
    seniorMembersOverride: n.seniorMembersOverride ?? false,
    members: n.members ?? '',
    membersOverride: n.membersOverride ?? false,
    subFactions: n.subFactions ?? '',
    motto: n.motto ?? '',
    region: n.region ?? '',
    ruler: n.ruler ?? '',
    climate: n.climate ?? '',
    terrain: n.terrain ?? '',
    dangerLevel: n.dangerLevel ?? '',
    rarity: n.rarity ?? '',
    holderOrLocation: n.holderOrLocation ?? '',
    origin: n.origin ?? '',
    element: n.element ?? '',
  });
}

export const EMPTY_CHAPTER_OUTLINE: ChapterOutline = {
  axisType: '',
  chapterAxis: '',
  scenes: [],
  chapterSummary: '',
  setting: '',
  style: '',
  characters: '',
  roughEvents: '',
  logicNotes: '',
};

export const EMPTY_PROJECT_OUTLINE: ProjectOutline = {
  premise: '',
  worldSetting: '',
  writingStyle: '',
  storyLogic: '',
  draftNodes: [],
  draftLinks: [],
  characterProfiles: '',
  characterGoals: '',
  relationshipsAndFactions: '',
  referenceItems: [],
  realWorldRefs: '',
  inspirationRefs: '',
  storyFramework: '',
  characterOverview: '',
  chapters: {},
};

export const DEFAULT_PREFS: EditorPreferences = {
  theme: 'dark',
  paperStyle: 'auto',
  font: 'serif',
  fontSize: 18,
  lineHeight: 1.85,
  pageWidth: 'medium',
  tabIndent: true,
};

export const DEFAULT_GOAL: DailyGoalState = {
  targetWords: 1000,
  history: {},
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeReadRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWrite(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore blocked storage
  }
}

function normalizeStringList(value: unknown): string[] {
  if (typeof value === 'string') return parseStringList(value);
  if (Array.isArray(value)) {
    return parseStringList(value.filter((item): item is string => typeof item === 'string'));
  }
  return [];
}

export function getTodayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeProjectOutline(raw: unknown): ProjectOutline {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...EMPTY_PROJECT_OUTLINE, chapters: {} };
  }
  const stored = raw as Partial<ProjectOutline>;
  const rawChapters =
    stored.chapters && typeof stored.chapters === 'object' && !Array.isArray(stored.chapters)
      ? (stored.chapters as Record<string, unknown>)
      : {};
  const chaptersMap: Record<string, ChapterOutline> = {};
  for (const [chId, rawCh] of Object.entries(rawChapters)) {
    if (!rawCh || typeof rawCh !== 'object' || Array.isArray(rawCh)) continue;
    const obj = rawCh as Record<string, unknown>;
    const rawScenes = Array.isArray(obj.scenes) ? obj.scenes : [];
    const scenes = rawScenes
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && !Array.isArray(s)))
      .map((s, idx) => {
        const legacySummary = typeof s.summary === 'string' ? s.summary : '';
        const eventAndPurpose =
          typeof s.eventAndPurpose === 'string' ? s.eventAndPurpose : legacySummary;
        const legacySettingAndCast = typeof s.settingAndCast === 'string' ? s.settingAndCast : '';
        const setting = typeof s.setting === 'string' ? s.setting : legacySettingAndCast;
        const characters = Array.isArray(s.characters)
          ? s.characters
              .filter((c): c is string => typeof c === 'string')
              .map((c) => c.trim())
              .filter(Boolean)
          : [];
        const povCharacter = typeof s.povCharacter === 'string' ? s.povCharacter.trim() : '';
        return {
          id: typeof s.id === 'string' && s.id.trim() ? s.id : `sc-norm-${idx}`,
          title: typeof s.title === 'string' ? s.title : '',
          setting,
          characters,
          povCharacter,
          settingAndCast: legacySettingAndCast,
          eventAndPurpose,
          microResult: typeof s.microResult === 'string' ? s.microResult : '',
          transition: typeof s.transition === 'string' ? s.transition : '',
          eventType: typeof s.eventType === 'string' ? s.eventType : '',
          importance: typeof s.importance === 'string' ? s.importance : '',
          time: typeof s.time === 'string' ? s.time : '',
          location: typeof s.location === 'string' ? s.location : '',
          arcName: typeof s.arcName === 'string' ? s.arcName : '',
          cause: typeof s.cause === 'string' ? s.cause : '',
          conflict: typeof s.conflict === 'string' ? s.conflict : '',
          outcome: typeof s.outcome === 'string' ? s.outcome : '',
          consequences: typeof s.consequences === 'string' ? s.consequences : '',
          impact: typeof s.impact === 'string' ? s.impact : '',
          characterRoles: serializeSceneCharacterRoles(s.characterRoles, characters),
          itemsInvolved: normalizeStringList(s.itemsInvolved),
          factionsInvolved: normalizeStringList(s.factionsInvolved),
          timelineType: typeof s.timelineType === 'string' ? s.timelineType : '',
          summary: legacySummary,
        };
      });
    const validAxis =
      obj.axisType === 'time_space' ||
      obj.axisType === 'emotion_theme' ||
      obj.axisType === 'hidden_causality'
        ? obj.axisType
        : '';
    chaptersMap[chId] = {
      axisType: validAxis,
      chapterAxis: typeof obj.chapterAxis === 'string' ? obj.chapterAxis : '',
      scenes,
      chapterSummary: typeof obj.chapterSummary === 'string' ? obj.chapterSummary : '',
      setting: typeof obj.setting === 'string' ? obj.setting : '',
      style: typeof obj.style === 'string' ? obj.style : '',
      characters: typeof obj.characters === 'string' ? obj.characters : '',
      roughEvents: typeof obj.roughEvents === 'string' ? obj.roughEvents : '',
      logicNotes: typeof obj.logicNotes === 'string' ? obj.logicNotes : '',
      updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : undefined,
    };
  }
  const legacyFramework = typeof stored.storyFramework === 'string' ? stored.storyFramework : '';
  const legacyCharOverview =
    typeof stored.characterOverview === 'string' ? stored.characterOverview : '';
  const rawDraftNodes: unknown[] = Array.isArray(stored.draftNodes) ? stored.draftNodes : [];
  const draftNodes = rawDraftNodes
    .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object' && !Array.isArray(n)))
    .map((n, idx) => {
      const t =
        n.type === 'character' || n.type === 'faction' || n.type === 'location' || n.type === 'item'
          ? n.type
          : 'character';
      return {
        id: typeof n.id === 'string' && n.id.trim() ? n.id : `dn-norm-${idx}`,
        ...(typeof n.savedNodeId === 'string' && n.savedNodeId.trim()
          ? { savedNodeId: n.savedNodeId.trim() }
          : {}),
        type: t as 'character' | 'faction' | 'location' | 'item',
        name: typeof n.name === 'string' ? n.name : '',
        role: typeof n.role === 'string' ? n.role : '',
        subType: typeof n.subType === 'string' ? n.subType : '',
        status: typeof n.status === 'string' ? n.status : '',
        statusEvent: typeof n.statusEvent === 'string' ? n.statusEvent : '',
        desc: typeof n.desc === 'string' ? n.desc : '',
        goals: typeof n.goals === 'string' ? n.goals : '',
        speechStyle: typeof n.speechStyle === 'string' ? n.speechStyle : '',
        gender: typeof n.gender === 'string' ? n.gender : '',
        dob: typeof n.dob === 'string' ? n.dob : '',
        age: typeof n.age === 'string' ? n.age : '',
        birthplace: typeof n.birthplace === 'string' ? n.birthplace : '',
        weapon: typeof n.weapon === 'string' ? n.weapon : '',
        personality: typeof n.personality === 'string' ? n.personality : '',
        alignment: typeof n.alignment === 'string' ? n.alignment : '',
        leader: typeof n.leader === 'string' ? n.leader : '',
        leaderOverride: typeof n.leaderOverride === 'boolean' ? n.leaderOverride : false,
        headquarters: typeof n.headquarters === 'string' ? n.headquarters : '',
        seniorMembers: typeof n.seniorMembers === 'string' ? n.seniorMembers : '',
        seniorMembersOverride:
          typeof n.seniorMembersOverride === 'boolean' ? n.seniorMembersOverride : false,
        members: typeof n.members === 'string' ? n.members : '',
        membersOverride: typeof n.membersOverride === 'boolean' ? n.membersOverride : false,
        subFactions: typeof n.subFactions === 'string' ? n.subFactions : '',
        motto: typeof n.motto === 'string' ? n.motto : '',
        region: typeof n.region === 'string' ? n.region : '',
        ruler: typeof n.ruler === 'string' ? n.ruler : '',
        climate: typeof n.climate === 'string' ? n.climate : '',
        terrain: typeof n.terrain === 'string' ? n.terrain : '',
        dangerLevel: typeof n.dangerLevel === 'string' ? n.dangerLevel : '',
        rarity: typeof n.rarity === 'string' ? n.rarity : '',
        holderOrLocation: typeof n.holderOrLocation === 'string' ? n.holderOrLocation : '',
        origin: typeof n.origin === 'string' ? n.origin : '',
        element: typeof n.element === 'string' ? n.element : '',
      };
    });
  const rawDraftLinks: unknown[] = Array.isArray(stored.draftLinks) ? stored.draftLinks : [];
  const draftLinks = rawDraftLinks
    .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object' && !Array.isArray(l)))
    .map((l, idx) => ({
      id: typeof l.id === 'string' && l.id.trim() ? l.id : `dl-norm-${idx}`,
      sourceName: typeof l.sourceName === 'string' ? l.sourceName : '',
      targetName: typeof l.targetName === 'string' ? l.targetName : '',
      ...(typeof l.sourceNodeId === 'string' && l.sourceNodeId.trim()
        ? { sourceNodeId: l.sourceNodeId.trim() }
        : {}),
      ...(typeof l.sourceDraftId === 'string' && l.sourceDraftId.trim()
        ? { sourceDraftId: l.sourceDraftId.trim() }
        : {}),
      ...(typeof l.targetNodeId === 'string' && l.targetNodeId.trim()
        ? { targetNodeId: l.targetNodeId.trim() }
        : {}),
      ...(typeof l.targetDraftId === 'string' && l.targetDraftId.trim()
        ? { targetDraftId: l.targetDraftId.trim() }
        : {}),
      label: typeof l.label === 'string' ? l.label : '',
      tone: typeof l.tone === 'string' && l.tone.trim() ? l.tone : 'loyalty',
      type: (l.type === 'dashed' ? 'dashed' : 'solid') as 'solid' | 'dashed',
    }));
  const rawReferenceItems: unknown[] = Array.isArray(stored.referenceItems)
    ? stored.referenceItems
    : [];
  const referenceItems: OutlineReferenceItem[] = rawReferenceItems
    .filter((item): item is Partial<OutlineReferenceItem> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id : `ref-${idx}-${Date.now()}`,
      category: (item.category === 'inspiration' ? 'inspiration' : 'real_world') as OutlineReferenceItem['category'],
      source: typeof item.source === 'string' ? item.source : '',
      url: typeof item.url === 'string' ? item.url : '',
      note: typeof item.note === 'string' ? item.note : '',
    }));
  return {
    premise: typeof stored.premise === 'string' ? stored.premise : legacyFramework,
    worldSetting: typeof stored.worldSetting === 'string' ? stored.worldSetting : '',
    writingStyle: typeof stored.writingStyle === 'string' ? stored.writingStyle : '',
    storyLogic: typeof stored.storyLogic === 'string' ? stored.storyLogic : '',
    draftNodes,
    draftLinks,
    characterProfiles:
      typeof stored.characterProfiles === 'string' ? stored.characterProfiles : legacyCharOverview,
    characterGoals: typeof stored.characterGoals === 'string' ? stored.characterGoals : '',
    relationshipsAndFactions:
      typeof stored.relationshipsAndFactions === 'string' ? stored.relationshipsAndFactions : '',
    referenceItems,
    realWorldRefs: typeof stored.realWorldRefs === 'string' ? stored.realWorldRefs : '',
    inspirationRefs: typeof stored.inspirationRefs === 'string' ? stored.inspirationRefs : '',
    storyFramework: legacyFramework,
    characterOverview: legacyCharOverview,
    chapters: chaptersMap,
    updatedAt: typeof stored.updatedAt === 'number' ? stored.updatedAt : undefined,
    localRev:
      typeof stored.localRev === 'number' && Number.isInteger(stored.localRev) && stored.localRev >= 0
        ? stored.localRev
        : undefined,
    syncedRev:
      typeof stored.syncedRev === 'number' && Number.isInteger(stored.syncedRev) && stored.syncedRev >= 0
        ? stored.syncedRev
        : undefined,
  };
}

export function isOutlineDirty(o: ProjectOutline): boolean {
  if (typeof o.localRev === 'number') {
    return o.localRev > (o.syncedRev ?? 0);
  }
  // Pre-revision legacy local outlines: only treat as pending migration if they contain content
  return o.syncedRev === undefined && hasMeaningfulOutlineContent(o);
}

export function hasMeaningfulOutlineContent(o: ProjectOutline): boolean {
  if (
    o.premise.trim() ||
    o.worldSetting.trim() ||
    o.writingStyle.trim() ||
    o.storyLogic.trim() ||
    o.characterProfiles.trim() ||
    o.characterGoals.trim() ||
    o.relationshipsAndFactions.trim() ||
    o.realWorldRefs.trim() ||
    o.inspirationRefs.trim() ||
    o.referenceItems.some((r) => Boolean(r.source.trim() || r.url.trim() || r.note.trim())) ||
    o.draftNodes.length > 0 ||
    o.draftLinks.length > 0
  ) {
    return true;
  }
  return Object.values(o.chapters || {}).some(
    (ch) =>
      Boolean(ch.axisType) ||
      Boolean(ch.chapterAxis.trim()) ||
      Boolean(ch.chapterSummary.trim()) ||
      (Array.isArray(ch.scenes) && ch.scenes.length > 0) ||
      Boolean(ch.roughEvents.trim())
  );
}

export const webStorage = {
  getAuth(): { token: string | null; user: AuthUser | null } {
    const parsedToken = safeRead<string | null>(KEYS.AUTH_TOKEN, null);
    const token =
      typeof parsedToken === 'string' && parsedToken.length > 0
        ? parsedToken
        : safeReadRaw(KEYS.AUTH_TOKEN);
    const user = safeRead<AuthUser | null>(KEYS.AUTH_USER, null);
    return { token, user };
  },

  setAuth(token: string | null, user: AuthUser | null): boolean {
    if (token && user) {
      const okToken = safeWrite(KEYS.AUTH_TOKEN, token);
      const okUser = safeWrite(KEYS.AUTH_USER, user);
      return okToken && okUser;
    }
    safeRemove(KEYS.AUTH_TOKEN);
    safeRemove(KEYS.AUTH_USER);
    return true;
  },

  getPrefs(): EditorPreferences {
    const stored = safeRead<Partial<EditorPreferences> | null>(KEYS.PREFS, null);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      return { ...DEFAULT_PREFS };
    }
    return { ...DEFAULT_PREFS, ...stored };
  },

  savePrefs(prefs: EditorPreferences): boolean {
    return safeWrite(KEYS.PREFS, prefs);
  },

  getDailyGoal(): DailyGoalState {
    const stored = safeRead<Partial<DailyGoalState> | null>(KEYS.GOAL, null);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      return { targetWords: DEFAULT_GOAL.targetWords, history: {} };
    }
    const targetWords =
      typeof stored.targetWords === 'number' &&
      Number.isFinite(stored.targetWords) &&
      stored.targetWords > 0
        ? stored.targetWords
        : DEFAULT_GOAL.targetWords;
    const history =
      stored.history && typeof stored.history === 'object' && !Array.isArray(stored.history)
        ? (stored.history as Record<string, number>)
        : {};
    return { targetWords, history };
  },

  saveDailyGoal(goal: DailyGoalState): boolean {
    return safeWrite(KEYS.GOAL, goal);
  },

  addWordsWrittenToday(delta: number): DailyGoalState {
    const current = this.getDailyGoal();
    if (delta <= 0) return current;
    const today = getTodayKey();
    const updated: DailyGoalState = {
      ...current,
      history: {
        ...current.history,
        [today]: (current.history[today] || 0) + delta,
      },
    };
    this.saveDailyGoal(updated);
    return updated;
  },

  getLastSelection(): { projectId: string | null; chapterId: string | null } {
    return {
      projectId: safeReadRaw(KEYS.LAST_PROJECT_ID),
      chapterId: safeReadRaw(KEYS.LAST_CHAPTER_ID),
    };
  },

  saveLastSelection(projectId: string | null, chapterId: string | null): void {
    try {
      if (projectId) window.localStorage.setItem(KEYS.LAST_PROJECT_ID, projectId);
      else window.localStorage.removeItem(KEYS.LAST_PROJECT_ID);
      if (chapterId) window.localStorage.setItem(KEYS.LAST_CHAPTER_ID, chapterId);
      else window.localStorage.removeItem(KEYS.LAST_CHAPTER_ID);
    } catch {
      // Ignore blocked storage
    }
  },

  // Draft cache per chapter (works both when logged-in offline and in guest mode)
  getChapterDraft(
    chapterId: string
  ): { title: string; desc: string; content: string; updatedAt: number; dirty: boolean } | null {
    return safeRead(KEYS.DRAFTS_PREFIX + chapterId, null);
  },

  saveChapterDraft(
    chapterId: string,
    draft: { title: string; desc: string; content: string; updatedAt: number; dirty: boolean }
  ): boolean {
    return safeWrite(KEYS.DRAFTS_PREFIX + chapterId, draft);
  },

  clearChapterDraft(chapterId: string): void {
    safeRemove(KEYS.DRAFTS_PREFIX + chapterId);
  },

  // Guest / Offline local projects & chapters
  getLocalProjects(): StoryProject[] {
    const list = safeRead<StoryProject[] | null>(KEYS.LOCAL_PROJECTS, null);
    if (Array.isArray(list)) return list;
    const starterProject: StoryProject = {
      id: 'local-proj-default',
      title: 'Bản thảo đầu tiên',
      genre: 'Tự do',
      summary: 'Không gian viết nhanh lưu trực tiếp trên trình duyệt của bạn.',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isLocalOnly: true,
    };
    this.saveLocalProjects([starterProject]);
    this.saveLocalChapters(starterProject.id, [
      {
        id: 'local-ch-1',
        projectId: starterProject.id,
        chapterNumber: 1,
        code: 'C1',
        title: 'Chương 1: Khởi đầu',
        desc: '',
        content: '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isLocalOnly: true,
      },
    ]);
    return [starterProject];
  },

  saveLocalProjects(projects: StoryProject[]): boolean {
    return safeWrite(KEYS.LOCAL_PROJECTS, projects);
  },

  getLocalChapters(projectId: string): StoryChapter[] {
    const list = safeRead<StoryChapter[] | null>(KEYS.LOCAL_CHAPTERS_PREFIX + projectId, null);
    return Array.isArray(list) ? list : [];
  },

  saveLocalChapters(projectId: string, chapters: StoryChapter[]): boolean {
    return safeWrite(KEYS.LOCAL_CHAPTERS_PREFIX + projectId, chapters);
  },

  // Project Outline (Story Bible + per-chapter outline frames)
  getProjectOutline(projectId: string): ProjectOutline {
    const stored = safeRead<Partial<ProjectOutline> | null>(KEYS.OUTLINE_PREFIX + projectId, null);
    return normalizeProjectOutline(stored);
  },

  saveProjectOutline(projectId: string, outline: ProjectOutline): boolean {
    return safeWrite(KEYS.OUTLINE_PREFIX + projectId, outline);
  },

  getOutlineChapterUiState(projectId: string): OutlineChapterUiState {
    const stored = safeRead<Partial<OutlineChapterUiState> | null>(
      KEYS.OUTLINE_CHAPTER_UI_PREFIX + projectId,
      null
    );
    if (!stored || typeof stored !== 'object') {
      return { collapsedChapters: {}, savedChapterEventSignatures: {} };
    }

    const collapsedChapters: Record<string, boolean> = {};
    if (stored.collapsedChapters && typeof stored.collapsedChapters === 'object') {
      Object.entries(stored.collapsedChapters).forEach(([chapterId, collapsed]) => {
        if (typeof collapsed === 'boolean') collapsedChapters[chapterId] = collapsed;
      });
    }
    const savedChapterEventSignatures: Record<string, string> = {};
    if (
      stored.savedChapterEventSignatures &&
      typeof stored.savedChapterEventSignatures === 'object'
    ) {
      Object.entries(stored.savedChapterEventSignatures).forEach(([chapterId, signature]) => {
        if (typeof signature === 'string') {
          savedChapterEventSignatures[chapterId] = signature;
        }
      });
    }
    return { collapsedChapters, savedChapterEventSignatures };
  },

  saveOutlineChapterUiState(projectId: string, state: OutlineChapterUiState): boolean {
    return safeWrite(KEYS.OUTLINE_CHAPTER_UI_PREFIX + projectId, state);
  },

  // Chapter Draft Versions (v1, v2, v3... saved persistently so user can resume anytime)
  getChapterDraftVersions(chapterId: string): ChapterDraftStore {
    const stored = safeRead<Partial<ChapterDraftStore> | null>(
      KEYS.CHAPTER_VERSIONS_PREFIX + chapterId,
      null
    );
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      return { activeVersionId: null, versions: [] };
    }
    const versions = Array.isArray(stored.versions)
      ? stored.versions.filter(
          (v) =>
            v &&
            typeof v === 'object' &&
            typeof v.id === 'string' &&
            typeof v.versionNumber === 'number' &&
            typeof v.content === 'string'
        )
      : [];
    const latestId = versions.length > 0 ? versions[versions.length - 1].id : null;
    const activeVersionId =
      typeof stored.activeVersionId === 'string' &&
      versions.some((v) => v.id === stored.activeVersionId)
        ? stored.activeVersionId
        : latestId;
    return { activeVersionId, versions };
  },

  saveChapterDraftVersions(chapterId: string, store: ChapterDraftStore): boolean {
    return safeWrite(KEYS.CHAPTER_VERSIONS_PREFIX + chapterId, store);
  },

  clearChapterDraftVersions(chapterId: string): void {
    safeRemove(KEYS.CHAPTER_VERSIONS_PREFIX + chapterId);
  },

  // Persisted Chapter Analysis (survives page reload & syncs with Neo4j :Chapter.lastAnalysis)
  getChapterAnalysis(chapterId: string): PersistedChapterAnalysis | null {
    const stored = safeRead<PersistedChapterAnalysis | null>(
      KEYS.CHAPTER_ANALYSIS_PREFIX + chapterId,
      null
    );
    if (!stored || typeof stored !== 'object' || !stored.result) return null;
    return {
      result: stored.result,
      appliedIssueIds: Array.isArray(stored.appliedIssueIds) ? stored.appliedIssueIds : [],
      savedExtractedDone: Boolean(stored.savedExtractedDone),
      updatedAt: typeof stored.updatedAt === 'number' ? stored.updatedAt : 0,
    };
  },

  saveChapterAnalysis(chapterId: string, snapshot: PersistedChapterAnalysis): boolean {
    return safeWrite(KEYS.CHAPTER_ANALYSIS_PREFIX + chapterId, snapshot);
  },

  clearAllChapterAnalyses(): void {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith(KEYS.CHAPTER_ANALYSIS_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((key) => safeRemove(key));
    } catch {
      // ignore storage errors
    }
  },
};
