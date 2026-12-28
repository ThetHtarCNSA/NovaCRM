import { type Kysely, sql } from 'kysely';

/**
 * Milestone 6-G: dashboards and the home page.
 *
 * - dashboards / dashboard_components: up to 12 components on a grid of 12
 *   columns. A deleted report or number field leaves the component with a null
 *   id: it "needs fixing" instead of silently showing something else.
 * - tenant_settings.default_dashboard_id: the dashboard of the home page. The
 *   foreign key has no ON DELETE action, so the database refuses to delete the
 *   default (deleting the whole tenant still works: checked at the end of the
 *   statement).
 * - user_home_settings: the dashboard a user chose instead.
 * - nav_default_items / user_navigation_items get item_type: レポート and
 *   ダッシュボード are items like the object tabs.
 * - provision_sample_dashboard(): three more sample reports, the default
 *   dashboard and the two navigation items, for existing tenants here and for
 *   new ones in provisionTenant().
 */
const TABLES = ['dashboards', 'dashboard_components', 'user_home_settings'];
const NAV_TABLES = ['nav_default_items', 'user_navigation_items'] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table dashboards (
      id           uuid primary key default uuid_generate_v7(),
      tenant_id    uuid not null references tenants (id) on delete cascade,
      owner_id     uuid,
      folder       text not null check (folder in ('private', 'public')),
      sample_key   text,
      name         text not null check (char_length(name) between 1 and 80),
      name_en      text check (char_length(name_en) between 1 and 80),
      description  text check (char_length(description) <= 255),
      created_at   timestamptz not null default now(),
      updated_at   timestamptz not null default now(),
      unique (tenant_id, id),
      unique (tenant_id, sample_key),
      check (folder = 'public' or owner_id is not null),
      foreign key (tenant_id, owner_id) references users (tenant_id, id) on delete cascade
    )
  `.execute(db);
  await sql`
    create trigger dashboards_set_updated_at
    before update on dashboards
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`create index dashboards_owner_idx on dashboards (tenant_id, owner_id)`.execute(db);

  await sql`
    create table dashboard_components (
      id                uuid primary key default uuid_generate_v7(),
      tenant_id         uuid not null references tenants (id) on delete cascade,
      dashboard_id      uuid not null,
      report_id         uuid,
      type              text not null
        check (type in ('kpi', 'bar', 'horizontal_bar', 'line', 'donut', 'table')),
      title             text not null check (char_length(title) between 1 and 80),
      title_en          text check (char_length(title_en) between 1 and 80),
      measure_fn        text not null default 'count'
        check (measure_fn in ('count', 'sum', 'avg', 'min', 'max')),
      measure_field_id  uuid,
      x                 integer not null check (x between 0 and 11),
      y                 integer not null check (y >= 0),
      w                 integer not null check (w between 1 and 12),
      h                 integer not null check (h between 1 and 12),
      check (x + w <= 12),
      foreign key (tenant_id, dashboard_id) references dashboards (tenant_id, id)
        on delete cascade,
      foreign key (tenant_id, report_id) references reports (tenant_id, id)
        on delete set null (report_id),
      foreign key (tenant_id, measure_field_id) references field_definitions (tenant_id, id)
        on delete set null (measure_field_id)
    )
  `.execute(db);
  for (const column of ['dashboard_id', 'report_id', 'measure_field_id']) {
    await sql`
      create index ${sql.id(`dashboard_components_${column}_idx`)}
      on dashboard_components (tenant_id, ${sql.id(column)})
    `.execute(db);
  }

  await sql`
    alter table tenant_settings
      add column default_dashboard_id uuid,
      add foreign key (tenant_id, default_dashboard_id) references dashboards (tenant_id, id)
  `.execute(db);

  await sql`
    create table user_home_settings (
      tenant_id     uuid not null references tenants (id) on delete cascade,
      user_id       uuid not null,
      dashboard_id  uuid not null,
      primary key (tenant_id, user_id),
      foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
      foreign key (tenant_id, dashboard_id) references dashboards (tenant_id, id)
        on delete cascade
    )
  `.execute(db);
  await sql`
    create index user_home_settings_dashboard_idx on user_home_settings (tenant_id, dashboard_id)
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

  // Navigation items that are not objects: the primary key can no longer be object_id.
  for (const table of NAV_TABLES) {
    const name = sql.table(table);
    const owner = table === 'nav_default_items' ? sql`tenant_id` : sql`tenant_id, user_id`;
    await sql`alter table ${name} drop constraint ${sql.id(`${table}_pkey`)}`.execute(db);
    await sql`
      alter table ${name}
        add column id uuid primary key default uuid_generate_v7(),
        add column item_type text not null default 'object'
          check (item_type in ('object', 'reports', 'dashboards')),
        alter column object_id drop not null,
        add check ((item_type = 'object') = (object_id is not null)),
        add constraint ${sql.id(`${table}_item_key`)}
          unique nulls not distinct (${owner}, item_type, object_id)
    `.execute(db);
  }

  await sql`
    create function provision_sample_dashboard(p_tenant uuid) returns void
    language plpgsql as $$
    declare
      v_opportunity uuid;
      v_lead uuid;
      v_amount uuid;
      v_dashboard uuid;
      s record;
      v_report uuid;
    begin
      select id into v_opportunity from object_definitions
      where tenant_id = p_tenant and api_name = 'Opportunity';
      select id into v_lead from object_definitions
      where tenant_id = p_tenant and api_name = 'Lead';
      if v_opportunity is null or v_lead is null then
        return;
      end if;
      select id into v_amount from field_definitions
      where tenant_id = p_tenant and object_id = v_opportunity and api_name = 'Amount';

      insert into dashboards (tenant_id, folder, sample_key, name, name_en, description)
      values (p_tenant, 'public', 'sales_overview', '営業ダッシュボード', 'Sales dashboard',
        '商談とリードの状況')
      on conflict (tenant_id, sample_key) do nothing
      returning id into v_dashboard;
      -- Provisioned before: an admin may have changed everything below.
      if v_dashboard is null then
        return;
      end if;

      for s in
        select * from (values
          ('open_opportunities', v_opportunity, 'オープン商談', 'Open opportunities',
            '成約・失注を除く商談', true, array['Name', 'Account', 'StageName', 'Amount', 'CloseDate']),
          ('won_this_fiscal_year', v_opportunity, '成約商談（今年度）',
            'Closed won opportunities (this fiscal year)', '完了予定日が今年度の成約商談', true,
            array['Name', 'Account', 'Amount', 'CloseDate', 'OwnerId']),
          ('new_leads', v_lead, '新規リード', 'New leads', 'リード状況が「新規」のリード', false,
            array['Name', 'Company', 'LeadSource', 'OwnerId'])
        ) as t (key, object_id, name, name_en, description, sums, columns)
      loop
        insert into reports (tenant_id, object_id, folder, sample_key, name, name_en, description,
          format)
        values (p_tenant, s.object_id, 'public', s.key, s.name, s.name_en, s.description, 'tabular')
        on conflict (tenant_id, sample_key) do nothing
        returning id into v_report;
        continue when v_report is null;

        insert into report_columns (tenant_id, report_id, position, field_id)
        select p_tenant, v_report, row_number() over (order by c.n), f.id
        from unnest(s.columns) with ordinality as c (api_name, n)
        join field_definitions f
          on f.tenant_id = p_tenant and f.object_id = s.object_id and f.api_name = c.api_name;
        insert into report_filters (tenant_id, report_id, position, field_id, operator, filter_values)
        select p_tenant, v_report, c.position, f.id, c.operator, c.filter_values
        from (values
          ('open_opportunities', 1, 'StageName', 'neq', '["ClosedWon", "ClosedLost"]'::jsonb),
          ('won_this_fiscal_year', 1, 'StageName', 'eq', '["ClosedWon"]'::jsonb),
          ('won_this_fiscal_year', 2, 'CloseDate', 'eq', '["THIS_FISCAL_YEAR"]'::jsonb),
          ('new_leads', 1, 'Status', 'eq', '["New"]'::jsonb)
        ) as c (key, position, api_name, operator, filter_values)
        join field_definitions f
          on f.tenant_id = p_tenant and f.object_id = s.object_id and f.api_name = c.api_name
        where c.key = s.key;
        if s.sums and v_amount is not null then
          insert into report_summaries (tenant_id, report_id, position, field_id, fn)
          values (p_tenant, v_report, 1, v_amount, 'sum');
        end if;
      end loop;

      insert into dashboard_components (tenant_id, dashboard_id, report_id, type, title, title_en,
        measure_fn, measure_field_id, x, y, w, h)
      select p_tenant, v_dashboard, r.id, c.type, c.title, c.title_en,
        c.fn, case when c.fn = 'count' then null else v_amount end, c.x, c.y, c.w, c.h
      from (values
        ('open_opportunities', 'kpi', 'オープン商談額', 'Open pipeline', 'sum', 0, 0, 3, 2),
        ('won_this_fiscal_year', 'kpi', '成約額（今年度）', 'Closed won (this fiscal year)', 'sum',
          3, 0, 3, 2),
        ('open_opportunities', 'kpi', 'オープン商談数', 'Open opportunities', 'count', 6, 0, 3, 2),
        ('new_leads', 'kpi', '新規リード', 'New leads', 'count', 9, 0, 3, 2),
        ('opportunities_by_stage', 'horizontal_bar', 'フェーズ別パイプライン', 'Pipeline by stage',
          'sum', 0, 2, 12, 5)
      ) as c (key, type, title, title_en, fn, x, y, w, h)
      join reports r on r.tenant_id = p_tenant and r.sample_key = c.key;

      insert into tenant_settings as t (tenant_id, default_dashboard_id)
      values (p_tenant, v_dashboard)
      on conflict (tenant_id) do update
        set default_dashboard_id = coalesce(t.default_dashboard_id, excluded.default_dashboard_id);

      insert into nav_default_items (tenant_id, item_type, sort_order)
      select p_tenant, i.item_type, i.n * 10 + coalesce((
        select max(sort_order) from nav_default_items where tenant_id = p_tenant
      ), 0)
      from (values ('reports', 1), ('dashboards', 2)) as i (item_type, n)
      on conflict do nothing;
    end $$
  `.execute(db);
  await sql`select provision_sample_dashboard(id) from tenants`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists provision_sample_dashboard(uuid)`.execute(db);
  for (const table of NAV_TABLES) {
    const name = sql.table(table);
    const key = table === 'nav_default_items' ? sql`tenant_id` : sql`tenant_id, user_id`;
    await sql`delete from ${name} where item_type <> 'object'`.execute(db);
    // Dropping the columns drops their constraints (primary key, checks, unique) too.
    await sql`alter table ${name} drop column id, drop column item_type`.execute(db);
    await sql`alter table ${name} add primary key (${key}, object_id)`.execute(db);
  }
  await sql`alter table tenant_settings drop column if exists default_dashboard_id`.execute(db);
  for (const table of [...TABLES].reverse()) {
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
  }
  await sql`
    delete from reports
    where sample_key in ('open_opportunities', 'won_this_fiscal_year', 'new_leads')
  `.execute(db);
}
