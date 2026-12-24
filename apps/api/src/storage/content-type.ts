/**
 * The MIME type of an uploaded file, from its **content** (signatures), never
 * from the Content-Type the client sent. The extension is used only to name a
 * format inside a container the content already proves (Office files are ZIP
 * or OLE files; CSV is text). Anything unknown is application/octet-stream.
 *
 * HTML, SVG and scripts are reported as text/plain on purpose: a download can
 * never be rendered as a page (with nosniff and Content-Disposition: attachment).
 */
export const UNKNOWN_CONTENT_TYPE = 'application/octet-stream';

const OOXML: Record<string, { folder: string; type: string }> = {
  docx: {
    folder: 'word/',
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  xlsx: {
    folder: 'xl/',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  pptx: {
    folder: 'ppt/',
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
};

const OLE: Record<string, string> = {
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  msg: 'application/vnd.ms-outlook',
};

const startsWith = (b: Buffer, signature: number[], offset = 0) =>
  b.length >= offset + signature.length && signature.every((v, i) => b[offset + i] === v);
const ascii = (b: Buffer, start: number, end: number) => b.toString('latin1', start, end);

export function detectContentType(content: Buffer, fileName: string): string {
  const ext = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? '';

  if (ascii(content, 0, 5) === '%PDF-') return 'application/pdf';
  if (startsWith(content, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(content, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(ascii(content, 0, 6))) return 'image/gif';
  if (ascii(content, 0, 4) === 'RIFF' && ascii(content, 8, 12) === 'WEBP') return 'image/webp';
  if (startsWith(content, [0x49, 0x49, 0x2a, 0]) || startsWith(content, [0x4d, 0x4d, 0, 0x2a])) {
    return 'image/tiff';
  }
  if (ascii(content, 4, 8) === 'ftyp') {
    const brand = ascii(content, 8, 12);
    if (/^(heic|heix|mif1)$/.test(brand)) return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  if (startsWith(content, [0x50, 0x4b, 0x03, 0x04]) || startsWith(content, [0x50, 0x4b, 5, 6])) {
    const office = OOXML[ext];
    // File names inside a ZIP are stored uncompressed.
    if (office && content.includes('[Content_Types].xml') && content.includes(office.folder)) {
      return office.type;
    }
    return 'application/zip';
  }
  // Also Office files with a password (.xlsx too): the generic type then.
  if (startsWith(content, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return OLE[ext] ?? 'application/x-ole-storage';
  }
  if (isText(content)) return ext === 'csv' ? 'text/csv' : 'text/plain';
  return UNKNOWN_CONTENT_TYPE;
}

/** UTF-8 (or UTF-16 with a BOM) or Shift_JIS text (CSV files of Japanese Excel) without control characters. */
function isText(content: Buffer): boolean {
  const utf16 = startsWith(content, [0xff, 0xfe]) || startsWith(content, [0xfe, 0xff]);
  if (utf16) return content.length % 2 === 0;
  // NUL and other control characters (not tab, LF, VT, FF, CR, ESC) mean binary data.
  if (content.some((b) => b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b) || b === 0x7f)) {
    return false;
  }
  for (const encoding of ['utf-8', 'shift_jis']) {
    try {
      new TextDecoder(encoding, { fatal: true }).decode(content);
      return true;
    } catch {
      // Not this encoding.
    }
  }
  return false;
}
