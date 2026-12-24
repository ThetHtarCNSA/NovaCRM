import type {
  RecordDescribeField,
  RecordDetail,
  RecordHistoryEntry,
  RecordObjectDescribe,
  RecordPicklistValue,
  RelatedListInfo,
} from '@novacrm/shared';

/** How many fields the highlights panel shows (Salesforce compact layout). */
export const HIGHLIGHT_FIELD_COUNT = 4;

/** The highlights panel: the first non-name fields of the page layout, in layout order. */
export function highlightFields(
  describe: Pick<RecordObjectDescribe, 'fields'>,
  count = HIGHLIGHT_FIELD_COUNT,
): RecordDescribeField[] {
  return describe.fields
    .filter((f) => f.layoutOrder !== null && !f.isNameField)
    .sort((a, b) => a.layoutOrder! - b.layoutOrder!)
    .slice(0, count);
}

/** The Details section: every field on the page layout, in layout order. */
export function layoutFields(
  describe: Pick<RecordObjectDescribe, 'fields'>,
): RecordDescribeField[] {
  return describe.fields
    .filter((f) => f.layoutOrder !== null)
    .sort((a, b) => a.layoutOrder! - b.layoutOrder!);
}

/** Whether 「所有者の変更」 is offered: object edit permission, and OwnerId visible and not read-only (it is on details). */
export function canChangeOwner(
  describe: Pick<RecordObjectDescribe, 'permissions' | 'fields' | 'ownerFollowsMaster'>,
): boolean {
  const field = describe.fields.find((f) => f.systemColumn === 'owner_id');
  return (
    describe.permissions.edit &&
    !describe.ownerFollowsMaster &&
    field !== undefined &&
    !field.readOnly
  );
}

/**
 * Whether a field is custom: the describe's `isCustom` (field_definitions.is_custom);
 * only when it is missing, the api_name's last three characters are "__c".
 */
export function isCustomField(field: { apiName: string; isCustom?: boolean | null }): boolean {
  if (typeof field.isCustom === 'boolean') return field.isCustom;
  return field.apiName.slice(-3) === '__c';
}

// --- Opportunity stage path --------------------------------------------------------------

export const STAGE_PATH_OBJECT = 'Opportunity';
export const STAGE_FIELD = 'StageName';
export const CLOSED_WON = 'ClosedWon';
export const CLOSED_LOST = 'ClosedLost';
/** Key of the final step that stands for both closed stages. */
export const CLOSED_STEP = '__closed__';

export type StageStepStatus =
  /** Before the current stage (shown with ✓). */
  | 'complete'
  | 'current'
  | 'upcoming'
  /** The final step of a won / lost opportunity. */
  | 'won'
  | 'lost';

export interface StageStep {
  /** The stage's picklist api_name, or CLOSED_STEP for the final step. */
  key: string;
  /** The picklist value of an open stage; null for the final step. */
  value: RecordPicklistValue | null;
  status: StageStepStatus;
}

export interface StagePath {
  steps: StageStep[];
  /** The stored stage (api_name); null when blank. */
  current: string | null;
  closed: 'won' | 'lost' | null;
}

const isClosedStage = (apiName: string) => apiName === CLOSED_WON || apiName === CLOSED_LOST;

/** The stage field, when this object shows a stage path (Opportunity with a visible StageName picklist). */
export function stagePathField(
  describe: Pick<RecordObjectDescribe, 'apiName' | 'fields'>,
): RecordDescribeField | null {
  if (describe.apiName !== STAGE_PATH_OBJECT) return null;
  const field = describe.fields.find((f) => f.apiName === STAGE_FIELD);
  return field?.type === 'picklist' ? field : null;
}

/**
 * The steps of the path: the active open stages in picklist order (plus the
 * stored one if it was deactivated), then one final step for 成約 / 失注.
 * A closed opportunity shows only its final step as won (green) or lost
 * (red): the open stages before it are not marked complete.
 */
export function buildStagePath(field: RecordDescribeField, stored: unknown): StagePath {
  const current = typeof stored === 'string' && stored !== '' ? stored : null;
  const open = field.picklistValues.filter(
    (v) => !isClosedStage(v.apiName) && (v.isActive || v.apiName === current),
  );
  const closed = current === CLOSED_WON ? 'won' : current === CLOSED_LOST ? 'lost' : null;
  const currentIndex = closed ? -1 : open.findIndex((v) => v.apiName === current);

  const steps: StageStep[] = open.map((value, index) => ({
    key: value.apiName,
    value,
    status:
      closed !== null || currentIndex === -1
        ? 'upcoming'
        : index < currentIndex
          ? 'complete'
          : index === currentIndex
            ? 'current'
            : 'upcoming',
  }));
  steps.push({ key: CLOSED_STEP, value: null, status: closed ?? 'upcoming' });
  return { steps, current, closed };
}

/** The closed stages an admin has defined (in picklist order), for the 成約 / 失注 choice. */
export function closedStages(field: RecordDescribeField): RecordPicklistValue[] {
  return field.picklistValues.filter((v) => isClosedStage(v.apiName) && v.isActive);
}

/**
 * The step 「フェーズを完了」 moves to: the next open stage, or the final step
 * (which asks 成約 / 失注) after the last open stage. A blank stage starts at
 * the first step. A closed opportunity has no next step (null).
 */
export function nextStageStep(path: StagePath): string | null {
  if (path.closed) return null;
  const index = path.steps.findIndex((s) => s.status === 'current');
  return path.steps[index + 1]?.key ?? null;
}

/** The PATCH body that changes only the stage. */
export function stageUpdateBody(stage: string): { data: Record<string, string> } {
  return { data: { [STAGE_FIELD]: stage } };
}

/** Whether the caller may change the stage from the path (object edit + field not read-only). */
export function canChangeStage(
  describe: Pick<RecordObjectDescribe, 'permissions'>,
  field: Pick<RecordDescribeField, 'readOnly'>,
): boolean {
  return describe.permissions.edit && !field.readOnly;
}

/** The stored stage of a record. */
export function storedStage(record: Pick<RecordDetail, 'fields'>): unknown {
  return record.fields[STAGE_FIELD]?.value ?? null;
}

// --- related lists ------------------------------------------------------------------------

/**
 * Whether a related list offers 「+ 新規」: the caller may create child records
 * and may set the field that links them to this record (a field read-only by
 * FLS would leave the new record without its parent).
 */
export function canCreateRelated(
  info: Pick<RelatedListInfo, 'canCreate' | 'fieldApiName'>,
  child: Pick<RecordObjectDescribe, 'fields'>,
): boolean {
  const link = child.fields.find((f) => f.apiName === info.fieldApiName);
  return info.canCreate && link !== undefined && !link.readOnly;
}

// --- field history ------------------------------------------------------------------------

/** What the 変更内容 column of a history row says. */
export type HistoryChange =
  /** The "Created." row. */
  | { kind: 'message'; text: string }
  /** Long text, rich text, encrypted text: only that it changed. */
  | { kind: 'changed' }
  | { kind: 'values'; from: HistoryValue; to: HistoryValue };

/** `hidden`: a related record of an object the caller may not read. */
export type HistoryValue = { kind: 'text'; text: string } | { kind: 'blank' } | { kind: 'hidden' };

function historyValue(value: RecordHistoryEntry['oldValue']): HistoryValue {
  if (value === null) return { kind: 'blank' };
  if (value.display === null) return { kind: 'hidden' };
  return value.display === '' ? { kind: 'blank' } : { kind: 'text', text: value.display };
}

export function historyChange(
  entry: Pick<RecordHistoryEntry, 'message' | 'valuesRecorded' | 'oldValue' | 'newValue'>,
  locale: string,
): HistoryChange {
  if (entry.message) {
    return { kind: 'message', text: locale === 'en' ? entry.message.en : entry.message.ja };
  }
  if (!entry.valuesRecorded) return { kind: 'changed' };
  return { kind: 'values', from: historyValue(entry.oldValue), to: historyValue(entry.newValue) };
}
