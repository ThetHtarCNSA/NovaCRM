import { type ActivitySection, tenantToday } from '@novacrm/shared';
import { type RawBuilder, sql, type Transaction } from 'kysely';
import type { Database } from '../../database/database';

type Trx = Transaction<Database>;

/** One activity with the records it belongs to. Dates are text ("YYYY-MM-DD"). */
export interface ActivityRow {
  id: string;
  kind: 'task' | 'event';
  subject: string;
  description: string;
  related_id: string | null;
  who_id: string | null;
  assignee_id: string;
  due_date: string | null;
  status: 'not_started' | 'in_progress' | 'completed' | null;
  priority: 'high' | 'normal' | 'low' | null;
  completed_at: Date | null;
  all_day: boolean | null;
  start_at: Date | null;
  end_at: Date | null;
  start_date: string | null;
  end_date: string | null;
  location: string | null;
  created_by: string;
  created_at: Date;
  related_name: string | null;
  related_object_id: string | null;
  related_deleted: boolean | null;
  who_name: string | null;
  who_object_id: string | null;
  who_deleted: boolean | null;
}

/** `a` = activity, `rel` = 関連先, `who` = 名前. */
const FROM = sql`
  activities a
  left join records rel on rel.id = a.related_id
  left join records who on who.id = a.who_id
`;

const COLUMNS = sql`
  a.id, a.kind, a.subject, a.description, a.related_id, a.who_id, a.assignee_id,
  a.due_date::text as due_date, a.status, a.priority, a.completed_at,
  a.all_day, a.start_at, a.end_at, a.start_date::text as start_date,
  a.end_date::text as end_date, a.location, a.created_by, a.created_at,
  rel.name as related_name, rel.object_id as related_object_id, rel.is_deleted as related_deleted,
  who.name as who_name, who.object_id as who_object_id, who.is_deleted as who_deleted
`;

/** Who looks: `objectIds` = readable objects with Allow Activities on. */
export interface Viewer {
  userId: string;
  isAdmin: boolean;
}

/**
 * Whether the viewer sees the activity: through its 関連先, else its 名前,
 * else (private) only its assignee, its creator and admins.
 */
function visibleTo(viewer: Viewer, objectIds: string[]): RawBuilder<boolean> {
  return sql<boolean>`
    case
      when a.related_id is not null
        then not rel.is_deleted and rel.object_id = any (${objectIds}::uuid[])
      when a.who_id is not null
        then not who.is_deleted and who.object_id = any (${objectIds}::uuid[])
      else ${viewer.isAdmin}::boolean
        or a.assignee_id = ${viewer.userId} or a.created_by = ${viewer.userId}
    end
  `;
}

/**
 * Activities of a record: it is their 関連先 or 名前. `contactsOf` adds those
 * of an account's contacts (live contacts whose Account is the record now).
 */
export function ofRecord(
  recordId: string,
  contactsOf: { contactObjectId: string; accountField: string } | null,
): RawBuilder<boolean> {
  const contacts = contactsOf
    ? sql`
        union all
        select c.id from records c
        where c.object_id = ${contactsOf.contactObjectId} and not c.is_deleted
          and c.data @> ${JSON.stringify({ [contactsOf.accountField]: recordId })}::jsonb
      `
    : sql``;
  // Two index scans (related_id, who_id) instead of an OR.
  return sql<boolean>`
    a.id in (
      with targets (id) as materialized (select ${recordId}::uuid ${contacts})
      select x.id from activities x where x.related_id in (select id from targets)
      union
      select x.id from activities x where x.who_id in (select id from targets)
    )
  `;
}

/** The caller's ToDos that are not completed. */
export function openTasksOf(userId: string): RawBuilder<boolean> {
  return sql<boolean>`
    a.assignee_id = ${userId} and a.status in ('not_started', 'in_progress')
  `;
}

/** Objects of the records that decide who sees the matching activities. */
export async function anchorObjectIds(trx: Trx, where: RawBuilder<boolean>): Promise<string[]> {
  const { rows } = await sql<{ object_id: string }>`
    select distinct r.object_id
    from activities a join records r on r.id = coalesce(a.related_id, a.who_id)
    where ${where}
  `.execute(trx);
  return rows.map((r) => r.object_id);
}

export async function findActivity(
  trx: Trx,
  id: string,
  lock = false,
): Promise<ActivityRow | undefined> {
  const { rows } = await sql<ActivityRow>`
    select ${COLUMNS} from ${FROM} where a.id = ${id} ${lock ? sql`for update of a` : sql``}
  `.execute(trx);
  return rows[0];
}

export async function listOpenTasks(
  trx: Trx,
  viewer: Viewer,
  objectIds: string[],
  limit: number,
): Promise<{ rows: ActivityRow[]; totalCount: number }> {
  const { rows } = await sql<ActivityRow & { total: string }>`
    select ${COLUMNS}, count(*) over () as total
    from ${FROM}
    where ${openTasksOf(viewer.userId)} and ${visibleTo(viewer, objectIds)}
    order by a.due_date nulls last, a.id
    limit ${limit}
  `.execute(trx);
  return { rows, totalCount: Number(rows[0]?.total ?? 0) };
}

/** Sort key of ToDos without a due date: after everything else. */
const NO_DATE_KEY = 999_999_999_999_999_999n;

/** Cursor of a timeline: sort key (microseconds since 1970) and id of the last row. */
export const TIMELINE_CURSOR =
  /^-?\d{1,18}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * One section of a timeline. Upcoming (nearest first): open ToDos by due
 * date, overdue ones included, and events that have not ended by start. Past
 * (newest first): completed ToDos by completion, ended events by end.
 * Dates begin at midnight in `timeZone`; an all-day event ends with its last day.
 */
export async function listTimeline(
  trx: Trx,
  viewer: Viewer,
  objectIds: string[],
  opts: {
    where: RawBuilder<boolean>;
    section: ActivitySection;
    now: Date;
    timeZone: string;
    limit: number;
    after: string | null;
  },
): Promise<{ rows: (ActivityRow & { sort_key: string })[]; totalCount: number }> {
  const midnight = (date: RawBuilder<unknown>) =>
    sql`(${date}::timestamp at time zone ${opts.timeZone})`;
  const upcoming = sql<boolean>`
    case
      when a.kind = 'task' then a.status <> 'completed'
      when a.all_day then a.end_date >= ${tenantToday(opts.now, opts.timeZone)}::date
      else a.end_at > ${opts.now}
    end
  `;
  const isUpcoming = opts.section === 'upcoming';
  const at = isUpcoming
    ? sql`case
        when a.kind = 'task' then ${midnight(sql`a.due_date`)}
        when a.all_day then ${midnight(sql`a.start_date`)}
        else a.start_at
      end`
    : sql`case
        when a.kind = 'task' then a.completed_at
        when a.all_day then ${midnight(sql`(a.end_date + 1)`)}
        else a.end_at
      end`;
  const key = sql`
    coalesce((extract(epoch from ${at}) * 1000000)::bigint, ${String(NO_DATE_KEY)}::bigint)
  `;
  const matches = sql<boolean>`
    ${opts.where} and ${isUpcoming ? upcoming : sql`not (${upcoming})`}
    and ${visibleTo(viewer, objectIds)}
  `;
  const [afterKey, afterId] = opts.after?.split('|') ?? [];
  const page = afterKey
    ? sql`where (t.sort_key, t.id) ${isUpcoming ? sql`>` : sql`<`} (${afterKey}::bigint, ${afterId}::uuid)`
    : sql``;
  const dir = isUpcoming ? sql`asc` : sql`desc`;
  const { rows } = await sql<ActivityRow & { sort_key: string }>`
    select * from (select ${COLUMNS}, ${key} as sort_key from ${FROM} where ${matches}) t
    ${page}
    order by t.sort_key ${dir}, t.id ${dir}
    limit ${opts.limit}
  `.execute(trx);
  const count = await sql<{ n: string }>`
    select count(*) as n from ${FROM} where ${matches}
  `.execute(trx);
  return { rows, totalCount: Number(count.rows[0]!.n) };
}
