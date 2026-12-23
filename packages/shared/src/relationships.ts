import type { LocalizedText } from './field-types';
import type { RecordListResponse } from './records';

/**
 * Relationships between records (Milestone 5-A): related lists and what a
 * delete does to the records that point at the deleted one.
 *
 * - Lookup `on_delete = clear`: the child's field is cleared.
 * - Lookup `on_delete = restrict`: the delete is refused (409).
 * - Master-detail: the details are deleted too (soft delete), recursively,
 *   with the same `delete_batch_id` as the record the user deleted.
 * Only live records (`is_deleted = false`) are ever counted.
 */

/** Rows of a related list on the record page (Salesforce shows a few + "View All"). */
export const RELATED_LIST_PREVIEW_SIZE = 5;

/** One child relationship: a lookup / master-detail field of another object pointing here. */
export interface RelatedListInfo {
  /** The child object. */
  objectApiName: string;
  /** The lookup / master-detail field on the child object. */
  fieldApiName: string;
  type: 'lookup' | 'master_detail';
  /** The field's related list label, or the child object's plural label. */
  labelJa: string;
  labelEn: string;
  /** Child fields to show as columns (record name first; never the relationship field). */
  columns: string[];
  /** The caller may create child records (object permission and master-detail sharing). */
  canCreate: boolean;
}

/** One related list of GET /records/:object/:id/related. */
export interface RelatedList extends RelatedListInfo {
  /** Live child records the caller may see (all pages). */
  totalCount: number;
  /** The first RELATED_LIST_PREVIEW_SIZE rows, newest first. */
  records: RecordListResponse['records'];
}

/** Response of GET /records/:object/:id/related. */
export interface RelatedListsResponse {
  relatedLists: RelatedList[];
}

/**
 * Response of GET /records/:object/:id/related/:childObject/:childField
 * ("View All"): same paging, sorting and search as the list endpoint.
 */
export interface RelatedListPage extends RecordListResponse {
  relatedList: RelatedListInfo;
}

/** Records of one object (and, for lookups, one field) touched by a delete. */
export interface DeleteImpact {
  objectApiName: string;
  labelJa: string;
  labelEn: string;
  pluralJa: string;
  pluralEn: string;
  /** The lookup / master-detail field of `objectApiName` that points at a deleted record. */
  fieldApiName: string;
  fieldLabelJa: string;
  fieldLabelEn: string;
  count: number;
}

/** Response of GET /records/:object/:id/delete-preview (for the confirmation dialog). */
export interface RecordDeletePreview {
  /** False when `blocking` is not empty (the delete would answer 409). */
  canDelete: boolean;
  /** Detail records deleted with the record (master-detail, all levels), by object. */
  cascade: DeleteImpact[];
  /** Records whose lookup is cleared (on_delete = clear). */
  cleared: DeleteImpact[];
  /** Records whose lookup forbids the delete (on_delete = restrict). */
  blocking: DeleteImpact[];
}

/** Response of DELETE /records/:object/:id. */
export interface RecordDeleteResult {
  id: string;
  objectApiName: string;
  name: string;
  /** Shared by every record deleted by this request (kept for a future undelete). */
  deleteBatchId: string;
  /** All records deleted, this one included. */
  deletedCount: number;
  cascade: DeleteImpact[];
  cleared: DeleteImpact[];
  /** What happened, ready to show (e.g. "… 3件のプロジェクトも削除されました"). */
  message: LocalizedText;
}

/**
 * "プロジェクト 3件、タスク 1件" / "3 Projects, 1 Task" — the object labels
 * of impacts with their counts, summed by object (an object can be reached
 * through two fields).
 */
export function summarizeDeleteImpacts(impacts: readonly DeleteImpact[]): LocalizedText {
  const byObject = new Map<string, DeleteImpact>();
  for (const i of impacts) {
    const seen = byObject.get(i.objectApiName);
    byObject.set(i.objectApiName, seen ? { ...seen, count: seen.count + i.count } : i);
  }
  const items = [...byObject.values()];
  return {
    ja: items.map((i) => `${i.labelJa} ${i.count}件`).join('、'),
    en: items.map((i) => `${i.count} ${i.count === 1 ? i.labelEn : i.pluralEn}`).join(', '),
  };
}
