import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import Placeholder from '@tiptap/extension-placeholder';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  Quote,
  RemoveFormatting,
  Strikethrough,
  Underline as UnderlineIcon,
} from 'lucide-react';
import { findTextRange, isHtmlContent, plainTextToHtml } from '../utils/richText';

export interface EditorMentionTrigger {
  from: number;
  to: number;
  query: string;
  top: number;
  left: number;
}

export interface ManuscriptEditorHandle {
  focus: () => void;
  locateQuote: (quote: string) => boolean;
  replaceQuote: (quote: string, replacement: string) => boolean;
  insertText: (text: string, options?: { selectInserted?: boolean }) => boolean;
  selectMentionRange: (from: number, to: number, insertedName: string) => void;
}

interface ManuscriptEditorProps {
  chapterId: string;
  content: string;
  fontClass: string;
  fontSize: number;
  lineHeight: number;
  readOnly?: boolean;
  tabIndent?: boolean;
  placeholder?: string;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  mentionActive: boolean;
  hasMentionCandidates: boolean;
  onChangeContent: (nextHtml: string) => void;
  onMentionStateChange: (state: EditorMentionTrigger | null) => void;
  onMentionKeyDown: (key: 'ArrowDown' | 'ArrowUp' | 'Enter' | 'Tab' | 'Escape') => boolean;
}

interface FloatingTooltipPos {
  top: number;
  left: number;
  placedBelow: boolean;
}

function toEditorHtml(raw: string): string {
  if (!raw || !raw.trim()) return '';
  return isHtmlContent(raw) ? raw : plainTextToHtml(raw);
}

function findTextInProseMirrorDoc(
  doc: ProseMirrorNode,
  query: string
): { from: number; to: number } | null {
  if (!query) return null;
  const chars: string[] = [];
  const charFrom: number[] = [];
  const charTo: number[] = [];
  let hasSeenTextblock = false;
  let lastBlockEndPos = 1;

  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (hasSeenTextblock) {
        const sepFrom = Math.max(1, lastBlockEndPos);
        const sepTo = Math.min(doc.content.size, pos + 1);
        chars.push('\n', '\n');
        charFrom.push(sepFrom, sepFrom);
        charTo.push(sepTo, sepTo);
      }
      hasSeenTextblock = true;
      lastBlockEndPos = pos + node.nodeSize - 1;
      return true;
    }
    if (node.isText && node.text) {
      for (let i = 0; i < node.text.length; i += 1) {
        chars.push(node.text[i]);
        charFrom.push(pos + i);
        charTo.push(pos + i + 1);
      }
      return false;
    }
    if (node.type.name === 'hardBreak') {
      chars.push('\n');
      charFrom.push(pos);
      charTo.push(pos + node.nodeSize);
      return false;
    }
    return true;
  });

  const flatText = chars.join('');
  const range = findTextRange(flatText, query);
  if (!range || range.end <= range.start) return null;

  const from = charFrom[range.start];
  const to = charTo[range.end - 1];
  if (typeof from !== 'number' || typeof to !== 'number') return null;
  return {
    from: Math.max(0, Math.min(from, doc.content.size)),
    to: Math.max(from, Math.min(to, doc.content.size)),
  };
}

export const ManuscriptEditor = forwardRef<ManuscriptEditorHandle, ManuscriptEditorProps>(
  (
    {
      chapterId,
      content,
      fontClass,
      fontSize,
      lineHeight,
      readOnly = false,
      tabIndent = true,
      placeholder,
      scrollContainerRef,
      mentionActive,
      hasMentionCandidates,
      onChangeContent,
      onMentionStateChange,
      onMentionKeyDown,
    },
    ref
  ) => {
    const [tooltipPos, setTooltipPos] = useState<FloatingTooltipPos | null>(null);
    const [, setSelectionTick] = useState(0);

    const lastEmittedHtmlRef = useRef<string>(content || '');
    const lastChapterIdRef = useRef<string>(chapterId);
    const readOnlyRef = useRef(readOnly);
    readOnlyRef.current = readOnly;
    const tabIndentRef = useRef(tabIndent);
    tabIndentRef.current = tabIndent;
    const mentionActiveRef = useRef(mentionActive);
    mentionActiveRef.current = mentionActive;
    const hasMentionCandidatesRef = useRef(hasMentionCandidates);
    hasMentionCandidatesRef.current = hasMentionCandidates;
    const onChangeContentRef = useRef(onChangeContent);
    onChangeContentRef.current = onChangeContent;
    const onMentionStateChangeRef = useRef(onMentionStateChange);
    onMentionStateChangeRef.current = onMentionStateChange;
    const onMentionKeyDownRef = useRef(onMentionKeyDown);
    onMentionKeyDownRef.current = onMentionKeyDown;

    const updateMentionTrigger = useCallback(
      (ed: NonNullable<ReturnType<typeof useEditor>>) => {
        if (readOnlyRef.current) {
          onMentionStateChangeRef.current(null);
          return;
        }
        const { selection } = ed.state;
        if (!selection.empty) {
          onMentionStateChangeRef.current(null);
          return;
        }
        const { $from } = selection;
        if (!$from.parent.isTextblock) {
          onMentionStateChangeRef.current(null);
          return;
        }
        const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\n', '\uFFFC');
        const atIdx = textBefore.lastIndexOf('@');
        if (atIdx < 0) {
          onMentionStateChangeRef.current(null);
          return;
        }
        if (atIdx > 0 && !/[\s([{“"'\-–—]/.test(textBefore[atIdx - 1])) {
          onMentionStateChangeRef.current(null);
          return;
        }
        const query = textBefore.slice(atIdx + 1);
        if (query.includes('\n') || query.includes('@') || query.length > 40) {
          onMentionStateChangeRef.current(null);
          return;
        }
        const blockStart = $from.start();
        const absFrom = blockStart + atIdx;
        const absTo = $from.pos;
        const coords = ed.view.coordsAtPos(absTo);
        onMentionStateChangeRef.current({
          from: absFrom,
          to: absTo,
          query,
          top: Math.min(window.innerHeight - 230, coords.bottom + 6),
          left: Math.min(window.innerWidth - 290, Math.max(12, coords.left)),
        });
      },
      []
    );

    const updateTooltipPosition = useCallback(
      (ed: NonNullable<ReturnType<typeof useEditor>> | null) => {
        if (!ed || readOnlyRef.current || !ed.isFocused) {
          setTooltipPos(null);
          return;
        }
        const { from, to, empty } = ed.state.selection;
        if (empty || from >= to) {
          setTooltipPos(null);
          return;
        }
        const selectedText = ed.state.doc.textBetween(from, to, ' ').trim();
        if (!selectedText) {
          setTooltipPos(null);
          return;
        }

        let rect: { top: number; bottom: number; left: number; right: number } | null = null;
        const domSel = window.getSelection();
        if (domSel && domSel.rangeCount > 0) {
          const domRect = domSel.getRangeAt(0).getBoundingClientRect();
          if (domRect.width > 0 || domRect.height > 0) {
            rect = domRect;
          }
        }
        if (!rect) {
          const startCoords = ed.view.coordsAtPos(from);
          const endCoords = ed.view.coordsAtPos(to);
          rect = {
            top: Math.min(startCoords.top, endCoords.top),
            bottom: Math.max(startCoords.bottom, endCoords.bottom),
            left: Math.min(startCoords.left, endCoords.left),
            right: Math.max(startCoords.right, endCoords.right),
          };
        }

        const centerX = (rect.left + rect.right) / 2;
        const halfEstWidth = Math.min(240, window.innerWidth * 0.46);
        const clampedLeft = Math.max(
          halfEstWidth + 8,
          Math.min(window.innerWidth - halfEstWidth - 8, centerX)
        );
        const placedBelow = rect.top < 74;
        const top = placedBelow ? rect.bottom + 10 : rect.top - 10;

        setTooltipPos({
          top,
          left: clampedLeft,
          placedBelow,
        });
      },
      []
    );

    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          heading: { levels: [2, 3] },
        }),
        TextAlign.configure({
          types: ['heading', 'paragraph'],
        }),
        Highlight,
        Placeholder.configure({
          placeholder:
            placeholder ||
            'Bắt đầu viết câu chuyện của bạn tại đây... (Bôi đen để định dạng, @ để ping thực thể, Ctrl+S lưu)',
        }),
      ],
      content: toEditorHtml(content),
      editable: !readOnly,
      editorProps: {
        attributes: {
          spellcheck: 'true',
        },
        handleKeyDown: (_view, event) => {
          if (mentionActiveRef.current) {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              return onMentionKeyDownRef.current('Escape');
            }
            if (
              hasMentionCandidatesRef.current &&
              (event.key === 'ArrowDown' ||
                event.key === 'ArrowUp' ||
                event.key === 'Enter' ||
                event.key === 'Tab')
            ) {
              event.preventDefault();
              return onMentionKeyDownRef.current(event.key);
            }
          }
          if ((event.ctrlKey || event.metaKey) && event.key === ']' && tabIndentRef.current) {
            if (readOnlyRef.current) return false;
            event.preventDefault();
            editor?.chain().focus().insertContent('    ').run();
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed }) => {
        const html = ed.isEmpty ? '' : ed.getHTML();
        lastEmittedHtmlRef.current = html;
        onChangeContentRef.current(html);
        updateMentionTrigger(ed);
        updateTooltipPosition(ed);
      },
      onSelectionUpdate: ({ editor: ed }) => {
        setSelectionTick((t) => t + 1);
        updateMentionTrigger(ed);
        updateTooltipPosition(ed);
      },
      onFocus: ({ editor: ed }) => {
        updateTooltipPosition(ed);
        updateMentionTrigger(ed);
      },
      onBlur: () => {
        setTooltipPos(null);
        window.setTimeout(() => onMentionStateChangeRef.current(null), 140);
      },
    });

    // Keep editable state synced with readOnly prop (e.g. during chapter analysis lock)
    useEffect(() => {
      if (!editor) return;
      editor.setEditable(!readOnly);
      if (readOnly) {
        setTooltipPos(null);
      }
    }, [editor, readOnly]);

    // Sync external content updates (switching chapters, remote sync, draft publish, AI rewrite)
    useEffect(() => {
      if (!editor) return;
      const chapterChanged = chapterId !== lastChapterIdRef.current;
      const externalChanged = content !== lastEmittedHtmlRef.current;
      if (!chapterChanged && !externalChanged) return;

      lastChapterIdRef.current = chapterId;
      lastEmittedHtmlRef.current = content || '';
      const nextHtml = toEditorHtml(content);
      editor.commands.setContent(nextHtml, { emitUpdate: false });
      setTooltipPos(null);
    }, [editor, chapterId, content]);

    // Reposition tooltip smoothly on scroll or resize
    useEffect(() => {
      if (!editor) return;
      const scrollEl = scrollContainerRef.current;
      const handleRelayout = () => updateTooltipPosition(editor);
      scrollEl?.addEventListener('scroll', handleRelayout, { passive: true });
      window.addEventListener('resize', handleRelayout, { passive: true });
      return () => {
        scrollEl?.removeEventListener('scroll', handleRelayout);
        window.removeEventListener('resize', handleRelayout);
      };
    }, [editor, scrollContainerRef, updateTooltipPosition]);

    const scrollPosIntoView = useCallback(
      (pos: number) => {
        if (!editor) return;
        window.requestAnimationFrame(() => {
          const scrollEl = scrollContainerRef.current;
          if (!scrollEl) return;
          try {
            const safePos = Math.max(0, Math.min(pos, editor.state.doc.content.size));
            const coords = editor.view.coordsAtPos(safePos);
            const containerRect = scrollEl.getBoundingClientRect();
            const targetTop = Math.max(
              0,
              scrollEl.scrollTop + (coords.top - containerRect.top) - scrollEl.clientHeight * 0.32
            );
            scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
          } catch {
            // ignore out-of-range coordinate lookups
          }
        });
      },
      [editor, scrollContainerRef]
    );

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          editor?.commands.focus();
        },
        locateQuote: (quote: string) => {
          if (!editor) return false;
          const match = findTextInProseMirrorDoc(editor.state.doc, quote);
          if (!match) return false;
          editor.chain().focus().setTextSelection(match).run();
          scrollPosIntoView(match.from);
          return true;
        },
        replaceQuote: (quote: string, replacement: string) => {
          if (!editor || readOnlyRef.current) return false;
          const match = findTextInProseMirrorDoc(editor.state.doc, quote);
          if (!match) return false;
          const hasNewline = /\r?\n/.test(replacement);
          const payload = hasNewline ? plainTextToHtml(replacement) : replacement;
          editor.chain().focus().insertContentAt(match, payload).run();
          const reMatched = findTextInProseMirrorDoc(editor.state.doc, replacement);
          if (reMatched) {
            editor.chain().focus().setTextSelection(reMatched).run();
            scrollPosIntoView(reMatched.from);
          } else {
            const fallbackTo = editor.state.selection.to;
            const fallbackFrom = Math.min(match.from, fallbackTo);
            editor.chain().focus().setTextSelection({ from: fallbackFrom, to: fallbackTo }).run();
            scrollPosIntoView(fallbackFrom);
          }
          return true;
        },
        insertText: (text: string, options?: { selectInserted?: boolean }) => {
          if (!editor || readOnlyRef.current) return false;
          if (options?.selectInserted) {
            const cleaned = text.replace(/^\s*\n+|\n+\s*$/g, '');
            const hasNewline = /\r?\n/.test(cleaned);
            const payload = hasNewline ? plainTextToHtml(cleaned) : cleaned;
            const targetPos = editor.isFocused
              ? editor.state.selection.from
              : editor.state.doc.content.size;
            editor.chain().focus().insertContentAt(targetPos, payload).run();
            const reMatched = findTextInProseMirrorDoc(editor.state.doc, cleaned);
            if (reMatched) {
              editor.chain().focus().setTextSelection(reMatched).run();
              scrollPosIntoView(reMatched.from);
            } else {
              const endPos = editor.state.selection.to;
              scrollPosIntoView(endPos);
            }
            return true;
          }
          editor.chain().focus().insertContent(text).run();
          return true;
        },
        selectMentionRange: (from: number, to: number, insertedName: string) => {
          if (!editor || readOnlyRef.current) return;
          const docSize = editor.state.doc.content.size;
          const safeFrom = Math.max(0, Math.min(from, docSize));
          const safeTo = Math.max(safeFrom, Math.min(to, docSize));
          const after = editor.state.doc.textBetween(safeTo, Math.min(safeTo + 2, docSize));
          const needsTrailingSpace = after.length === 0 || !/^[\s.,!?;:)\]”"']/.test(after);
          const inserted = needsTrailingSpace ? `${insertedName} ` : insertedName;
          editor.chain().focus().insertContentAt({ from: safeFrom, to: safeTo }, inserted).run();
          onMentionStateChangeRef.current(null);
        },
      }),
      [editor, scrollPosIntoView]
    );

    return (
      <div className="tiptap-editor-wrap" style={{ opacity: readOnly ? 0.72 : 1 }}>
        {tooltipPos && editor && !readOnly && (
          <div
            className={`tiptap-bubble-tooltip${tooltipPos.placedBelow ? ' placed-below' : ''}`}
            style={{
              top: tooltipPos.top,
              left: tooltipPos.left,
              transform: tooltipPos.placedBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
            }}
            onMouseDown={(e) => e.preventDefault()}
            role="toolbar"
            aria-label="Thanh định dạng văn bản"
          >
            <button
              type="button"
              className={`bubble-btn${editor.isActive('bold') ? ' active' : ''}`}
              title="In đậm (Ctrl+B)"
              onClick={() => editor.chain().focus().toggleBold().run()}
            >
              <Bold size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive('italic') ? ' active' : ''}`}
              title="In nghiêng (Ctrl+I)"
              onClick={() => editor.chain().focus().toggleItalic().run()}
            >
              <Italic size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive('underline') ? ' active' : ''}`}
              title="Gạch chân (Ctrl+U)"
              onClick={() => editor.chain().focus().toggleUnderline().run()}
            >
              <UnderlineIcon size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive('strike') ? ' active' : ''}`}
              title="Gạch ngang"
              onClick={() => editor.chain().focus().toggleStrike().run()}
            >
              <Strikethrough size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive('highlight') ? ' active' : ''}`}
              title="Đánh dấu nổi bật"
              onClick={() => editor.chain().focus().toggleHighlight().run()}
            >
              <Highlighter size={14} />
            </button>

            <span className="bubble-sep" />

            <button
              type="button"
              className={`bubble-btn${editor.isActive('heading', { level: 2 }) ? ' active' : ''}`}
              title="Tiêu đề lớn (H2)"
              onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            >
              <Heading2 size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive('heading', { level: 3 }) ? ' active' : ''}`}
              title="Tiêu đề nhỏ (H3)"
              onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            >
              <Heading3 size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive('blockquote') ? ' active' : ''}`}
              title="Trích dẫn"
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
            >
              <Quote size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive('bulletList') ? ' active' : ''}`}
              title="Danh sách dấu chấm"
              onClick={() => editor.chain().focus().toggleBulletList().run()}
            >
              <List size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive('orderedList') ? ' active' : ''}`}
              title="Danh sách đánh số"
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
            >
              <ListOrdered size={14} />
            </button>

            <span className="bubble-sep" />

            <button
              type="button"
              className={`bubble-btn${editor.isActive({ textAlign: 'left' }) ? ' active' : ''}`}
              title="Căn trái"
              onClick={() => editor.chain().focus().setTextAlign('left').run()}
            >
              <AlignLeft size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive({ textAlign: 'center' }) ? ' active' : ''}`}
              title="Căn giữa"
              onClick={() => editor.chain().focus().setTextAlign('center').run()}
            >
              <AlignCenter size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive({ textAlign: 'right' }) ? ' active' : ''}`}
              title="Căn phải"
              onClick={() => editor.chain().focus().setTextAlign('right').run()}
            >
              <AlignRight size={14} />
            </button>
            <button
              type="button"
              className={`bubble-btn${editor.isActive({ textAlign: 'justify' }) ? ' active' : ''}`}
              title="Căn đều hai bên"
              onClick={() => editor.chain().focus().setTextAlign('justify').run()}
            >
              <AlignJustify size={14} />
            </button>

            <span className="bubble-sep" />

            <button
              type="button"
              className="bubble-btn"
              title="Xóa định dạng"
              onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
            >
              <RemoveFormatting size={14} />
            </button>
          </div>
        )}

        <EditorContent
          editor={editor}
          className={`tiptap-editor ${fontClass}`}
          style={{
            fontSize: `${fontSize}px`,
            lineHeight,
          }}
        />
      </div>
    );
  }
);

ManuscriptEditor.displayName = 'ManuscriptEditor';
