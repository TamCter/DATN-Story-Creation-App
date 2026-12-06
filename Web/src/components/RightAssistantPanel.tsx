import React, { useEffect, useRef, useState } from 'react';
import { Bot, Copy, MessageSquare, Send, X } from 'lucide-react';
import { webApi } from '../services/api';
import { htmlToPlainText } from '../utils/richText';
import type {
  AIChatMessage,
  AuthUser,
  ProjectOutline,
  StoryChapter,
  StoryLink,
  StoryNode,
  StoryProject,
} from '../types/story';

interface RightAssistantPanelProps {
  user: AuthUser | null;
  activeProject: StoryProject | null;
  activeChapter: StoryChapter | null;
  chapters: StoryChapter[];
  outline: ProjectOutline;
  nodes: StoryNode[];
  links: StoryLink[];
  hidden?: boolean;
  aiBusy?: boolean;
  activeAiTask?: string | null;
  onAiTaskChange?: (task: string | null) => void;
  onOpenAuth: () => void;
  onNotify: (msg: string) => void;
  onClose?: () => void;
}

export const RightAssistantPanel: React.FC<RightAssistantPanelProps> = ({
  user,
  activeProject,
  activeChapter,
  chapters,
  outline,
  nodes,
  links,
  hidden = false,
  aiBusy = false,
  activeAiTask = null,
  onAiTaskChange,
  onOpenAuth,
  onNotify,
  onClose,
}) => {
  const projectKey = activeProject?.id || '__none__';
  const [chatByProject, setChatByProject] = useState<Record<string, AIChatMessage[]>>({});
  const [chatInput, setChatInput] = useState('');
  const [chatLoadingByProject, setChatLoadingByProject] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const chatMessages = chatByProject[projectKey] || [];
  const chatLoading = Boolean(chatLoadingByProject[projectKey]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages, chatLoading]);

  const handleSendChat = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }

    const text = chatInput.trim();
    if (!text || chatLoading || !activeProject) return;
    if (aiBusy) {
      onNotify(`Đang có tác vụ AI khác chạy (${activeAiTask || 'AI'}). Vui lòng chờ hoàn tất.`);
      return;
    }

    const userMessage: AIChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: Date.now(),
    };
    const priorMessages = chatMessages;
    setChatByProject((previous) => ({
      ...previous,
      [projectKey]: [...(previous[projectKey] || []), userMessage],
    }));
    setChatInput('');
    setChatLoadingByProject((previous) => ({ ...previous, [projectKey]: true }));
    onAiTaskChange?.('Chat hỏi đáp dự án');

    try {
      const currentOutline = activeChapter ? outline.chapters[activeChapter.id] : undefined;
      const localProjectContext = activeProject.isLocalOnly
        ? {
            projectTitle: activeProject.title,
            projectSummary: activeProject.summary || activeProject.desc || '',
            chapterTitle: activeChapter?.title,
            chapterNumber: activeChapter?.chapterNumber,
            chapterDesc: activeChapter?.desc,
            storyCore: {
              premise: outline.premise,
              worldSetting: outline.worldSetting,
              writingStyle: outline.writingStyle,
              storyLogic: outline.storyLogic,
            },
            outlineNotes: currentOutline
              ? JSON.stringify({
                  chapterSummary: currentOutline.chapterSummary,
                  chapterAxis: currentOutline.chapterAxis,
                  scenes: currentOutline.scenes,
                  logicNotes: currentOutline.logicNotes,
                }).slice(0, 12000)
              : '',
            chapters: chapters.slice(0, 30).map((chapter) => ({
              chapterNumber: chapter.chapterNumber,
              title: chapter.title,
              desc: chapter.desc || '',
              content: htmlToPlainText(chapter.content || '').slice(0, 1800),
            })),
            nodes: nodes.slice(0, 120),
            links: links.slice(0, 160),
          }
        : {};
      const res = await webApi.chatWithAI({
        mode: 'web_project_qa',
        messages: [
          ...priorMessages.slice(-8).map(({ role, content }) => ({ role, content })),
          { role: 'user', content: text },
        ],
        projectContext: {
          projectId: activeProject.isLocalOnly ? undefined : activeProject.id,
          chapterId: activeChapter?.id,
          currentChapterText: activeChapter
            ? htmlToPlainText(activeChapter.content || '').slice(-10000)
            : '',
          ...localProjectContext,
        },
      });

      const assistantMessage: AIChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.data?.message || 'AI chưa trả về nội dung.',
        createdAt: Date.now(),
      };
      setChatByProject((previous) => ({
        ...previous,
        [projectKey]: [...(previous[projectKey] || []), assistantMessage],
      }));
    } catch (error: unknown) {
      const errorMessage: AIChatMessage = {
        id: `e-${Date.now()}`,
        role: 'assistant',
        content: `Không thể kết nối AI: ${error instanceof Error ? error.message : 'Lỗi không xác định.'}`,
        createdAt: Date.now(),
      };
      setChatByProject((previous) => ({
        ...previous,
        [projectKey]: [...(previous[projectKey] || []), errorMessage],
      }));
    } finally {
      setChatLoadingByProject((previous) => ({ ...previous, [projectKey]: false }));
      onAiTaskChange?.(null);
    }
  };

  const copyMessage = async (content: string) => {
    if (!navigator.clipboard?.writeText) {
      onNotify('Trình duyệt không hỗ trợ sao chép tự động.');
      return;
    }
    try {
      await navigator.clipboard.writeText(content);
      onNotify('Đã sao chép vào khay nhớ tạm.');
    } catch {
      onNotify('Không thể sao chép vào khay nhớ tạm.');
    }
  };

  return (
    <aside className="sidebar-right" style={hidden ? { display: 'none' } : undefined}>
      <div className="tab-bar">
        <div className="tab-btn active" style={{ cursor: 'default' }}>
          <Bot size={14} /> Hỏi đáp dự án
        </div>
        {onClose && (
          <button
            type="button"
            className="icon-btn drawer-close-btn"
            onClick={onClose}
            aria-label="Đóng thanh trợ lý"
            title="Đóng"
          >
            <X size={15} />
          </button>
        )}
      </div>

      <div className="panel-body" style={{ overflow: 'hidden' }}>
        {!user ? (
          <div className="card" style={{ textAlign: 'center', padding: 20 }}>
            <MessageSquare size={24} color="var(--text-muted)" />
            <strong style={{ display: 'block', fontSize: 13.5, marginTop: 10 }}>
              Đăng nhập để hỏi về dự án
            </strong>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Chatbot chỉ trả lời dựa trên thông tin hiện có trong dự án và không chỉnh sửa dữ liệu.
            </p>
            <button type="button" className="primary-btn" onClick={onOpenAuth}>
              Đăng nhập
            </button>
          </div>
        ) : !activeProject ? (
          <div className="card" style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
            Hãy mở một dự án để bắt đầu hỏi đáp.
          </div>
        ) : (
          <>
            <div className="chat-messages">
              {chatMessages.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '28px 12px', color: 'var(--text-muted)', fontSize: 13 }}>
                  Hỏi về nhân vật, địa điểm, sự kiện, các chương hoặc thông tin khác đang có trong dự án.
                </div>
              ) : (
                chatMessages.map((message) => (
                  <div key={message.id} className={`chat-bubble ${message.role}`}>
                    <div>{message.content}</div>
                    {message.role === 'assistant' && (
                      <div className="chat-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ height: 26, fontSize: 11.5 }}
                          onClick={() => void copyMessage(message.content)}
                        >
                          <Copy size={12} /> Sao chép
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
              {chatLoading && (
                <div className="chat-bubble assistant" style={{ color: 'var(--text-muted)' }}>
                  Đang tìm thông tin trong dự án...
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            <form className="chat-input-bar" onSubmit={(event) => void handleSendChat(event)}>
              <input
                className="text-input"
                placeholder="Hỏi về nội dung dự án..."
                value={chatInput}
                onChange={(event) => setChatInput(event.target.value)}
                disabled={chatLoading}
              />
              <button
                className="primary-btn"
                type="submit"
                disabled={chatLoading || aiBusy || !chatInput.trim()}
                aria-label="Gửi câu hỏi"
              >
                <Send size={14} />
              </button>
            </form>
          </>
        )}
      </div>
    </aside>
  );
};
