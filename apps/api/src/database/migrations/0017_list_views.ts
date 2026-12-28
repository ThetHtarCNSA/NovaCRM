import { type Kysely, sql } from 'kysely';

/**
 * Milestone 6-E: list views, and the profile permission 「データのエクスポート」.
 *
 * - profiles.export_data: on for admin profiles and Standard User, off for
 *   Read Only and any other profile. Also for report exports (6-F).
 * - list_views: a user's own view (shared = false) or one everybody sees
 *   (shared = true). The built-in views (all / mine / recent) are not stored.
 * - list_view_columns / list_view_filters reference field_definitions, so
 *   deleting a field (in any way) takes it out of the columns, while a filter
 *   on it keeps its row with field_id null: the view then "needs fixing"
 *   instead of silently showing other records. sort and Kanban fields become null.
 * - user_list_view_state: the view each user used last, per object.
 */
const TABLES = ['list_views', 'list_view_columns', 'list_view_filters', 'user_list_view_state'];

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table profiles add column export_data boolean not null default false`.execute(db);
  await sql`
    update profiles set export_data = true where is_admin or api_name = 'standard_user'
  `.execute(db);

  await sql`
    create table list_views (
      id                     uuid primary key default uuid_generate_v7(),
      tenant_id              uuid not null references tenants (id) on delete cascade,
      object_id              uuid not null,
      owner_id               uuid not null,
      name                   text not null check (char_length(name) between 1 and 80),
      shared                 boolean not null default false,
      filter_logic           text check (char_length(filter_logic) <= 255),
      sort_field_id          uuid,
      sort_dir               text not null default 'asc' check (sort_dir in ('asc', 'desc')),
      kanban_group_field_id  uuid,
      kanban_sum_field_id    uuid,
      created_at             timestamptz not null default now(),
      updated_at             timestamptz not null default now(),
      unique (tenant_id, id),
      unique (tenant_id, object_id, id),
      foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
        on delete cascade,
      foreign key (tenant_id, owner_id) references users (tenant_id, id) on delete cascade,
      foreign key (tenant_id, object_id, sort_field_id)
        references field_definitions (tenant_id, object_id, id) on delete set null (sort_field_id),
      foreign key (tenant_id, object_id, kanban_group_field_id)
        references field_definitions (tenant_id, object_id, id)
        on delete set null (kanban_group_field_id),
      foreign key (tenant_id, object_id, kanban_sum_field_id)
        references field_definitions (tenant_id, object_id, id)
        on delete set null (kanban_sum_field_id)
    )
  `.execute(db);
  await sql`
    create trigger list_views_set_updated_at
    before update on list_views
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`create index list_views_owner_idx on list_views (tenant_id, owner_id)`.execute(db);

  await sql`
    create table list_view_columns (
      tenant_id    uuid not null references tenants (id) on delete cascade,
      list_view_id uuid not null,
      object_id    uuid not null,
      field_id     uuid not null,
      sort_order   integer not null,
      primary key (tenant_id, list_view_id, field_id),
      foreign key (tenant_id, object_id, list_view_id)
        references list_views (tenant_id, object_id, id) on delete cascade,
      foreign key (tenant_id, object_id, field_id)
        references field_definitions (tenant_id, object_id, id) on delete cascade
    )
  `.execute(db);
  await sql`
    create index list_view_columns_field_idx on list_view_columns (tenant_id, field_id)
  `.execute(db);

  await sql`
    create table list_view_filters (
      tenant_id    uuid not null references tenants (id) on delete cascade,
      list_view_id uuid not null,
      object_id    uuid not null,
      position     integer not null check (position >= 1),
      field_id     uuid,
      operator     text not null,
      filter_values jsonb not null default '[]'::jsonb
        check (jsonb_typeof(filter_values) = 'array'),
      primary key (tenant_id, list_view_id, position),
      foreign key (tenant_id, object_id, list_view_id)
        references list_views (tenant_id, object_id, id) on delete cascade,
      foreign key (tenant_id, object_id, field_id)
        references field_definitions (tenant_id, object_id, id) on delete set null (field_id)
    )
  `.execute(db);
  await sql`
    create index list_view_filters_field_idx on list_view_filters (tenant_id, field_id)
  `.execute(db);

  await sql`
    create table user_list_view_state (
      tenant_id    uuid not null references tenants (id) on delete cascade,
      user_id      uuid not null,
      object_id    uuid not null,
      built_in     text check (built_in in ('all', 'mine', 'recent')),
      list_view_id uuid,
      display      text not null default 'table' check (display in ('table', 'kanban')),
      primary key (tenant_id, user_id, object_id),
      check (num_nonnulls(built_in, list_view_id) = 1),
      foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
      foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
        on delete cascade,
      foreign key (tenant_id, object_id, list_view_id)
        references list_views (tenant_id, object_id, id) on delete cascade
    )
  `.execute(db);
  await sql`
    create index user_list_view_state_view_idx on user_list_view_state (tenant_id, list_view_id)
  `.execute(db);

  for (const table of TABLES) {
    const name = sql.table(table);
    await sql`alter table ${name} enable row level security`.execute(db);
    await sql`
      create policy tenant_isolation on ${name}
      using (tenant_id = current_tenant_id())
      with check (tenant_id = current_tenant_id())
    `.execute(db);
    await sql`grant select, insert, update, delete on ${name} to novacrm_app_rw`.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of [...TABLES].reverse()) {
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
  }
  await sql`alter table profiles drop column if exists export_data`.execute(db);
}
