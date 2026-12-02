const GMAIL_DOMAIN = '@gmail.com';
const GMAIL_LOCAL_REGEX = /^[a-z0-9](?:[a-z0-9.]*[a-z0-9])?$/;

export function isValidGmailAddress(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  if (!clean.endsWith(GMAIL_DOMAIN)) return false;
  const local = clean.slice(0, -GMAIL_DOMAIN.length);
  if (local.length < 6 || local.length > 30) return false;
  if (local.includes('..')) return false;
  return GMAIL_LOCAL_REGEX.test(local);
}

export function isValidStrongPassword(raw: string): boolean {
  return raw.length >= 8 && /[a-zA-Z]/.test(raw) && /\d/.test(raw);
}
