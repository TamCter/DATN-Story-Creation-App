const HTML_TAG_RE =
  /<(?:p|h[1-6]|blockquote|ul|ol|li|strong|em|u|s|mark|hr|br|div)\b[^>]*>/i;

const ALLOWED_EXPORT_TAGS = new Set([
  'P',
  'BR',
  'STRONG',
  'B',
  'EM',
  'I',
  'U',
  'S',
  'DEL',
  'MARK',
  'H1',
  'H2',
  'H3',
  'H4',
  'BLOCKQUOTE',
  'UL',
  'OL',
  'LI',
  'HR',
  'CODE',
  'PRE',
  'SPAN',
]);

const ALLOWED_TEXT_ALIGNS = new Set(['left', 'center', 'right', 'justify']);

export function isHtmlContent(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  return HTML_TAG_RE.test(trimmed);
}

export function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function plainTextToHtml(text: string): string {
  const normalized = String(text || '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return '';
  const paragraphs = normalized.split(/\n{2,}/);
  return paragraphs
    .map((para) => {
      const inner = escapeHtml(para).replace(/\n/g, '<br>');
      return `<p>${inner}</p>`;
    })
    .join('');
}

function parseHtmlBody(html: string): HTMLElement | null {
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.body || null;
}

function fallbackStripTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|h[1-6]|blockquote|li|div)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToPlainText(content: string): string {
  const raw = String(content || '');
  if (!raw) return '';
  if (!isHtmlContent(raw)) return raw;

  const body = parseHtmlBody(raw);
  if (!body) return fallbackStripTags(raw);

  const blocks: string[] = [];

  const collectInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent || '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') return '\n';
    if (tag === 'HR') return '---';
    let out = '';
    el.childNodes.forEach((child) => {
      out += collectInline(child);
    });
    return out;
  };

  const walkBlocks = (parent: Node) => {
    let inlineBuffer = '';
    const flushInline = () => {
      const cleaned = inlineBuffer.replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trimEnd();
      if (cleaned.trim()) {
        blocks.push(cleaned);
      }
      inlineBuffer = '';
    };

    parent.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        inlineBuffer += child.textContent || '';
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const el = child as HTMLElement;
      const tag = el.tagName.toUpperCase();

      if (tag === 'UL' || tag === 'OL') {
        flushInline();
        el.childNodes.forEach((li) => {
          if (li.nodeType === Node.ELEMENT_NODE && (li as HTMLElement).tagName.toUpperCase() === 'LI') {
            const text = collectInline(li).replace(/\u00a0/g, ' ').trim();
            if (text) blocks.push(text);
          }
        });
        return;
      }

      if (tag === 'BLOCKQUOTE') {
        flushInline();
        const innerBlocks = htmlToPlainText(el.innerHTML);
        if (innerBlocks.trim()) {
          blocks.push(innerBlocks.trim());
        }
        return;
      }

      if (
        tag === 'P' ||
        tag === 'DIV' ||
        tag === 'PRE' ||
        tag === 'LI' ||
        /^H[1-6]$/.test(tag)
      ) {
        flushInline();
        const text = collectInline(el).replace(/\u00a0/g, ' ').trimEnd();
        if (text.trim()) {
          blocks.push(text);
        }
        return;
      }

      if (tag === 'HR') {
        flushInline();
        blocks.push('---');
        return;
      }

      inlineBuffer += collectInline(el);
    });

    flushInline();
  };

  walkBlocks(body);
  return blocks.join('\n\n');
}

export function htmlToMarkdown(content: string): string {
  const raw = String(content || '');
  if (!raw) return '';
  if (!isHtmlContent(raw)) return raw;

  const body = parseHtmlBody(raw);
  if (!body) return fallbackStripTags(raw);

  const renderInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u00a0/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') return '  \n';
    if (tag === 'HR') return '\n\n---\n\n';

    let inner = '';
    el.childNodes.forEach((child) => {
      inner += renderInline(child);
    });

    if (!inner && tag !== 'CODE') return '';
    switch (tag) {
      case 'STRONG':
      case 'B':
        return inner.trim() ? `**${inner}**` : inner;
      case 'EM':
      case 'I':
        return inner.trim() ? `*${inner}*` : inner;
      case 'U':
        return inner.trim() ? `<u>${inner}</u>` : inner;
      case 'S':
      case 'DEL':
      case 'STRIKE':
        return inner.trim() ? `~~${inner}~~` : inner;
      case 'MARK':
        return inner.trim() ? `==${inner}==` : inner;
      case 'CODE':
        return `\`${inner.replace(/`/g, '\\`')}\``;
      default:
        return inner;
    }
  };

  const renderList = (listEl: HTMLElement, ordered: boolean): string => {
    const items: string[] = [];
    let index = 1;
    listEl.childNodes.forEach((child) => {
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const el = child as HTMLElement;
      if (el.tagName.toUpperCase() !== 'LI') return;
      let text = '';
      el.childNodes.forEach((grandChild) => {
        text += renderInline(grandChild);
      });
      const cleaned = text.trim();
      if (cleaned) {
        const prefix = ordered ? `${index}. ` : '- ';
        items.push(`${prefix}${cleaned}`);
        index += 1;
      }
    });
    return items.join('\n');
  };

  const blocks: string[] = [];
  let inlineBuffer = '';
  const flushInline = () => {
    const cleaned = inlineBuffer.trim();
    if (cleaned) blocks.push(cleaned);
    inlineBuffer = '';
  };

  body.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      inlineBuffer += (child.textContent || '').replace(/\u00a0/g, ' ');
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const el = child as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (/^H([1-6])$/.test(tag)) {
      flushInline();
      const level = Number(tag.slice(1));
      const text = renderInline(el).trim();
      if (text) blocks.push(`${'#'.repeat(level)} ${text}`);
      return;
    }

    if (tag === 'P' || tag === 'DIV') {
      flushInline();
      const text = renderInline(el).trim();
      if (text) blocks.push(text);
      return;
    }

    if (tag === 'PRE') {
      flushInline();
      const code = (el.textContent || '').replace(/\u00a0/g, ' ').trimEnd();
      if (code) blocks.push(`\`\`\`\n${code}\n\`\`\``);
      return;
    }

    if (tag === 'BLOCKQUOTE') {
      flushInline();
      const innerMd = htmlToMarkdown(el.innerHTML).trim();
      if (innerMd) {
        blocks.push(
          innerMd
            .split('\n')
            .map((line) => (line.trim() ? `> ${line}` : '>'))
            .join('\n')
        );
      }
      return;
    }

    if (tag === 'UL') {
      flushInline();
      const md = renderList(el, false);
      if (md) blocks.push(md);
      return;
    }

    if (tag === 'OL') {
      flushInline();
      const md = renderList(el, true);
      if (md) blocks.push(md);
      return;
    }

    if (tag === 'HR') {
      flushInline();
      blocks.push('---');
      return;
    }

    inlineBuffer += renderInline(el);
  });

  flushInline();
  return blocks.join('\n\n');
}

export function sanitizeExportHtml(content: string): string {
  const rawHtml = isHtmlContent(content) ? content : plainTextToHtml(content);
  if (!rawHtml.trim()) return '';
  const body = parseHtmlBody(rawHtml);
  if (!body) return plainTextToHtml(fallbackStripTags(rawHtml));

  const serializeNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtml(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED') {
      return '';
    }

    let inner = '';
    el.childNodes.forEach((child) => {
      inner += serializeNode(child);
    });

    if (tag === 'BR') return '<br>';
    if (tag === 'HR') return '<hr>';

    if (!ALLOWED_EXPORT_TAGS.has(tag)) {
      return inner;
    }

    const lowerTag = tag.toLowerCase();
    let styleAttr = '';
    const rawAlign = (el.style?.textAlign || '').trim().toLowerCase();
    if (rawAlign && ALLOWED_TEXT_ALIGNS.has(rawAlign) && (lowerTag === 'p' || /^h[1-4]$/.test(lowerTag))) {
      styleAttr = ` style="text-align:${rawAlign}"`;
    }

    return `<${lowerTag}${styleAttr}>${inner}</${lowerTag}>`;
  };

  let out = '';
  body.childNodes.forEach((child) => {
    out += serializeNode(child);
  });
  return out;
}

export function findTextRange(
  content: string,
  query: string
): { start: number; end: number } | null {
  if (!content || !query) return null;
  const directIdx = content.indexOf(query);
  if (directIdx >= 0) return { start: directIdx, end: directIdx + query.length };
  const trimmed = query.trim();
  if (!trimmed) return null;
  const trimmedIdx = content.indexOf(trimmed);
  if (trimmedIdx >= 0) return { start: trimmedIdx, end: trimmedIdx + trimmed.length };
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  try {
    const match = new RegExp(escaped).exec(content);
    if (match && typeof match.index === 'number') {
      return { start: match.index, end: match.index + match[0].length };
    }
  } catch {
    // ignore invalid regex edge cases
  }
  return null;
}
