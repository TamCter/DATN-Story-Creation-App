import type { ChapterOutline, OutlineScene, ProjectOutline, StoryChapter, StoryNode } from '../types/story';

export type PromptQuality = 'empty' | 'gibberish' | 'question' | 'valid';

export const AI_OUTLINE_COOLDOWN_MS = 10_000;
export const MAX_RECENT_PREV_CHAPTERS = 3;
export const MAX_PREV_SUMMARY_CHARS_EACH = 320;
export const MAX_CHAPTER_CONTEXT_NODES = 18;
export const MAX_CHAPTER_OUTLINE_PROMPT_CHARS = 6500;

const VIETNAMESE_OR_LATIN_VOWEL_RE =
  /[aeiouyàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹ]/i;

const KEYBOARD_MASH_RE =
  /^(?:[asdfghjklzxcvbnmqwertyuiop]{5,}|[0-9\W_]+)$/i;

const QUESTION_LEADING_RE =
  /^(?:tại sao|vì sao|làm sao|làm thế nào|như thế nào|cho (?:tôi |mình |em )?hỏi|hỏi chút|hỏi xíu|giải thích|ai là|cái gì|khi nào|ở đâu|bao nhiêu|có nên|có phải|liệu có|what\b|why\b|how\b|who\b|where\b|when\b|which\b|can you\b|could you\b|is it\b|are there\b)/i;

const QUESTION_CONTAINS_RE =
  /(?:cho (?:tôi |mình |em )?hỏi|hỏi chút|hỏi xíu|giải thích giúp|trả lời giúp|tư vấn giúp|có phải không|được không|không nhỉ|sao vậy)/i;

const CREATIVE_OUTLINE_CUE_RE =
  /^(?:cốt truyện|ý tưởng|bối cảnh|nhân vật|chương\s+\d|cảnh\s+\d|viết về|kể về|một câu chuyện|thế giới|tóm tắt|dàn ý)/i;

/**
 * Local heuristic guard (zero AI tokens) to detect:
 * - 'empty': blank input
 * - 'question': conversational Q&A (should be redirected to RightAssistantPanel AI Chat)
 * - 'gibberish': random keyboard mash / spam / symbols
 * - 'valid': actionable creative outline idea
 */
export function classifyUserPromptInput(raw: string): PromptQuality {
  const trimmed = raw.trim();
  if (!trimmed) return 'empty';

  // Detect questions before gibberish check if it ends with '?' and has real words
  const lettersOnly = trimmed.replace(/[^\p{L}]/gu, '');
  if (lettersOnly.length < 4) return 'gibberish';

  // Reject excessive repeated single characters (e.g. "aaaaaaa", "111111")
  if (/(.)\1{4,}/u.test(trimmed)) return 'gibberish';

  // Reject very low character diversity on medium/long strings (e.g. "ababababab")
  const uniqueChars = new Set(lettersOnly.toLowerCase()).size;
  if (lettersOnly.length >= 8 && uniqueChars <= 2) return 'gibberish';

  // Must contain at least one Vietnamese/Latin vowel
  if (!VIETNAMESE_OR_LATIN_VOWEL_RE.test(lettersOnly)) return 'gibberish';

  // Reject single unbroken keyboard-mash token
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 1 && lettersOnly.length >= 12) return 'gibberish';

  if (words.length === 1 && KEYBOARD_MASH_RE.test(trimmed)) {
    const vowelMatches = lettersOnly.match(
      /[aeiouyàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹ]/gi
    );
    const vowelRatio = (vowelMatches?.length || 0) / lettersOnly.length;
    if (vowelRatio < 0.15) return 'gibberish';
  }

  // Reject mostly symbols/numbers (> 60% non-letter, non-space)
  const nonLetterNonSpace = trimmed.replace(/[\p{L}\s]/gu, '').length;
  if (trimmed.length >= 6 && nonLetterNonSpace / trimmed.length > 0.6) {
    return 'gibberish';
  }

  // Detect unambiguous conversational questions that belong in the AI Assistant panel,
  // while avoiding false positives on declarative creative premises (e.g. "nhân vật đi tìm vì sao gia tộc sụp đổ")
  const isMultiLine = trimmed.includes('\n');
  const hasCreativeCue = CREATIVE_OUTLINE_CUE_RE.test(trimmed);
  if (
    /[?？]\s*$/.test(trimmed) ||
    (!hasCreativeCue && QUESTION_LEADING_RE.test(trimmed)) ||
    (!isMultiLine && !hasCreativeCue && words.length <= 18 && QUESTION_CONTAINS_RE.test(trimmed))
  ) {
    return 'question';
  }

  return 'valid';
}

export function truncateCompact(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

/**
 * Selects only the most relevant nodes (max 18) for a chapter outline request so
 * context stays constant-size even when a project grows to 50+ chapters and 100+ nodes.
 */
export function selectRelevantNodesForChapter(
  allNodes: StoryNode[],
  mentionedNames: string[],
  searchBlob: string,
  maxNodes = MAX_CHAPTER_CONTEXT_NODES
): StoryNode[] {
  if (allNodes.length <= maxNodes) return allNodes;
  const mentionedSet = new Set(mentionedNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const blobLower = searchBlob.toLowerCase();

  const scored = allNodes.map((node, idx) => {
    let score = 0;
    const nameLower = node.name.trim().toLowerCase();
    if (nameLower && mentionedSet.has(nameLower)) score += 100;
    else if (nameLower && nameLower.length >= 2 && blobLower.includes(nameLower)) score += 60;

    if (node.type === 'character') {
      const roleUpper = (node.role || '').toUpperCase();
      if (roleUpper.includes('CHÍNH') || roleUpper.includes('PHẢN DIỆN')) score += 30;
      else score += 15;
    } else if (node.type === 'faction') {
      score += 12;
    } else if (node.type === 'location') {
      score += 8;
    } else if (node.type === 'item') {
      score += 5;
    }
    return { node, score, idx };
  });

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));
  return scored.slice(0, maxNodes).map((s) => s.node);
}

export interface StoryCorePayload {
  premise?: string;
  worldSetting?: string;
  writingStyle?: string;
  storyLogic?: string;
}

export const STORY_CORE_FIELD_LIMITS = {
  premise: 4000,
  worldSetting: 4000,
  writingStyle: 2500,
  storyLogic: 4000,
} as const;

/**
 * Layer 1 (Fixed / Cacheable): Extracts Section 1 Story Core to send in systemInstruction
 * so Gemini Implicit/Explicit Context Caching can reuse it across chapters.
 * Preserves each full trimmed field (never silently truncates); backend enforces STORY_CORE_FIELD_LIMITS.
 */
export function buildStoryCorePayload(outline: ProjectOutline): StoryCorePayload | undefined {
  const core: StoryCorePayload = {};
  if (outline.premise.trim()) core.premise = outline.premise.trim();
  if (outline.worldSetting.trim()) core.worldSetting = outline.worldSetting.trim();
  if (outline.writingStyle.trim()) core.writingStyle = outline.writingStyle.trim();
  if (outline.storyLogic.trim()) core.storyLogic = outline.storyLogic.trim();
  return Object.keys(core).length > 0 ? core : undefined;
}

/**
 * Extracts the last N words of text (e.g. 250 words of Chapter N-1) as a style/transition primer.
 */
export function extractTrailingWords(text: string, maxWords = 250): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return trimmed;
  return `... ${words.slice(-maxWords).join(' ')}`;
}

/**
 * Layer 2 (Micro-Result + Transition) & Layer 3 (Character-Tag Filter):
 * - For Chapter N-1 (immediately preceding): extracts scene microResults + final scene transition
 *   (falling back to chapterSummary / chapter.desc).
 * - For older chapters (< N-1): when activeCharacterNames are known, ONLY includes microResults
 *   of prior scenes tagged with at least one of those characters (skipping unrelated subplots!).
 *   Falls back to concise chapterSummary of the 2 nearest older chapters when no tags exist.
 */
export function buildCompressedChapterHistory(
  chapters: StoryChapter[],
  outline: ProjectOutline,
  currentChapterNumber: number,
  activeCharacterNames: string[],
  maxChars = 1500
): string {
  const priorChapters = chapters
    .filter((c) => c.chapterNumber < currentChapterNumber)
    .sort((a, b) => a.chapterNumber - b.chapterNumber);
  if (priorChapters.length === 0 || maxChars <= 0) return '';

  const activeCharSet = new Set(
    activeCharacterNames.map((name) => name.trim().toLowerCase()).filter(Boolean)
  );
  const immediatePrev = priorChapters[priorChapters.length - 1];
  const olderChapters = priorChapters.slice(0, -1);

  const blocks: string[] = [];

  // Layer 3: Filter older chapters strictly by character tags when available
  if (olderChapters.length > 0) {
    const taggedLines: string[] = [];
    if (activeCharSet.size > 0) {
      for (const ch of olderChapters) {
        const co = outline.chapters[ch.id];
        const scenes = Array.isArray(co?.scenes) ? co.scenes : [];
        const matchedResults: string[] = [];
        for (const sc of scenes) {
          const sceneTags = [
            ...(Array.isArray(sc.characters) ? sc.characters : []),
            ...(sc.povCharacter ? [sc.povCharacter] : []),
          ]
            .map((n) => n.trim().toLowerCase())
            .filter(Boolean);
          const hasMatch = sceneTags.some((t) => activeCharSet.has(t));
          if (hasMatch && sc.microResult?.trim()) {
            matchedResults.push(truncateCompact(sc.microResult, 160));
          }
        }
        if (matchedResults.length > 0) {
          taggedLines.push(`- C${ch.chapterNumber}: ${matchedResults.join(' ')}`);
        }
      }
    }

    if (taggedLines.length > 0) {
      // Keep most recent character-relevant history within budget
      blocks.push(...taggedLines.slice(-6));
    } else {
      // Fallback for chapters without character tags: at most 2 nearest older chapter summaries
      const recentOlder = olderChapters.slice(-2);
      for (const ch of recentOlder) {
        const co = outline.chapters[ch.id];
        const sum = co?.chapterSummary?.trim() || ch.desc?.trim();
        if (sum) {
          blocks.push(`- C${ch.chapterNumber}: ${truncateCompact(sum, 220)}`);
        }
      }
    }
  }

  // Layer 2: Immediately preceding chapter (N-1) — Micro-Results + Transition of final scene
  if (immediatePrev) {
    const co = outline.chapters[immediatePrev.id];
    const scenes = Array.isArray(co?.scenes) ? co.scenes : [];
    const microResults = scenes
      .map((sc) => sc.microResult?.trim() || '')
      .filter(Boolean)
      .map((r) => truncateCompact(r, 180));
    const lastTransition =
      scenes.length > 0 ? scenes[scenes.length - 1]?.transition?.trim() || '' : '';

    if (microResults.length > 0) {
      blocks.push(`- C${immediatePrev.chapterNumber} (kết quả các cảnh): ${microResults.join(' ')}`);
    } else {
      const sum = co?.chapterSummary?.trim() || immediatePrev.desc?.trim();
      if (sum) {
        blocks.push(`- C${immediatePrev.chapterNumber}: ${truncateCompact(sum, MAX_PREV_SUMMARY_CHARS_EACH)}`);
      }
    }
    if (lastTransition) {
      blocks.push(`- Điểm nối cuối C${immediatePrev.chapterNumber}: ${truncateCompact(lastTransition, 200)}`);
    }
  }

  // Fit from most recent backward to never exceed maxChars
  const fitted: string[] = [];
  let remaining = maxChars;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    if (remaining <= 0) break;
    const line = blocks[i];
    const cost = line.length + (fitted.length > 0 ? 1 : 0);
    if (cost <= remaining) {
      fitted.unshift(line);
      remaining -= cost;
    } else if (remaining > 45) {
      const sep = fitted.length > 0 ? 1 : 0;
      fitted.unshift(`${line.slice(0, remaining - sep - 3).trimEnd()}...`);
      remaining = 0;
    } else {
      break;
    }
  }
  return fitted.join('\n');
}

/**
 * System-provided fallback template for Section 1 & 4 when user input is empty/gibberish.
 */
export function buildFallbackStoryOutlineTemplate(
  projectTitle: string,
  genre?: string
): Partial<Omit<ProjectOutline, 'chapters'>> {
  const titleLabel = projectTitle.trim() || 'Câu chuyện này';
  const genreHint = genre?.trim() ? ` (${genre.trim()})` : '';
  const premise =
    `[Khung mẫu cho "${titleLabel}"${genreHint}]\n` +
    `- Mâu thuẫn trung tâm: Nhân vật chính muốn đạt [mục tiêu] nhưng bị cản trở bởi [thế lực / bí mật].\n` +
    `- Biến cố khởi đầu (Hook): Sự kiện bất ngờ buộc nhân vật phải bước vào hành trình.`;
  return {
    premise,
    storyFramework: premise,
    worldSetting:
      `- Không gian & Thời gian: [Địa điểm, bối cảnh thời đại]\n` +
      `- Bầu không khí chủ đạo (Tone): [U tối / kịch tính / đời thường / kỳ ảo]`,
    writingStyle:
      `- Ngôi kể (POV): [Ngôi thứ nhất / Ngôi thứ ba giới hạn]\n` +
      `- Nhịp điệu văn phong: [Gấp gáp hành động / Chậm rãi nội tâm]`,
    storyLogic:
      `- Quy tắc bất di bất dịch (hệ thống sức mạnh / luật pháp / công nghệ): [...]\n` +
      `- Giới hạn & cái giá phải trả: [...]`,
    realWorldRefs: `- Tư liệu thực tế tham khảo (nếu có): [...]`,
    inspirationRefs: `- Tác phẩm / phong cách tham chiếu (nếu có): [...]`,
  };
}

/**
 * System-provided fallback template for a Chapter (Section 3) when user input is empty/gibberish.
 */
export function buildFallbackChapterOutlineTemplate(
  chapterNumber: number,
  chapterTitle: string,
  availableCharacters: string[]
): Partial<ChapterOutline> {
  const now = Date.now();
  const leadChar = availableCharacters[0] || '';
  const cast = leadChar ? [leadChar] : [];
  const scenes: OutlineScene[] = [
    {
      id: `sc-tpl-${now}-1`,
      title: 'Cảnh 1: Mở màn & Thiết lập tình huống',
      setting: '[Điền địa điểm, thời điểm, bầu không khí mở đầu chương]',
      characters: cast,
      povCharacter: leadChar,
      settingAndCast: leadChar ? `Nhân vật: ${leadChar} | POV: ${leadChar}` : '',
      eventAndPurpose: '[Điền tình huống mở màn và mục tiêu trước mắt của nhân vật]',
      microResult: 'Nhân vật phát hiện tín hiệu hoặc manh mối bất thường đầu tiên.',
      transition: 'Chuyển sang địa điểm hoặc cuộc gặp kế tiếp.',
      summary: 'Mở màn tình huống và kích hoạt mục tiêu chương.',
    },
    {
      id: `sc-tpl-${now}-2`,
      title: 'Cảnh 2: Va chạm & Thử thách trọng tâm',
      setting: '[Điền không gian diễn ra xung đột hoặc điều tra]',
      characters: cast,
      povCharacter: leadChar,
      settingAndCast: leadChar ? `Nhân vật: ${leadChar} | POV: ${leadChar}` : '',
      eventAndPurpose: '[Điền trở ngại / cuộc đối đầu chính trong chương]',
      microResult: 'Tình thế leo thang; lòng tin hoặc quan hệ giữa các nhân vật thay đổi.',
      transition: 'Hệ quả trực tiếp dẫn tới bước ngoặt cuối chương.',
      summary: 'Xung đột trọng tâm và thử thách chính của chương.',
    },
    {
      id: `sc-tpl-${now}-3`,
      title: 'Cảnh 3: Bước ngoặt & Dư âm chuyển chương',
      setting: '[Điền bối cảnh lắng xuống hoặc đổi chiều cuối chương]',
      characters: cast,
      povCharacter: leadChar,
      settingAndCast: leadChar ? `Nhân vật: ${leadChar} | POV: ${leadChar}` : '',
      eventAndPurpose: '[Điền phát hiện hoặc quyết định bước ngoặt khép lại chương]',
      microResult: 'Xác lập mục tiêu mới cho chương tiếp theo.',
      transition: 'Khép chương bằng hình ảnh hoặc lời thoại tạo lực hút.',
      summary: 'Bước ngoặt cuối chương và lực đẩy sang chương sau.',
    },
  ];

  return {
    axisType: 'hidden_causality',
    chapterAxis: `[Khung mẫu cho ${chapterTitle || `Chương ${chapterNumber}`}] Sợi dây liên kết gom các cảnh trong chương này thành một khối thống nhất.`,
    scenes,
    roughEvents: scenes.map((s) => `- ${s.title}: ${s.eventAndPurpose}`).join('\n'),
    chapterSummary: '[Tóm tắt những thay đổi quan trọng nhất cần mang sang chương tiếp theo]',
  };
}
