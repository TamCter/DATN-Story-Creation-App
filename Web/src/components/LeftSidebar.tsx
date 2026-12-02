import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Download,
  Feather,
  LogIn,
  LogOut,
  Plus,
  Settings,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type { AuthUser, DailyGoalState, StoryChapter, StoryProject } from '../types/story';
import { getTodayKey } from '../services/storage';
import { countWords, exportFullProject, exportSingleChapter } from '../utils/text';

interface LeftSidebarProps {
  user: AuthUser | null;
  projects: StoryProject[];
  activeProject: StoryProject | null;
  chapters: StoryChapter[];
  activeChapterId: string | null;
  dailyGoal: DailyGoalState;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (title: string) => Promise<void>;
  onUpdateProject: (
    projectId: string,
    patch: { title: string; genre?: string; summary?: string }
  ) => Promise<boolean>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onSelectChapter: (chapterId: string) => void;
  onCreateChapter: () => Promise<void>;
  onDeleteChapter: (chapterId: string) => Promise<void>;
  onUpdateGoalTarget: (targetWords: number) => void;
  onOpenAuth: () => void;
  onOpenProfile: () => void;
  onLogout: () => void;
  onClose?: () => void;
  locked?: boolean;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  user,
  projects,
  activeProject,
  chapters,
  activeChapterId,
  dailyGoal,
  onSelectProject,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onSelectChapter,
  onCreateChapter,
  onDeleteChapter,
  onUpdateGoalTarget,
  onOpenAuth,
  onOpenProfile,
  onLogout,
  onClose,
  locked = false,
}) => {
  const [creatingProject, setCreatingProject] = useState(false);
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [editingProject, setEditingProject] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [editProjectTitle, setEditProjectTitle] = useState('');
  const [editProjectGenre, setEditProjectGenre] = useState('');
  const [editProjectSummary, setEditProjectSummary] = useState('');

  // Close & reset settings form whenever active project changes
  useEffect(() => {
    setEditingProject(false);
    setEditingProjectId(null);
  }, [activeProject?.id]);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState(String(dailyGoal.targetWords));
  const [showExportMenu, setShowExportMenu] = useState(false);

  const todayWords = dailyGoal.history[getTodayKey()] || 0;
  const goalPct = Math.min(100, Math.round((todayWords / Math.max(1, dailyGoal.targetWords)) * 100));
  const activeChapter = chapters.find((c) => c.id === activeChapterId) || null;
  const totalProjectWords = chapters.reduce((acc, ch) => acc + countWords(ch.content || ''), 0);

  const handleAddProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectTitle.trim();
    if (!trimmed || isCreatingProject) return;
    setIsCreatingProject(true);
    try {
      await onCreateProject(trimmed);
      setNewProjectTitle('');
      setCreatingProject(false);
    } finally {
      setIsCreatingProject(false);
    }
  };

  const openEditProject = () => {
    if (!activeProject) return;
    if (editingProject && editingProjectId === activeProject.id) {
      setEditingProject(false);
      setEditingProjectId(null);
      return;
    }
    setEditingProjectId(activeProject.id);
    setEditProjectTitle(activeProject.title || '');
    setEditProjectGenre(activeProject.genre || '');
    setEditProjectSummary(activeProject.summary || '');
    setCreatingProject(false);
    setEditingProject(true);
  };

  const handleSaveProjectEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = editingProjectId || activeProject?.id;
    if (!targetId || !editProjectTitle.trim() || isSavingProject) return;
    setIsSavingProject(true);
    try {
      const ok = await onUpdateProject(targetId, {
        title: editProjectTitle.trim(),
        genre: editProjectGenre.trim() || 'Tự do',
        summary: editProjectSummary.trim(),
      });
      if (ok) {
        setEditingProject(false);
        setEditingProjectId(null);
      }
    } finally {
      setIsSavingProject(false);
    }
  };

  const handleDeleteCurrentProject = async () => {
    if (!activeProject || isSavingProject) return;
    if (
      !window.confirm(
        `Xóa toàn bộ dự án "${activeProject.title}" (bao gồm chương, nhân vật và liên kết)? Hành động này không thể hoàn tác.`
      )
    ) {
      return;
    }
    setIsSavingProject(true);
    try {
      await onDeleteProject(activeProject.id);
      setEditingProject(false);
    } finally {
      setIsSavingProject(false);
    }
  };

  const handleSaveGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(50, Math.min(50000, Number(goalInput) || 1000));
    onUpdateGoalTarget(parsed);
    setEditingGoal(false);
  };

  return (
    <aside className="sidebar-left">
      <div className="sidebar-section">
        <div className="brand-row">
          <div className="brand-title">
            <Feather size={17} color="var(--accent)" />
            <span style={{ fontFamily: "'Playfair Display', 'Lora', serif", fontSize: 16 }}>
              Tơ Lòng
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="brand-badge">{user ? 'Đã đồng bộ App' : 'Ngoại tuyến'}</span>
            {onClose && (
              <button
                type="button"
                className="icon-btn drawer-close-btn"
                onClick={onClose}
                aria-label="Đóng danh sách chương"
                title="Đóng"
              >
                <X size={15} />
              </button>
            )}
          </div>
        </div>

        <div className="project-select-row">
          <select
            className="select-input"
            value={activeProject?.id || ''}
            disabled={locked}
            onChange={(e) => onSelectProject(e.target.value)}
            aria-label="Chọn dự án truyện"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn bordered"
            title="Cài đặt / Sửa / Xóa dự án"
            disabled={locked || !activeProject}
            onClick={openEditProject}
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            className="icon-btn bordered"
            title="Tạo dự án mới"
            disabled={locked}
            onClick={() => {
              setEditingProject(false);
              setCreatingProject((v) => !v);
            }}
          >
            <Plus size={15} />
          </button>
        </div>

        {creatingProject && (
          <form onSubmit={handleAddProject} style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <input
              className="text-input"
              style={{ height: 32, fontSize: 12.5 }}
              placeholder="Tên truyện mới..."
              value={newProjectTitle}
              onChange={(e) => setNewProjectTitle(e.target.value)}
              autoFocus
            />
            <button
              className="primary-btn"
              type="submit"
              disabled={isCreatingProject || !newProjectTitle.trim()}
              style={{ height: 32, padding: '0 10px' }}
            >
              {isCreatingProject ? '...' : 'Tạo'}
            </button>
          </form>
        )}

        {editingProject && activeProject && (
          <form
            onSubmit={handleSaveProjectEdit}
            className="card"
            style={{ marginTop: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--accent)' }}>
              Cài đặt dự án
            </div>
            <input
              className="text-input"
              style={{ height: 30, fontSize: 12.5 }}
              placeholder="Tên truyện..."
              value={editProjectTitle}
              onChange={(e) => setEditProjectTitle(e.target.value)}
            />
            <input
              className="text-input"
              style={{ height: 30, fontSize: 12 }}
              placeholder="Thể loại (VD: Tiên hiệp, Trinh thám...)"
              value={editProjectGenre}
              onChange={(e) => setEditProjectGenre(e.target.value)}
            />
            <textarea
              className="text-input"
              rows={2}
              style={{ height: 'auto', padding: '6px 8px', fontSize: 12, resize: 'vertical' }}
              placeholder="Tóm tắt ngắn về truyện..."
              value={editProjectSummary}
              onChange={(e) => setEditProjectSummary(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, marginTop: 2 }}>
              <button
                type="button"
                className="icon-btn bordered"
                style={{ height: 28, fontSize: 11.5, color: 'var(--danger)' }}
                disabled={isSavingProject}
                onClick={() => void handleDeleteCurrentProject()}
              >
                <Trash2 size={12} /> Xóa dự án
              </button>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ height: 28, fontSize: 11.5 }}
                  onClick={() => setEditingProject(false)}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="primary-btn"
                  style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                  disabled={isSavingProject || !editProjectTitle.trim()}
                >
                  {isSavingProject ? '...' : 'Lưu'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Daily Writing Goal */}
      <div className="sidebar-section">
        <div className="goal-card">
          <div className="goal-header">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
              <Target size={13} color="var(--accent)" />
              Mục tiêu hôm nay
            </span>
            <button
              className="icon-btn"
              style={{ height: 22, padding: '0 6px', fontSize: 11.5 }}
              onClick={() => {
                setGoalInput(String(dailyGoal.targetWords));
                setEditingGoal((v) => !v);
              }}
            >
              {editingGoal ? 'Đóng' : 'Đặt mục tiêu'}
            </button>
          </div>

          {editingGoal ? (
            <form onSubmit={handleSaveGoal} style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              <input
                className="text-input"
                type="number"
                min={50}
                max={50000}
                step={50}
                style={{ height: 30, fontSize: 12 }}
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
              />
              <button className="primary-btn" type="submit" style={{ height: 30, fontSize: 12 }}>
                Lưu
              </button>
            </form>
          ) : (
            <>
              <div className="goal-bar-track">
                <div
                  className={`goal-bar-fill ${goalPct >= 100 ? 'done' : ''}`}
                  style={{ width: `${goalPct}%` }}
                />
              </div>
              <div className="goal-meta">
                <span>
                  <strong>{todayWords.toLocaleString('vi-VN')}</strong> /{' '}
                  {dailyGoal.targetWords.toLocaleString('vi-VN')} từ
                </span>
                <span>{goalPct >= 100 ? 'Hoàn thành!' : `${goalPct}%`}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Chapters List */}
      <div className="chapter-list-header">
        <span>
          Chương ({chapters.length}) · {totalProjectWords.toLocaleString('vi-VN')} từ
        </span>
        <button
          type="button"
          className="icon-btn"
          style={{ height: 24, padding: '0 6px', fontSize: 12 }}
          disabled={locked}
          onClick={onCreateChapter}
          title="Thêm chương mới"
        >
          <Plus size={13} /> Mới
        </button>
      </div>

      <div className="chapter-list">
        {chapters.map((ch) => {
          const words = countWords(ch.content || '');
          const isActive = ch.id === activeChapterId;
          return (
            <div key={ch.id} className={`chapter-item ${isActive ? 'active' : ''}`}>
              <button
                type="button"
                className="chapter-select-btn"
                disabled={locked && !isActive}
                style={locked && !isActive ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  if (!locked) onSelectChapter(ch.id);
                }}
              >
                <div className="chapter-item-title">{ch.title || `Chương ${ch.chapterNumber}`}</div>
                <div className="chapter-item-meta">
                  <span>{words.toLocaleString('vi-VN')} từ</span>
                  {ch.dirty && <span className="dirty-dot" title="Có thay đổi chưa đồng bộ lên máy chủ" />}
                </div>
              </button>
              {chapters.length > 1 && (
                <button
                  type="button"
                  className="chapter-delete-btn"
                  disabled={locked}
                  title="Xóa chương"
                  aria-label={`Xóa ${ch.title || `Chương ${ch.chapterNumber}`}`}
                  onClick={() => {
                    if (locked) return;
                    if (window.confirm(`Xóa "${ch.title || `Chương ${ch.chapterNumber}`}"?`)) {
                      void onDeleteChapter(ch.id);
                    }
                  }}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer: Export & Account */}
      <div className="sidebar-footer">
        <div style={{ position: 'relative' }}>
          <button
            className="icon-btn bordered"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => setShowExportMenu((v) => !v)}
          >
            <Download size={14} />
            <span>Xuất bản thảo (.md / .txt)</span>
          </button>

          {showExportMenu && activeProject && (
            <div
              className="card"
              style={{
                position: 'absolute',
                bottom: 38,
                left: 0,
                right: 0,
                zIndex: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                boxShadow: 'var(--shadow-modal)',
              }}
            >
              {activeChapter && (
                <>
                  <button
                    className="icon-btn"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      exportSingleChapter(activeProject.title, activeChapter, 'md');
                      setShowExportMenu(false);
                    }}
                  >
                    <BookOpen size={13} /> Chương hiện tại (.md)
                  </button>
                  <button
                    className="icon-btn"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      exportSingleChapter(activeProject.title, activeChapter, 'txt');
                      setShowExportMenu(false);
                    }}
                  >
                    <BookOpen size={13} /> Chương hiện tại (.txt)
                  </button>
                </>
              )}
              <button
                className="icon-btn"
                style={{ justifyContent: 'flex-start' }}
                onClick={() => {
                  exportFullProject(activeProject, chapters, 'md');
                  setShowExportMenu(false);
                }}
              >
                <Download size={13} /> Toàn bộ truyện (.md)
              </button>
              <button
                className="icon-btn"
                style={{ justifyContent: 'flex-start' }}
                onClick={() => {
                  exportFullProject(activeProject, chapters, 'txt');
                  setShowExportMenu(false);
                }}
              >
                <Download size={13} /> Toàn bộ truyện (.txt)
              </button>
            </div>
          )}
        </div>

        {user ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <button
              type="button"
              onClick={onOpenProfile}
              title="Quản lý hồ sơ tài khoản"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                minWidth: 0,
                flex: 1,
                background: 'transparent',
                border: '1px solid transparent',
                borderRadius: 8,
                padding: '4px 6px',
                margin: '-4px -6px',
                textAlign: 'left',
                color: 'inherit',
                cursor: 'pointer',
              }}
            >
              <span
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  background: 'var(--accent-soft, rgba(229,169,60,0.16))',
                  border: '1px solid var(--accent)',
                  color: 'var(--accent)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 12.5,
                  fontWeight: 700,
                  flexShrink: 0,
                }}
              >
                {(user.penName || 'T').charAt(0).toUpperCase()}
              </span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <span
                  style={{
                    display: 'block',
                    fontSize: 12.5,
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {user.penName}
                </span>
                <span
                  style={{
                    display: 'block',
                    fontSize: 11,
                    color: 'var(--text-muted)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {user.email}
                </span>
              </span>
            </button>
            <button type="button" className="icon-btn" disabled={locked} title="Đăng xuất" onClick={onLogout}>
              <LogOut size={14} />
            </button>
          </div>
        ) : (
          <button
            className="primary-btn"
            style={{ width: '100%' }}
            onClick={onOpenAuth}
          >
            <LogIn size={14} />
            <span>Đăng nhập / Đăng ký</span>
          </button>
        )}
      </div>
    </aside>
  );
};
