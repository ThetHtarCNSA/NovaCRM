'use client';

import {
  type AttachmentListResponse,
  type AttachmentSummary,
  NOTE_LIMITS,
  type NoteListResponse,
  type NoteSummary,
} from '@novacrm/shared';
import { useLocale, useTranslations } from 'next-intl';
import { type DragEvent, type FormEvent, useRef, useState } from 'react';
import { StatusMessage, type Status } from '@/components/setup/status-message';
import {
  buttonClass,
  cardClass,
  dangerButtonClass,
  inputClass,
  smallButtonClass,
} from '@/components/setup/styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { type ApiFailure, apiRequest, apiUpload } from '@/lib/api-error';
import { fileIssue, formatDateTime, formatFileSize, MAX_FILE_MB } from '@/lib/record-extras';
import { useUnsavedChangesGuard } from '@/lib/use-unsaved-changes';

type Props = {
  /** API path of the record (recordApiPath()). */
  path: string;
  /** Edit access on the record: add and delete. Without it: read and download. */
  canEdit: boolean;
  initialNotes: NoteListResponse;
  initialFiles: AttachmentListResponse;
  /**
   * `both`: one section. On objects with activities the notes are in the
   * activity panel's メモ tab (`notes`: without card and heading) and the
   * section only has the `files`.
   */
  part?: 'both' | 'notes' | 'files';
};

type Deleting = { kind: 'notes' | 'attachments'; id: string; name: string };

const rowClass = 'flex flex-wrap items-start gap-2 border-b border-[#E5E5E5] py-2 text-[13px]';

/**
 * メモ & 添付ファイル: notes (title + plain text) and files, uploaded by drag &
 * drop or the file picker. The section keeps its own lists instead of
 * refreshing the page: an upload that ends late must not reset an edit form
 * opened meanwhile.
 */
export function NotesAttachmentsSection({
  path,
  canEdit,
  initialNotes,
  initialFiles,
  part = 'both',
}: Props) {
  const t = useTranslations('NotesAttachments');
  const tCommon = useTranslations('Common');
  const tForm = useTranslations('RecordForm');
  const locale = useLocale();
  const [notes, setNotes] = useState(initialNotes);
  const [files, setFiles] = useState(initialFiles);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  useUnsavedChangesGuard(title.trim() !== '' || body.trim() !== '', tForm('discardConfirm'));

  const errorText = (error: ApiFailure) =>
    error.code === 'NETWORK'
      ? tCommon('networkError')
      : (Object.values(error.fieldErrors)[0] ?? error.message ?? tCommon('unknownError'));

  function clearMessages() {
    setStatus(null);
    setErrors([]);
  }

  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (adding || title.trim() === '') return;
    clearMessages();
    setAdding(true);
    const result = await apiRequest<NoteSummary>('POST', `${path}/notes`, {
      locale,
      body: { title: title.trim(), body },
    });
    setAdding(false);
    if (!result.ok) {
      setErrors([errorText(result.error)]);
      return;
    }
    setNotes((n) => ({ ...n, notes: [result.data, ...n.notes], totalCount: n.totalCount + 1 }));
    setTitle('');
    setBody('');
    setStatus({ kind: 'success', text: t('noteAdded') });
  }

  /** One file after the other; files that are too large are refused before anything is sent. */
  async function upload(chosen: File[]) {
    if (uploading !== null || chosen.length === 0) return;
    clearMessages();
    const failed: string[] = [];
    const done: string[] = [];
    for (const file of chosen) {
      const issue = fileIssue(file);
      if (issue) {
        failed.push(t(issue, { name: file.name, max: MAX_FILE_MB }));
        continue;
      }
      setUploading(file.name);
      const result = await apiUpload<AttachmentSummary>(`${path}/attachments`, file, locale);
      if (!result.ok) {
        failed.push(t('uploadFailed', { name: file.name, message: errorText(result.error) }));
        continue;
      }
      done.push(file.name);
      setFiles((f) => ({
        ...f,
        attachments: [result.data, ...f.attachments],
        totalCount: f.totalCount + 1,
      }));
    }
    setUploading(null);
    setErrors(failed);
    if (done.length > 0) {
      setStatus({
        kind: 'success',
        text:
          done.length === 1
            ? t('uploaded', { name: done[0]! })
            : t('uploadedMany', { count: done.length }),
      });
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    void upload([...event.dataTransfer.files]);
  }

  async function onDelete() {
    if (!deleting || deletePending) return;
    setDeletePending(true);
    setDeleteError(null);
    const { kind, id, name } = deleting;
    const result = await apiRequest<null>('DELETE', `${path}/${kind}/${id}`, { locale });
    setDeletePending(false);
    // 404: someone else deleted it meanwhile; it leaves the list too.
    if (!result.ok && result.error.status !== 404) {
      setDeleteError(errorText(result.error));
      return;
    }
    if (kind === 'notes') {
      setNotes((n) => ({
        ...n,
        notes: n.notes.filter((x) => x.id !== id),
        totalCount: n.totalCount - 1,
      }));
    } else {
      setFiles((f) => ({
        ...f,
        attachments: f.attachments.filter((x) => x.id !== id),
        totalCount: f.totalCount - 1,
      }));
    }
    setDeleting(null);
    clearMessages();
    setStatus({ kind: 'success', text: t('deleted', { name }) });
  }

  async function moreNotes() {
    const result = await apiRequest<NoteListResponse>(
      'GET',
      `${path}/notes?cursor=${encodeURIComponent(notes.nextCursor!)}`,
      { locale },
    );
    if (!result.ok) return setErrors([errorText(result.error)]);
    setNotes((n) => ({ ...result.data, notes: [...n.notes, ...result.data.notes] }));
  }

  async function moreFiles() {
    const result = await apiRequest<AttachmentListResponse>(
      'GET',
      `${path}/attachments?cursor=${encodeURIComponent(files.nextCursor!)}`,
      { locale },
    );
    if (!result.ok) return setErrors([errorText(result.error)]);
    setFiles((f) => ({
      ...result.data,
      attachments: [...f.attachments, ...result.data.attachments],
    }));
  }

  const by = (item: NoteSummary | AttachmentSummary) =>
    t('by', { name: item.createdBy.name, at: formatDateTime(item.createdAt, locale) });

  const deleteButton = (item: Deleting) =>
    canEdit && (
      <button
        type="button"
        className={`${smallButtonClass} text-destructive`}
        aria-label={t('deleteFor', { name: item.name })}
        onClick={() => {
          setDeleteError(null);
          setDeleting(item);
        }}
      >
        {t('delete')}
      </button>
    );

  const content = (
    <>
      <StatusMessage status={status} testId="notes-status" />
      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[13px] text-destructive"
        >
          {errors.map((text, i) => (
            <p key={i} className="m-0">
              {text}
            </p>
          ))}
        </div>
      )}

      {part !== 'files' && (
        <div className="flex flex-col gap-2">
          {part === 'both' && <h3 className="m-0 text-sm font-semibold">{t('notes')}</h3>}
          {canEdit && (
            <form onSubmit={(e) => void addNote(e)} className="flex flex-col gap-2">
              <input
                type="text"
                className={inputClass}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('noteTitle')}
                aria-label={t('noteTitle')}
                maxLength={NOTE_LIMITS.titleMaxLength}
              />
              <textarea
                className={`${inputClass} min-h-20 resize-y py-2`}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={t('noteBody')}
                aria-label={t('noteBody')}
                maxLength={NOTE_LIMITS.bodyMaxLength}
              />
              <button
                type="submit"
                className={`${buttonClass} self-end`}
                disabled={adding || title.trim() === ''}
              >
                {adding ? t('adding') : t('addNote')}
              </button>
            </form>
          )}
          {notes.notes.length === 0 ? (
            <p className="m-0 text-[13px] text-[#5C5C5C]">{t('noNotes')}</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {notes.notes.map((note) => (
                <li key={note.id} className={rowClass} data-testid="note-row">
                  <div className="min-w-0 flex-[1_1_240px]">
                    <div className="break-words font-semibold">{note.title}</div>
                    {note.body !== '' && (
                      <div className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
                        {note.body}
                      </div>
                    )}
                    <div className="text-xs text-[#5C5C5C]">{by(note)}</div>
                  </div>
                  {deleteButton({ kind: 'notes', id: note.id, name: note.title })}
                </li>
              ))}
            </ul>
          )}
          {notes.nextCursor && (
            <button
              type="button"
              className={`${buttonClass} self-center`}
              onClick={() => void moreNotes()}
            >
              {t('more')}
            </button>
          )}
        </div>
      )}

      {part !== 'notes' && (
        <div className="flex flex-col gap-2">
          {part === 'both' && <h3 className="m-0 text-sm font-semibold">{t('files')}</h3>}
          {canEdit && (
            <div
              data-testid="file-dropzone"
              className={`flex flex-col items-center gap-2 rounded-md border-2 border-dashed px-4 py-5 text-[13px] ${
                dragging ? 'border-primary bg-[#EEF4FF]' : 'border-[#C9C7C5]'
              }`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={(e) => {
                // Moving over a child element is not leaving the zone.
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
              }}
              onDrop={onDrop}
            >
              <span aria-live="polite">
                {uploading === null ? t('dropHere') : t('uploading', { name: uploading })}
              </span>
              <button
                type="button"
                className={buttonClass}
                disabled={uploading !== null}
                onClick={() => fileInput.current?.click()}
              >
                {t('chooseFile')}
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                data-testid="file-input"
                onChange={(e) => {
                  const chosen = [...(e.target.files ?? [])];
                  // The same file can be chosen again.
                  e.target.value = '';
                  void upload(chosen);
                }}
              />
              <span className="text-xs text-[#5C5C5C]">{t('maxSize', { max: MAX_FILE_MB })}</span>
            </div>
          )}
          {files.attachments.length === 0 ? (
            <p className="m-0 text-[13px] text-[#5C5C5C]">{t('noFiles')}</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {files.attachments.map((file) => (
                <li key={file.id} className={rowClass} data-testid="file-row">
                  <div className="min-w-0 flex-[1_1_240px]">
                    <div className="break-all font-semibold">{file.fileName}</div>
                    <div className="text-xs text-[#5C5C5C]">
                      {formatFileSize(file.sizeBytes)} · {by(file)}
                    </div>
                  </div>
                  <a
                    href={`/api${path}/attachments/${file.id}/download`}
                    download
                    className={smallButtonClass}
                    aria-label={t('downloadFor', { name: file.fileName })}
                  >
                    {t('download')}
                  </a>
                  {deleteButton({ kind: 'attachments', id: file.id, name: file.fileName })}
                </li>
              ))}
            </ul>
          )}
          {files.nextCursor && (
            <button
              type="button"
              className={`${buttonClass} self-center`}
              onClick={() => void moreFiles()}
            >
              {t('more')}
            </button>
          )}
        </div>
      )}

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => !open && !deletePending && setDeleting(null)}
      >
        <DialogContent closeLabel={tCommon('close')} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {deleting?.kind === 'attachments' ? t('deleteFileTitle') : t('deleteNoteTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('deleteConfirm', { name: deleting?.name ?? '' })}
            </DialogDescription>
          </DialogHeader>
          {deleteError && (
            <p role="alert" className="m-0 text-[13px] text-destructive">
              {deleteError}
            </p>
          )}
          <DialogFooter>
            <button
              type="button"
              className={buttonClass}
              disabled={deletePending}
              onClick={() => setDeleting(null)}
            >
              {tCommon('cancel')}
            </button>
            <button
              type="button"
              className={dangerButtonClass}
              disabled={deletePending}
              onClick={() => void onDelete()}
            >
              {deletePending ? t('deleting') : t('delete')}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  if (part === 'notes') {
    return (
      <div className="flex flex-col gap-4" data-testid="record-notes">
        {content}
      </div>
    );
  }
  return (
    <section
      className={`${cardClass} flex flex-col gap-4 px-5 py-4`}
      aria-labelledby="record-notes-heading"
      data-testid="notes-attachments"
    >
      <h2 id="record-notes-heading" className="m-0 text-base font-bold">
        {part === 'files'
          ? t('filesTitle', { count: files.totalCount })
          : t('title', { count: notes.totalCount + files.totalCount })}
      </h2>
      {content}
    </section>
  );
}
