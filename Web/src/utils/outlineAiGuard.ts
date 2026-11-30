import type { ChapterOutline, OutlineScene, ProjectOutline } from '../types/story';

export type PromptQuality = 'empty' | 'gibberish' | 'valid';

export const AI_OUTLINE_COOLDOWN_MS = 10_000;

export const STORY_GUIDED_QUESTIONS: Array<{ label: string; template: string }> = [
  {
    label: 'Mâu thuẫn chính?',
    template: 'Mâu thuẫn chính của truyện là: ',
  },
  {
    label: 'Bối cảnh & luật thế giới?',
    template: 'Bối cảnh thế giới & quy tắc bất di bất dịch: ',
  },
  {
    label: 'Nhân vật chính muốn gì?',
    template: 'Nhân vật chính khao khát điều gì và thế lực nào cản trở: ',
  },
  {
    label: 'Giọng văn & không khí?',
    template: 'Giọng văn, ngôi kể và bầu không khí chủ đạo (u tối/hài hước/hồi hộp...): ',
  },
];

export const CHAPTER_GUIDED_QUESTIONS: Array<{ label: string; template: string }> = [
  {
    label: 'Biến cố mở màn?',
    template: 'Chương mở màn bằng sự kiện: ',
  },
  {
    label: 'Xung đột chính?',
    template: 'Xung đột trọng tâm trong chương (ai đối đầu ai / vì điều gì): ',
  },
  {
    label: 'Gieo manh mối ẩn?',
    template: 'Chi tiết/manh mối ẩn cần cài cắm cho các chương sau: ',
  },
  {
    label: 'Kết quả cuối chương?',
    template: 'Cuối chương nhân vật mất/nhận được gì hoặc quyết định bước ngoặt nào: ',
  },
];

const VIETNAMESE_OR_LATIN_VOWEL_RE =
  /[aeiouyàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹ]/i;

const KEYBOARD_MASH_RE =
  /^(?:[asdfghjklzxcvbnmqwertyuiop]{5,}|[0-9\W_]+)$/i;

/**
 * Local heuristic guard (zero AI tokens) to detect empty or gibberish/spam input
 * before hitting the backend AI endpoint.
 */
export function classifyUserPromptInput(raw: string): PromptQuality {
  const trimmed = raw.trim();
  if (!trimmed) return 'empty';

  // Extract Unicode letters only
  const lettersOnly = trimmed.replace(/[^\p{L}]/gu, '');
  if (lettersOnly.length < 4) return 'gibberish';

  // Reject excessive repeated single characters (e.g. "aaaaaaa", "hahahahaha" spam, "111111")
  if (/(.)\1{4,}/u.test(trimmed)) return 'gibberish';

  // Reject very low character diversity on medium/long strings (e.g. "ababababab")
  const uniqueChars = new Set(lettersOnly.toLowerCase()).size;
  if (lettersOnly.length >= 8 && uniqueChars <= 2) return 'gibberish';

  // Must contain at least one Vietnamese/Latin vowel
  if (!VIETNAMESE_OR_LATIN_VOWEL_RE.test(lettersOnly)) return 'gibberish';

  // Reject single unbroken keyboard-mash token (e.g. "asdfghjklzxcv", "qweqweqweqwe")
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 1 && lettersOnly.length >= 12) return 'gibberish';

  // Reject keyboard mash where there are no spaces and vowel ratio is abnormally low (< 12%)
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

  return 'valid';
}

/**
 * System-provided fallback template for Section 1 & 4 when user input is empty/gibberish.
 * Guides the author with concrete questions without spending AI quota.
 */
export function buildFallbackStoryOutlineTemplate(
  projectTitle: string,
  genre?: string
): Partial<Omit<ProjectOutline, 'chapters'>> {
  const titleLabel = projectTitle.trim() || 'Câu chuyện này';
  const genreHint = genre?.trim() ? ` (${genre.trim()})` : '';
  const premise =
    `[Khung gợi ý cho "${titleLabel}"${genreHint}]\n` +
    `- Câu hỏi trung tâm: Điều gì buộc nhân vật chính phải rời khỏi vùng an toàn?\n` +
    `- Mâu thuẫn chính: Nhân vật chính muốn đạt được [mục tiêu] nhưng bị cản trở bởi [thế lực/bí mật].\n` +
    `- Cú móc (Hook): Biến cố bất ngờ nào mở đầu toàn bộ hành trình?`;
  return {
    premise,
    storyFramework: premise,
    worldSetting:
      `- Không gian & Thời gian: Câu chuyện diễn ra ở đâu và vào thời kỳ nào?\n` +
      `- Bầu không khí chủ đạo (Tone): U tối, căng thẳng, kỳ ảo hay đời thường pha hài hước?`,
    writingStyle:
      `- Ngôi kể (POV): Ngôi thứ nhất hay ngôi thứ ba giới hạn?\n` +
      `- Nhịp điệu: Thiên về hành động gấp gáp, đối thoại sắc bén hay đào sâu nội tâm?`,
    storyLogic:
      `- Quy tắc bất di bất dịch (hệ thống sức mạnh / luật pháp / công nghệ): ...\n` +
      `- Giới hạn & cái giá phải trả (để tránh phá vỡ logic ở các chương sau): ...`,
    realWorldRefs:
      `- Tư liệu lịch sử / khoa học / văn hóa ngoài đời cần tham khảo (nếu có): ...`,
    inspirationRefs:
      `- 1–2 tác phẩm có không khí hoặc cấu trúc tương đồng để định hình chất liệu: ...`,
  };
}

/**
 * System-provided fallback template for a Chapter (Section 3) when user input is empty/gibberish.
 * Produces 3 structured Input -> Output scenes with guiding questions (zero AI tokens).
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
      setting: '[Gợi ý] Địa điểm, thời điểm và bầu không khí khi mở đầu chương...',
      characters: cast,
      povCharacter: leadChar,
      settingAndCast: leadChar ? `Nhân vật: ${leadChar} | POV: ${leadChar}` : '',
      eventAndPurpose:
        '[Câu hỏi gợi ý] Nhân vật đang làm gì trước khi biến cố xảy ra? Chi tiết nào hé lộ mục tiêu hiện tại?',
      microResult: 'Nhân vật nhận được tín hiệu/thông tin bất thường đầu tiên.',
      transition: 'Chuyển thẳng sang địa điểm hoặc cuộc gặp kế tiếp.',
      summary: 'Mở màn tình huống và kích hoạt mục tiêu chương.',
    },
    {
      id: `sc-tpl-${now}-2`,
      title: 'Cảnh 2: Va chạm & Thử thách trọng tâm',
      setting: '[Gợi ý] Không gian diễn ra cuộc đối đầu hoặc điều tra...',
      characters: cast,
      povCharacter: leadChar,
      settingAndCast: leadChar ? `Nhân vật: ${leadChar} | POV: ${leadChar}` : '',
      eventAndPurpose:
        '[Câu hỏi gợi ý] Ai hoặc điều gì cản trở nhân vật? Xung đột/lựa chọn khó khăn nào buộc phải đối mặt?',
      microResult: 'Tình thế leo thang; mối quan hệ hoặc lòng tin giữa các nhân vật thay đổi.',
      transition: 'Hệ quả trực tiếp dẫn tới bước ngoặt cuối chương.',
      summary: 'Xung đột trọng tâm và thử thách chính của chương.',
    },
    {
      id: `sc-tpl-${now}-3`,
      title: 'Cảnh 3: Bước ngoặt & Dư âm chuyển chương',
      setting: '[Gợi ý] Bối cảnh lắng xuống hoặc bất ngờ đổi chiều ở cuối chương...',
      characters: cast,
      povCharacter: leadChar,
      settingAndCast: leadChar ? `Nhân vật: ${leadChar} | POV: ${leadChar}` : '',
      eventAndPurpose:
        '[Câu hỏi gợi ý] Nhân vật phát hiện sự thật gì hoặc đưa ra quyết định nào tạo lực đẩy sang chương sau?',
      microResult: 'Xác lập mục tiêu ngắn hạn mới và câu hỏi bỏ ngỏ cho chương kế tiếp.',
      transition: 'Khép chương bằng một hình ảnh hoặc lời thoại gợi tò mò.',
      summary: 'Bước ngoặt cuối chương và lực đẩy sang chương sau.',
    },
  ];

  return {
    axisType: 'hidden_causality',
    chapterAxis: `[Khung gợi ý cho ${chapterTitle || `Chương ${chapterNumber}`}] Sợi dây liên kết xuyên suốt 3 cảnh của chương này là gì?`,
    scenes,
    roughEvents: scenes.map((s) => `- ${s.title}: ${s.eventAndPurpose}`).join('\n'),
    chapterSummary:
      '[Câu hỏi gợi ý] Sau chương này, nhân vật nắm thêm thông tin gì và cục diện câu chuyện thay đổi ra sao?',
  };
}
