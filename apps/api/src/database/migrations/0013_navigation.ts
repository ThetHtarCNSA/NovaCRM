import { type Kysely, sql } from 'kysely';

/**
 * Milestone 6-A: default navigation of the tenant and personal navigation.
 *
 * - tenant_settings: one row per tenant, created when a setting is first
 *   changed (no row = defaults).
 * - nav_default_items: the tabs of the default navigation, in order. An
 *   object gets its row from a trigger whenever it gets a tab (created with
 *   has_tab, or has_tab turned on), so every way of creating objects is covered.
 * - user_navigation_items: a user who has personalized has a row per object
 *   (hidden = removed from the bar). Objects without a row (created, or made
 *   readable for the user, later) follow the default, at the end.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table tenant_settings (
      tenant_id                 uuid primary key references tenants (id) on delete cascade,
      allow_nav_personalization boolean not null default true,
      updated_at                timestamptz not null default now()
    )
  `.execute(db);
  await sql`
    create trigger tenant_settings_set_updated_at
    before update on tenant_settings
    for each row execute function set_updated_at()
  `.execute(db);

  await sql`
    create table nav_default_items (
      tenant_id  uuid not null references tenants (id) on delete cascade,
      object_id  uuid not null,
      sort_order integer not null,
      primary key (tenant_id, object_id),
      foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
        on delete cascade
    )
  `.execute(db);

  await sql`
    create table user_navigation_items (
      tenant_id    uuid not null references tenants (id) on delete cascade,
      user_id      uuid not null,
      object_id    uuid not null,
      sort_order   integer not null,
      hidden       boolean not null default false,
      custom_label jsonb check (jsonb_typeof(custom_label) = 'object'),
      primary key (tenant_id, user_id, object_id),
      foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
      foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
        on delete cascade
    )
  `.execute(db);
  // For the cascade when an object is deleted.
  await sql`
    create index user_navigation_items_object_idx on user_navigation_items (tenant_id, object_id)
  `.execute(db);

  for (const table of ['tenant_settings', 'nav_default_items', 'user_navigation_items']) {
    const name = sql.table(table);
    await sql`alter table ${name} enable row level security`.execute(db);
    await sql`
      create policy tenant_isolation on ${name}
      using (tenant_id = current_tenant_id())
      with check (tenant_id = current_tenant_id())
    `.execute(db);
    await sql`grant select, insert, update, delete on ${name} to novacrm_app_rw`.execute(db);
  }

  // Existing objects, in the order the tabs had until now.
  await sql`
    insert into nav_default_items (tenant_id, object_id, sort_order)
    select tenant_id, id,
           10 * row_number() over (partition by tenant_id order by is_custom, created_at, api_name)
    from object_definitions
    where has_tab
  `.execute(db);

  await sql`
    create function append_nav_default_item() returns trigger
    language plpgsql
    as $$
    begin
      insert into nav_default_items (tenant_id, object_id, sort_order)
      select new.tenant_id, new.id, coalesce(max(sort_order), 0) + 10
      from nav_default_items
      where tenant_id = new.tenant_id
      on conflict do nothing;
      return null;
    end
    $$;
  `.execute(db);
  await sql`
    create trigger object_definitions_nav_insert
    after insert on object_definitions
    for each row when (new.has_tab)
    execute function append_nav_default_item()
  `.execute(db);
  await sql`
    create trigger object_definitions_nav_update
    after update of has_tab on object_definitions
    for each row when (new.has_tab and not old.has_tab)
    execute function append_nav_default_item()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists object_definitions_nav_update on object_definitions`.execute(db);
  await sql`drop trigger if exists object_definitions_nav_insert on object_definitions`.execute(db);
  await sql`drop function if exists append_nav_default_item()`.execute(db);
  await sql`drop table if exists user_navigation_items`.execute(db);
  await sql`drop table if exists nav_default_items`.execute(db);
  await sql`drop table if exists tenant_settings`.execute(db);
}
