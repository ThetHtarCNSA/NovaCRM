/**
 * Display helpers for a user's name.
 *
 * Japanese (and other CJK) names are written family name first with no
 * Latin-style initials: 森 健太 → "森 健太", avatar "森".
 * Latin names use "first last" and two-letter initials: Kenta Mori → "KM".
 */

export interface NameParts {
  firstName: string | null;
  lastName: string;
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** First user-perceived character (safe for surrogate pairs such as 𠮷). */
function firstChar(value: string): string {
  return Array.from(value)[0] ?? '';
}

function clean({ firstName, lastName }: NameParts): { first: string; last: string } {
  return { first: (firstName ?? '').trim(), last: lastName.trim() };
}

/** True when the name contains Chinese, Japanese or Korean characters. */
export function isCjkName(name: NameParts): boolean {
  const { first, last } = clean(name);
  return CJK.test(first + last);
}

/** Full name for display: "森 健太" (CJK) or "Kenta Mori" (Latin). */
export function displayName(name: NameParts): string {
  const { first, last } = clean(name);
  const parts = isCjkName(name) ? [last, first] : [first, last];
  return parts.filter(Boolean).join(' ');
}

/**
 * Avatar initials: first letter of the family name for CJK names (森 健太 → 森),
 * otherwise first letters of first + last name in upper case (Kenta Mori → KM).
 */
export function userInitials(name: NameParts): string {
  const { first, last } = clean(name);
  if (isCjkName(name)) return firstChar(last || first) || '?';
  return (firstChar(first) + firstChar(last)).toUpperCase() || '?';
}
