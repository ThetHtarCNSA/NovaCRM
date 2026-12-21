import { type Kysely, sql } from 'kysely';

/**
 * Milestone 3-A: metadata schema.
 *
 * - object_definitions: the remaining columns of CLAUDE.md §5.2 (record name,
 *   auto number, optional features, classification, deployment, search, help,
 *   color). The is_custom CHECK is rewritten with right(api_name, 3) = '__c'
 *   (a plain suffix test; no LIKE, where `_` is a wildcard).
 * - field_definitions, picklist_values, page_layouts, page_layout_items:
 *   new tenant tables with RLS.
 * - field_permissions (created in 0002) now references field_definitions.
 * - The record-name field of an object (is_name_field) is protected: it cannot
 *   be deleted, lose its flag, or be removed from a page layout. Deleting the
 *   whole object (or layout) still cascades.
 */

const FIELD_TYPES = [
  'auto_number',
  'formula',
  'roll_up_summary',
  'lookup',
  'master_detail',
  'external_lookup',
  'checkbox',
  'currency',
  'date',
  'datetime',
  'email',
  'geolocation',
  'number',
  'percent',
  'phone',
  'picklist',
  'multi_picklist',
  'text',
  'text_area',
  'long_text_area',
  'rich_text_area',
  'encrypted_text',
  'time',
  'url',
];

const NEW_TABLES = ['field_definitions', 'picklist_values', 'page_layouts', 'page_layout_items'];

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- object_definitions: remaining columns -------------------------------------
  // Defaults follow Salesforce's "New Custom Object" page; standard objects are
  // switched on below and by provisionTenant().
  await sql`
    alter table object_definitions
      add column record_name_label_ja text not null default '名前',
      add column record_name_label_en text not null default 'Name',
      add column record_name_type     text not null default 'text'
                                      check (record_name_type in ('text', 'auto_number')),
      add column auto_number_format   text,
      add column auto_number_next     bigint not null default 1 check (auto_number_next >= 0),
      add column allow_reports         boolean not null default false,
      add column allow_activities      boolean not null default false,
      add column track_field_history   boolean not null default false,
      add column allow_chatter         boolean not null default false,
      add column allow_sharing         boolean not null default true,
      add column allow_bulk_api        boolean not null default true,
      add column allow_streaming_api   boolean not null default true,
      add column deployment_status     text not null default 'in_development'
                                       check (deployment_status in ('in_development', 'deployed')),
      add column allow_search          boolean not null default false,
      add column notes_and_attachments boolean not null default false,
      add column has_tab               boolean not null default false,
      add column help_type             text not null default 'standard'
                                       check (help_type in ('standard', 'url')),
      add column help_url              text,
      add column color                 text check (color ~ '^#[0-9A-Fa-f]{6}$'),
      add constraint object_definitions_auto_number_check check (
        record_name_type <> 'auto_number' or coalesce(auto_number_format ~ '\\{0+\\}', false)
      ),
      add constraint object_definitions_help_url_check check (
        help_type <> 'url' or coalesce(help_url ~ '^https?://', false)
      )
  `.execute(db);

  await sql`alter table object_definitions drop constraint object_definitions_check`.execute(db);
  await sql`
    alter table object_definitions add constraint object_definitions_is_custom_check
    check (is_custom = (right(api_name, 3) = '__c'))
  `.execute(db);

  // Standard objects that already exist are live, searchable and reportable.
  await sql`
    update object_definitions set
      deployment_status = 'deployed', allow_reports = true, allow_activities = true,
      track_field_history = true, allow_search = true, notes_and_attachments = true,
      has_tab = true
    where not is_custom
  `.execute(db);

  // --- field_definitions ------------------------------------------------------------
  await sql`
    create table field_definitions (
      id             uuid primary key default uuid_generate_v7(),
      tenant_id      uuid not null references tenants (id) on delete cascade,
      object_id      uuid not null,
      api_name       text not null check (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,79}$'),
      label_ja       text not null,
      label_en       text not null,
      type           text not null check (type in (${sql.join(FIELD_TYPES.map((t) => sql.lit(t)))})),
      is_custom      boolean not null default false,
      is_name_field  boolean not null default false,
      required       boolean not null default false,
      "unique"       boolean not null default false,
      case_sensitive boolean not null default false,
      external_id    boolean not null default false,
      default_value  text,
      length         integer check (length between 1 and 131072),
      decimal_places integer check (decimal_places between 0 and 18),
      visible_lines  integer check (visible_lines between 1 and 50),
      description    text,
      help_text      text,
      track_history  boolean not null default false,
      sort_order     integer not null default 0,
      in_layout      boolean not null default true,
      config         jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
      created_at     timestamptz not null default now(),
      updated_at     timestamptz not null default now(),
      unique (tenant_id, id),
      unique (tenant_id, object_id, id),
      unique (tenant_id, object_id, api_name),
      foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
        on delete cascade,
      constraint field_definitions_is_custom_check check (is_custom = (right(api_name, 3) = '__c')),
      constraint field_definitions_case_sensitive_check check ("unique" or not case_sensitive),
      constraint field_definitions_name_field_check check (
        not is_name_field
        or (not is_custom and required and in_layout and type in ('text', 'auto_number'))
      )
    )
  `.execute(db);
  // One record-name field per object.
  await sql`
    create unique index field_definitions_one_name_field
    on field_definitions (tenant_id, object_id) where is_name_field
  `.execute(db);

  // --- picklist_values ----------------------------------------------------------------
  // api_name is what records store; labels are display-only (CLAUDE.md §5.4).
  await sql`
    create table picklist_values (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      field_id    uuid not null,
      api_name    text not null check (length(api_name) between 1 and 255),
      label_ja    text not null,
      label_en    text not null,
      sort_order  integer not null default 0,
      is_default  boolean not null default false,
      is_active   boolean not null default true,
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      unique (tenant_id, id),
      unique (field_id, api_name),
      foreign key (tenant_id, field_id) references field_definitions (tenant_id, id)
        on delete cascade
    )
  `.execute(db);

  // --- page_layouts ---------------------------------------------------------------------
  await sql`
    create table page_layouts (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      object_id   uuid not null,
      api_name    text not null check (api_name ~ '^[A-Za-z][A-Za-z0-9_]{0,79}$'),
      label_ja    text not null,
      label_en    text not null,
      is_default  boolean not null default false,
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      unique (tenant_id, id),
      unique (tenant_id, object_id, id),
      unique (tenant_id, object_id, api_name),
      foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
        on delete cascade
    )
  `.execute(db);
  await sql`
    create unique index page_layouts_one_default
    on page_layouts (tenant_id, object_id) where is_default
  `.execute(db);

  // --- page_layout_items ------------------------------------------------------------------
  // object_id is repeated so both foreign keys prove the field belongs to the
  // layout's object.
  await sql`
    create table page_layout_items (
      id          uuid primary key default uuid_generate_v7(),
      tenant_id   uuid not null references tenants (id) on delete cascade,
      object_id   uuid not null,
      layout_id   uuid not null,
      field_id    uuid not null,
      sort_order  integer not null default 0,
      created_at  timestamptz not null default now(),
      updated_at  timestamptz not null default now(),
      unique (layout_id, field_id),
      foreign key (tenant_id, object_id, layout_id)
        references page_layouts (tenant_id, object_id, id) on delete cascade,
      foreign key (tenant_id, object_id, field_id)
        references field_definitions (tenant_id, object_id, id) on delete cascade
    )
  `.execute(db);
  await sql`create index page_layout_items_field_idx on page_layout_items (tenant_id, field_id)`.execute(
    db,
  );

  // --- field_permissions -> field_definitions -------------------------------------------
  // No fields existed before this migration, so any row here is an orphan.
  await sql`delete from field_permissions`.execute(db);
  await sql`
    alter table field_permissions
    add constraint field_permissions_field_fk
    foreign key (tenant_id, field_id) references field_definitions (tenant_id, id)
    on delete cascade
  `.execute(db);
  await sql`create index field_permissions_field_idx on field_permissions (tenant_id, field_id)`.execute(
    db,
  );

  // --- updated_at triggers, RLS, grants -------------------------------------------------
  for (const table of NEW_TABLES) {
    await sql`
      create trigger ${sql.raw(`${table}_set_updated_at`)}
      before update on ${sql.table(table)}
      for each row execute function set_updated_at()
    `.execute(db);
    await sql`alter table ${sql.table(table)} enable row level security`.execute(db);
    await sql`
      create policy tenant_isolation on ${sql.table(table)}
      using (tenant_id = current_tenant_id())
      with check (tenant_id = current_tenant_id())
    `.execute(db);
    await sql`grant select, insert, update, delete on ${sql.table(table)} to novacrm_app_rw`.execute(
      db,
    );
  }

  // --- Name-field protection --------------------------------------------------------------
  // Deleting the name field is refused unless its object or tenant is being
  // deleted too (cascade: that row is already gone when this trigger runs).
  await sql`
    create function protect_name_field() returns trigger
    language plpgsql
    as $$
    begin
      if tg_op = 'DELETE' then
        if old.is_name_field and exists (
          select 1 from object_definitions o
          where o.tenant_id = old.tenant_id and o.id = old.object_id
        ) and exists (select 1 from tenants t where t.id = old.tenant_id) then
          raise exception 'NAME_FIELD_PROTECTED: the record name field cannot be deleted'
            using errcode = 'check_violation';
        end if;
        return old;
      end if;
      if old.is_name_field <> new.is_name_field or old.object_id <> new.object_id then
        raise exception 'NAME_FIELD_PROTECTED: is_name_field and object_id cannot change'
          using errcode = 'check_violation';
      end if;
      return new;
    end
    $$;
  `.execute(db);
  await sql`
    create trigger field_definitions_protect_name_field
    before update or delete on field_definitions
    for each row execute function protect_name_field()
  `.execute(db);

  // Removing the name field from a layout is refused, unless the layout, the
  // field or the tenant is being deleted (cascade).
  await sql`
    create function protect_name_field_layout_item() returns trigger
    language plpgsql
    as $$
    begin
      if exists (
        select 1 from field_definitions f
        where f.tenant_id = old.tenant_id and f.id = old.field_id and f.is_name_field
      ) and exists (
        select 1 from page_layouts l
        where l.tenant_id = old.tenant_id and l.id = old.layout_id
      ) and exists (select 1 from tenants t where t.id = old.tenant_id)
      and (tg_op = 'DELETE' or new.field_id <> old.field_id or new.layout_id <> old.layout_id)
      then
        raise exception 'NAME_FIELD_PROTECTED: the record name field cannot be removed from a page layout'
          using errcode = 'check_violation';
      end if;
      if tg_op = 'DELETE' then return old; end if;
      return new;
    end
    $$;
  `.execute(db);
  await sql`
    create trigger page_layout_items_protect_name_field
    before update or delete on page_layout_items
    for each row execute function protect_name_field_layout_item()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists field_permissions_field_idx`.execute(db);
  await sql`alter table field_permissions drop constraint if exists field_permissions_field_fk`.execute(
    db,
  );
  for (const table of [...NEW_TABLES].reverse()) {
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
  }
  await sql`drop function if exists protect_name_field_layout_item()`.execute(db);
  await sql`drop function if exists protect_name_field()`.execute(db);

  await sql`alter table object_definitions drop constraint object_definitions_is_custom_check`.execute(
    db,
  );
  await sql`
    alter table object_definitions add constraint object_definitions_check
    check (is_custom = (api_name like '%\\_\\_c'))
  `.execute(db);
  await sql`
    alter table object_definitions
      drop constraint object_definitions_help_url_check,
      drop constraint object_definitions_auto_number_check,
      drop column color,
      drop column help_url,
      drop column help_type,
      drop column has_tab,
      drop column notes_and_attachments,
      drop column allow_search,
      drop column deployment_status,
      drop column allow_streaming_api,
      drop column allow_bulk_api,
      drop column allow_sharing,
      drop column allow_chatter,
      drop column track_field_history,
      drop column allow_activities,
      drop column allow_reports,
      drop column auto_number_next,
      drop column auto_number_format,
      drop column record_name_type,
      drop column record_name_label_en,
      drop column record_name_label_ja
  `.execute(db);
}
