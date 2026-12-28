import {
  ATTACHMENT_LIMITS,
  type AttachmentListResponse,
  type NoteListResponse,
  tenantTimeZone,
} from '@novacrm/shared';

/*
 * Field history, notes and attachments of the record page (Milestone 5-E):
 * API paths and checks, without React for unit tests.
 */

/** Rows of 項目履歴 loaded at a time. */
export const HISTORY_PAGE_SIZE = 10;

export function recordApiPath(objectApiName: string, id: string): string {
  return `/records/${encodeURIComponent(objectApiName)}/${encodeURIComponent(id)}`;
}

export function historyPath(
  objectApiName: string,
  id: string,
  locale: string,
  cursor?: string,
): string {
  const params = new URLSearchParams({ limit: String(HISTORY_PAGE_SIZE), locale });
  if (cursor) params.set('cursor', cursor);
  return `${recordApiPath(objectApiName, id)}/history?${params}`;
}

/** For NotesAttachmentsSection when it shows only the other part. */
export const NO_NOTES: NoteListResponse = { notes: [], nextCursor: null, totalCount: 0 };
export const NO_FILES: AttachmentListResponse = {
  attachments: [],
  nextCursor: null,
  totalCount: 0,
};

/** The largest file, in MB, for messages. */
export const MAX_FILE_MB = ATTACHMENT_LIMITS.maxBytes / 1024 / 1024;

/** Why a file cannot be uploaded (checked before anything is sent), or null. */
export function fileIssue(file: Pick<File, 'size'>): 'tooLarge' | 'emptyFile' | null {
  if (file.size > ATTACHMENT_LIMITS.maxBytes) return 'tooLarge';
  return file.size === 0 ? 'emptyFile' : null;
}

/** 532 → "532 B", 1536 → "1.5 KB", 10485760 → "10 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  const [value, unit] = kb < 1024 ? [kb, 'KB'] : [kb / 1024, 'MB'];
  return `${Number(value.toFixed(1))} ${unit}`;
}

/** Date and time in the tenant's time zone, in the UI language. */
export function formatDateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'ja-JP', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: tenantTimeZone(),
  }).format(new Date(iso));
}
