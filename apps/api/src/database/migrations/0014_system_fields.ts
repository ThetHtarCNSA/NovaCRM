import { type Kysely, sql } from 'kysely';

/**
 * Milestone 6-B: system fields.
 *
 * - field_definitions.system_column: the `records` column that holds the
 *   value of a system field (OwnerId, CreatedById, CreatedDate,
 *   LastModifiedById, LastModifiedDate). Nothing is copied to records.data.
 * - Every existing object gets its five system fields, their default
 *   field-level security, and OwnerId at the end of its default page layout.
 *   New objects get them from provisionSystemFields().
 * - A system field cannot be deleted (the whole object still can) or changed
 *   into another field.
 * - Owners: a blank owner becomes the creator, else an admin of the tenant;
 *   detail records of a master-detail get their master's owner (Salesforce).
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table field_definitions
      add column system_column text,
      add constraint field_definitions_system_column_check check (
        system_column is null
        or (
          system_column in ('owner_id', 'created_by', 'created_at', 'updated_by', 'updated_at')
          and not is_custom and not is_name_field
        )
      )
  `.execute(db);
  await sql`
    create unique index field_definitions_system_column_key
    on field_definitions (tenant_id, object_id, system_column) where system_column is not null
  `.execute(db);

  await addSystemFields(db);

  await sql`
    create function protect_system_field() returns trigger
    language plpgsql
    as $$
    begin
      if tg_op = 'DELETE' then
        if exists (
          select 1 from object_definitions o
          where o.tenant_id = old.tenant_id and o.id = old.object_id
        ) and exists (select 1 from tenants t where t.id = old.tenant_id) then
          raise exception 'SYSTEM_FIELD_PROTECTED: a system field cannot be deleted'
            using errcode = 'check_violation';
        end if;
        return old;
      end if;
      if new.system_column is distinct from old.system_column
        or new.api_name <> old.api_name or new.type <> old.type or new.object_id <> old.object_id
      then
        raise exception 'SYSTEM_FIELD_PROTECTED: a system field cannot become another field'
          using errcode = 'check_violation';
      end if;
      return new;
    end
    $$;
  `.execute(db);
  await sql`
    create trigger field_definitions_protect_system_field_delete
    before delete on field_definitions
    for each row when (old.system_column is not null)
    execute function protect_system_field()
  `.execute(db);
  await sql`
    create trigger field_definitions_protect_system_field_update
    before update on field_definitions
    for each row when (old.system_column is not null or new.system_column is not null)
    execute function protect_system_field()
  `.execute(db);

  await backfillOwners(db);
  await syncDetailOwners(db);
}

/** The five system fields of every object that does not have them yet. */
export async function addSystemFields(db: Kysely<unknown>): Promise<void> {
  // Labels and order as SYSTEM_FIELDS (packages/shared) had them at this migration.
  await sql`
    with spec (api_name, system_column, type, label_ja, label_en, sort_order, in_layout) as (
      values
        ('OwnerId', 'owner_id', 'lookup', '所有者', 'Owner', 100010, true),
        ('CreatedById', 'created_by', 'lookup', '作成者', 'Created By', 100020, false),
        ('CreatedDate', 'created_at', 'datetime', '作成日時', 'Created Date', 100030, false),
        ('LastModifiedById', 'updated_by', 'lookup', '最終更新者', 'Last Modified By', 100040, false),
        ('LastModifiedDate', 'updated_at', 'datetime', '最終更新日時', 'Last Modified Date', 100050, false)
    ),
    added as (
      insert into field_definitions
        (tenant_id, object_id, api_name, label_ja, label_en, type, is_custom, system_column,
         sort_order, in_layout, config)
      select o.tenant_id, o.id, s.api_name, s.label_ja, s.label_en, s.type, false, s.system_column,
             s.sort_order, s.in_layout,
             case when s.type = 'lookup' then '{"related_object": "User"}'::jsonb else '{}'::jsonb end
      from object_definitions o
      cross join spec s
      where not exists (
        select 1 from field_definitions f
        where f.tenant_id = o.tenant_id and f.object_id = o.id
          and f.system_column = s.system_column
      )
      returning id, tenant_id, object_id, system_column
    ),
    -- Same defaults as defaultFieldPermissionFor().
    permissions as (
      insert into field_permissions (tenant_id, profile_id, field_id, visible, read_only)
      select a.tenant_id, p.id, a.id, d.visible,
             d.visible and (a.system_column <> 'owner_id' or p.api_name = 'read_only' and not p.is_admin)
      from added a
      join profiles p on p.tenant_id = a.tenant_id
      cross join lateral (
        select p.is_admin or p.api_name in ('standard_user', 'read_only') as visible
      ) d
    )
    insert into page_layout_items (tenant_id, object_id, layout_id, field_id, sort_order)
    select l.tenant_id, l.object_id, l.id, a.id,
           coalesce((select max(i.sort_order) from page_layout_items i where i.layout_id = l.id), 0) + 10
    from added a
    join page_layouts l on l.tenant_id = a.tenant_id and l.object_id = a.object_id and l.is_default
    where a.system_column = 'owner_id'
  `.execute(db);
}

/**
 * Records without an owner: the creator, else the tenant's oldest active
 * admin. (records.owner_id has been NOT NULL since migration 0008, so this
 * normally changes nothing.)
 */
export async function backfillOwners(db: Kysely<unknown>): Promise<void> {
  await sql`
    update records r
    set owner_id = coalesce(r.created_by, (
      select u.id
      from users u
      join profiles p on p.tenant_id = u.tenant_id and p.id = u.profile_id
      where u.tenant_id = r.tenant_id and p.is_admin
      order by (u.status = 'active') desc, u.created_at, u.id
      limit 1
    ))
    where r.owner_id is null
  `.execute(db);
}

/**
 * Detail records take the owner of their master: the record in the object's
 * first master-detail field. One pass per level (a chain holds 3 objects at
 * most), until nothing changes.
 */
export async function syncDetailOwners(db: Kysely<unknown>): Promise<void> {
  for (let level = 1; level <= 3; level += 1) {
    const result = await sql`
      with md as (
        select distinct on (f.tenant_id, f.object_id)
               f.tenant_id, f.object_id, f.api_name, f.config ->> 'related_object_id' as master_id
        from field_definitions f
        where f.type = 'master_detail'
        order by f.tenant_id, f.object_id, f.created_at, f.id
      )
      update records d
      set owner_id = m.owner_id
      from md, records m
      where d.tenant_id = md.tenant_id and d.object_id = md.object_id
        and m.tenant_id = d.tenant_id and m.object_id::text = md.master_id
        and m.id::text = d.data ->> md.api_name
        and d.owner_id is distinct from m.owner_id
    `.execute(db);
    if (!result.numAffectedRows) return;
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    drop trigger if exists field_definitions_protect_system_field_update on field_definitions
  `.execute(db);
  await sql`
    drop trigger if exists field_definitions_protect_system_field_delete on field_definitions
  `.execute(db);
  await sql`drop function if exists protect_system_field()`.execute(db);
  await sql`delete from field_definitions where system_column is not null`.execute(db);
  await sql`drop index if exists field_definitions_system_column_key`.execute(db);
  await sql`
    alter table field_definitions
      drop constraint if exists field_definitions_system_column_check,
      drop column if exists system_column
  `.execute(db);
}
