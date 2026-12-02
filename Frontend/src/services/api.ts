import Constants from 'expo-constants';
import { Platform } from 'react-native';

export class ApiError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * Tự động xác định địa chỉ IP máy chủ Backend phù hợp với từng môi trường:
 * - Web: http://localhost:5000/api
 * - Thiết bị thật (Expo Go qua WiFi): http://<IP_MÁY_TÍNH>:5000/api
 * - Android Emulator (chỉ khi __DEV__): http://10.0.2.2:5000/api
 */
export function getApiBaseUrl(): string {
  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL;
  }

  // Trong môi trường Release / Production, yêu cầu cấu hình rõ ràng EXPO_PUBLIC_API_URL
  if (!__DEV__) {
    throw new Error(
      'Biến môi trường EXPO_PUBLIC_API_URL chưa được cấu hình cho bản Release.'
    );
  }

  // Nếu đang mở trên Web trình duyệt trên máy tính
  if (Platform.OS === 'web') {
    return 'http://localhost:5000/api';
  }

  // Lấy IP của máy chủ chạy Expo (máy tính trên mạng WiFi khi phát triển)
  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants as any).manifest2?.extra?.expoClient?.hostUri ||
    (Constants as any).manifest?.debuggerHost;

  if (hostUri) {
    const hostIp = hostUri.split(':')[0];
    if (hostIp && hostIp !== 'localhost' && hostIp !== '127.0.0.1') {
      return `http://${hostIp}:5000/api`;
    }
  }

  // Fallback cho Android Emulator trong môi trường phát triển (__DEV__)
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:5000/api';
  }

  return 'http://localhost:5000/api';
}

export const API_BASE_URL = getApiBaseUrl();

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

export interface AuthResponse {
  success: boolean;
  message?: string;
  data?: {
    user: AuthUser;
    token: string;
  };
}

export interface UserResponse {
  success: boolean;
  message?: string;
  data?: {
    user: AuthUser;
  };
}

class ApiService {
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
    timeoutMs: number = 15000
  ): Promise<T> {
    const url = `${API_BASE_URL}${endpoint}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...((options.headers as Record<string, string>) || {}),
    };

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    // AI có thể cần vài lượt để hoàn thiện đủ node; provider có timeout riêng cho từng lượt.
    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      console.log(`[API] 📡 ${options.method || 'GET'} ${url}`);

      const response = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal,
      });

      const data = await response.json().catch((parseErr: any) => {
        if (timedOut || parseErr?.name === 'AbortError') {
          throw parseErr;
        }
        return null;
      });

      if (!response.ok) {
        const errorMsg =
          data?.message ||
          `Yêu cầu thất bại với mã lỗi HTTP ${response.status}`;
        throw new ApiError(errorMsg, response.status);
      }

      return data as T;
    } catch (error: any) {
      if (timedOut || error?.name === 'AbortError') {
        throw new Error(
          `Yêu cầu tới máy chủ bị quá thời gian chờ (${Math.round(timeoutMs / 1000)}s) hoặc đã bị hủy. Vui lòng thử lại.`
        );
      }

      if (
        error.message?.includes('Network request failed') ||
        error.message?.includes('Failed to fetch')
      ) {
        throw new Error(
          `Không thể kết nối đến máy chủ Backend tại: ${API_BASE_URL}\n👉 Hãy đảm bảo máy tính và điện thoại dùng chung mạng WiFi.`
        );
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // Auth APIs
  async register(payload: {
    penName: string;
    email: string;
    password: string;
  }): Promise<AuthResponse> {
    return this.request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async login(payload: {
    email: string;
    password: string;
  }): Promise<AuthResponse> {
    return this.request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getMe(): Promise<UserResponse> {
    return this.request<UserResponse>('/auth/me', {
      method: 'GET',
    });
  }

  async updateProfile(payload: {
    penName: string;
    bio?: string;
    favoriteGenre?: string;
  }): Promise<AuthResponse> {
    return this.request<AuthResponse>('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async changePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ success: boolean; message?: string }> {
    return this.request<{ success: boolean; message?: string }>('/auth/password', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  // Projects APIs
  async getProjects(): Promise<{ success: boolean; data: any[]; count: number }> {
    return this.request<{ success: boolean; data: any[]; count: number }>('/projects', {
      method: 'GET',
    });
  }

  async createProject(payload: {
    title: string;
    genre?: string;
    number?: string;
    desc?: string;
  }): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request<{ success: boolean; data: any; message?: string }>('/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteProject(id: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/projects/${id}`, {
      method: 'DELETE',
    });
  }

  // Node & Graph APIs
  async getProject(projectId: string): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request<{ success: boolean; data: any; message?: string }>(`/projects/${projectId}`, {
      method: 'GET',
    });
  }

  async getProjectGraph(projectId: string): Promise<{
    success: boolean;
    data: {
      project: any;
      nodes: any[];
      links: any[];
      edges?: any[];
      chapters?: any[];
      stats?: any;
    };
    message?: string;
  }> {
    return this.request<{
      success: boolean;
      data: {
        project: any;
        nodes: any[];
        links: any[];
        edges?: any[];
        chapters?: any[];
        stats?: any;
      };
      message?: string;
    }>(`/projects/${projectId}/graph`, {
      method: 'GET',
    });
  }

  async getProjectNodes(
    projectId: string,
    query?: { type?: string; search?: string }
  ): Promise<{ success: boolean; data: any[]; count: number; message?: string }> {
    const params = new URLSearchParams();
    if (query?.type) params.append('type', query.type);
    if (query?.search) params.append('search', query.search);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    return this.request<{ success: boolean; data: any[]; count: number; message?: string }>(
      `/projects/${projectId}/nodes${queryString}`,
      {
        method: 'GET',
      }
    );
  }

  async createNode(
    projectId: string,
    payload: any
  ): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request<{ success: boolean; data: any; message?: string }>(
      `/projects/${projectId}/nodes`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  async getNode(nodeId: string): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request<{ success: boolean; data: any; message?: string }>(`/nodes/${nodeId}`, {
      method: 'GET',
    });
  }

  async updateNode(
    nodeId: string,
    payload: any
  ): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request<{ success: boolean; data: any; message?: string }>(`/nodes/${nodeId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async deleteNode(nodeId: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/nodes/${nodeId}`, {
      method: 'DELETE',
    });
  }

  // Link APIs
  async createLink(payload: {
    id?: string;
    source: string;
    target: string;
    label?: string;
    type?: string;
    category?: string;
    contextNote?: string;
    tone?: string;
  }): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request<{ success: boolean; data: any; message?: string }>('/links', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteLink(linkId: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/links/${linkId}`, {
      method: 'DELETE',
    });
  }

  // Chapter APIs
  async getChapters(projectId: string): Promise<{ success: boolean; data: any[]; count: number; message?: string }> {
    return this.request<{ success: boolean; data: any[]; count: number; message?: string }>(
      `/projects/${projectId}/chapters`,
      { method: 'GET' }
    );
  }

  async createChapter(
    projectId: string,
    payload: {
      id?: string;
      chapterNumber?: number;
      title: string;
      desc?: string;
      content?: string;
      events?: any[];
    }
  ): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request<{ success: boolean; data: any; message?: string }>(
      `/projects/${projectId}/chapters`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  async updateChapter(
    chapterId: string,
    payload: any
  ): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request<{ success: boolean; data: any; message?: string }>(
      `/chapters/${chapterId}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  }

  async deleteChapter(chapterId: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>(`/chapters/${chapterId}`, {
      method: 'DELETE',
    });
  }

  // AI APIs
  async getAIChatHistory(projectId: string): Promise<{
    success: boolean;
    data: {
      projectId: string;
      userId: string;
      messages: any[];
      updatedAt?: number | null;
      revision?: number;
      deletedAt?: number | null;
      lastWriteId?: string | null;
      lastClearId?: string | null;
    };
    message?: string;
  }> {
    return this.request(
      `/ai/chat-history/${encodeURIComponent(projectId)}`,
      { method: 'GET' }
    );
  }

  async saveAIChatHistory(
    projectId: string,
    messages: any[],
    options?: { expectedRevision?: number; writeId?: string }
  ): Promise<{
    success: boolean;
    data: {
      projectId: string;
      userId: string;
      count: number;
      updatedAt?: number;
      revision?: number;
      replayed?: boolean;
    };
    message?: string;
  }> {
    const body: Record<string, unknown> = { messages };
    if (typeof options?.expectedRevision === 'number') {
      body.expectedRevision = options.expectedRevision;
    }
    if (typeof options?.writeId === 'string' && options.writeId.trim().length > 0) {
      body.writeId = options.writeId.trim();
    }
    return this.request(
      `/ai/chat-history/${encodeURIComponent(projectId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    );
  }

  async clearAIChatHistory(
    projectId: string,
    options?: { clearId?: string; expectedRevision?: number }
  ): Promise<{
    success: boolean;
    data: {
      projectId: string;
      userId: string;
      revision?: number;
      deletedAt?: number;
      replayed?: boolean;
    };
    message?: string;
  }> {
    const params = new URLSearchParams();
    const body: Record<string, unknown> = {};
    if (typeof options?.clearId === 'string' && options.clearId.trim().length > 0) {
      const cleanId = options.clearId.trim();
      body.clearId = cleanId;
      params.set('clearId', cleanId);
    }
    if (typeof options?.expectedRevision === 'number') {
      body.expectedRevision = options.expectedRevision;
      params.set('expectedRevision', String(options.expectedRevision));
    }
    const querySuffix = params.toString() ? `?${params.toString()}` : '';
    return this.request(
      `/ai/chat-history/${encodeURIComponent(projectId)}${querySuffix}`,
      {
        method: 'DELETE',
        ...(Object.keys(body).length > 0 ? { body: JSON.stringify(body) } : {}),
      }
    );
  }

  async chatWithAI(payload: {
    messages: { role: 'user' | 'assistant'; content: string }[];
    projectContext?: { projectId?: string; nodes?: any[]; links?: any[]; projectTitle?: string };
    mode?: 'web_writing';
  }): Promise<{
    success: boolean;
    data: {
      message: string;
      nodeData: any | null;
      nodeDataList?: any[];
      linkDataList?: Array<{
        source: string;
        target: string;
        sourceName?: string;
        targetName?: string;
        label: string;
        category?: string;
        tone?: 'loyalty' | 'hostile' | 'possession' | 'sect' | 'event' | 'location';
        type?: 'solid' | 'dashed';
        contextNote?: string;
      }>;
      suggestedPrompt?: string | null;
    };
    message?: string;
  }> {
    // Giữ body JSON dưới giới hạn 100KB mặc định của Express mà không làm thay đổi lịch sử lưu cục bộ
    const MAX_CHAT_REQUEST_BYTES = 85_000;
    // Khớp giới hạn MAX_CHAT_MESSAGES = 40 của endpoint /ai/chat (riêng lịch sử lưu trữ vẫn giữ 100 tin nhắn)
    const MAX_SERVER_CHAT_WINDOW = 40;
    const byteLength = (str: string): number =>
      typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(str).length
        : encodeURIComponent(str).replace(/%[A-F\d]{2}/g, 'U').length;

    const projectContextCopy = payload.projectContext
      ? {
          ...payload.projectContext,
          nodes: Array.isArray(payload.projectContext.nodes)
            ? [...payload.projectContext.nodes]
            : undefined,
          links: Array.isArray(payload.projectContext.links)
            ? [...payload.projectContext.links]
            : undefined,
        }
      : undefined;

    // 1. Chỉ xét tối đa 40 tin nhắn gần nhất mà /ai/chat sử dụng
    const recentCandidates = payload.messages.slice(-MAX_SERVER_CHAT_WINDOW);
    const newestMessage = recentCandidates.length > 0 ? recentCandidates[recentCandidates.length - 1] : null;

    // 2. Xác định projectContext thực sự sẽ gửi trước khi tính ngân sách cho hội thoại:
    // nếu bản thân context + tin nhắn mới nhất vượt ngân sách, cắt bớt links/nodes rồi rút gọn projectTitle
    if (projectContextCopy) {
      const checkPayload = {
        messages: newestMessage ? [newestMessage] : [],
        ...(payload.mode ? { mode: payload.mode } : {}),
        projectContext: projectContextCopy,
      };
      if (projectContextCopy.links) {
        while (
          projectContextCopy.links.length > 0 &&
          byteLength(JSON.stringify(checkPayload)) > MAX_CHAT_REQUEST_BYTES
        ) {
          projectContextCopy.links.pop();
        }
      }
      if (projectContextCopy.nodes) {
        while (
          projectContextCopy.nodes.length > 0 &&
          byteLength(JSON.stringify(checkPayload)) > MAX_CHAT_REQUEST_BYTES
        ) {
          projectContextCopy.nodes.pop();
        }
      }
      if (
        typeof projectContextCopy.projectTitle === 'string' &&
        projectContextCopy.projectTitle.length > 0 &&
        byteLength(JSON.stringify(checkPayload)) > MAX_CHAT_REQUEST_BYTES
      ) {
        let title = projectContextCopy.projectTitle;
        while (title.length > 0 && byteLength(JSON.stringify(checkPayload)) > MAX_CHAT_REQUEST_BYTES) {
          title = title.slice(0, Math.floor(title.length / 2));
          projectContextCopy.projectTitle = title;
        }
        if (title.length === 0) {
          delete projectContextCopy.projectTitle;
        }
      }
    }

    // 3. Đo overhead của context đã chốt và đo mỗi tin nhắn ứng viên đúng 1 lần để chọn hậu tố hội thoại dài nhất vừa ngân sách
    const baseOverheadBytes = byteLength(
      JSON.stringify({
        messages: [],
        ...(payload.mode ? { mode: payload.mode } : {}),
        ...(projectContextCopy ? { projectContext: projectContextCopy } : {}),
      })
    );

    const selectedReversed: { role: 'user' | 'assistant'; content: string }[] = [];
    let runningBytes = baseOverheadBytes;
    for (let i = recentCandidates.length - 1; i >= 0; i -= 1) {
      const msg = recentCandidates[i];
      const msgBytes = byteLength(JSON.stringify(msg)) + (selectedReversed.length > 0 ? 1 : 0);
      if (selectedReversed.length === 0 || runningBytes + msgBytes <= MAX_CHAT_REQUEST_BYTES) {
        selectedReversed.push(msg);
        runningBytes += msgBytes;
      } else {
        break;
      }
    }
    const boundedMessages = selectedReversed.reverse();

    const boundedPayload: {
      messages: { role: 'user' | 'assistant'; content: string }[];
      mode?: 'web_writing';
      projectContext?: { projectId?: string; nodes?: any[]; links?: any[]; projectTitle?: string };
    } = {
      messages: boundedMessages,
      ...(payload.mode ? { mode: payload.mode } : {}),
      ...(projectContextCopy ? { projectContext: projectContextCopy } : {}),
    };

    const serializedBody = JSON.stringify(boundedPayload);
    if (byteLength(serializedBody) > MAX_CHAT_REQUEST_BYTES) {
      throw new ApiError(
        'Tin nhắn vượt quá giới hạn dung lượng của máy chủ. Vui lòng rút gọn nội dung và thử lại.',
        413
      );
    }

    return this.request<{
      success: boolean;
      data: {
        message: string;
        nodeData: any | null;
        nodeDataList?: any[];
        linkDataList?: Array<{
          source: string;
          target: string;
          sourceName?: string;
          targetName?: string;
          label: string;
          category?: string;
          tone?: 'loyalty' | 'hostile' | 'possession' | 'sect' | 'event' | 'location';
          type?: 'solid' | 'dashed';
          contextNote?: string;
        }>;
        suggestedPrompt?: string | null;
      };
      message?: string;
    }>(
      '/ai/chat',
      {
        method: 'POST',
        body: serializedBody,
      },
      480000 // Cho phép backend hoàn tất tối đa 3 lượt tạo node.
    );
  }

  async generateChapterAndEvents(payload: {
    projectTitle: string;
    userIdea?: string;
    chapters?: any[];
    nodes?: any[];
    writingStyle?: string;
  }): Promise<{
    success: boolean;
    data: {
      chapter: { chapterNumber: number; title: string; desc: string };
      events: Array<{
        name: string;
        desc: string;
        eventType?: string;
        importance?: string;
        arcName?: string;
        sequenceOrder?: string;
        location?: string;
        time?: string;
        timelineType?: string;
        duration?: string;
        cause?: string;
        conflict?: string;
        outcome?: string;
        consequences?: string;
        characterRoles?: string;
        itemsInvolved?: string[];
        factionsInvolved?: string[];
        charactersInvolved?: string[];
        characterStatusChanges?: Array<{
          characterName: string;
          status: 'Đã chết' | 'Hồi sinh';
          statusEvent?: string;
        }>;
        impact?: string;
      }>;
      model?: string;
    };
    message?: string;
  }> {
    return this.request<{
      success: boolean;
      data: {
        chapter: { chapterNumber: number; title: string; desc: string };
        events: Array<{
          name: string;
          desc: string;
          location?: string;
          time?: string;
          charactersInvolved?: string[];
          characterStatusChanges?: Array<{
            characterName: string;
            status: 'Đã chết' | 'Hồi sinh';
            statusEvent?: string;
          }>;
          impact?: string;
        }>;
        model?: string;
      };
      message?: string;
    }>(
      '/ai/generate-chapter-events',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      120000
    );
  }

  async generateChapterStory(payload: {
    projectTitle: string;
    chapter: { chapterNumber?: number; title: string; desc?: string };
    events?: any[];
    relatedNodes?: any[];
    writingStyle?: string;
    customPrompt?: string;
  }): Promise<{
    success: boolean;
    data: {
      title: string;
      chapterNumber?: number;
      storyContent: string;
      wordCount: number;
      model?: string;
    };
    message?: string;
  }> {
    return this.request<{
      success: boolean;
      data: {
        title: string;
        chapterNumber?: number;
        storyContent: string;
        wordCount: number;
        model?: string;
      };
      message?: string;
    }>(
      '/ai/generate-chapter-story',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      180000
    );
  }

  async analyzeChapterText(payload: {
    projectTitle: string;
    chapterNumber?: number;
    chapterTitle?: string;
    chapterText: string;
    nodes?: any[];
    links?: any[];
    chapters?: any[];
  }): Promise<{
    success: boolean;
    data: {
      chapterNumber: number;
      summary: string;
      issues: Array<{
        id: string;
        severity: 'error' | 'warning' | 'info';
        category: string;
        title: string;
        quote: string;
        explanation: string;
        suggestion: string;
        suggestedRewrite?: string;
        relatedEntities: string[];
      }>;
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
        duration?: string;
        cause?: string;
        conflict?: string;
        outcome?: string;
        consequences?: string;
        impact?: string;
        characterRoles?: string;
        itemsInvolved?: string[];
        factionsInvolved?: string[];
        charactersInvolved: string[];
      }>;
      characterStatusChanges: Array<{
        characterName: string;
        status: 'Đã chết' | 'Hồi sinh';
        statusEvent?: string;
        reason?: string;
      }>;
      contextOmissions?: {
        omittedCharacters: number;
        omittedLocations: number;
        omittedItems: number;
        omittedFactions: number;
        omittedEvents: number;
        omittedChapters: number;
        omittedLinks: number;
        totalOmitted: number;
      };
      model?: string;
    };
    message?: string;
  }> {
    // Vượt tổng hạn mức của backend (tối đa 4 model fallback × 150s = 600s) để client nhận đủ kết quả hoặc lỗi từ server
    return this.request(
      '/ai/analyze-chapter',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      620000
    );
  }
}

export const api = new ApiService();
