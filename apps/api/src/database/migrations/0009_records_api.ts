import { type Kysely, sql } from 'kysely';

/**
 * Milestone 4-B: records API.
 *
 * - profiles.view_encrypted_data: the profile may read Text (Encrypted)
 *   values in clear (Salesforce "View Encrypted Data"); other profiles get
 *   the masked value only. True for admin profiles (System Administrator).
 * - Number / Currency / Percent values in records.data become canonical
 *   decimal strings ("12000000", "12.5"): JSON numbers lose digits beyond
 *   2^53, strings keep all 18. The API sorts / filters them with ::numeric.
 *   trim_scale() drops trailing zeros, so the unique index of a number field
 *   (jsonb equality of the value) still treats 1.50 and 1.5 as the same.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table profiles add column view_encrypted_data boolean not null default false
  `.execute(db);
  await sql`update profiles set view_encrypted_data = true where is_admin`.execute(db);

  await sql`
    update records r
    set data = (
      select jsonb_object_agg(
        e.key,
        case
          when f.type in ('number', 'currency', 'percent') and jsonb_typeof(e.value) = 'number'
            then to_jsonb(trim_scale((e.value #>> '{}')::numeric)::text)
          else e.value
        end
      )
      from jsonb_each(r.data) e
      left join field_definitions f
        on f.tenant_id = r.tenant_id and f.object_id = r.object_id and f.api_name = e.key
    )
    where exists (
      select 1
      from field_definitions f
      where f.tenant_id = r.tenant_id
        and f.object_id = r.object_id
        and f.type in ('number', 'currency', 'percent')
        and jsonb_typeof(r.data -> f.api_name) = 'number'
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  // Decimal strings stay strings (numbers beyond 2^53 cannot go back exactly).
  await sql`alter table profiles drop column if exists view_encrypted_data`.execute(db);
}
