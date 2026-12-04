import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileText,
  Printer,
  X,
} from 'lucide-react';
import type { StoryChapter, StoryProject } from '../types/story';
import {
  buildCopyableHtml,
  buildCopyableMarkdown,
  exportFullProject,
  exportSingleChapter,
  type ExportFormat,
} from '../utils/text';

interface ExportModalProps {
  open: boolean;
  project: StoryProject | null;
  chapters: StoryChapter[];
  activeChapter: StoryChapter | null;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

const FORMAT_OPTIONS: Array<{
  format: ExportFormat;
  title: string;
  ext: string;
  hint: string;
  icon: React.ReactNode;
}> = [
  {
    format: 'pdf',
    title: 'In / Lưu PDF',
    ext: '.pdf',
    hint: 'Khổ A4 chuẩn sách để lưu PDF hoặc in ấn',
    icon: <Printer size={16} />,
  },
  {
    format: 'doc',
    title: 'Tài liệu Word',
    ext: '.doc',
    hint: 'Mở bằng Microsoft Word, Google Docs, LibreOffice',
    icon: <FileText size={16} />,
  },
  {
    format: 'md',
    title: 'Markdown',
    ext: '.md',
    hint: 'Obsidian, Notion, Substack, GitHub',
    icon: <Code2 size={16} />,
  },
  {
    format: 'html',
    title: 'Trang HTML',
    ext: '.html',
    hint: 'WordPress, Blogger, Ghost, đăng trực tiếp lên Web',
    icon: <FileCode2 size={16} />,
  },
  {
    format: 'txt',
    title: 'Văn bản thuần',
    ext: '.txt',
    hint: 'Wattpad, diễn đàn truyện chữ, sao lưu nhẹ',
    icon: <Download size={16} />,
  },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  project,
  chapters,
  activeChapter,
  onNotify,
  onClose,
}) => {
  const hasActiveChapter = Boolean(activeChapter);
  const [scope, setScope] = useState<'chapter' | 'project'>(
    hasActiveChapter ? 'chapter' : 'project'
  );

  useEffect(() => {
    if (open) {
      setScope(hasActiveChapter ? 'chapter' : 'project');
    }
  }, [open, hasActiveChapter]);

  if (!open || !project) return null;

  const effectiveScope = scope === 'chapter' && activeChapter ? 'chapter' : 'project';

  const handleDownload = (format: ExportFormat) => {
    if (effectiveScope === 'chapter' && activeChapter) {
      exportSingleChapter(project.title, activeChapter, format);
      onNotify(
        format === 'pdf'
          ? 'Đang mở hộp thoại In / Lưu PDF cho chương hiện tại...'
          : `Đã xuất chương hiện tại (${format.toUpperCase()}).`
      );
    } else {
      exportFullProject(project, chapters, format);
      onNotify(
        format === 'pdf'
          ? 'Đang mở hộp thoại In / Lưu PDF cho toàn bộ truyện...'
          : `Đã xuất toàn bộ truyện (${format.toUpperCase()}).`
      );
    }
    onClose();
  };

  const handleCopy = async (kind: 'html' | 'md') => {
    const content =
      kind === 'html'
        ? buildCopyableHtml(effectiveScope, project, chapters, activeChapter)
        : buildCopyableMarkdown(effectiveScope, project, chapters, activeChapter);
    try {
      await navigator.clipboard.writeText(content);
      onNotify(
        kind === 'html'
          ? 'Đã sao chép mã HTML (sẵn sàng dán vào WordPress / Blog).'
          : 'Đã sao chép nội dung Markdown vào khay nhớ tạm.'
      );
    } catch {
      onNotify('Trình duyệt không cho phép truy cập clipboard.');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 540 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Download size={18} color="var(--accent)" />
            <h3 style={{ margin: 0, fontSize: 16 }}>Xuất &amp; Chia sẻ bản thảo</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            <X size={16} />
          </button>
        </div>

        <div className="export-scope-row">
          <button
            type="button"
            className={`export-scope-btn ${effectiveScope === 'chapter' ? 'active' : ''}`}
            disabled={!activeChapter}
            onClick={() => setScope('chapter')}
          >
            <BookOpen size={14} />
            <span>
              Chương hiện tại
              {activeChapter ? ` (Ch.${activeChapter.chapterNumber})` : ''}
            </span>
          </button>
          <button
            type="button"
            className={`export-scope-btn ${effectiveScope === 'project' ? 'active' : ''}`}
            onClick={() => setScope('project')}
          >
            <Download size={14} />
            <span>Toàn bộ truyện ({chapters.length} chương)</span>
          </button>
        </div>

        <div className="export-format-grid">
          {FORMAT_OPTIONS.map((opt) => (
            <button
              key={opt.format}
              type="button"
              className="export-format-btn"
              onClick={() => handleDownload(opt.format)}
            >
              <div className="export-format-icon">{opt.icon}</div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <strong style={{ fontSize: 13.5 }}>{opt.title}</strong>
                  <span className="export-ext-badge">{opt.ext}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  {opt.hint}
                </div>
              </div>
            </button>
          ))}
        </div>

        <div className="export-copy-bar">
          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
            Dán nhanh lên nền tảng khác:
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="icon-btn bordered"
              onClick={() => void handleCopy('html')}
            >
              <Copy size={13} /> Sao chép HTML (WordPress / Blog)
            </button>
            <button
              type="button"
              className="icon-btn bordered"
              onClick={() => void handleCopy('md')}
            >
              <Copy size={13} /> Sao chép Markdown
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
