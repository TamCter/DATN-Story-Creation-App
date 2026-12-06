import type {
  AuthUser,
  ChapterAnalysisResult,
  OutlineScene,
  ProjectOutline,
  StoryChapter,
  StoryLink,
  StoryNode,
  StoryProject,
} from '../types/story';

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ||
  'http://localhost:5000/api';

export class ApiError extends Error {
  status?: number;
  isNetworkError?: boolean;

  constructor(message: string, status?: number, isNetworkError = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

class WebApiClient {
  private token: string | null = null;

  setToken(token: string | null) {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {},
    timeoutMs = 20000
  ): Promise<T> {
    const url = `${API_BASE_URL}${endpoint}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...((options.headers as Record<string, string>) || {}),
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal,
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new ApiError(
          data?.message || `Yêu cầu thất bại (HTTP ${response.status})`,
          response.status
        );
      }

      return data as T;
    } catch (err: unknown) {
      if (err instanceof ApiError) throw err;
      if (timedOut || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new ApiError(
          `Máy chủ phản hồi quá lâu (${Math.round(timeoutMs / 1000)}s). Vui lòng thử lại.`,
          undefined,
          true
        );
      }
      throw new ApiError(
        `Không thể kết nối tới Backend (${API_BASE_URL}). Bản thảo vẫn đang được lưu cục bộ.`,
        undefined,
        true
      );
    } finally {
      window.clearTimeout(timer);
    }
  }

  // Auth
  async login(email: string, password: string) {
    return this.request<{
      success: boolean;
      message?: string;
      data?: { user: AuthUser; token: string };
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  }

  async register(penName: string, email: string, password: string) {
    return this.request<{
      success: boolean;
      message?: string;
      data?: { user: AuthUser; token: string };
    }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ penName, email, password }),
    });
  }

  async getMe() {
    return this.request<{
      success: boolean;
      data?: { user: AuthUser };
    }>('/auth/me', { method: 'GET' });
  }

  async updateProfile(payload: { penName: string; bio?: string; favoriteGenre?: string }) {
    return this.request<{
      success: boolean;
      message?: string;
      data?: { user: AuthUser; token: string };
    }>('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async changePassword(payload: { currentPassword: string; newPassword: string }) {
    return this.request<{
      success: boolean;
      message?: string;
    }>('/auth/password', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  private normalizeProject(p: StoryProject & { desc?: string }): StoryProject {
    return {
      ...p,
      summary: typeof p.summary === 'string' ? p.summary : typeof p.desc === 'string' ? p.desc : '',
    };
  }

  // Projects
  async getProjects() {
    const res = await this.request<{ success: boolean; data: Array<StoryProject & { desc?: string }> }>('/projects', {
      method: 'GET',
    });
    return {
      ...res,
      data: Array.isArray(res.data) ? res.data.map((p) => this.normalizeProject(p)) : [],
    };
  }

  async createProject(payload: { title: string; genre?: string; summary?: string }) {
    const body: Record<string, unknown> = {
      title: payload.title,
      ...(payload.genre !== undefined ? { genre: payload.genre } : {}),
      ...(payload.summary !== undefined ? { desc: payload.summary, summary: payload.summary } : {}),
    };
    const res = await this.request<{ success: boolean; data: StoryProject & { desc?: string } }>('/projects', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return {
      ...res,
      data: res.data ? this.normalizeProject(res.data) : res.data,
    };
  }

  async updateProject(
    projectId: string,
    payload: { title?: string; genre?: string; summary?: string }
  ) {
    const body: Record<string, unknown> = {
      ...(payload.title !== undefined ? { title: payload.title } : {}),
      ...(payload.genre !== undefined ? { genre: payload.genre } : {}),
      ...(payload.summary !== undefined ? { desc: payload.summary, summary: payload.summary } : {}),
    };
    const res = await this.request<{ success: boolean; data: StoryProject & { desc?: string } }>(
      `/projects/${encodeURIComponent(projectId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    );
    return {
      ...res,
      data: res.data ? this.normalizeProject(res.data) : res.data,
    };
  }

  async deleteProject(projectId: string) {
    return this.request<{ success: boolean; message?: string }>(
      `/projects/${encodeURIComponent(projectId)}`,
      { method: 'DELETE' }
    );
  }

  async getProjectGraph(projectId: string) {
    return this.request<{
      success: boolean;
      data: { nodes: StoryNode[]; links: StoryLink[]; chapters?: StoryChapter[] };
    }>(`/projects/${encodeURIComponent(projectId)}/graph`, { method: 'GET' });
  }

  private pendingOutlineSaves = new Map<string, Promise<unknown>>();

  async getProjectOutline(projectId: string) {
    return this.request<{
      success: boolean;
      data: Partial<ProjectOutline> | null;
      updatedAt?: number | null;
    }>(`/projects/${encodeURIComponent(projectId)}/outline`, { method: 'GET' });
  }

  async saveProjectOutline(projectId: string, outline: ProjectOutline) {
    const prev = this.pendingOutlineSaves.get(projectId) ?? Promise.resolve();
    const run = prev
      .catch(() => undefined)
      .then(() =>
        this.request<{
          success: boolean;
          data?: { updatedAt: number; ackedRev?: number | null };
          message?: string;
        }>(
          `/projects/${encodeURIComponent(projectId)}/outline`,
          {
            method: 'PUT',
            body: JSON.stringify({ outline }),
          }
        )
      );
    this.pendingOutlineSaves.set(projectId, run);
    try {
      return await run;
    } finally {
      if (this.pendingOutlineSaves.get(projectId) === run) {
        this.pendingOutlineSaves.delete(projectId);
      }
    }
  }

  // Nodes
  async createNode(projectId: string, payload: Record<string, unknown>) {
    return this.request<{ success: boolean; data: StoryNode; message?: string }>(
      `/projects/${encodeURIComponent(projectId)}/nodes`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  private pendingNodeUpdates = new Map<string, Promise<unknown>>();

  async updateNode(nodeId: string, payload: Record<string, unknown>) {
    const prev = this.pendingNodeUpdates.get(nodeId) ?? Promise.resolve();
    const run = prev
      .catch(() => undefined)
      .then(() =>
        this.request<{ success: boolean; data: StoryNode; message?: string }>(
          `/nodes/${encodeURIComponent(nodeId)}`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          }
        )
      );
    this.pendingNodeUpdates.set(nodeId, run);
    try {
      return await run;
    } finally {
      if (this.pendingNodeUpdates.get(nodeId) === run) {
        this.pendingNodeUpdates.delete(nodeId);
      }
    }
  }

  async deleteNode(nodeId: string) {
    return this.request<{ success: boolean; message?: string }>(
      `/nodes/${encodeURIComponent(nodeId)}`,
      { method: 'DELETE' }
    );
  }

  // Links
  async createLink(payload: {
    id?: string;
    source: string;
    target: string;
    label: string;
    type?: 'solid' | 'dashed';
    tone?: string;
    category?: string;
  }) {
    return this.request<{ success: boolean; data: StoryLink; message?: string }>('/links', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteLink(linkId: string) {
    return this.request<{ success: boolean; message?: string }>(
      `/links/${encodeURIComponent(linkId)}`,
      { method: 'DELETE' }
    );
  }

  // Chapters
  async getChapters(projectId: string) {
    return this.request<{ success: boolean; data: StoryChapter[] }>(
      `/projects/${encodeURIComponent(projectId)}/chapters`,
      { method: 'GET' }
    );
  }

  async createChapter(
    projectId: string,
    payload: {
      chapterNumber: number;
      title: string;
      desc?: string;
      content?: string;
    }
  ) {
    return this.request<{ success: boolean; data: StoryChapter }>(
      `/projects/${encodeURIComponent(projectId)}/chapters`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  async updateChapter(
    chapterId: string,
    payload: Partial<Pick<StoryChapter, 'chapterNumber' | 'title' | 'desc' | 'content' | 'lastAnalysis'>>
  ) {
    return this.request<{ success: boolean; data: StoryChapter }>(
      `/chapters/${encodeURIComponent(chapterId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  }

  async deleteChapter(chapterId: string) {
    return this.request<{ success: boolean; message?: string }>(
      `/chapters/${encodeURIComponent(chapterId)}`,
      { method: 'DELETE' }
    );
  }

  // AI Tools
  async analyzeChapterText(payload: {
    projectTitle: string;
    chapterId?: string;
    chapterNumber?: number;
    chapterTitle?: string;
    chapterText: string;
    chapterScenes?: OutlineScene[];
    nodes?: StoryNode[];
    links?: StoryLink[];
    chapters?: StoryChapter[];
    forceRefresh?: boolean;
  }) {
    return this.request<{
      success: boolean;
      cached?: boolean;
      data: ChapterAnalysisResult;
      message?: string;
    }>(
      '/ai/analyze-chapter',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      620000
    );
  }

  async chatWithAI(payload: {
    mode?:
      | 'web_writing'
      | 'web_outline_story'
      | 'web_outline_cast'
      | 'web_outline_chapter'
      | 'web_draft_write'
      | 'web_draft_rewrite'
      | 'web_project_qa';
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    projectContext?: {
      projectId?: string;
      projectTitle?: string;
      chapterId?: string;
      chapterNumber?: number;
      chapterTitle?: string;
      chapterDesc?: string;
      projectSummary?: string;
      currentChapterText?: string;
      outlineNotes?: string;
      storyCore?: {
        premise?: string;
        worldSetting?: string;
        writingStyle?: string;
        storyLogic?: string;
      };
      chapters?: Array<{
        chapterNumber: number;
        title: string;
        desc?: string;
        content?: string;
      }>;
      nodes?: StoryNode[];
      links?: StoryLink[];
    };
  }) {
    const isLongOutlineOrDraft =
      payload.mode === 'web_outline_story' ||
      payload.mode === 'web_outline_cast' ||
      payload.mode === 'web_outline_chapter' ||
      payload.mode === 'web_draft_write' ||
      payload.mode === 'web_draft_rewrite';
    return this.request<{
      success: boolean;
      data: {
        message: string;
        suggestedPrompt?: string | null;
      };
      message?: string;
    }>(
      '/ai/chat',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      isLongOutlineOrDraft ? 180000 : 120000
    );
  }
}

export const webApi = new WebApiClient();
