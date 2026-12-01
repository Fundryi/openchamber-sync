export const HIDDEN = '(hidden)';

const PREFIXES = /(^|[^A-Za-z0-9])(sk-[A-Za-z0-9_-]{6,}|sk_[A-Za-z0-9_]{6,}|gh[pousr]_[A-Za-z0-9]{6,}|github_pat_[A-Za-z0-9_]{6,}|glpat-[A-Za-z0-9_-]{6,}|xox[abposr]-[A-Za-z0-9-]{6,}|AKIA[0-9A-Z]{12,}|AIza[0-9A-Za-z_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{4,})/;
const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}/i;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY/;
const ASSIGNED = /\b(api[_-]?key|apikey|access[_-]?key|secret|token|password|passwd|pwd|authorization|auth[_-]?token|client[_-]?secret|private[_-]?key)\b["']?\s*[:=]\s*["']?[^\s"',;]{4,}/i;
const URL_PART = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const LONG_TOKEN = /[A-Za-z0-9_+=.-]{24,}/g;
const ABSOLUTE = /^(?:[a-zA-Z]:[\\/]|\\\\|\/|~[\\/])/;

const entropy = (text: string): number => {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const share = count / text.length;
    bits -= share * Math.log2(share);
  }
  return bits;
};

const randomLooking = (token: string): boolean => {
  if (/^[0-9a-f]{32,}$/i.test(token)) return true;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/].filter((pattern) => pattern.test(token)).length;
  if (classes < 2) return false;
  const words = token.split(/[-_.]/).filter(Boolean);
  if (words.length > 1 && words.every((word) => word.length <= 12)) return false;
  return entropy(token) >= 4;
};

const urlLeaks = (raw: string): boolean => {
  try {
    const url = new URL(raw);
    return url.username !== '' || url.password !== '' || url.search !== '';
  } catch {
    return false;
  }
};

export const looksSecret = (text: string): boolean => {
  if (PREFIXES.test(text) || BEARER.test(text) || PRIVATE_KEY.test(text) || ASSIGNED.test(text)) return true;
  for (const url of text.match(URL_PART) ?? []) if (urlLeaks(url)) return true;
  const withoutUrls = text.replace(URL_PART, (url) => {
    try {
      const parsed = new URL(url);
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return url;
    }
  });
  return (withoutUrls.match(LONG_TOKEN) ?? []).some(randomLooking);
};

export const baseName = (value: string): string => value.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? value;

export const scrub = (value: unknown, max = 200): string => {
  const text = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
  if (looksSecret(text)) return HIDDEN;
  const shown = ABSOLUTE.test(text) ? baseName(text) : text;
  return shown.length > max ? `${shown.slice(0, max - 1)}…` : shown;
};

export const isLocalPath = (value: string): boolean => ABSOLUTE.test(value) || /^\.{1,2}[\\/]/.test(value) || value.startsWith('file:');

export const maskLines = (text: string): string => text.split(/\r?\n/).map((line) => (looksSecret(line) ? '(hidden line)' : line)).join('\n');
