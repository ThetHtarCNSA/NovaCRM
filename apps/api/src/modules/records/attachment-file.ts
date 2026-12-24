import { ATTACHMENT_LIMITS } from '@novacrm/shared';

/** Replaces lone surrogates (encodeURIComponent() throws on them). */
const wellFormed = (text: string) => Buffer.from(text, 'utf8').toString('utf8');

/**
 * A client's file name made safe to store and show: the last path part,
 * without control or bidirectional-override characters (names that hide their real extension),
 * at most fileNameMaxLength characters (the extension is kept).
 */
export function cleanFileName(name: string): string {
  const base = (wellFormed(name).normalize('NFC').split(/[\\/]/).at(-1) ?? '')
    .replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '')
    .trim();
  if (base === '' || base === '.' || base === '..') return 'file';
  const max = ATTACHMENT_LIMITS.fileNameMaxLength;
  if (base.length <= max) return base;
  const ext = /\.[^.]{1,20}$/.exec(base)?.[0] ?? '';
  // The cut may split a surrogate pair.
  return wellFormed(base.slice(0, max - ext.length) + ext);
}

/** RFC 6266: always a download; the UTF-8 name plus an ASCII fallback. */
export function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
