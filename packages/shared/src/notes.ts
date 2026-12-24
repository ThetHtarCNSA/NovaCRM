import { z } from 'zod';
import type { RecordUserRef } from './records';

/**
 * Notes & Attachments of a record (Milestone 5-D), available while the
 * object's "Notes & Attachments" option is on. Reading needs read access to
 * the record; adding, changing and deleting need edit access.
 */

export const NOTE_LIMITS = {
  /** Same as Salesforce. */
  titleMaxLength: 80,
  bodyMaxLength: 32_000,
} as const;

export const ATTACHMENT_LIMITS = {
  /** 10 MB. */
  maxBytes: 10 * 1024 * 1024,
  fileNameMaxLength: 255,
} as const;

export const NOTE_LIST_LIMITS = { defaultPageSize: 20, maxPageSize: 100 } as const;

/** Multipart field name of the file in POST …/attachments. */
export const ATTACHMENT_FORM_FIELD = 'file';
/**
 * Header an upload must send (value "1"). Uploads are the only requests that
 * are not JSON; a cross-site HTML form cannot add a header (CSRF).
 */
export const UPLOAD_HEADER = 'x-novacrm-upload';

/** PostgreSQL text cannot hold NUL characters. */
const noNul = (value: string) => !value.includes('\0');

const title = z.string().trim().min(1).max(NOTE_LIMITS.titleMaxLength).refine(noNul);
const body = z.string().max(NOTE_LIMITS.bodyMaxLength).refine(noNul);

/** Body of POST …/notes. The note's body is plain text. */
export const createNoteSchema = z.strictObject({ title, body: body.optional().default('') });
/** Body of PATCH …/notes/:noteId: only what is sent changes. */
export const updateNoteSchema = z.strictObject({ title: title.optional(), body: body.optional() });

export type CreateNoteRequest = z.input<typeof createNoteSchema>;
export type CreateNoteInput = z.output<typeof createNoteSchema>;
export type UpdateNoteInput = z.output<typeof updateNoteSchema>;

export interface NoteSummary {
  id: string;
  title: string;
  body: string;
  createdBy: RecordUserRef;
  createdAt: string;
  updatedBy: RecordUserRef;
  updatedAt: string;
}

export interface AttachmentSummary {
  id: string;
  fileName: string;
  /** Detected by the server from the file's content, never the client's claim. */
  contentType: string;
  sizeBytes: number;
  createdBy: RecordUserRef;
  createdAt: string;
}

/** Pages of GET …/notes and GET …/attachments, newest first. */
export interface NoteListResponse {
  notes: NoteSummary[];
  nextCursor: string | null;
  totalCount: number;
}
export interface AttachmentListResponse {
  attachments: AttachmentSummary[];
  nextCursor: string | null;
  totalCount: number;
}
