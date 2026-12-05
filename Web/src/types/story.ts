export interface AuthUser {
  id: string;
  penName: string;
  email: string;
  bio?: string;
  favoriteGenre?: string;
  createdAt?: number;
  stats?: {
    projectCount: number;
    chapterCount: number;
    nodeCount: number;
  };
}

export interface StoryProject {
  id: string;
  title: string;
  genre?: string;
  summary?: string;
  desc?: string;
  createdAt?: number;
  updatedAt?: number;
  isLocalOnly?: boolean;
}

export interface StoryChapter {
  id: string;
  projectId?: string;
  chapterNumber: number;
  code?: string;
  title: string;
  shortTitle?: string;
  desc?: string;
  content: string;
  events?: unknown[];
  lastAnalysis?: PersistedChapterAnalysis | null;
  createdAt?: number;
  updatedAt?: number;
  isLocalOnly?: boolean;
  dirty?: boolean;
}

export type StoryNodeType = 'character' | 'item' | 'location' | 'faction' | 'event';

export interface StoryNode {
  id: string;
  name: string;
  type: StoryNodeType;
  role?: string;
  desc?: string;
  status?: string;
  gender?: string;
  dob?: string;
  age?: string;
  birthplace?: string;
  weapon?: string;
  sect?: string;
  personality?: string;
  speechStyle?: string;
  goals?: string;
  statusEvent?: string;
  rarity?: string;
  origin?: string;
  element?: string;
  holderOrLocation?: string;
  region?: string;
  climate?: string;
  terrain?: string;
  dangerLevel?: string;
  ruler?: string;
  subType?: string;
  alignment?: string;
  leader?: string;
  seniorMembers?: string;
  members?: string;
  subFactions?: string;
  headquarters?: string;
  motto?: string;
  chapter?: string;
  outlineSceneId?: string;
  time?: string;
  location?: string;
  eventType?: string;
  importance?: string;
  arcName?: string;
  sequenceOrder?: string;
  cause?: string;
  conflict?: string;
  outcome?: string;
  consequences?: string;
  impact?: string;
  characters?: string;
  charactersInvolved?: string;
  characterRoles?: string;
  itemsInvolved?: string;
  factionsInvolved?: string;
  timelineType?: string;
  x?: number;
  y?: number;
}

export interface StoryLink {
  id: string;
  source: string;
  target: string;
  label?: string;
  category?: string;
  type?: 'solid' | 'dashed';
  tone?: string;
}

export interface ChapterAnalysisIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  category: string;
  title: string;
  quote: string;
  explanation: string;
  suggestion: string;
  suggestedRewrite?: string;
  relatedEntities?: string[];
}

export interface ChapterAnalysisResult {
  chapterNumber?: number;
  summary: string;
  issues: ChapterAnalysisIssue[];
  suggestedNodes: Array<{
    type: 'character' | 'item' | 'location' | 'faction';
    name: string;
    role?: string;
    desc?: string;
    status?: string;
    gender?: string;
    dob?: string;
    age?: string;
    birthplace?: string;
    weapon?: string;
    sect?: string;
    personality?: string;
    rarity?: string;
    origin?: string;
    element?: string;
    holderOrLocation?: string;
    region?: string;
    climate?: string;
    terrain?: string;
    dangerLevel?: string;
    ruler?: string;
    subType?: string;
    alignment?: string;
    leader?: string;
    headquarters?: string;
    motto?: string;
  }>;
  suggestedEvents: Array<{
    name: string;
    desc: string;
    eventType?: string;
    importance?: string;
    arcName?: string;
    sequenceOrder?: string;
    location?: string;
    time?: string;
    timelineType?: string;
    cause?: string;
    conflict?: string;
    outcome?: string;
    consequences?: string;
    impact?: string;
    characterRoles?: string;
    itemsInvolved?: string[];
    factionsInvolved?: string[];
    charactersInvolved?: string[];
  }>;
  characterStatusChanges: Array<{
    characterName: string;
    status: 'Đã chết' | 'Hồi sinh';
    statusEvent?: string;
    reason?: string;
  }>;
  itemStatusChanges?: Array<{
    itemName: string;
    status: 'Thất lạc' | 'Đã phá hủy' | 'Hư hại' | 'Nguyên vẹn' | string;
    previousOwner?: string;
    newHolderOrLocation?: string;
    statusEvent?: string;
    reason?: string;
  }>;
  suggestedReferences?: Array<Omit<OutlineReferenceItem, 'id'>>;
  model?: string;
}

export interface PersistedChapterAnalysis {
  result: ChapterAnalysisResult;
  appliedIssueIds: string[];
  savedExtractedDone: boolean;
  updatedAt: number;
}

export interface AIChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  chapterId?: string;
}

export type EditorTheme = 'sepia' | 'light' | 'dark';
export type PaperStyle = 'auto' | 'white' | 'sepia';
export type EditorFont = 'serif' | 'sans' | 'mono';
export type PageWidthMode = 'narrow' | 'medium' | 'wide';

export interface EditorPreferences {
  theme: EditorTheme;
  paperStyle: PaperStyle;
  font: EditorFont;
  fontSize: number;
  lineHeight: number;
  pageWidth: PageWidthMode;
  tabIndent: boolean;
}

export interface DailyGoalState {
  targetWords: number;
  /** Map YYYY-MM-DD -> words added that day */
  history: Record<string, number>;
}

export type WorkspaceMode = 'outline' | 'draft' | 'manuscript' | 'world';

export type ChapterAxisType = '' | 'time_space' | 'emotion_theme' | 'hidden_causality';

export interface OutlineScene {
  id: string;
  title: string;
  /** Bối cảnh diễn ra cảnh (địa điểm, thời điểm, bầu không khí) */
  setting?: string;
  /** Danh sách tên nhân vật tham gia cảnh */
  characters?: string[];
  /** Tên nhân vật giữ góc nhìn POV (rỗng = toàn tri / không cố định) */
  povCharacter?: string;
  /** Legacy combined field kept for backward compatibility */
  settingAndCast: string;
  eventAndPurpose: string;
  microResult: string;
  transition: string;
  eventType?: string;
  importance?: string;
  time?: string;
  location?: string;
  arcName?: string;
  cause?: string;
  conflict?: string;
  outcome?: string;
  consequences?: string;
  impact?: string;
  characterRoles?: string;
  itemsInvolved?: string[];
  factionsInvolved?: string[];
  timelineType?: string;
  /** Legacy field kept for backward compatibility */
  summary?: string;
}

export interface ChapterOutline {
  axisType: ChapterAxisType;
  chapterAxis: string;
  scenes: OutlineScene[];
  chapterSummary: string;
  /** Legacy fields kept for backward compatibility */
  setting: string;
  style: string;
  characters: string;
  roughEvents: string;
  logicNotes: string;
  updatedAt?: number;
}

export interface OutlineDraftNode {
  id: string;
  /** Database node ID retained if this draft was edited while an initial save was in flight */
  savedNodeId?: string;
  type: 'character' | 'faction' | 'location' | 'item';
  name: string;
  role: string;
  subType?: string;
  status: string;
  statusEvent?: string;
  desc: string;
  /** Biến mới cho dàn ý: Mục tiêu động (dài hạn & ngắn hạn) */
  goals: string;
  /** Biến mới cho nhân vật: Cách ăn nói, khẩu ngữ, thái độ, xưng hô */
  speechStyle?: string;
  /** Character fields (matching World Graph) */
  gender?: string;
  dob?: string;
  age?: string;
  birthplace?: string;
  weapon?: string;
  personality: string;
  /** Faction fields (matching World Graph) */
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
  /** Location fields (matching World Graph) */
  region?: string;
  ruler?: string;
  climate?: string;
  terrain?: string;
  dangerLevel?: string;
  /** Item fields (matching World Graph) */
  rarity?: string;
  holderOrLocation?: string;
  origin?: string;
  element?: string;
}

export interface OutlineDraftLink {
  id: string;
  sourceName: string;
  targetName: string;
  sourceNodeId?: string;
  sourceDraftId?: string;
  targetNodeId?: string;
  targetDraftId?: string;
  label: string;
  tone: string;
  type: 'solid' | 'dashed';
}

export type OutlineReferenceCategory = 'real_world' | 'inspiration';

export interface OutlineReferenceItem {
  id: string;
  category: OutlineReferenceCategory;
  /** Nguồn lấy ref (VD: Wikipedia, Sách, Phim, Tác giả, Kênh...) */
  source: string;
  /** Đường dẫn / Link tham khảo (http:// hoặc https://) */
  url: string;
  /** Nội dung / Ghi chú chi tiết phần tham khảo */
  note: string;
}

export interface ProjectOutline {
  /** 1. Khung cốt lõi & Thiết lập thế giới */
  premise: string;
  worldSetting: string;
  writingStyle: string;
  storyLogic: string;
  /** 2. Khởi tạo Node trọng tâm & Mối quan hệ (nháp trước khi lưu DB) */
  draftNodes: OutlineDraftNode[];
  draftLinks: OutlineDraftLink[];
  /** Legacy / optional text notes for Section 2 */
  characterProfiles: string;
  characterGoals: string;
  relationshipsAndFactions: string;
  /** 4. Tài liệu tham khảo */
  referenceItems: OutlineReferenceItem[];
  realWorldRefs: string;
  inspirationRefs: string;
  /** Legacy fields kept for backward compatibility */
  storyFramework: string;
  characterOverview: string;
  chapters: Record<string, ChapterOutline>;
  updatedAt?: number;
  /** Monotonic local edit revision (incremented on every explicit local change, including clearing) */
  localRev?: number;
  /** Exact localRev last acknowledged by the server */
  syncedRev?: number;
}

export interface DraftRevisionNote {
  id: string;
  quote: string;
  note: string;
  start?: number;
  end?: number;
  invalidated?: boolean;
  createdAt: number;
}

export interface ChapterDraftVersion {
  id: string;
  versionNumber: number;
  label: string;
  source: 'ai' | 'ai-rewrite' | 'user';
  instruction?: string;
  annotations?: DraftRevisionNote[];
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChapterDraftStore {
  activeVersionId: string | null;
  versions: ChapterDraftVersion[];
}
