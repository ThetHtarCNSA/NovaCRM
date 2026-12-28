import { type Kysely, sql } from 'kysely';

/**
 * Milestone 6-D: activities (ToDos and events) and the profile permission
 * 「活動の編集」.
 *
 * - profiles.edit_activities: on for admin profiles and Standard User, off for
 *   Read Only and any other profile.
 * - activities: one table for both kinds, so a record's timeline is one query;
 *   check constraints keep the columns of the other kind empty. All-day
 *   events store dates only, others instants. related_id = 関連先 (any
 *   record), who_id = 名前 (a Contact or Lead, checked by the API).
 *   Activities of a soft-deleted record stay (hidden by the API).
 * - The roll-up of a Contact's activities to its Account is not stored: it is
 *   read through Contact.Account.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table profiles add column edit_activities boolean not null default false
  `.execute(db);
  await sql`
    update profiles set edit_activities = true where is_admin or api_name = 'standard_user'
  `.execute(db);

  await sql`
    create table activities (
      id           uuid primary key default uuid_generate_v7(),
      tenant_id    uuid not null references tenants (id) on delete cascade,
      kind         text not null check (kind in ('task', 'event')),
      subject      text not null check (char_length(subject) between 1 and 255),
      description  text not null default '' check (char_length(description) <= 32000),
      related_id   uuid,
      who_id       uuid,
      assignee_id  uuid not null,
      due_date     date,
      status       text check (status in ('not_started', 'in_progress', 'completed')),
      priority     text check (priority in ('high', 'normal', 'low')),
      completed_at timestamptz,
      all_day      boolean,
      start_at     timestamptz,
      end_at       timestamptz,
      start_date   date,
      end_date     date,
      location     text check (char_length(location) <= 255),
      created_by   uuid not null,
      created_at   timestamptz not null default now(),
      updated_by   uuid not null,
      updated_at   timestamptz not null default now(),
      constraint activities_task_columns check (
        kind <> 'task' or (
          status is not null and priority is not null
          and (status = 'completed') = (completed_at is not null)
          and num_nonnulls(all_day, start_at, end_at, start_date, end_date, location) = 0
        )
      ),
      constraint activities_event_columns check (
        kind <> 'event' or (
          num_nonnulls(due_date, status, priority, completed_at) = 0
          and all_day is not null and location is not null
          and case when all_day
            then num_nonnulls(start_at, end_at) = 0 and num_nonnulls(start_date, end_date) = 2
                 and end_date >= start_date
            else num_nonnulls(start_date, end_date) = 0 and num_nonnulls(start_at, end_at) = 2
                 and end_at > start_at
          end
        )
      ),
      foreign key (tenant_id, related_id) references records (tenant_id, id) on delete cascade,
      foreign key (tenant_id, who_id) references records (tenant_id, id) on delete cascade,
      foreign key (tenant_id, assignee_id) references users (tenant_id, id),
      foreign key (tenant_id, created_by) references users (tenant_id, id),
      foreign key (tenant_id, updated_by) references users (tenant_id, id)
    )
  `.execute(db);
  await sql`create index activities_related_idx on activities (tenant_id, related_id)`.execute(db);
  await sql`create index activities_who_idx on activities (tenant_id, who_id)`.execute(db);
  await sql`
    create index activities_assignee_idx on activities (tenant_id, assignee_id, status, due_date)
  `.execute(db);
  await sql`
    create trigger activities_set_updated_at
    before update on activities
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`alter table activities enable row level security`.execute(db);
  await sql`
    create policy tenant_isolation on activities
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on activities to novacrm_app_rw`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists activities`.execute(db);
  await sql`alter table profiles drop column if exists edit_activities`.execute(db);
}
