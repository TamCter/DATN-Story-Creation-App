import type { StoryChapter, StoryProject } from '../types/story';
import { escapeHtml, htmlToMarkdown, htmlToPlainText, sanitizeExportHtml } from './richText';

export type ExportFormat = 'pdf' | 'doc' | 'md' | 'html' | 'txt';

export function countWords(text: string): number {
  const plain = htmlToPlainText(text);
  const trimmed = plain.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function countParagraphs(text: string): number {
  const plain = htmlToPlainText(text);
  const trimmed = plain.trim();
  if (!trimmed) return 0;
  return trimmed
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean).length;
}

export function estimateReadingMinutes(wordCount: number): number {
  if (wordCount <= 0) return 0;
  return Math.max(1, Math.ceil(wordCount / 220));
}

function sanitizeFilename(name: string): string {
  return (
    name
      .trim()
      .replace(/[<>:"/\\|?*]+/g, '')
      .replace(/\s+/g, '-')
      .slice(0, 80) || 'ban-thao'
  );
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function buildChapterHtmlFragment(chapter: StoryChapter, headingLevel: 1 | 2): string {
  const heading = escapeHtml(chapter.title || `Chương ${chapter.chapterNumber}`);
  const summaryHtml = chapter.desc?.trim()
    ? `<blockquote class="chapter-summary">${escapeHtml(chapter.desc.trim())}</blockquote>`
    : '';
  const bodyHtml = sanitizeExportHtml(chapter.content || '');
  return `<section class="chapter-section"><h${headingLevel}>${heading}</h${headingLevel}>${summaryHtml}${bodyHtml || '<p></p>'}</section>`;
}

function buildStandaloneHtmlDocument(
  title: string,
  subtitle: string | undefined,
  bodyHtml: string,
  forWord = false
): string {
  const safeTitle = escapeHtml(title || 'Bản thảo');
  const subtitleHtml = subtitle?.trim()
    ? `<p class="doc-subtitle">${escapeHtml(subtitle.trim())}</p>`
    : '';

  const htmlOpen = forWord
    ? `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40" lang="vi">`
    : `<html lang="vi">`;

  return `<!DOCTYPE html>
${htmlOpen}
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>
  @page { size: A4; margin: 22mm 20mm; }
  body {
    font-family: Georgia, 'Times New Roman', serif;
    font-size: 12pt;
    line-height: 1.75;
    color: #1f1b16;
    max-width: 720px;
    margin: 32px auto;
    padding: 0 20px;
  }
  h1 { font-size: 22pt; margin: 0 0 8px; line-height: 1.25; }
  h2 { font-size: 16pt; margin: 24px 0 10px; line-height: 1.3; }
  h3 { font-size: 13pt; margin: 18px 0 8px; }
  .doc-subtitle { color: #5f574e; font-style: italic; margin: 0 0 20px; }
  .chapter-summary {
    border-left: 3px solid #c98a2c;
    padding: 6px 12px;
    margin: 0 0 16px;
    color: #554d45;
    font-style: italic;
    background: #faf7f2;
  }
  blockquote {
    border-left: 3px solid #bbb;
    padding: 4px 12px;
    margin: 12px 0;
    color: #4a453f;
  }
  p { margin: 0 0 10pt; }
  mark { background: #fff0a8; padding: 0 2px; }
  hr { border: none; border-top: 1px solid #d8d2c7; margin: 22px 0; }
  .chapter-break { page-break-before: always; break-before: page; border-top: 1px solid #e5dfd5; margin: 28px 0; }
  @media print {
    body { max-width: none; margin: 0; padding: 0; }
    .chapter-break { border-top: none; margin: 0; }
  }
</style>
</head>
<body>
${subtitleHtml}
${bodyHtml}
</body>
</html>`;
}

function openPrintPdf(htmlDoc: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 500);
  };

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    cleanup();
    return;
  }

  doc.open();
  doc.write(htmlDoc);
  doc.close();

  const win = iframe.contentWindow;
  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      win.focus();
      win.print();
    } finally {
      win.onafterprint = cleanup;
      window.setTimeout(cleanup, 60_000);
    }
  };

  win.onload = triggerPrint;
  window.setTimeout(triggerPrint, 250);
}

export function exportSingleChapter(
  projectTitle: string,
  chapter: StoryChapter,
  format: ExportFormat
) {
  const heading = chapter.title || `Chương ${chapter.chapterNumber}`;
  const baseName = `${sanitizeFilename(projectTitle)}-${sanitizeFilename(heading)}`;

  if (format === 'pdf') {
    const fragment = buildChapterHtmlFragment(chapter, 1);
    const htmlDoc = buildStandaloneHtmlDocument(heading, projectTitle, fragment, false);
    openPrintPdf(htmlDoc);
    return;
  }

  if (format === 'doc') {
    const fragment = buildChapterHtmlFragment(chapter, 1);
    const wordDoc = `\uFEFF${buildStandaloneHtmlDocument(heading, projectTitle, fragment, true)}`;
    triggerDownload(`${baseName}.doc`, wordDoc, 'application/msword');
    return;
  }

  if (format === 'html') {
    const fragment = buildChapterHtmlFragment(chapter, 1);
    const htmlDoc = buildStandaloneHtmlDocument(heading, projectTitle, fragment, false);
    triggerDownload(`${baseName}.html`, htmlDoc, 'text/html');
    return;
  }

  let body = '';
  if (format === 'md') {
    body = `# ${heading}\n\n`;
    if (chapter.desc?.trim()) {
      body += `> ${chapter.desc.trim()}\n\n`;
    }
    body += `${htmlToMarkdown(chapter.content || '')}\n`;
  } else {
    body = `${heading.toUpperCase()}\n${'='.repeat(Math.min(60, heading.length))}\n\n`;
    if (chapter.desc?.trim()) {
      body += `Tóm tắt: ${chapter.desc.trim()}\n\n`;
    }
    body += `${htmlToPlainText(chapter.content || '')}\n`;
  }

  triggerDownload(`${baseName}.${format}`, body, format === 'md' ? 'text/markdown' : 'text/plain');
}

export function exportFullProject(
  project: StoryProject,
  chapters: StoryChapter[],
  format: ExportFormat
) {
  const sorted = [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber);
  const baseName = `${sanitizeFilename(project.title)}-full`;
  const summaryText = (project.summary || project.desc || '').trim();

  if (format === 'pdf' || format === 'doc' || format === 'html') {
    const titleHeader = `<h1>${escapeHtml(project.title)}</h1>`;
    const chapterHtml = sorted
      .map((ch, idx) => `${idx > 0 ? '<div class="chapter-break"></div>' : ''}${buildChapterHtmlFragment(ch, 2)}`)
      .join('');
    const htmlDoc = buildStandaloneHtmlDocument(
      project.title,
      summaryText || undefined,
      `${titleHeader}${chapterHtml}`,
      format === 'doc'
    );

    if (format === 'pdf') {
      openPrintPdf(htmlDoc);
    } else if (format === 'doc') {
      triggerDownload(`${baseName}.doc`, `\uFEFF${htmlDoc}`, 'application/msword');
    } else {
      triggerDownload(`${baseName}.html`, htmlDoc, 'text/html');
    }
    return;
  }

  let body = '';
  if (format === 'md') {
    body = `# ${project.title}\n\n`;
    if (summaryText) {
      body += `_${summaryText}_\n\n---\n\n`;
    }
    sorted.forEach((ch, idx) => {
      const heading = ch.title || `Chương ${ch.chapterNumber}`;
      body += `## ${heading}\n\n`;
      if (ch.desc?.trim()) {
        body += `> ${ch.desc.trim()}\n\n`;
      }
      body += `${htmlToMarkdown(ch.content || '')}\n`;
      if (idx < sorted.length - 1) body += `\n---\n\n`;
    });
  } else {
    body = `${project.title.toUpperCase()}\n${'='.repeat(Math.min(60, project.title.length))}\n\n`;
    if (summaryText) {
      body += `${summaryText}\n\n`;
    }
    sorted.forEach((ch, idx) => {
      const heading = ch.title || `Chương ${ch.chapterNumber}`;
      body += `${heading}\n${'-'.repeat(Math.min(50, heading.length))}\n\n`;
      if (ch.desc?.trim()) {
        body += `Tóm tắt: ${ch.desc.trim()}\n\n`;
      }
      body += `${htmlToPlainText(ch.content || '')}\n`;
      if (idx < sorted.length - 1) body += `\n\n`;
    });
  }

  triggerDownload(`${baseName}.${format}`, body, format === 'md' ? 'text/markdown' : 'text/plain');
}

export function buildCopyableHtml(
  scope: 'chapter' | 'project',
  project: StoryProject,
  chapters: StoryChapter[],
  activeChapter: StoryChapter | null
): string {
  if (scope === 'chapter' && activeChapter) {
    return buildChapterHtmlFragment(activeChapter, 1);
  }
  const sorted = [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber);
  const summary = (project.summary || project.desc || '').trim();
  const intro = summary ? `<p><em>${escapeHtml(summary)}</em></p><hr>` : '';
  return `<h1>${escapeHtml(project.title)}</h1>${intro}${sorted
    .map((ch) => buildChapterHtmlFragment(ch, 2))
    .join('<hr>')}`;
}

export function buildCopyableMarkdown(
  scope: 'chapter' | 'project',
  project: StoryProject,
  chapters: StoryChapter[],
  activeChapter: StoryChapter | null
): string {
  if (scope === 'chapter' && activeChapter) {
    const heading = activeChapter.title || `Chương ${activeChapter.chapterNumber}`;
    let out = `# ${heading}\n\n`;
    if (activeChapter.desc?.trim()) out += `> ${activeChapter.desc.trim()}\n\n`;
    out += `${htmlToMarkdown(activeChapter.content || '')}\n`;
    return out;
  }
  const sorted = [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber);
  const summary = (project.summary || project.desc || '').trim();
  let out = `# ${project.title}\n\n`;
  if (summary) out += `_${summary}_\n\n---\n\n`;
  sorted.forEach((ch, idx) => {
    const heading = ch.title || `Chương ${ch.chapterNumber}`;
    out += `## ${heading}\n\n`;
    if (ch.desc?.trim()) out += `> ${ch.desc.trim()}\n\n`;
    out += `${htmlToMarkdown(ch.content || '')}\n`;
    if (idx < sorted.length - 1) out += `\n---\n\n`;
  });
  return out;
}
