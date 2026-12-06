import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Compass,
  Download,
  FileEdit,
  FileText,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  Network,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  Save,
  ScrollText,
  Sun,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { DraftingView } from './components/DraftingView';
import { ExportModal } from './components/ExportModal';
import { LeftSidebar } from './components/LeftSidebar';
import {
  ManuscriptEditor,
  type EditorMentionTrigger,
  type ManuscriptEditorHandle,
} from './components/ManuscriptEditor';
import { OutlineView } from './components/OutlineView';
import { ProfileModal } from './components/ProfileModal';
import { RightAssistantPanel } from './components/RightAssistantPanel';
import { WorldManagerView } from './components/WorldManagerView';
import {
  parseSceneCharacterRoles,
  serializeSceneCharacterRoles,
} from './utils/sceneEventFields';
import { ApiError, webApi } from './services/api';
import {
  EMPTY_CHAPTER_OUTLINE,
  EMPTY_PROJECT_OUTLINE,
  isOutlineDirty,
  normalizeProjectOutline,
  serializeDraftNodeCanonical,
  webStorage,
} from './services/storage';
import type {
  AuthUser,
  ChapterOutline,
  DailyGoalState,
  EditorFont,
  EditorPreferences,
  EditorTheme,
  OutlineReferenceItem,
  PageWidthMode,
  PaperStyle,
  ProjectOutline,
  OutlineScene,
  StoryChapter,
  StoryLink,
  StoryNode,
  StoryNodeType,
  StoryProject,
  WorkspaceMode,
} from './types/story';
import { mergeOutlineReferenceItems } from './utils/outlineAiGuard';
import { findTextRange, htmlToPlainText } from './utils/richText';
import { countParagraphs, countWords, estimateReadingMinutes } from './utils/text';

type SaveStatus = 'saved' | 'saving' | 'local' | 'error';

const MENTION_TYPE_LABELS: Record<StoryNodeType, string> = {
  character: 'Nhân vật',
  faction: 'Tổ chức',
  location: 'Địa điểm',
  item: 'Vật phẩm',
  event: 'Sự kiện',
};

const MENTION_TYPE_COLORS: Record<StoryNodeType, string> = {
  character: 'var(--node-character)',
  faction: 'var(--node-faction)',
  location: 'var(--node-location)',
  item: 'var(--node-item)',
  event: 'var(--node-event)',
};

function stripDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

const isNarrowViewport = () =>
  typeof window !== 'undefined' && window.innerWidth <= 820;

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [guestDismissedAuth, setGuestDismissedAuth] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [syncingFromApp, setSyncingFromApp] = useState(false);
  const [activeAiTask, setActiveAiTask] = useState<string | null>(null);

  const [projects, setProjects] = useState<StoryProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [chapters, setChapters] = useState<StoryChapter[]>([]);
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [nodes, setNodes] = useState<StoryNode[]>([]);
  const [links, setLinks] = useState<StoryLink[]>([]);

  const [prefs, setPrefs] = useState<EditorPreferences>(() => webStorage.getPrefs());
  const [dailyGoal, setDailyGoal] = useState<DailyGoalState>(() => webStorage.getDailyGoal());
  const [showLeft, setShowLeft] = useState<boolean>(() => !isNarrowViewport());
  const [showRight, setShowRight] = useState<boolean>(() => !isNarrowViewport());
  const [focusMode, setFocusMode] = useState(false);
  const [showDescBox, setShowDescBox] = useState(false);

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [toast, setToast] = useState<string | null>(null);
  const [baselineSyncVersion, setBaselineSyncVersion] = useState(0);
  const [isAnalyzingChapter, setIsAnalyzingChapter] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('manuscript');
  const [projectOutline, setProjectOutline] = useState<ProjectOutline>(() => ({
    ...EMPTY_PROJECT_OUTLINE,
    chapters: {},
  }));
  const [outlineSaveError, setOutlineSaveError] = useState(false);
  const [graphRefreshErrorProjectId, setGraphRefreshErrorProjectId] = useState<string | null>(null);
  const [mentionState, setMentionState] = useState<EditorMentionTrigger | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);

  const manuscriptEditorRef = useRef<ManuscriptEditorHandle | null>(null);
  const manuscriptScrollRef = useRef<HTMLDivElement | null>(null);
  const pendingEditorActionRef = useRef<{
    chapterId: string;
    kind: 'locate' | 'replace' | 'insert';
    quote?: string;
    text: string;
    selectInserted?: boolean;
  } | null>(null);
  const saveTimersRef = useRef<Map<string, number>>(new Map());
  const outlineSaveTimersRef = useRef<Map<string, number>>(new Map());
  const inFlightSavesRef = useRef<
    Map<string, { promise: Promise<'saved' | 'local' | 'error'>; sessionGen: number }>
  >(new Map());
  const queuedSavesRef = useRef<
    Map<string, { chapter: StoryChapter; rev: number; sessionGen: number }>
  >(new Map());
  const toastTimerRef = useRef<number | null>(null);
  const lastWordCountRef = useRef<number>(0);

  // Concurrency, session, and revision tracking refs
  const bootstrappedRef = useRef(false);
  const sessionGenRef = useRef(0);
  const projectLoadGenRef = useRef(0);
  const graphRefreshSeqRef = useRef(0);
  const loadingProjectIdRef = useRef<string | null>(null);
  const chapterEditRevRef = useRef<Record<string, number>>({});
  const projectsRef = useRef<StoryProject[]>([]);
  projectsRef.current = projects;
  const userRef = useRef<AuthUser | null>(user);
  userRef.current = user;
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProjectId;
  const projectOutlineOwnerRef = useRef<string | null>(null);
  const projectOutlineRef = useRef<ProjectOutline>(projectOutline);
  projectOutlineRef.current = projectOutline;
  const chaptersRef = useRef<StoryChapter[]>([]);
  chaptersRef.current = chapters;

  const clearAllSaveTimers = useCallback(() => {
    saveTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    saveTimersRef.current.clear();
    outlineSaveTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    outlineSaveTimersRef.current.clear();
    queuedSavesRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      clearAllSaveTimers();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [clearAllSaveTimers]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  // Apply theme attribute to document
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', prefs.theme);
    webStorage.savePrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    const mobileMedia = window.matchMedia('(max-width: 820px)');
    const syncMobileDrawers = (matches: boolean) => {
      if (matches) {
        setShowLeft(false);
        setShowRight(false);
      }
    };
    syncMobileDrawers(mobileMedia.matches);
    const handleMobileChange = (event: MediaQueryListEvent) => {
      syncMobileDrawers(event.matches);
    };
    mobileMedia.addEventListener('change', handleMobileChange);
    return () => mobileMedia.removeEventListener('change', handleMobileChange);
  }, []);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  const activeChapter = useMemo(
    () => chapters.find((c) => c.id === activeChapterId) || null,
    [chapters, activeChapterId]
  );

  // Keep baseline word count synced when switching chapters or when a loader replaces text
  useEffect(() => {
    lastWordCountRef.current = countWords(activeChapter?.content || '');
  }, [activeChapterId, baselineSyncVersion]);

  useEffect(() => {
    const pending = pendingEditorActionRef.current;
    if (!pending || workspaceMode !== 'manuscript' || !activeChapter || activeChapter.id !== pending.chapterId) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      const handle = manuscriptEditorRef.current;
      if (!handle) return;
      pendingEditorActionRef.current = null;
      let succeeded = true;
      if (pending.kind === 'locate' && pending.quote) {
        succeeded = handle.locateQuote(pending.quote);
      } else if (pending.kind === 'replace' && pending.quote) {
        succeeded = handle.replaceQuote(pending.quote, pending.text);
      } else if (pending.kind === 'insert') {
        succeeded = handle.insertText(pending.text, { selectInserted: pending.selectInserted });
      }
      if (!succeeded) notify('Không thể thực hiện thao tác này trong bản thảo.');
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [workspaceMode, activeChapter?.id, notify]);

  const loadLocalWorkspace = useCallback(() => {
    projectLoadGenRef.current += 1;
    const localProjects = webStorage.getLocalProjects();
    setProjects(localProjects);
    const { projectId, chapterId } = webStorage.getLastSelection();
    const chosenProj = localProjects.find((p) => p.id === projectId) || localProjects[0] || null;
    setActiveProjectId(chosenProj?.id || null);
    if (chosenProj) {
      const localChapters = webStorage.getLocalChapters(chosenProj.id);
      setChapters(localChapters);
      const chosenCh = localChapters.find((c) => c.id === chapterId) || localChapters[0] || null;
      setActiveChapterId(chosenCh?.id || null);
      lastWordCountRef.current = countWords(chosenCh?.content || '');
    } else {
      setChapters([]);
      setActiveChapterId(null);
      lastWordCountRef.current = 0;
    }
    setBaselineSyncVersion((v) => v + 1);
    setNodes([]);
    setLinks([]);
    setSaveStatus('local');
  }, []);

  const loadProjectData = useCallback(
    async (project: StoryProject, isLoggedIn: boolean, expectedSessionGen: number): Promise<boolean> => {
      const loadGen = ++projectLoadGenRef.current;
      loadingProjectIdRef.current = project.id;

      if (!isLoggedIn || project.isLocalOnly) {
        if (sessionGenRef.current !== expectedSessionGen || projectLoadGenRef.current !== loadGen) {
          return false;
        }
        const localChs = webStorage.getLocalChapters(project.id);
        setActiveProjectId(project.id);
        setChapters(localChs);
        const { chapterId } = webStorage.getLastSelection();
        const chosen = localChs.find((c) => c.id === chapterId) || localChs[0] || null;
        setActiveChapterId(chosen?.id || null);
        lastWordCountRef.current = countWords(chosen?.content || '');
        setBaselineSyncVersion((v) => v + 1);
        setNodes([]);
        setLinks([]);
        setSaveStatus('local');
        return true;
      }

      const editRevsAtStart = { ...chapterEditRevRef.current };
      try {
        const [chRes, graphRes, outlineFetch] = await Promise.all([
          webApi.getChapters(project.id),
          webApi.getProjectGraph(project.id).catch(() => null),
          webApi
            .getProjectOutline(project.id)
            .then((res) => ({ ok: true as const, res }))
            .catch(() => ({ ok: false as const, res: null })),
        ]);

        if (sessionGenRef.current !== expectedSessionGen || projectLoadGenRef.current !== loadGen) {
          return false;
        }

        const currentById = new Map(chaptersRef.current.map((c) => [c.id, c]));
        let loadedChapters: StoryChapter[] = (chRes.data || []).map((c) => {
          const startedRev = editRevsAtStart[c.id] || 0;
          const currentRev = chapterEditRevRef.current[c.id] || 0;
          if (currentRev > startedRev) {
            const newerLocal = currentById.get(c.id);
            if (newerLocal) return newerLocal;
          }
          const draft = webStorage.getChapterDraft(c.id);
          if (draft && draft.dirty && draft.updatedAt >= (c.updatedAt || 0)) {
            return {
              ...c,
              title: draft.title,
              desc: draft.desc,
              content: draft.content,
              dirty: true,
            };
          }
          return { ...c, content: c.content || '', dirty: false };
        });

        if (loadedChapters.length === 0) {
          const created = await webApi.createChapter(project.id, {
            chapterNumber: 1,
            title: 'Chương 1',
            content: '',
          });
          if (sessionGenRef.current !== expectedSessionGen || projectLoadGenRef.current !== loadGen) {
            return false;
          }
          if (created.data) {
            loadedChapters = [{ ...created.data, content: created.data.content || '', dirty: false }];
          }
        }

        loadedChapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
        setActiveProjectId(project.id);
        setChapters(loadedChapters);
        const { chapterId } = webStorage.getLastSelection();
        const chosen = loadedChapters.find((c) => c.id === chapterId) || loadedChapters[0] || null;
        setActiveChapterId(chosen?.id || null);
        lastWordCountRef.current = countWords(chosen?.content || '');
        setBaselineSyncVersion((v) => v + 1);

        setNodes(graphRes?.data?.nodes || []);
        setLinks(graphRes?.data?.links || []);
        if (graphRes?.data) {
          setGraphRefreshErrorProjectId((prev) => (prev === project.id ? null : prev));
        }

        // Reconcile server outline with local cache without overwriting dirty local revisions
        const localOutline = webStorage.getProjectOutline(project.id);
        const localIsDirty = isOutlineDirty(localOutline);
        if (outlineFetch.ok) {
          const serverOutline = outlineFetch.res?.data
            ? normalizeProjectOutline(outlineFetch.res.data)
            : null;
          if (localIsDirty) {
            const outlineToPush: ProjectOutline =
              typeof localOutline.localRev === 'number'
                ? localOutline
                : { ...localOutline, localRev: 1 };
            if (outlineToPush !== localOutline) {
              webStorage.saveProjectOutline(project.id, outlineToPush);
            }
            projectOutlineOwnerRef.current = project.id;
            projectOutlineRef.current = outlineToPush;
            setProjectOutline(outlineToPush);
            const submittedRev = outlineToPush.localRev ?? 0;
            void webApi
              .saveProjectOutline(project.id, outlineToPush)
              .then((res) => {
                if (sessionGenRef.current !== expectedSessionGen) return;
                const ackedRev =
                  typeof res.data?.ackedRev === 'number' ? res.data.ackedRev : submittedRev;
                const markSynced = (src: ProjectOutline): ProjectOutline => ({
                  ...src,
                  syncedRev: Math.max(src.syncedRev ?? 0, ackedRev),
                });
                if (
                  activeProjectIdRef.current === project.id &&
                  projectOutlineOwnerRef.current === project.id
                ) {
                  const updated = markSynced(projectOutlineRef.current);
                  projectOutlineRef.current = updated;
                  webStorage.saveProjectOutline(project.id, updated);
                  setProjectOutline((prev) =>
                    projectOutlineOwnerRef.current === project.id ? markSynced(prev) : prev
                  );
                } else {
                  const stored = webStorage.getProjectOutline(project.id);
                  webStorage.saveProjectOutline(project.id, markSynced(stored));
                }
              })
              .catch(() => {
                if (
                  sessionGenRef.current === expectedSessionGen &&
                  activeProjectIdRef.current === project.id
                ) {
                  setOutlineSaveError(true);
                }
              });
          } else if (serverOutline) {
            // Cancel any stale scheduled save before adopting the server outline
            const pendingOutlineTimer = outlineSaveTimersRef.current.get(project.id);
            if (pendingOutlineTimer) {
              window.clearTimeout(pendingOutlineTimer);
              outlineSaveTimersRef.current.delete(project.id);
            }
            const adopted: ProjectOutline = {
              ...serverOutline,
              syncedRev: serverOutline.localRev ?? 0,
            };
            webStorage.saveProjectOutline(project.id, adopted);
            projectOutlineOwnerRef.current = project.id;
            projectOutlineRef.current = adopted;
            setProjectOutline(adopted);
          }
        }

        setSaveStatus(chosen?.dirty ? 'local' : 'saved');
        return true;
      } catch (err: unknown) {
        if (sessionGenRef.current !== expectedSessionGen || projectLoadGenRef.current !== loadGen) {
          return false;
        }
        const msg = err instanceof Error ? err.message : 'Không thể tải dữ liệu dự án.';
        notify(msg);
        setSaveStatus('local');
        return false;
      }
    },
    [notify]
  );

  const loadRemoteWorkspace = useCallback(
    async (authedUser: AuthUser, expectedSessionGen: number): Promise<boolean> => {
      try {
        const res = await webApi.getProjects();
        if (sessionGenRef.current !== expectedSessionGen) return false;
        let list = res.data || [];
        if (list.length === 0) {
          const created = await webApi.createProject({
            title: 'Truyện mới của ' + authedUser.penName,
            genre: 'Tự do',
          });
          if (sessionGenRef.current !== expectedSessionGen) return false;
          if (created.data) list = [created.data];
        }
        setProjects(list);
        const { projectId } = webStorage.getLastSelection();
        const chosenProj = list.find((p) => p.id === projectId) || list[0] || null;
        if (chosenProj) {
          return await loadProjectData(chosenProj, true, expectedSessionGen);
        }
        setActiveProjectId(null);
        setChapters([]);
        setActiveChapterId(null);
        return true;
      } catch (err: unknown) {
        if (sessionGenRef.current !== expectedSessionGen) return false;
        if (err instanceof ApiError && err.status === 401) {
          clearAllSaveTimers();
          sessionGenRef.current += 1;
          webApi.setToken(null);
          webStorage.setAuth(null, null);
          setUser(null);
          loadLocalWorkspace();
          notify('Phiên đăng nhập đã hết hạn. Đang chuyển về chế độ cục bộ.');
          return false;
        }
        loadLocalWorkspace();
        notify('Không thể kết nối máy chủ. Đang mở bản thảo cục bộ.');
        return false;
      }
    },
    [clearAllSaveTimers, loadLocalWorkspace, loadProjectData, notify]
  );

  // Bootstrap on mount (guarded against React StrictMode double invocation)
  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    const { token, user: cachedUser } = webStorage.getAuth();
    if (token && cachedUser) {
      const gen = ++sessionGenRef.current;
      webApi.setToken(token);
      setUser(cachedUser);
      void loadRemoteWorkspace(cachedUser, gen).finally(() => setAuthChecked(true));
    } else {
      loadLocalWorkspace();
      setAuthChecked(true);
    }
  }, [loadLocalWorkspace, loadRemoteWorkspace]);

  // Persist last selection only after initial workspace restoration completes
  useEffect(() => {
    if (!authChecked) return;
    webStorage.saveLastSelection(activeProjectId, activeChapterId);
  }, [authChecked, activeProjectId, activeChapterId]);

  // Load saved outline whenever active project changes
  useEffect(() => {
    setOutlineSaveError(false);
    projectOutlineOwnerRef.current = activeProjectId;
    if (!activeProjectId) {
      const emptyOutline: ProjectOutline = { ...EMPTY_PROJECT_OUTLINE, chapters: {} };
      projectOutlineRef.current = emptyOutline;
      setProjectOutline(emptyOutline);
      return;
    }
    const loaded = webStorage.getProjectOutline(activeProjectId);
    projectOutlineRef.current = loaded;
    setProjectOutline(loaded);
  }, [activeProjectId]);

  const scheduleOutlineServerSync = useCallback(
    (targetProjectId: string, nextOutline: ProjectOutline, immediate = false) => {
      if (!userRef.current) return;
      const targetProj = projectsRef.current.find((p) => p.id === targetProjectId);
      if (targetProj?.isLocalOnly) return;

      const capturedSessionGen = sessionGenRef.current;
      const existingTimer = outlineSaveTimersRef.current.get(targetProjectId);
      if (existingTimer) {
        window.clearTimeout(existingTimer);
        outlineSaveTimersRef.current.delete(targetProjectId);
      }

      const executeSync = async () => {
        if (sessionGenRef.current !== capturedSessionGen || !userRef.current) return;
        if (activeProjectIdRef.current === targetProjectId) {
          setSaveStatus('saving');
        }
        const submittedRev = nextOutline.localRev ?? 0;
        try {
          const res = await webApi.saveProjectOutline(targetProjectId, nextOutline);
          if (sessionGenRef.current !== capturedSessionGen) return;
          const ackedRev =
            typeof res.data?.ackedRev === 'number' ? res.data.ackedRev : submittedRev;
          const markSynced = (src: ProjectOutline): ProjectOutline => ({
            ...src,
            syncedRev: Math.max(src.syncedRev ?? 0, ackedRev),
          });
          if (
            activeProjectIdRef.current === targetProjectId &&
            projectOutlineOwnerRef.current === targetProjectId
          ) {
            const updated = markSynced(projectOutlineRef.current);
            projectOutlineRef.current = updated;
            webStorage.saveProjectOutline(targetProjectId, updated);
            setProjectOutline((prev) =>
              projectOutlineOwnerRef.current === targetProjectId ? markSynced(prev) : prev
            );
            setOutlineSaveError(false);
            if (!isOutlineDirty(updated)) {
              setSaveStatus('saved');
            }
          } else {
            const stored = webStorage.getProjectOutline(targetProjectId);
            webStorage.saveProjectOutline(targetProjectId, markSynced(stored));
          }
        } catch {
          if (
            sessionGenRef.current === capturedSessionGen &&
            activeProjectIdRef.current === targetProjectId
          ) {
            setOutlineSaveError(true);
            setSaveStatus('error');
          }
        }
      };

      if (immediate) {
        void executeSync();
      } else {
        const timerId = window.setTimeout(() => {
          outlineSaveTimersRef.current.delete(targetProjectId);
          void executeSync();
        }, 900);
        outlineSaveTimersRef.current.set(targetProjectId, timerId);
      }
    },
    []
  );

  const handleUpdateProjectOutline = useCallback(
    (patch: Partial<Omit<ProjectOutline, 'chapters'>>) => {
      if (!activeProjectId) return;
      const base =
        projectOutlineOwnerRef.current === activeProjectId
          ? projectOutlineRef.current
          : webStorage.getProjectOutline(activeProjectId);
      const next: ProjectOutline = {
        ...base,
        ...patch,
        updatedAt: Date.now(),
        localRev: (base.localRev ?? base.syncedRev ?? 0) + 1,
      };
      projectOutlineOwnerRef.current = activeProjectId;
      projectOutlineRef.current = next;
      setProjectOutline(next);
      const ok = webStorage.saveProjectOutline(activeProjectId, next);
      setOutlineSaveError(!ok);
      scheduleOutlineServerSync(activeProjectId, next);
    },
    [activeProjectId, scheduleOutlineServerSync]
  );

  const handleReconcileCastSave = useCallback(
    (
      originProjectId: string,
      acceptedNodeIds: string[],
      acceptedLinkIds: string[],
      draftIdToSavedId: Record<string, string> = {},
      acceptedNodeSnapshots: Record<string, string> = {}
    ) => {
      if (acceptedNodeIds.length === 0 && acceptedLinkIds.length === 0) return;
      const acceptedNodeSet = new Set(acceptedNodeIds);
      const acceptedLinkSet = new Set(acceptedLinkIds);
      const reconcileOutline = (src: ProjectOutline): ProjectOutline => ({
        ...src,
        draftNodes: (Array.isArray(src.draftNodes) ? src.draftNodes : []).flatMap((n) => {
          if (!acceptedNodeSet.has(n.id)) return [n];
          const submittedSnapshot = acceptedNodeSnapshots[n.id];
          if (
            submittedSnapshot !== undefined &&
            serializeDraftNodeCanonical(n) !== submittedSnapshot
          ) {
            const savedId = draftIdToSavedId[n.id] || n.savedNodeId;
            return [savedId ? { ...n, savedNodeId: savedId } : n];
          }
          return [];
        }),
        draftLinks: (Array.isArray(src.draftLinks) ? src.draftLinks : [])
          .filter((l) => !acceptedLinkSet.has(l.id))
          .map((l) => {
            let nextLink = l;
            if (nextLink.sourceDraftId && draftIdToSavedId[nextLink.sourceDraftId]) {
              const { sourceDraftId: _dropSrc, ...rest } = nextLink;
              nextLink = { ...rest, sourceNodeId: draftIdToSavedId[nextLink.sourceDraftId] };
            }
            if (nextLink.targetDraftId && draftIdToSavedId[nextLink.targetDraftId]) {
              const { targetDraftId: _dropTgt, ...rest } = nextLink;
              nextLink = { ...rest, targetNodeId: draftIdToSavedId[nextLink.targetDraftId] };
            }
            return nextLink;
          }),
        updatedAt: Date.now(),
        localRev: (src.localRev ?? src.syncedRev ?? 0) + 1,
      });

      if (
        activeProjectIdRef.current === originProjectId &&
        projectOutlineOwnerRef.current === originProjectId
      ) {
        const next = reconcileOutline(projectOutlineRef.current);
        projectOutlineRef.current = next;
        const ok = webStorage.saveProjectOutline(originProjectId, next);
        setOutlineSaveError(!ok);
        setProjectOutline((prev) =>
          projectOutlineOwnerRef.current === originProjectId ? reconcileOutline(prev) : prev
        );
        scheduleOutlineServerSync(originProjectId, next, true);
      } else {
        const stored = webStorage.getProjectOutline(originProjectId);
        const next = reconcileOutline(stored);
        webStorage.saveProjectOutline(originProjectId, next);
        scheduleOutlineServerSync(originProjectId, next, true);
      }
    },
    [scheduleOutlineServerSync]
  );

  const handleAddOutlineReferences = useCallback(
    (targetProjectId: string, incomingRefs: Array<Omit<OutlineReferenceItem, 'id'>>): number => {
      if (!targetProjectId || !Array.isArray(incomingRefs) || incomingRefs.length === 0) return 0;
      const isActiveOwner =
        activeProjectIdRef.current === targetProjectId &&
        projectOutlineOwnerRef.current === targetProjectId;
      const base = isActiveOwner
        ? projectOutlineRef.current
        : webStorage.getProjectOutline(targetProjectId);
      const { merged, addedCount } = mergeOutlineReferenceItems(
        Array.isArray(base.referenceItems) ? base.referenceItems : [],
        incomingRefs
      );
      if (addedCount === 0) return 0;

      const next: ProjectOutline = {
        ...base,
        referenceItems: merged,
        updatedAt: Date.now(),
        localRev: (base.localRev ?? base.syncedRev ?? 0) + 1,
      };
      const ok = webStorage.saveProjectOutline(targetProjectId, next);
      if (isActiveOwner) {
        projectOutlineRef.current = next;
        setProjectOutline(next);
        setOutlineSaveError(!ok);
      }
      scheduleOutlineServerSync(targetProjectId, next, true);
      return addedCount;
    },
    [scheduleOutlineServerSync]
  );

  const handleUpdateChapterOutline = useCallback(
    (chapterId: string, patch: Partial<ChapterOutline>) => {
      if (!activeProjectId) return;
      const base =
        projectOutlineOwnerRef.current === activeProjectId
          ? projectOutlineRef.current
          : webStorage.getProjectOutline(activeProjectId);
      const currentCh: ChapterOutline = {
        ...EMPTY_CHAPTER_OUTLINE,
        ...(base.chapters[chapterId] || {}),
      };
      const next: ProjectOutline = {
        ...base,
        updatedAt: Date.now(),
        localRev: (base.localRev ?? base.syncedRev ?? 0) + 1,
        chapters: {
          ...base.chapters,
          [chapterId]: {
            ...currentCh,
            ...patch,
            updatedAt: Date.now(),
          },
        },
      };
      projectOutlineOwnerRef.current = activeProjectId;
      projectOutlineRef.current = next;
      setProjectOutline(next);
      const ok = webStorage.saveProjectOutline(activeProjectId, next);
      setOutlineSaveError(!ok);
      scheduleOutlineServerSync(activeProjectId, next);
    },
    [activeProjectId, scheduleOutlineServerSync]
  );

  const handleRetrySaveOutline = useCallback(() => {
    if (!activeProjectId) return;
    const ok = webStorage.saveProjectOutline(activeProjectId, projectOutline);
    setOutlineSaveError(!ok);
    const isRemote = Boolean(userRef.current) && !activeProject?.isLocalOnly;
    if (isRemote) {
      scheduleOutlineServerSync(activeProjectId, projectOutline, true);
      notify(ok ? 'Đang đồng bộ lại dàn ý lên máy chủ...' : 'Không thể lưu cục bộ, đang thử đồng bộ lên máy chủ...');
    } else {
      notify(
        ok
          ? 'Đã lưu dàn ý vào bộ nhớ trình duyệt.'
          : 'Vẫn không thể lưu dàn ý (bộ nhớ trình duyệt đầy hoặc bị chặn).'
      );
    }
  }, [activeProject?.isLocalOnly, activeProjectId, notify, projectOutline, scheduleOutlineServerSync]);

  // Sync a single chapter to backend, serialized per chapter so older saves never overwrite newer ones
  const syncChapterToServer = useCallback(
    async (
      chapter: StoryChapter,
      sentRev: number,
      expectedSessionGen: number
    ): Promise<'saved' | 'local' | 'error'> => {
      if (!user || chapter.isLocalOnly) {
        return 'local';
      }

      const existingEntry = inFlightSavesRef.current.get(chapter.id);
      if (existingEntry && existingEntry.sessionGen === expectedSessionGen) {
        queuedSavesRef.current.set(chapter.id, {
          chapter,
          rev: sentRev,
          sessionGen: expectedSessionGen,
        });
        return existingEntry.promise;
      }

      const entry: { promise: Promise<'saved' | 'local' | 'error'>; sessionGen: number } = {
        promise: Promise.resolve('local'),
        sessionGen: expectedSessionGen,
      };

      const runner = (async (): Promise<'saved' | 'local' | 'error'> => {
        let current = { chapter, rev: sentRev, sessionGen: expectedSessionGen };
        let lastOutcome: 'saved' | 'local' | 'error' = 'local';

        while (true) {
          if (sessionGenRef.current !== current.sessionGen) {
            return 'local';
          }
          setSaveStatus('saving');
          try {
            await webApi.updateChapter(current.chapter.id, {
              title: current.chapter.title,
              desc: current.chapter.desc || '',
              content: current.chapter.content || '',
            });
            if (sessionGenRef.current !== current.sessionGen) {
              return 'local';
            }
            lastOutcome = 'saved';
            const latestRev = chapterEditRevRef.current[current.chapter.id] || 0;
            const queuedForChapter = queuedSavesRef.current.get(current.chapter.id);
            const hasQueuedForSession =
              Boolean(queuedForChapter) && queuedForChapter!.sessionGen === current.sessionGen;
            if (latestRev === current.rev && !hasQueuedForSession) {
              webStorage.clearChapterDraft(current.chapter.id);
              setChapters((prev) =>
                prev.map((c) =>
                  c.id === current.chapter.id ? { ...c, dirty: false, updatedAt: Date.now() } : c
                )
              );
              setSaveStatus('saved');
            }
          } catch {
            if (sessionGenRef.current !== current.sessionGen) {
              return 'local';
            }
            lastOutcome = 'error';
            const latestRev = chapterEditRevRef.current[current.chapter.id] || 0;
            const queuedForChapter = queuedSavesRef.current.get(current.chapter.id);
            const hasQueuedForSession =
              Boolean(queuedForChapter) && queuedForChapter!.sessionGen === current.sessionGen;
            if (latestRev === current.rev && !hasQueuedForSession) {
              webStorage.saveChapterDraft(current.chapter.id, {
                title: current.chapter.title,
                desc: current.chapter.desc || '',
                content: current.chapter.content || '',
                updatedAt: Date.now(),
                dirty: true,
              });
              setSaveStatus('local');
            }
          }

          const nextQueued = queuedSavesRef.current.get(chapter.id);
          if (!nextQueued || nextQueued.sessionGen !== expectedSessionGen) break;
          queuedSavesRef.current.delete(chapter.id);
          current = nextQueued;
        }

        return lastOutcome;
      })().finally(() => {
        if (inFlightSavesRef.current.get(chapter.id) === entry) {
          inFlightSavesRef.current.delete(chapter.id);
        }
      });

      entry.promise = runner;
      inFlightSavesRef.current.set(chapter.id, entry);
      return runner;
    },
    [user]
  );

  useEffect(() => {
    if (isAnalyzingChapter) {
      setMentionState(null);
    }
  }, [isAnalyzingChapter]);

  // Edit chapter fields (immediate local persistence + per-chapter debounced server sync)
  const updateActiveChapter = useCallback(
    (patch: Partial<Pick<StoryChapter, 'title' | 'desc' | 'content'>>) => {
      if (!activeChapter || !activeProject || isAnalyzingChapter) return;

      const nextRev = (chapterEditRevRef.current[activeChapter.id] || 0) + 1;
      chapterEditRevRef.current[activeChapter.id] = nextRev;

      const nextChapter: StoryChapter = {
        ...activeChapter,
        ...patch,
        updatedAt: Date.now(),
        dirty: Boolean(user && !activeChapter.isLocalOnly),
      };

      // Update daily words written if content grew
      if (patch.content !== undefined) {
        const nextWords = countWords(patch.content);
        const delta = nextWords - lastWordCountRef.current;
        lastWordCountRef.current = nextWords;
        if (delta > 0) {
          setDailyGoal(webStorage.addWordsWrittenToday(delta));
        }
      }

      const targetProjectId = activeProject.id;
      const isLocalTarget = !user || Boolean(activeProject.isLocalOnly);

      setChapters((prev) => {
        const nextList = prev.map((c) => (c.id === nextChapter.id ? nextChapter : c));
        if (isLocalTarget) {
          const ok = webStorage.saveLocalChapters(targetProjectId, nextList);
          setSaveStatus(ok ? 'local' : 'error');
        }
        return nextList;
      });

      if (isLocalTarget) {
        return;
      }

      // Save local draft immediately so zero keystrokes are ever lost
      webStorage.saveChapterDraft(nextChapter.id, {
        title: nextChapter.title,
        desc: nextChapter.desc || '',
        content: nextChapter.content || '',
        updatedAt: Date.now(),
        dirty: true,
      });

      const capturedSessionGen = sessionGenRef.current;
      setSaveStatus('saving');
      const existingTimer = saveTimersRef.current.get(nextChapter.id);
      if (existingTimer) window.clearTimeout(existingTimer);
      const timerId = window.setTimeout(() => {
        saveTimersRef.current.delete(nextChapter.id);
        void syncChapterToServer(nextChapter, nextRev, capturedSessionGen);
      }, 1100);
      saveTimersRef.current.set(nextChapter.id, timerId);
    },
    [activeChapter, activeProject, isAnalyzingChapter, syncChapterToServer, user]
  );

  const handleManualSave = useCallback(async () => {
    if (!activeChapter || !activeProject) return;
    const isLocalWorkspace = !user || Boolean(activeProject.isLocalOnly) || Boolean(activeChapter.isLocalOnly);
    if (isLocalWorkspace) {
      const persisted = webStorage.saveLocalChapters(activeProject.id, chaptersRef.current);
      if (persisted) {
        setSaveStatus('local');
        notify('Đã lưu bản thảo cục bộ.');
      } else {
        setSaveStatus('error');
        notify('Không thể lưu vào bộ nhớ trình duyệt (bộ nhớ đầy hoặc bị chặn).');
      }
      return;
    }

    const existingTimer = saveTimersRef.current.get(activeChapter.id);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      saveTimersRef.current.delete(activeChapter.id);
    }
    const rev = chapterEditRevRef.current[activeChapter.id] || 0;
    const outcome = await syncChapterToServer(activeChapter, rev, sessionGenRef.current);
    if (outcome === 'saved') {
      notify('Đã đồng bộ lên máy chủ.');
    } else if (outcome === 'error') {
      notify('Không thể đồng bộ máy chủ — đã lưu bản thảo cục bộ.');
    } else {
      notify('Đã lưu bản thảo cục bộ.');
    }
  }, [activeChapter, activeProject, notify, syncChapterToServer, user]);

  const handleRenameChapter = useCallback(
    (chapterId: string, newTitle: string) => {
      if (!activeProject || isAnalyzingChapter) return;
      const target = chaptersRef.current.find((c) => c.id === chapterId);
      if (!target) return;

      const nextRev = (chapterEditRevRef.current[chapterId] || 0) + 1;
      chapterEditRevRef.current[chapterId] = nextRev;

      const isLocalTarget =
        !user || Boolean(activeProject.isLocalOnly) || Boolean(target.isLocalOnly);
      const updatedChapter: StoryChapter = {
        ...target,
        title: newTitle,
        updatedAt: Date.now(),
        dirty: !isLocalTarget,
      };

      const targetProjectId = activeProject.id;
      setChapters((prev) => {
        const nextList = prev.map((c) => (c.id === chapterId ? updatedChapter : c));
        if (isLocalTarget) {
          const ok = webStorage.saveLocalChapters(targetProjectId, nextList);
          setSaveStatus(ok ? 'local' : 'error');
        }
        return nextList;
      });

      if (isLocalTarget) return;

      webStorage.saveChapterDraft(chapterId, {
        title: updatedChapter.title,
        desc: updatedChapter.desc || '',
        content: updatedChapter.content || '',
        updatedAt: Date.now(),
        dirty: true,
      });

      const capturedSessionGen = sessionGenRef.current;
      setSaveStatus('saving');
      const existingTimer = saveTimersRef.current.get(chapterId);
      if (existingTimer) window.clearTimeout(existingTimer);
      const timerId = window.setTimeout(() => {
        saveTimersRef.current.delete(chapterId);
        void syncChapterToServer(updatedChapter, nextRev, capturedSessionGen);
      }, 900);
      saveTimersRef.current.set(chapterId, timerId);
    },
    [activeProject, isAnalyzingChapter, syncChapterToServer, user]
  );

  const handlePublishDraftToManuscript = useCallback(
    async (draftContent: string, chapterId: string) => {
      if (!activeChapter || !activeProject || activeChapter.id !== chapterId || isAnalyzingChapter) {
        return;
      }
      const nextRev = (chapterEditRevRef.current[chapterId] || 0) + 1;
      chapterEditRevRef.current[chapterId] = nextRev;

      const updatedChapter: StoryChapter = {
        ...activeChapter,
        content: draftContent,
        updatedAt: Date.now(),
        dirty: Boolean(user && !activeChapter.isLocalOnly),
      };

      const nextWords = countWords(draftContent);
      const delta = nextWords - lastWordCountRef.current;
      lastWordCountRef.current = nextWords;
      if (delta > 0) {
        setDailyGoal(webStorage.addWordsWrittenToday(delta));
      }

      const isLocalTarget = !user || Boolean(activeProject.isLocalOnly) || Boolean(activeChapter.isLocalOnly);
      const nextList = chaptersRef.current.map((c) => (c.id === chapterId ? updatedChapter : c));
      setChapters(nextList);

      if (isLocalTarget) {
        const ok = webStorage.saveLocalChapters(activeProject.id, nextList);
        setSaveStatus(ok ? 'local' : 'error');
        setWorkspaceMode('manuscript');
        notify(
          ok
            ? 'Đã lưu bản nháp vào Bản chính (cục bộ).'
            : 'Đã đưa vào Bản chính nhưng không thể ghi vào bộ nhớ trình duyệt.'
        );
        return;
      }

      const existingTimer = saveTimersRef.current.get(chapterId);
      if (existingTimer) {
        window.clearTimeout(existingTimer);
        saveTimersRef.current.delete(chapterId);
      }

      webStorage.saveChapterDraft(chapterId, {
        title: updatedChapter.title,
        desc: updatedChapter.desc || '',
        content: updatedChapter.content,
        updatedAt: Date.now(),
        dirty: true,
      });

      const outcome = await syncChapterToServer(updatedChapter, nextRev, sessionGenRef.current);
      setWorkspaceMode('manuscript');
      if (outcome === 'saved') {
        notify('Đã lưu bản nháp vào Bản chính và đồng bộ lên máy chủ.');
      } else {
        notify('Đã đưa vào Bản chính (đã lưu nháp cục bộ, sẽ đồng bộ khi có mạng).');
      }
    },
    [activeChapter, activeProject, isAnalyzingChapter, notify, syncChapterToServer, user]
  );

  // Keyboard shortcuts: Ctrl+S, Ctrl+Shift+F, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleManualSave();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFocusMode((v) => !v);
      } else if (e.key === 'Escape' && focusMode && !mentionState) {
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode, handleManualSave, mentionState]);

  // Project & Chapter actions
  const handleSelectProject = async (projectId: string) => {
    if (isAnalyzingChapter) {
      notify('Đang phân tích chương, vui lòng chờ hoàn tất trước khi chuyển dự án.');
      return;
    }
    const proj = projects.find((p) => p.id === projectId);
    if (!proj || proj.id === activeProjectId) return;
    await loadProjectData(proj, Boolean(user), sessionGenRef.current);
  };

  const handleCreateProject = async (title: string) => {
    if (isAnalyzingChapter) {
      notify('Đang phân tích chương, vui lòng chờ hoàn tất.');
      return;
    }
    const originSessionGen = sessionGenRef.current;
    if (user) {
      try {
        const res = await webApi.createProject({ title, genre: 'Tự do' });
        if (sessionGenRef.current !== originSessionGen) return;
        if (res.data) {
          setProjects((prev) => [res.data, ...prev]);
          await loadProjectData(res.data, true, originSessionGen);
          notify(`Đã tạo dự án "${title}"`);
          return;
        }
      } catch (err: unknown) {
        if (sessionGenRef.current !== originSessionGen) return;
        notify(err instanceof Error ? err.message : 'Không thể tạo dự án trên máy chủ.');
        return;
      }
    }

    const localProj: StoryProject = {
      id: `local-proj-${Date.now()}`,
      title,
      genre: 'Tự do',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isLocalOnly: true,
    };
    const starterChapter: StoryChapter = {
      id: `local-ch-${Date.now()}`,
      projectId: localProj.id,
      chapterNumber: 1,
      code: 'C1',
      title: 'Chương 1',
      desc: '',
      content: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isLocalOnly: true,
    };
    const nextProjects = [localProj, ...projects];
    const okProj = webStorage.saveLocalProjects(nextProjects);
    const okCh = webStorage.saveLocalChapters(localProj.id, [starterChapter]);
    setProjects(nextProjects);
    setActiveProjectId(localProj.id);
    setNodes([]);
    setLinks([]);
    setChapters([starterChapter]);
    setActiveChapterId(starterChapter.id);
    lastWordCountRef.current = 0;
    setBaselineSyncVersion((v) => v + 1);
    if (!okProj || !okCh) {
      setSaveStatus('error');
      notify('Không thể lưu dự án mới vào bộ nhớ trình duyệt.');
    } else {
      notify(`Đã tạo bản thảo cục bộ "${title}"`);
    }
  };

  const handleUpdateProject = async (
    projectId: string,
    patch: { title: string; genre?: string; summary?: string }
  ): Promise<boolean> => {
    if (isAnalyzingChapter) {
      notify('Đang phân tích chương, vui lòng chờ hoàn tất.');
      return false;
    }
    const target = projectsRef.current.find((p) => p.id === projectId);
    if (!target) return false;
    const originSessionGen = sessionGenRef.current;

    if (user && !target.isLocalOnly) {
      try {
        const res = await webApi.updateProject(projectId, patch);
        if (sessionGenRef.current !== originSessionGen) return false;
        const updated = res.data || { ...target, ...patch, updatedAt: Date.now() };
        setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
        notify(`Đã cập nhật dự án "${updated.title}"`);
        return true;
      } catch (err: unknown) {
        if (sessionGenRef.current !== originSessionGen) return false;
        notify(err instanceof Error ? err.message : 'Không thể cập nhật dự án.');
        return false;
      }
    }

    const nextProjects = projectsRef.current.map((p) =>
      p.id === projectId ? { ...p, ...patch, updatedAt: Date.now() } : p
    );
    const ok = webStorage.saveLocalProjects(nextProjects.filter((p) => p.isLocalOnly));
    setProjects(nextProjects);
    notify(ok ? `Đã cập nhật "${patch.title}"` : 'Không thể lưu thay đổi dự án cục bộ.');
    return ok;
  };

  const handleDeleteProject = async (projectId: string) => {
    if (isAnalyzingChapter) {
      notify('Đang phân tích chương, vui lòng chờ hoàn tất.');
      return;
    }
    const target = projectsRef.current.find((p) => p.id === projectId);
    if (!target) return;
    const originSessionGen = sessionGenRef.current;

    if (user && !target.isLocalOnly) {
      try {
        await webApi.deleteProject(projectId);
        if (sessionGenRef.current !== originSessionGen) return;
      } catch (err: unknown) {
        if (sessionGenRef.current !== originSessionGen) return;
        notify(err instanceof Error ? err.message : 'Không thể xóa dự án trên máy chủ.');
        return;
      }
    }

    const latestProjects = projectsRef.current;
    const remaining = latestProjects.filter((p) => p.id !== projectId);
    if (!user || target.isLocalOnly) {
      const okLocal = webStorage.saveLocalProjects(remaining.filter((p) => p.isLocalOnly));
      if (!okLocal) {
        notify('Không thể lưu thay đổi khi xóa dự án cục bộ (bộ nhớ trình duyệt đầy hoặc bị chặn).');
        return;
      }
    }

    // Invalidate any in-flight load for the deleted project
    if (loadingProjectIdRef.current === projectId) {
      projectLoadGenRef.current += 1;
      loadingProjectIdRef.current = null;
    }

    setProjects((prev) => prev.filter((p) => p.id !== projectId));

    if (activeProjectIdRef.current === projectId) {
      projectLoadGenRef.current += 1;
      setActiveProjectId(null);
      setChapters([]);
      setActiveChapterId(null);
      setNodes([]);
      setLinks([]);

      const nextProj = remaining[0] || null;
      if (nextProj) {
        await loadProjectData(nextProj, Boolean(user), originSessionGen);
      }
    }
    notify(`Đã xóa dự án "${target.title}"`);
  };

  const handleCreateChapter = async () => {
    if (isAnalyzingChapter) {
      notify('Đang phân tích chương, vui lòng chờ hoàn tất.');
      return;
    }
    if (!activeProject) return;
    const originProjectId = activeProject.id;
    const originIsLocal = Boolean(activeProject.isLocalOnly);
    const originSessionGen = sessionGenRef.current;
    const nextNum =
      chapters.length > 0 ? Math.max(...chapters.map((c) => c.chapterNumber || 0)) + 1 : 1;
    const defaultTitle = `Chương ${nextNum}`;

    if (user && !originIsLocal) {
      try {
        const res = await webApi.createChapter(originProjectId, {
          chapterNumber: nextNum,
          title: defaultTitle,
          content: '',
        });
        if (
          sessionGenRef.current !== originSessionGen ||
          activeProjectIdRef.current !== originProjectId
        ) {
          return;
        }
        if (res.data) {
          const created = { ...res.data, content: res.data.content || '', dirty: false };
          setChapters((prev) => [...prev, created]);
          setActiveChapterId(created.id);
          notify(`Đã thêm ${defaultTitle}`);
          return;
        }
      } catch (err: unknown) {
        if (sessionGenRef.current !== originSessionGen) return;
        notify(err instanceof Error ? err.message : 'Không thể tạo chương mới.');
        return;
      }
    }

    const localCh: StoryChapter = {
      id: `local-ch-${Date.now()}`,
      projectId: originProjectId,
      chapterNumber: nextNum,
      code: `C${nextNum}`,
      title: defaultTitle,
      desc: '',
      content: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isLocalOnly: true,
    };
    const nextList = [...chaptersRef.current, localCh];
    const persisted = webStorage.saveLocalChapters(originProjectId, nextList);
    if (
      sessionGenRef.current === originSessionGen &&
      activeProjectIdRef.current === originProjectId
    ) {
      setChapters(nextList);
      setActiveChapterId(localCh.id);
    }
    if (!persisted) {
      setSaveStatus('error');
      notify('Không thể lưu chương mới vào bộ nhớ trình duyệt.');
    } else {
      notify(`Đã thêm ${defaultTitle}`);
    }
  };

  const handleDeleteChapter = async (chapterId: string) => {
    if (isAnalyzingChapter) {
      notify('Đang phân tích chương, vui lòng chờ hoàn tất.');
      return;
    }
    if (!activeProject) return;
    const originProjectId = activeProject.id;
    const originIsLocal = Boolean(activeProject.isLocalOnly);
    const originSessionGen = sessionGenRef.current;
    const target = chapters.find((c) => c.id === chapterId);
    if (!target) return;

    const pendingTimer = saveTimersRef.current.get(chapterId);
    if (pendingTimer) {
      window.clearTimeout(pendingTimer);
      saveTimersRef.current.delete(chapterId);
    }

    if (user && !target.isLocalOnly) {
      try {
        await webApi.deleteChapter(chapterId);
      } catch (err: unknown) {
        if (sessionGenRef.current !== originSessionGen) return;
        notify(err instanceof Error ? err.message : 'Không thể xóa chương trên máy chủ.');
        return;
      }
    }

    webStorage.clearChapterDraft(chapterId);
    if (!user || originIsLocal) {
      const remainingLocal = webStorage
        .getLocalChapters(originProjectId)
        .filter((c) => c.id !== chapterId);
      webStorage.saveLocalChapters(originProjectId, remainingLocal);
    }

    if (
      sessionGenRef.current !== originSessionGen ||
      activeProjectIdRef.current !== originProjectId
    ) {
      return;
    }

    setChapters((prev) => {
      const remaining = prev.filter((c) => c.id !== chapterId);
      setActiveChapterId((curr) => (curr === chapterId ? remaining[0]?.id || null : curr));
      return remaining;
    });
    notify('Đã xóa chương.');
  };

  const handleAuthenticated = (token: string, authedUser: AuthUser) => {
    clearAllSaveTimers();
    const nextGen = ++sessionGenRef.current;
    setGraphRefreshErrorProjectId(null);
    webApi.setToken(token);
    webStorage.setAuth(token, authedUser);
    setUser(authedUser);
    setGuestDismissedAuth(true);
    notify(`Chào mừng ${authedUser.penName}! Đang đồng bộ dữ liệu từ App...`);
    void loadRemoteWorkspace(authedUser, nextGen);
  };

  const handleUserUpdated = useCallback((nextUser: AuthUser, nextToken?: string) => {
    const activeToken = nextToken || webApi.getToken();
    if (nextToken) {
      webApi.setToken(nextToken);
    }
    webStorage.setAuth(activeToken, nextUser);
    setUser(nextUser);
  }, []);

  const handleLogout = () => {
    if (isAnalyzingChapter) {
      notify('Đang phân tích chương, vui lòng chờ hoàn tất.');
      return;
    }
    clearAllSaveTimers();
    sessionGenRef.current += 1;
    projectLoadGenRef.current += 1;
    setGraphRefreshErrorProjectId(null);
    webApi.setToken(null);
    webStorage.setAuth(null, null);
    webStorage.clearAllChapterAnalyses();
    setUser(null);
    setGuestDismissedAuth(false);
    loadLocalWorkspace();
    notify('Đã đăng xuất.');
  };

  const handleRefreshFromApp = async () => {
    if (!user || syncingFromApp || isAnalyzingChapter) return;
    const capturedSessionGen = sessionGenRef.current;
    setSyncingFromApp(true);
    try {
      const ok = await loadRemoteWorkspace(user, capturedSessionGen);
      if (ok && sessionGenRef.current === capturedSessionGen) {
        notify('Đã cập nhật dữ liệu mới nhất từ App.');
      }
    } finally {
      setSyncingFromApp(false);
    }
  };

  const handleRefreshGraphOnly = useCallback(
    async (explicitProjectId?: string): Promise<boolean> => {
      const targetProjectId = explicitProjectId || activeProject?.id;
      if (!user || !targetProjectId) return true;
      if (!explicitProjectId && activeProject?.isLocalOnly) return true;
      // Do not increment the shared refresh sequence or fetch for an inactive project
      if (activeProjectIdRef.current !== targetProjectId) return true;
      const capturedSessionGen = sessionGenRef.current;
      const reqSeq = ++graphRefreshSeqRef.current;
      try {
        const graphRes = await webApi.getProjectGraph(targetProjectId);
        if (
          graphRefreshSeqRef.current !== reqSeq ||
          sessionGenRef.current !== capturedSessionGen ||
          activeProjectIdRef.current !== targetProjectId
        ) {
          return true;
        }
        setNodes(graphRes?.data?.nodes || []);
        setLinks(graphRes?.data?.links || []);
        setGraphRefreshErrorProjectId((prev) => (prev === targetProjectId ? null : prev));
        return true;
      } catch {
        if (
          graphRefreshSeqRef.current === reqSeq &&
          sessionGenRef.current === capturedSessionGen &&
          activeProjectIdRef.current === targetProjectId
        ) {
          setGraphRefreshErrorProjectId(targetProjectId);
        }
        return false;
      }
    },
    [activeProject, user]
  );

  const handleSyncChapterEvents = useCallback(
    async (
      projectId: string,
      chapterId: string,
      chapterNumber: number,
      chapterTitle: string,
      scenes: OutlineScene[]
    ): Promise<boolean> => {
      if (!user || !activeProject || activeProject.id !== projectId || activeProject.isLocalOnly) {
        notify('Hãy đăng nhập và mở dự án đã đồng bộ để lưu sự kiện vào đồ thị thế giới.');
        return false;
      }
      if (scenes.length === 0) {
        notify('Chương này chưa có cảnh nào để lưu thành sự kiện.');
        return false;
      }
      const locationNames = new Map(
        nodes
          .filter((node) => node.type === 'location' && node.name.trim())
          .map((node) => [node.name.trim().toLocaleLowerCase(), node.name.trim()])
      );
      const itemNames = new Map(
        nodes
          .filter((node) => node.type === 'item' && node.name.trim())
          .map((node) => [node.name.trim().toLocaleLowerCase(), node.name.trim()])
      );
      const factionNames = new Map(
        nodes
          .filter((node) => node.type === 'faction' && node.name.trim())
          .map((node) => [node.name.trim().toLocaleLowerCase(), node.name.trim()])
      );
      const sceneMissingLocation = scenes.find(
        (scene) =>
          !(scene.location || '').trim() ||
          !locationNames.has((scene.location || '').trim().toLocaleLowerCase())
      );
      if (sceneMissingLocation) {
        notify(
          `Hãy chọn địa điểm đã có trong Thế giới cho "${sceneMissingLocation.title || 'cảnh'}" trước khi lưu sự kiện.`
        );
        return false;
      }
      const sceneWithUnresolvedSelection = scenes.find(
        (scene) =>
          (scene.itemsInvolved || []).some(
            (name) => name.trim() && !itemNames.has(name.trim().toLocaleLowerCase())
          ) ||
          (scene.factionsInvolved || []).some(
            (name) => name.trim() && !factionNames.has(name.trim().toLocaleLowerCase())
          )
      );
      if (sceneWithUnresolvedSelection) {
        const missingItems = (sceneWithUnresolvedSelection.itemsInvolved || []).filter(
          (name) => name.trim() && !itemNames.has(name.trim().toLocaleLowerCase())
        );
        const missingFactions = (sceneWithUnresolvedSelection.factionsInvolved || []).filter(
          (name) => name.trim() && !factionNames.has(name.trim().toLocaleLowerCase())
        );
        const unresolved = [
          missingItems.length > 0 ? `vật phẩm: ${missingItems.join(', ')}` : '',
          missingFactions.length > 0 ? `phe phái: ${missingFactions.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ');
        notify(
          `Không thể đồng bộ "${sceneWithUnresolvedSelection.title || 'cảnh'}": ${unresolved} chưa được lưu trong Thế giới.`
        );
        return false;
      }

      const currentChapterNodes = nodes.filter(
        (node) => node.type === 'event' && node.chapter === chapterId && node.outlineSceneId
      );
      const nodesBySceneId = new Map(
        currentChapterNodes.map((node) => [node.outlineSceneId!, node])
      );
      let createdCount = 0;
      let updatedCount = 0;
      const failedScenes: string[] = [];

      for (const [index, scene] of scenes.entries()) {
        const sceneTitle =
          scene.title.trim() || `Sự kiện Chương ${chapterNumber} - Cảnh ${index + 1}`;
        const characters = Array.from(
          new Set(
            [
              ...(Array.isArray(scene.characters) ? scene.characters : []),
              scene.povCharacter || '',
            ]
              .map((name) => name.trim())
              .filter(Boolean)
          )
        );
        const characterRoleMap = parseSceneCharacterRoles(scene.characterRoles, characters);
        if (
          !Object.values(characterRoleMap).some((role) => role.trim()) &&
          (scene.povCharacter || '').trim()
        ) {
          characterRoleMap[(scene.povCharacter || '').trim()] = 'góc nhìn POV';
        }
        const hasCharacterRoles = Object.values(characterRoleMap).some((role) => role.trim());
        const descParts = [
          scene.setting?.trim() && `Bối cảnh: ${scene.setting.trim()}`,
          (scene.eventAndPurpose || scene.summary || '').trim() &&
            `Diễn biến: ${(scene.eventAndPurpose || scene.summary || '').trim()}`,
          scene.microResult.trim() && `Kết quả: ${scene.microResult.trim()}`,
          scene.transition.trim() && `Chuyển cảnh: ${scene.transition.trim()}`,
        ].filter(Boolean);
        const payload: Record<string, unknown> = {
          name: sceneTitle,
          type: 'event',
          role: 'BIẾN CỐ',
          desc: descParts.join('\n'),
          chapter: chapterId,
          outlineSceneId: scene.id,
          status: '',
          eventType: scene.eventType || 'Khác',
          importance: scene.importance || '',
          time: scene.time || '',
          location: locationNames.get((scene.location || '').trim().toLocaleLowerCase()) || '',
          arcName: scene.arcName || chapterTitle,
          sequenceOrder: String(index + 1),
          charactersInvolved: JSON.stringify(characters),
          characterRoles: hasCharacterRoles
            ? serializeSceneCharacterRoles(characterRoleMap, characters)
            : '',
          itemsInvolved: JSON.stringify(
            (scene.itemsInvolved || [])
              .map((name) => itemNames.get(name.trim().toLocaleLowerCase()) || '')
              .filter(Boolean)
          ),
          factionsInvolved: JSON.stringify(
            (scene.factionsInvolved || [])
              .map((name) => factionNames.get(name.trim().toLocaleLowerCase()) || '')
              .filter(Boolean)
          ),
          timelineType: scene.timelineType || '',
          cause: scene.cause || '',
          conflict: scene.conflict || '',
          outcome: scene.outcome || scene.microResult,
          consequences: scene.consequences || scene.transition,
          impact: scene.impact || '',
        };
        const existing = nodesBySceneId.get(scene.id);
        try {
          if (existing) {
            const result = await webApi.updateNode(existing.id, payload);
            if (!result.success || !result.data) {
              throw new Error(result.message || 'Không nhận được xác nhận cập nhật.');
            }
            updatedCount += 1;
          } else {
            const result = await webApi.createNode(projectId, payload);
            if (!result.success || !result.data) {
              throw new Error(result.message || 'Không nhận được xác nhận tạo node.');
            }
            createdCount += 1;
          }
        } catch (error) {
          failedScenes.push(
            `${sceneTitle}${error instanceof Error ? `: ${error.message}` : ''}`
          );
        }
      }

      const refreshed = await handleRefreshGraphOnly(projectId);
      const resultParts = [];
      if (createdCount > 0) resultParts.push(`đã tạo ${createdCount} event node`);
      if (updatedCount > 0) resultParts.push(`đã cập nhật ${updatedCount} event node`);
      if (failedScenes.length > 0) {
        const failurePreview = failedScenes.slice(0, 3).join('; ');
        resultParts.push(
          `không lưu được ${failedScenes.length} cảnh${
            failurePreview
              ? ` (${failurePreview}${failedScenes.length > 3 ? '; ...' : ''})`
              : ''
          }`
        );
      }
      if (!refreshed) resultParts.push('không tải lại được đồ thị mới nhất');
      notify(
        resultParts.length > 0
          ? `${resultParts.join('; ')}.`
          : 'Các sự kiện của chương đã được đồng bộ.'
      );
      return failedScenes.length === 0 && createdCount + updatedCount === scenes.length;
    },
    [activeProject, handleRefreshGraphOnly, nodes, notify, user]
  );

  // Insert text at cursor position in manuscript editor (guarded by chapter ID & analysis lock)
  const handleInsertText = (
    textToInsert: string,
    expectedChapterId?: string,
    options?: { selectInserted?: boolean }
  ): boolean => {
    if (!activeChapter || isAnalyzingChapter) return false;
    if (expectedChapterId && activeChapter.id !== expectedChapterId) return false;
    if (workspaceMode === 'manuscript' && manuscriptEditorRef.current) {
      return manuscriptEditorRef.current.insertText(textToInsert, options);
    }
    pendingEditorActionRef.current = {
      chapterId: activeChapter.id,
      kind: 'insert',
      text: textToInsert,
      selectInserted: options?.selectInserted,
    };
    setWorkspaceMode('manuscript');
    return true;
  };

  const handleLocateQuote = (quote: string, expectedChapterId?: string): boolean => {
    if (!activeChapter) return false;
    if (expectedChapterId && activeChapter.id !== expectedChapterId) return false;
    if (workspaceMode === 'manuscript' && manuscriptEditorRef.current) {
      return manuscriptEditorRef.current.locateQuote(quote);
    }
    const plain = htmlToPlainText(activeChapter.content || '');
    if (!findTextRange(plain, quote)) return false;
    pendingEditorActionRef.current = {
      chapterId: activeChapter.id,
      kind: 'locate',
      quote,
      text: '',
    };
    setWorkspaceMode('manuscript');
    return true;
  };

  const handleReplaceQuote = (
    quote: string,
    replacement: string,
    expectedChapterId?: string
  ): boolean => {
    if (!activeChapter || isAnalyzingChapter) return false;
    if (expectedChapterId && activeChapter.id !== expectedChapterId) return false;
    if (workspaceMode === 'manuscript' && manuscriptEditorRef.current) {
      return manuscriptEditorRef.current.replaceQuote(quote, replacement);
    }
    const plain = htmlToPlainText(activeChapter.content || '');
    if (!findTextRange(plain, quote)) return false;
    pendingEditorActionRef.current = {
      chapterId: activeChapter.id,
      kind: 'replace',
      quote,
      text: replacement,
    };
    setWorkspaceMode('manuscript');
    return true;
  };

  const mentionMatches = useMemo(() => {
    if (!mentionState) return [];
    const q = mentionState.query.trim();
    const qLower = q.toLowerCase();
    const qNorm = stripDiacritics(q);
    const list = nodes.filter((node) => {
      if (!q) return true;
      const nameLower = node.name.trim().toLowerCase();
      if (nameLower.startsWith(qLower)) return true;
      return stripDiacritics(node.name.trim()).startsWith(qNorm);
    });
    return list.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [mentionState, nodes]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionState?.query, mentionState?.from]);

  useEffect(() => {
    setMentionState(null);
  }, [activeChapterId, activeProjectId]);

  const selectMentionNode = useCallback(
    (node: StoryNode) => {
      if (!activeChapter || !mentionState) return;
      manuscriptEditorRef.current?.selectMentionRange(
        mentionState.from,
        mentionState.to,
        node.name
      );
      setMentionState(null);
    },
    [activeChapter, mentionState]
  );

  const handleMentionKeyDown = useCallback(
    (key: 'ArrowDown' | 'ArrowUp' | 'Enter' | 'Tab' | 'Escape'): boolean => {
      if (!mentionState) return false;
      if (key === 'Escape') {
        setMentionState(null);
        return true;
      }
      if (mentionMatches.length === 0) return false;
      if (key === 'ArrowDown') {
        setMentionIndex((i) => (i + 1) % mentionMatches.length);
        return true;
      }
      if (key === 'ArrowUp') {
        setMentionIndex((i) => (i - 1 + mentionMatches.length) % mentionMatches.length);
        return true;
      }
      if (key === 'Enter' || key === 'Tab') {
        const chosen = mentionMatches[Math.min(mentionIndex, mentionMatches.length - 1)];
        if (chosen) selectMentionNode(chosen);
        return true;
      }
      return false;
    },
    [mentionIndex, mentionMatches, mentionState, selectMentionNode]
  );

  const toggleLeftSidebar = () => {
    setShowLeft((prev) => {
      const next = !prev;
      if (next && isNarrowViewport()) setShowRight(false);
      return next;
    });
  };

  const toggleRightSidebar = () => {
    setShowRight((prev) => {
      const next = !prev;
      if (next && isNarrowViewport()) setShowLeft(false);
      return next;
    });
  };

  const words = countWords(activeChapter?.content || '');
  const chars = htmlToPlainText(activeChapter?.content || '').length;
  const paragraphs = countParagraphs(activeChapter?.content || '');
  const readMins = estimateReadingMinutes(words);

  const cycleTheme = () => {
    const order: EditorTheme[] = ['dark', 'sepia', 'light'];
    const next = order[(order.indexOf(prefs.theme) + 1) % order.length];
    setPrefs((p) => ({ ...p, theme: next }));
  };

  const cyclePaperStyle = () => {
    const order: PaperStyle[] = ['auto', 'white', 'sepia'];
    const next = order[(order.indexOf(prefs.paperStyle) + 1) % order.length];
    setPrefs((p) => ({ ...p, paperStyle: next }));
  };

  const cycleFont = () => {
    const order: EditorFont[] = ['serif', 'sans', 'mono'];
    const next = order[(order.indexOf(prefs.font) + 1) % order.length];
    setPrefs((p) => ({ ...p, font: next }));
  };

  const cycleWidth = () => {
    const order: PageWidthMode[] = ['narrow', 'medium', 'wide'];
    const next = order[(order.indexOf(prefs.pageWidth) + 1) % order.length];
    setPrefs((p) => ({ ...p, pageWidth: next }));
  };

  const themeLabel: Record<EditorTheme, string> = {
    dark: 'Nền đen',
    sepia: 'Giấy vàng',
    light: 'Sáng',
  };

  const paperLabel: Record<PaperStyle, string> = {
    auto: 'Giấy theo nền',
    white: 'Giấy trắng',
    sepia: 'Giấy vàng',
  };

  const fontLabel: Record<EditorFont, string> = {
    serif: 'Serif',
    sans: 'Sans',
    mono: 'Mono',
  };

  if (authChecked && !user && !guestDismissedAuth) {
    return (
      <AuthModal
        open
        variant="page"
        initialTab="login"
        onClose={() => setGuestDismissedAuth(true)}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <div className="studio-shell">
      {!focusMode && isNarrowViewport() && (showLeft || showRight) && (
        <button
          type="button"
          className="mobile-drawer-backdrop"
          aria-label="Đóng thanh bên"
          onClick={() => {
            setShowLeft(false);
            setShowRight(false);
          }}
        />
      )}
      <LeftSidebar
        hidden={focusMode || !showLeft}
        user={user}
        projects={projects}
        activeProject={activeProject}
        chapters={chapters}
        activeChapterId={activeChapterId}
        dailyGoal={dailyGoal}
        onSelectProject={(id) => void handleSelectProject(id)}
        onCreateProject={handleCreateProject}
        onUpdateProject={handleUpdateProject}
        onDeleteProject={handleDeleteProject}
        onSelectChapter={(id) => {
          if (isAnalyzingChapter) {
            notify('Đang phân tích chương, vui lòng chờ hoàn tất trước khi chuyển chương.');
            return;
          }
          setActiveChapterId(id);
          if (isNarrowViewport()) setShowLeft(false);
        }}
        onCreateChapter={handleCreateChapter}
        onDeleteChapter={handleDeleteChapter}
        onUpdateGoalTarget={(targetWords) => {
          const next = { ...dailyGoal, targetWords };
          setDailyGoal(next);
          webStorage.saveDailyGoal(next);
        }}
        onOpenAuth={() => setAuthModalOpen(true)}
        onOpenProfile={() => setProfileModalOpen(true)}
        onLogout={handleLogout}
        onOpenExport={() => setExportModalOpen(true)}
        onClose={() => setShowLeft(false)}
        locked={isAnalyzingChapter}
      />

      {/* CENTER WRITING COLUMN */}
      <main className="editor-column">
        <header className="editor-topbar">
          <div className="topbar-group">
            {!focusMode && (
              <button
                type="button"
                className={`icon-btn ${showLeft ? 'active' : ''}`}
                title="Ẩn/hiện danh sách chương"
                onClick={toggleLeftSidebar}
              >
                <PanelLeft size={16} />
              </button>
            )}

            <div className="mode-switcher" role="tablist" aria-label="Chế độ làm việc">
              <button
                type="button"
                role="tab"
                aria-selected={workspaceMode === 'outline'}
                className={`mode-btn ${workspaceMode === 'outline' ? 'active' : ''}`}
                disabled={isAnalyzingChapter}
                onClick={() => setWorkspaceMode('outline')}
              >
                <Compass size={13} /> Dàn ý
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceMode === 'draft'}
                className={`mode-btn ${workspaceMode === 'draft' ? 'active' : ''}`}
                disabled={isAnalyzingChapter}
                onClick={() => setWorkspaceMode('draft')}
              >
                <FileEdit size={13} /> Viết nháp
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceMode === 'manuscript'}
                className={`mode-btn ${workspaceMode === 'manuscript' ? 'active' : ''}`}
                disabled={isAnalyzingChapter}
                onClick={() => setWorkspaceMode('manuscript')}
              >
                <BookOpen size={13} /> Bản chính
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceMode === 'world'}
                className={`mode-btn ${workspaceMode === 'world' ? 'active' : ''}`}
                disabled={isAnalyzingChapter}
                onClick={() => setWorkspaceMode('world')}
              >
                <Network size={13} /> Thế giới
              </button>
            </div>

            <div className="topbar-divider" />

            <button
              type="button"
              className="icon-btn"
              title="Đổi giao diện nền (Nền đen / Giấy vàng / Sáng)"
              onClick={cycleTheme}
            >
              {prefs.theme === 'dark' ? (
                <Moon size={15} />
              ) : prefs.theme === 'light' ? (
                <Sun size={15} />
              ) : (
                <ScrollText size={15} />
              )}
              <span>{themeLabel[prefs.theme]}</span>
            </button>

            <button
              type="button"
              className={`icon-btn ${prefs.paperStyle !== 'auto' ? 'active' : ''}`}
              title="Đổi màu trang giấy viết (Giấy theo nền / Giấy trắng / Giấy vàng)"
              onClick={cyclePaperStyle}
            >
              <FileText size={14} />
              <span>{paperLabel[prefs.paperStyle]}</span>
            </button>

            <button type="button" className="icon-btn" title="Đổi kiểu chữ" onClick={cycleFont}>
              <span>{fontLabel[prefs.font]}</span>
            </button>

            <div className="topbar-divider" />

            <button
              type="button"
              className="icon-btn"
              title="Giảm cỡ chữ"
              onClick={() => setPrefs((p) => ({ ...p, fontSize: Math.max(14, p.fontSize - 1) }))}
            >
              <Minus size={13} />
            </button>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', minWidth: 26, textAlign: 'center' }}>
              {prefs.fontSize}
            </span>
            <button
              type="button"
              className="icon-btn"
              title="Tăng cỡ chữ"
              onClick={() => setPrefs((p) => ({ ...p, fontSize: Math.min(26, p.fontSize + 1) }))}
            >
              <Plus size={13} />
            </button>

            <button
              type="button"
              className="icon-btn"
              title="Đổi độ rộng trang giấy"
              onClick={cycleWidth}
            >
              <span>
                {prefs.pageWidth === 'narrow' ? 'Hẹp' : prefs.pageWidth === 'medium' ? 'Vừa' : 'Rộng'}
              </span>
            </button>
          </div>

          <div className="topbar-group">
            <span
              className={`save-pill ${
                saveStatus === 'saved' ? 'saved' : saveStatus === 'local' ? 'offline' : ''
              }`}
              title="Trạng thái lưu bản thảo (Ctrl+S để lưu ngay)"
            >
              {saveStatus === 'saved' && (
                <>
                  <Check size={13} /> Đã lưu
                </>
              )}
              {saveStatus === 'saving' && (
                <>
                  <RefreshCw size={12} className="spin" /> Đang lưu...
                </>
              )}
              {saveStatus === 'local' && (
                <>
                  <CloudOff size={13} /> Nháp cục bộ
                </>
              )}
              {saveStatus === 'error' && (
                <>
                  <Cloud size={13} /> Lỗi lưu
                </>
              )}
            </span>

            {activeAiTask && (
              <span
                className="brand-badge"
                style={{
                  color: 'var(--accent)',
                  borderColor: 'var(--border-gold)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 11.5,
                }}
                title="Đang chạy tác vụ AI (chỉ cho phép 1 tác vụ AI tại một thời điểm để tránh quá tải)"
              >
                <RefreshCw size={11} className="spin" /> AI: {activeAiTask}...
              </span>
            )}

            {user ? (
              <button
                type="button"
                className="icon-btn bordered"
                title="Tải dữ liệu mới nhất từ App"
                disabled={syncingFromApp || isAnalyzingChapter}
                onClick={() => void handleRefreshFromApp()}
              >
                <RefreshCw size={13} className={syncingFromApp ? 'spin' : undefined} />
                <span>Đồng bộ App</span>
              </button>
            ) : (
              <button
                type="button"
                className="primary-btn"
                style={{ height: 30, fontSize: 12, padding: '0 10px' }}
                onClick={() => setAuthModalOpen(true)}
              >
                Đăng nhập / Đăng ký
              </button>
            )}

            {activeProject && (
              <button
                type="button"
                className="icon-btn bordered"
                title="Xuất bản thảo (PDF, Word, Markdown, HTML, TXT)"
                onClick={() => setExportModalOpen(true)}
              >
                <Download size={14} />
              </button>
            )}

            {activeChapter && (
              <button
                type="button"
                className="icon-btn bordered"
                title="Lưu ngay (Ctrl+S)"
                onClick={() => void handleManualSave()}
              >
                <Save size={14} />
              </button>
            )}

            <button
              type="button"
              className={`icon-btn ${focusMode ? 'active' : ''}`}
              title="Chế độ tập trung (Ctrl+Shift+F)"
              onClick={() => setFocusMode((v) => !v)}
            >
              {focusMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              <span>{focusMode ? 'Thoát Focus' : 'Focus'}</span>
            </button>

            {!focusMode && (
              <button
                type="button"
                className={`icon-btn ${showRight ? 'active' : ''}`}
                title="Ẩn/hiện Trợ lý AI & Thế giới"
                onClick={toggleRightSidebar}
              >
                <PanelRight size={16} />
              </button>
            )}
          </div>
        </header>

        {workspaceMode === 'outline' || workspaceMode === 'draft' ? (
          <>
            <div style={{ display: workspaceMode === 'outline' ? 'contents' : 'none' }}>
              <OutlineView
                user={user}
                project={activeProject}
                chapters={chapters}
                nodes={nodes}
                activeChapterId={activeChapterId}
                outline={projectOutline}
                onUpdateProjectOutline={handleUpdateProjectOutline}
                onUpdateChapterOutline={handleUpdateChapterOutline}
                onRenameChapter={handleRenameChapter}
                onCreateChapter={handleCreateChapter}
                onSyncChapterEvents={handleSyncChapterEvents}
                onReconcileCastSave={handleReconcileCastSave}
                onRefreshGraph={handleRefreshGraphOnly}
                graphRefreshError={Boolean(activeProject && graphRefreshErrorProjectId === activeProject.id)}
                onOpenChapterDraft={(chapterId) => {
                  setActiveChapterId(chapterId);
                  setWorkspaceMode('draft');
                }}
                onOpenChapterManuscript={(chapterId) => {
                  setActiveChapterId(chapterId);
                  setWorkspaceMode('manuscript');
                }}
                onOpenAuth={() => setAuthModalOpen(true)}
                onNotify={notify}
                outlineSaveError={outlineSaveError}
                onRetrySaveOutline={handleRetrySaveOutline}
                locked={isAnalyzingChapter}
                aiBusy={Boolean(activeAiTask)}
                activeAiTask={activeAiTask}
                onAiTaskChange={setActiveAiTask}
              />
            </div>
            <div style={{ display: workspaceMode === 'draft' ? 'contents' : 'none' }}>
              <DraftingView
                user={user}
                project={activeProject}
                chapter={activeChapter}
                chapters={chapters}
                nodes={nodes}
                outline={projectOutline}
                prefs={prefs}
                locked={isAnalyzingChapter}
                aiBusy={Boolean(activeAiTask)}
                activeAiTask={activeAiTask}
                onAiTaskChange={setActiveAiTask}
                onPublishToManuscript={handlePublishDraftToManuscript}
                onOpenOutline={() => setWorkspaceMode('outline')}
                onOpenAuth={() => setAuthModalOpen(true)}
                onNotify={notify}
              />
            </div>
          </>
        ) : workspaceMode === 'world' ? (
          <WorldManagerView
            user={user}
            project={activeProject}
            chapters={chapters}
            nodes={nodes}
            links={links}
            onRefreshGraph={async () => {
              await handleRefreshGraphOnly();
            }}
            onOpenAuth={() => setAuthModalOpen(true)}
            onNotify={notify}
          />
        ) : (
        <div ref={manuscriptScrollRef} className="editor-scroll-area">
          {activeChapter ? (
            <article
              className={`paper-sheet width-${prefs.pageWidth}${
                prefs.paperStyle !== 'auto' ? ` paper-${prefs.paperStyle}` : ''
              }`}
            >
              <div className="chapter-eyebrow">
                <span>
                  {activeProject?.title} · Chương {activeChapter.chapterNumber}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ height: 24, fontSize: 11.5 }}
                  onClick={() => setShowDescBox((v) => !v)}
                >
                  {showDescBox ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  <span>Ghi chú / Tóm tắt</span>
                </button>
              </div>

              {isAnalyzingChapter && (
                <div
                  style={{
                    marginBottom: 12,
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: 'var(--accent-soft)',
                    border: '1px solid var(--border-gold)',
                    color: 'var(--accent)',
                    fontSize: 12.5,
                    fontWeight: 500,
                  }}
                >
                  Đang phân tích chương — tạm khóa chỉnh sửa và chuyển chương cho đến khi hoàn tất.
                </div>
              )}

              <input
                className={`chapter-title-input font-${prefs.font}`}
                value={activeChapter.title}
                readOnly={isAnalyzingChapter}
                onChange={(e) => updateActiveChapter({ title: e.target.value })}
                placeholder="Nhập tiêu đề chương..."
              />

              {showDescBox && (
                <div className="chapter-desc-box">
                  <textarea
                    className="chapter-desc-input"
                    rows={2}
                    readOnly={isAnalyzingChapter}
                    value={activeChapter.desc || ''}
                    onChange={(e) => updateActiveChapter({ desc: e.target.value })}
                    placeholder="Ghi chú nhanh dàn ý, mục tiêu hoặc tóm tắt chương này..."
                  />
                </div>
              )}

              <div className="manuscript-wrap">
                <ManuscriptEditor
                  key={activeChapter.id}
                  ref={manuscriptEditorRef}
                  content={activeChapter.content || ''}
                  fontClass={`font-${prefs.font}`}
                  fontSize={prefs.fontSize}
                  lineHeight={prefs.lineHeight}
                  readOnly={isAnalyzingChapter}
                  tabIndent={prefs.tabIndent}
                  scrollContainerRef={manuscriptScrollRef}
                  mentionActive={Boolean(mentionState)}
                  hasMentionCandidates={mentionMatches.length > 0}
                  onChangeContent={(nextHtml) => updateActiveChapter({ content: nextHtml })}
                  onMentionStateChange={(nextMention) => {
                    if (nodes.length === 0) {
                      setMentionState(null);
                      return;
                    }
                    setMentionState(nextMention);
                  }}
                  onMentionKeyDown={handleMentionKeyDown}
                />
              </div>
            </article>
          ) : (
            <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-muted)' }}>
              <p>Chưa có chương nào được chọn.</p>
              <button
                type="button"
                className="primary-btn"
                onClick={() => void handleCreateChapter()}
              >
                Tạo chương đầu tiên
              </button>
            </div>
          )}
        </div>
        )}

        <footer className="editor-statusbar">
          <div className="statusbar-stats">
            <span>
              <strong>{words.toLocaleString('vi-VN')}</strong> từ
            </span>
            <span>{chars.toLocaleString('vi-VN')} ký tự</span>
            <span>{paragraphs} đoạn</span>
            <span>~{readMins} phút đọc</span>
          </div>
          <div>
            <span>Bôi đen để định dạng · @tên ping thực thể · Ctrl+S lưu · Ctrl+Shift+F tập trung</span>
          </div>
        </footer>
      </main>

      <RightAssistantPanel
        user={user}
        activeProject={activeProject}
        activeChapter={activeChapter}
        chapters={chapters}
        outline={projectOutline}
        nodes={nodes}
        links={links}
        hidden={focusMode || !showRight}
        onInsertText={handleInsertText}
        onLocateQuote={handleLocateQuote}
        onReplaceQuote={handleReplaceQuote}
        onRefreshGraph={async () => {
          await handleRefreshGraphOnly();
        }}
        onAddOutlineReferences={handleAddOutlineReferences}
        onSaveLocalNodes={(newNodes) => {
          setNodes((prev) => {
            const seen = new Set(
              prev.map((n) => `${n.type.toLowerCase()}::${n.name.trim().toLowerCase()}`)
            );
            const merged = [...prev];
            for (const n of newNodes) {
              const key = `${n.type.toLowerCase()}::${n.name.trim().toLowerCase()}`;
              if (!seen.has(key)) {
                seen.add(key);
                merged.push(n);
              }
            }
            return merged;
          });
        }}
        onAnalyzingChange={setIsAnalyzingChapter}
        aiBusy={Boolean(activeAiTask)}
        activeAiTask={activeAiTask}
        onAiTaskChange={setActiveAiTask}
        onOpenAuth={() => setAuthModalOpen(true)}
        onNotify={notify}
        onClose={() => setShowRight(false)}
      />

      {mentionState && (
        <div
          className="mention-popover"
          style={{ top: mentionState.top, left: mentionState.left }}
          role="listbox"
          aria-label="Gợi ý thực thể để chèn"
        >
          <div className="mention-header">
            <span>
              Ping thực thể{mentionState.query ? `: @${mentionState.query}` : ''}
            </span>
            <span>↑↓ · Enter</span>
          </div>
          {mentionMatches.length === 0 ? (
            <div style={{ padding: '8px 10px', fontSize: 12.5, color: 'var(--text-muted)' }}>
              Không có thực thể bắt đầu bằng “{mentionState.query}”
            </div>
          ) : (
            mentionMatches.map((node, idx) => (
              <button
                key={node.id}
                type="button"
                role="option"
                aria-selected={idx === mentionIndex}
                className={`mention-item ${idx === mentionIndex ? 'active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setMentionIndex(idx)}
                onClick={() => selectMentionNode(node)}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="mention-item-name">{node.name}</div>
                  {node.role && <div className="mention-item-role">{node.role}</div>}
                </div>
                <span
                  className="node-pill"
                  style={{ color: MENTION_TYPE_COLORS[node.type] }}
                >
                  {MENTION_TYPE_LABELS[node.type]}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />

      <ProfileModal
        open={profileModalOpen}
        user={user}
        onClose={() => setProfileModalOpen(false)}
        onUserUpdated={handleUserUpdated}
        onLogout={handleLogout}
        onNotify={notify}
      />

      <ExportModal
        open={exportModalOpen}
        project={activeProject}
        chapters={chapters}
        activeChapter={activeChapter}
        onNotify={notify}
        onClose={() => setExportModalOpen(false)}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
