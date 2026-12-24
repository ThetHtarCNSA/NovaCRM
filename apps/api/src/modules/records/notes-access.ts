import { AppError } from '../../common/app-error';
import type { RecordsService } from './records.service';

/**
 * The record whose notes / attachments are read or changed: the record's own
 * access rules, and 404 while the object's Notes & Attachments option is off
 * (they stay stored and come back when it is turned on).
 */
export async function openForNotes(
  records: RecordsService,
  objectApiName: string,
  id: string,
  action: 'read' | 'edit',
): ReturnType<RecordsService['open']> {
  const opened = await records.open(objectApiName, id, action);
  if (!opened.scope.object.notes_and_attachments) throw new AppError(404, 'NOT_FOUND');
  return opened;
}
