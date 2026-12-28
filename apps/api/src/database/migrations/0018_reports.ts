import { type Kysely, sql } from 'kysely';

/**
 * Milestone 6-F: reports, and the start month of the fiscal year.
 *
 * - tenant_settings.fiscal_year_start_month: April unless an admin changes it.
 * - reports: `object_id` gives the rows; with `has_parent`,
 *   `relationship_field_id` is its lookup / master-detail field to the parent.
 *   Private reports belong to owner_id; sample reports are public and have
 *   no owner.
 * - Fields are referenced by id with their `source` (the main object or the
 *   parent: both may be the same object). Deleting a field takes it out of the
 *   columns and summaries; a filter, a grouping or the relationship keeps its
 *   row with a null id, so the report "needs fixing" instead of silently
 *   showing something else.
 * - provision_sample_reports(): the four sample reports, for existing tenants
 *   here and for new ones in provisionTenant().
 */
const TABLES = [
  'reports',
  'report_columns',
  'report_filters',
  'report_groupings',
  'report_summaries',
];

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table tenant_settings add column fiscal_year_start_month integer not null default 4
      check (fiscal_year_start_month between 1 and 12)
  `.execute(db);

  await sql`
    create table reports (
      id                     uuid primary key default uuid_generate_v7(),
      tenant_id              uuid not null references tenants (id) on delete cascade,
      object_id              uuid not null,
      has_parent             boolean not null default false,
      relationship_field_id  uuid,
      join_type              text not null default 'inner' check (join_type in ('inner', 'left')),
      owner_id               uuid,
      folder                 text not null check (folder in ('private', 'public')),
      sample_key             text,
      name                   text not null check (char_length(name) between 1 and 80),
      name_en                text check (char_length(name_en) between 1 and 80),
      description            text check (char_length(description) <= 255),
      format                 text not null check (format in ('tabular', 'summary')),
      filter_logic           text check (char_length(filter_logic) <= 255),
      sort_source            text not null default 'main' check (sort_source in ('main', 'parent')),
      sort_field_id          uuid,
      sort_dir               text not null default 'asc' check (sort_dir in ('asc', 'desc')),
      chart_type             text check (chart_type in ('bar', 'horizontal_bar', 'line', 'donut')),
      chart_fn               text check (chart_fn in ('count', 'sum', 'avg', 'min', 'max')),
      chart_source           text not null default 'main' check (chart_source in ('main', 'parent')),
      chart_field_id         uuid,
      created_at             timestamptz not null default now(),
      updated_at             timestamptz not null default now(),
      unique (tenant_id, id),
      unique (tenant_id, sample_key),
      check (folder = 'public' or owner_id is not null),
      check ((chart_type is null) = (chart_fn is null)),
      foreign key (tenant_id, object_id) references object_definitions (tenant_id, id)
        on delete cascade,
      foreign key (tenant_id, owner_id) references users (tenant_id, id) on delete cascade,
      foreign key (tenant_id, object_id, relationship_field_id)
        references field_definitions (tenant_id, object_id, id)
        on delete set null (relationship_field_id),
      foreign key (tenant_id, sort_field_id) references field_definitions (tenant_id, id)
        on delete set null (sort_field_id),
      foreign key (tenant_id, chart_field_id) references field_definitions (tenant_id, id)
        on delete set null (chart_field_id)
    )
  `.execute(db);
  await sql`
    create trigger reports_set_updated_at
    before update on reports
    for each row execute function set_updated_at()
  `.execute(db);
  await sql`create index reports_owner_idx on reports (tenant_id, owner_id)`.execute(db);
  await sql`create index reports_object_idx on reports (tenant_id, object_id)`.execute(db);

  const partKeys = sql`
      tenant_id   uuid not null references tenants (id) on delete cascade,
      report_id   uuid not null,
      position    integer not null check (position >= 1),
      source      text not null default 'main' check (source in ('main', 'parent')),
      primary key (tenant_id, report_id, position),
      foreign key (tenant_id, report_id) references reports (tenant_id, id) on delete cascade
  `;
  const goneWithField = sql`
      field_id    uuid not null,
      foreign key (tenant_id, field_id) references field_definitions (tenant_id, id)
        on delete cascade
  `;
  const nullWithField = sql`
      field_id    uuid,
      foreign key (tenant_id, field_id) references field_definitions (tenant_id, id)
        on delete set null (field_id)
  `;
  await sql`
    create table report_columns (${partKeys}, ${goneWithField})
  `.execute(db);
  await sql`
    create table report_filters (${partKeys}, ${nullWithField},
      -- The number of children of the parent, instead of a field.
      child_count   boolean not null default false,
      operator      text not null,
      filter_values jsonb not null default '[]'::jsonb check (jsonb_typeof(filter_values) = 'array')
    )
  `.execute(db);
  await sql`
    create table report_groupings (${partKeys}, ${nullWithField},
      date_unit text check (date_unit in ('day', 'month', 'quarter', 'fiscal_year'))
    )
  `.execute(db);
  await sql`
    create table report_summaries (${partKeys}, ${goneWithField},
      fn text not null check (fn in ('sum', 'avg', 'min', 'max'))
    )
  `.execute(db);

  for (const table of TABLES) {
    const name = sql.table(table);
    if (table !== 'reports') {
      const index = sql.id(`${table}_field_idx`);
      await sql`create index ${index} on ${name} (tenant_id, field_id)`.execute(db);
    }
    await sql`alter table ${name} enable row level security`.execute(db);
    await sql`
      create policy tenant_isolation on ${name}
      using (tenant_id = current_tenant_id())
      with check (tenant_id = current_tenant_id())
    `.execute(db);
    await sql`grant select, insert, update, delete on ${name} to novacrm_app_rw`.execute(db);
  }

  // Adds the samples the tenant does not have; needs the standard and system fields.
  await sql`
    create function provision_sample_reports(p_tenant uuid) returns void
    language plpgsql as $$
    declare
      s record;
      v_object uuid;
      v_report uuid;
      v_sum uuid;
    begin
      for s in
        select * from (values
          ('opportunities_by_stage', 'Opportunity', 'フェーズ別 商談', 'Opportunities by stage',
            'フェーズごとの件数と金額', 'StageName', 'Amount', 'bar',
            array['Name', 'Account', 'Amount', 'CloseDate', 'OwnerId']),
          ('opportunities_by_owner', 'Opportunity', '担当者別 商談', 'Opportunities by owner',
            '担当者ごとの商談金額', 'OwnerId', 'Amount', 'horizontal_bar',
            array['Name', 'Account', 'StageName', 'Amount', 'CloseDate']),
          ('leads_by_status', 'Lead', '状況別 リード', 'Leads by status',
            'リードの対応状況', 'Status', null, 'donut',
            array['Name', 'Company', 'LeadSource', 'OwnerId']),
          ('accounts_by_industry', 'Account', '業種別 取引先', 'Accounts by industry',
            '業種ごとの取引先数', 'Industry', null, 'bar',
            array['Name', 'BillingCity', 'NumberOfEmployees', 'OwnerId'])
        ) as t (key, object, name, name_en, description, group_by, sum_field, chart, columns)
      loop
        select id into v_object from object_definitions
        where tenant_id = p_tenant and api_name = s.object;
        continue when v_object is null;
        v_sum := null;
        if s.sum_field is not null then
          select id into v_sum from field_definitions
          where tenant_id = p_tenant and object_id = v_object and api_name = s.sum_field;
        end if;

        insert into reports (tenant_id, object_id, folder, sample_key, name, name_en, description,
          format, chart_type, chart_fn, chart_field_id)
        values (p_tenant, v_object, 'public', s.key, s.name, s.name_en, s.description,
          'summary', s.chart, case when v_sum is null then 'count' else 'sum' end, v_sum)
        on conflict (tenant_id, sample_key) do nothing
        returning id into v_report;
        continue when v_report is null;

        insert into report_columns (tenant_id, report_id, position, field_id)
        select p_tenant, v_report, c.n, f.id
        from unnest(s.columns) with ordinality as c (api_name, n)
        join field_definitions f
          on f.tenant_id = p_tenant and f.object_id = v_object and f.api_name = c.api_name;
        insert into report_groupings (tenant_id, report_id, position, field_id)
        select p_tenant, v_report, 1, f.id from field_definitions f
        where f.tenant_id = p_tenant and f.object_id = v_object and f.api_name = s.group_by;
        if v_sum is not null then
          insert into report_summaries (tenant_id, report_id, position, field_id, fn)
          values (p_tenant, v_report, 1, v_sum, 'sum');
        end if;
      end loop;
    end $$
  `.execute(db);
  await sql`select provision_sample_reports(id) from tenants`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists provision_sample_reports(uuid)`.execute(db);
  for (const table of [...TABLES].reverse()) {
    await sql`drop table if exists ${sql.table(table)}`.execute(db);
  }
  await sql`
    alter table tenant_settings drop column if exists fiscal_year_start_month
  `.execute(db);
}
