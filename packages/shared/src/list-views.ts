import { z } from 'zod';
import type { FieldTypeKey } from './field-types';
import { FILTER_LOGIC_MAX_LENGTH } from './filter-logic';
import { FILTER_LIMITS, type FilterCondition, filterConditionSchema } from './filters';
import type { RecordDetail } from './records';

/*
 * List views (milestone 6-E): which records of an object a list shows
 * (filter), with which columns and order, and as a table or a Kanban board.
 */

/** Always there, never stored: すべての… / 自分の… / 最近参照したデータ. */
export const BUILT_IN_LIST_VIEWS = ['all', 'mine', 'recent'] as const;
export type BuiltInListView = (typeof BUILT_IN_LIST_VIEWS)[number];

export const isBuiltInListView = (key: string): key is BuiltInListView =>
  (BUILT_IN_LIST_VIEWS as readonly string[]).includes(key);

export const LIST_VIEW_LIMITS = {
  nameMaxLength: 80,
  maxColumns: 15,
  /** A user's own views per object. */
  maxPerUser: 100,
  /** Cards of a Kanban column loaded at once. */
  kanbanPageSize: 50,
  /** Most rows of a CSV export. */
  exportMaxRows: 10_000,
} as const;

export const LIST_VIEW_DISPLAYS = ['table', 'kanban'] as const;
export type ListViewDisplay = (typeof LIST_VIEW_DISPLAYS)[number];

/** Types that cannot be a column (too long for a cell). */
const NON_COLUMN_TYPES: readonly FieldTypeKey[] = ['long_text_area', 'rich_text_area'];
export const canBeListColumn = (type: FieldTypeKey) => !NON_COLUMN_TYPES.includes(type);

const fieldName = z.string().trim().min(1).max(100);

export const listViewSchema = z.strictObject({
  name: z.string().trim().min(1).max(LIST_VIEW_LIMITS.nameMaxLength),
  /** Everybody sees it; only admins may share, change or delete a shared view. */
  shared: z.boolean().default(false),
  conditions: z.array(filterConditionSchema).max(FILTER_LIMITS.maxConditions).default([]),
  /** "1 AND (2 OR 3)"; null = every condition. */
  logic: z
    .string()
    .trim()
    .max(FILTER_LOGIC_MAX_LENGTH)
    .nullable()
    .default(null)
    .transform((v) => v || null),
  columns: z.array(fieldName).min(1).max(LIST_VIEW_LIMITS.maxColumns),
  sort: z
    .strictObject({ field: fieldName, dir: z.enum(['asc', 'desc']) })
    .nullable()
    .default(null),
  /** Defaults of the Kanban display; null = chosen by defaultKanbanFields(). */
  kanban: z
    .strictObject({
      groupBy: fieldName.nullable().default(null),
      sumField: fieldName.nullable().default(null),
    })
    .default({ groupBy: null, sumField: null }),
});
export type ListViewInput = z.output<typeof listViewSchema>;

export const renameListViewSchema = listViewSchema.pick({ name: true });
export type RenameListViewInput = z.output<typeof renameListViewSchema>;

/**
 * - needs_fix: a filter condition uses a deleted field (or is not valid any more);
 * - no_access: a condition uses a field the caller may not see.
 * The records are not shown then: leaving the condition out would show others.
 */
export type ListViewStatus = 'ok' | 'needs_fix' | 'no_access';

/** A stored condition; `field` is null when it was deleted or the caller cannot see it. */
export interface ListViewCondition extends Omit<FilterCondition, 'field'> {
  field: string | null;
  status: ListViewStatus;
}

export interface ListView {
  id: string;
  name: string;
  shared: boolean;
  /** The caller may change, rename and delete it. */
  editable: boolean;
  status: ListViewStatus;
  conditions: ListViewCondition[];
  logic: string | null;
  /** Visible fields only. */
  columns: string[];
  sort: { field: string; dir: 'asc' | 'desc' } | null;
  kanban: { groupBy: string | null; sumField: string | null };
}

/** GET /records/:object/list-views: the caller's own views and the shared ones, by name. */
export interface ListViewsResponse {
  views: ListView[];
  /** The view this user used last on the object ('all' at first). */
  last: { view: string; display: ListViewDisplay };
}

/** PUT /records/:object/list-views/last */
export const lastListViewSchema = z.strictObject({
  view: z.union([z.enum(BUILT_IN_LIST_VIEWS), z.uuid()]),
  display: z.enum(LIST_VIEW_DISPLAYS).default('table'),
});
export type LastListViewInput = z.output<typeof lastListViewSchema>;

/** GET /metadata/objects/:object/fields/:field/list-views: what deleting the field changes. */
export interface FieldListViewUsage {
  id: string;
  name: string;
  shared: boolean;
  /** In the request's language. */
  ownerName: string;
  /** A filter uses the field: the view needs fixing after the delete. */
  inFilter: boolean;
}

/** Column of the Kanban board without a value; no picklist value can have this API name. */
export const KANBAN_BLANK = '';

export interface KanbanColumn {
  /** Picklist API name, or KANBAN_BLANK. */
  value: string;
  labelJa: string;
  labelEn: string;
  /** Inactive (or undefined) values are only there while records have them. */
  isActive: boolean;
  /** All records of the column, not only the loaded cards. */
  count: number;
  /** Decimal string and its display; null without a sum field. */
  sum: string | null;
  sumDisplay: string | null;
  records: RecordDetail[];
  /** Pass as `cursor` with `column` for more cards. */
  nextCursor: string | null;
}

/** GET /records/:object/kanban?view=&q=&groupBy=&sumField= */
export interface KanbanResponse {
  groupBy: string;
  sumField: string | null;
  totalCount: number;
  columns: KanbanColumn[];
}

type KanbanField = {
  apiName: string;
  type: FieldTypeKey;
  layoutOrder: number | null;
  rollUpResultType?: string | null;
};

export const isKanbanGroupField = (field: Pick<KanbanField, 'type'>) => field.type === 'picklist';
export const isKanbanSumField = (field: Pick<KanbanField, 'type' | 'rollUpResultType'>) =>
  field.type === 'currency' ||
  (field.type === 'roll_up_summary' && field.rollUpResultType === 'currency');

/**
 * What a board shows until the user chooses: Stage of an Opportunity, else the
 * first picklist of the page layout; Amount, else the first currency field.
 * `fields` must hold visible fields only.
 */
export function defaultKanbanFields(fields: readonly KanbanField[]): {
  groupBy: string | null;
  sumField: string | null;
} {
  const pick = (preferred: string, accepts: (field: KanbanField) => boolean): string | null => {
    const candidates = fields
      .filter(accepts)
      .sort((a, b) => (a.layoutOrder ?? Infinity) - (b.layoutOrder ?? Infinity) || 0);
    return (candidates.find((f) => f.apiName === preferred) ?? candidates[0])?.apiName ?? null;
  };
  return {
    groupBy: pick('StageName', isKanbanGroupField),
    sumField: pick('Amount', isKanbanSumField),
  };
}
