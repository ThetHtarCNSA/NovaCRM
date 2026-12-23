import {
  type DeleteImpact,
  type RecordDeletePreview,
  type RecordDeleteResult,
  summarizeDeleteImpacts,
} from '@novacrm/shared';

/** "タスク 2件、サブタスク 4件" in the UI locale; null when there is nothing. */
export function impactText(impacts: readonly DeleteImpact[], locale: string): string | null {
  if (impacts.length === 0) return null;
  const text = summarizeDeleteImpacts(impacts);
  return locale === 'en' ? text.en : text.ja;
}

/** The lines of the delete confirmation dialog (null = not shown), from the delete preview. */
export function deletePreviewLines(
  preview: RecordDeletePreview,
  locale: string,
): { cascade: string | null; cleared: string | null; blocking: string | null } {
  return {
    cascade: impactText(preview.cascade, locale),
    cleared: impactText(preview.cleared, locale),
    blocking: impactText(preview.blocking, locale),
  };
}

/** What the success message says: the record name, and the details deleted with it. */
export function deletedMessageParams(
  result: Pick<RecordDeleteResult, 'name' | 'cascade'>,
  locale: string,
): { name: string; details: string | null } {
  return { name: result.name, details: impactText(result.cascade, locale) };
}

/** API paths of the delete preview and the delete itself. */
export function recordDeletePaths(objectApiName: string, id: string) {
  const base = `/records/${encodeURIComponent(objectApiName)}/${encodeURIComponent(id)}`;
  return { preview: `${base}/delete-preview`, delete: base };
}
