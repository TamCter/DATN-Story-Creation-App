import type { StoryNodeType } from '../types/story';

export interface SelectOptionItem {
  label: string;
  value: string;
  icon?: string;
  subtitle?: string;
}

export const NODE_TYPE_META: Record<
  StoryNodeType,
  { label: string; badgeText: string; color: string; symbol: string; defaultStatus: string; defaultRole: string }
> = {
  character: {
    label: 'Nhân vật',
    badgeText: 'NHÂN VẬT',
    color: '#e5a93c',
    symbol: '●',
    defaultStatus: 'Còn sống',
    defaultRole: 'NHÂN VẬT CHÍNH',
  },
  item: {
    label: 'Vật phẩm',
    badgeText: 'VẬT PHẨM',
    color: '#42b883',
    symbol: '◆',
    defaultStatus: 'Nguyên vẹn',
    defaultRole: '',
  },
  location: {
    label: 'Địa điểm',
    badgeText: 'ĐỊA ĐIỂM',
    color: '#9f70cf',
    symbol: '▲',
    defaultStatus: 'Hoạt động',
    defaultRole: '',
  },
  faction: {
    label: 'Tổ chức',
    badgeText: 'TỔ CHỨC',
    color: '#d95a38',
    symbol: '⬢',
    defaultStatus: 'Đang hoạt động',
    defaultRole: '',
  },
  event: {
    label: 'Sự kiện',
    badgeText: 'SỰ KIỆN',
    color: '#5b8ec2',
    symbol: '■',
    defaultStatus: 'Đã diễn ra',
    defaultRole: 'BIẾN CỐ',
  },
};

export const CHARACTER_PROFESSIONS: string[] = [
  'Phóng viên / Nhà báo',
  'Bác sĩ / Chuyên gia y tế',
  'Điều tra viên / Chuyên viên phân tích',
  'Luật sư / Cố vấn pháp lý',
  'Quản lý / Lãnh đạo',
  'Nhà nghiên cứu / Học giả',
  'Nghệ sĩ / Người sáng tạo',
  'Kỹ sư / Chuyên gia kỹ thuật',
  'Doanh nhân / Nhà đầu tư',
  'Nhân viên an ninh / Bảo vệ',
  'Chính trị gia / Công chức',
  'Nhà hoạt động / Tình nguyện viên',
  'Người sáng lập / Trưởng nhóm',
  'Tư vấn viên / Chuyên gia',
];

export const CHARACTER_STATUS_OPTIONS: SelectOptionItem[] = [
  { label: 'Còn sống', value: 'Còn sống', icon: '🟢' },
  { label: 'Đã chết', value: 'Đã chết', icon: '💀' },
  { label: 'Hồi sinh', value: 'Hồi sinh', icon: '✨' },
];

export const GENDER_OPTIONS: SelectOptionItem[] = [
  { label: 'Nam', value: 'Nam', icon: '♂️' },
  { label: 'Nữ', value: 'Nữ', icon: '♀️' },
  { label: 'Khác / Chưa rõ', value: 'Khác', icon: '⚧' },
];

export const ITEM_RARITY_OPTIONS: SelectOptionItem[] = [
  { label: 'Phổ thông', value: 'Phổ thông', icon: '⚪' },
  { label: 'Hiếm', value: 'Hiếm', icon: '🔵' },
  { label: 'Quý hiếm', value: 'Quý hiếm', icon: '🟣' },
  { label: 'Rất hiếm', value: 'Rất hiếm', icon: '🟠' },
  { label: 'Độc bản', value: 'Độc bản', icon: '🌟' },
  { label: 'Đặc biệt', value: 'Đặc biệt', icon: '👑' },
];

export const LOCATION_REGION_OPTIONS: SelectOptionItem[] = [
  'Miền Đông',
  'Miền Tây',
  'Miền Nam',
  'Miền Bắc',
  'Trung tâm',
  'Ngoài khơi',
  'Vùng biên giới',
  'Khu vực nghiên cứu',
  'Khu vực chưa xác định',
].map((r) => ({ label: r, value: r, icon: '🧭' }));

export const LOCATION_DANGER_OPTIONS: SelectOptionItem[] = [
  'An toàn',
  'Bình thường',
  'Nguy hiểm',
  'Khu vực hạn chế',
].map((d) => ({ label: d, value: d, icon: '⚠️' }));

export const LOCATION_CLIMATE_OPTIONS: SelectOptionItem[] = [
  'Ôn hòa',
  'Lạnh và khô',
  'Nóng và khô',
  'Ẩm ướt',
  'Mưa bão',
  'Thay đổi thất thường',
].map((c) => ({ label: c, value: c, icon: '🌤️' }));

export const FACTION_CLASSIFICATIONS: SelectOptionItem[] = [
  { label: 'Đồng minh', value: 'Đồng minh', icon: '⚪' },
  { label: 'Đối lập', value: 'Đối lập', icon: '⚫' },
  { label: 'Trung lập', value: 'Trung lập', icon: '🟡' },
];

export const FACTION_STATUS_OPTIONS: SelectOptionItem[] = [
  { label: 'Đang hoạt động', value: 'Đang hoạt động', icon: '🔥' },
  { label: 'Tạm ngừng', value: 'Tạm ngừng', icon: '⏸️' },
  { label: 'Suy tàn', value: 'Suy tàn', icon: '🕯️' },
];

export const EVENT_TYPE_OPTIONS: SelectOptionItem[] = [
  { label: 'Chiến đấu / Xung đột', value: 'Chiến đấu', icon: '⚔️' },
  { label: 'Đối thoại / Đàm phán', value: 'Đối thoại / Đàm phán', icon: '💬' },
  { label: 'Tiết lộ bí mật / Plot Twist', value: 'Tiết lộ bí mật', icon: '🕵️' },
  { label: 'Du hành / Khám phá', value: 'Du hành', icon: '🧭' },
  { label: 'Biến cố / Hy sinh', value: 'Biến cố / Hy sinh', icon: '💥' },
  { label: 'Giao dịch / Vật phẩm', value: 'Giao dịch / Vật phẩm', icon: '🎁' },
  { label: 'Hồi tưởng', value: 'Hồi tưởng', icon: '🕰️' },
  { label: 'Khác', value: 'Khác', icon: '📌' },
];

export const EVENT_IMPORTANCE_OPTIONS: SelectOptionItem[] = [
  { label: 'Nút thắt chính (Major)', value: 'Nút thắt chính', icon: '🔥' },
  { label: 'Bước ngoặt (Turning Point)', value: 'Bước ngoặt', icon: '⚡' },
  { label: 'Gieo mầm (Foreshadowing)', value: 'Gieo mầm', icon: '🌱' },
  { label: 'Sự kiện phụ (Minor)', value: 'Sự kiện phụ', icon: '🔹' },
];

export const EVENT_STATUS_OPTIONS: SelectOptionItem[] = [
  { label: 'Đã diễn ra', value: 'Đã diễn ra', icon: '✅' },
  { label: 'Đang diễn ra', value: 'Đang diễn ra', icon: '⏳' },
  { label: 'Chưa diễn ra', value: 'Chưa diễn ra', icon: '📅' },
];

export function parseStringList(value?: string | string[]): string[] {
  let names: string[] = [];
  if (Array.isArray(value)) {
    names = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      names = Array.isArray(parsed) ? parsed : trimmed.split(/[,;\n]+/);
    } catch {
      names = trimmed.split(/[,;\n]+/);
    }
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const cleaned = String(raw ?? '').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}

/**
 * Formats date strings like "YYYY-MM-DD", "YYYY/MM/DD", "D/M/YYYY", or "DD-MM-YYYY"
 * into zero-padded "DD/MM/YYYY" when valid calendar parts exist; otherwise returns trimmed input.
 */
export function formatDateDDMMYYYY(raw?: string | number | null): string {
  const trimmed =
    typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : String(raw || '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/^(\d{1,4})[-/](\d{1,2})[-/](\d{1,4})$/);
  if (!match) return trimmed;
  const p1 = Number(match[1]);
  const p2 = Number(match[2]);
  const p3 = Number(match[3]);
  let day: number;
  let month: number;
  let year: number;
  if (match[1].length === 4 || p1 > 31) {
    year = p1;
    month = p2;
    day = p3;
  } else {
    day = p1;
    month = p2;
    year = p3;
  }
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return trimmed;
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return trimmed;
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day > daysInMonth) return trimmed;
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${String(year).padStart(4, '0')}`;
}

export function calculateAgeFromDob(dob?: string): string {
  const raw = formatDateDDMMYYYY(dob);
  if (!raw) return '';
  const match = raw.match(/^(?:(\d{1,2})[\/\-](\d{1,2})[\/\-])?(\d{3,4})$/);
  if (!match) return '';
  const year = Number(match[3]);
  if (!Number.isFinite(year) || year <= 0) return '';
  let day = 1;
  let month = 1;
  if (match[1] && match[2]) {
    day = Number(match[1]);
    month = Number(match[2]);
    if (month < 1 || month > 12) return '';
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    if (day < 1 || day > daysInMonth) return '';
  }
  const now = new Date();
  let age = now.getFullYear() - year;
  if (match[1] && match[2]) {
    const m = now.getMonth() + 1;
    const d = now.getDate();
    if (m < month || (m === month && d < day)) {
      age -= 1;
    }
  }
  return age >= 0 && age < 10000 ? String(age) : '';
}
