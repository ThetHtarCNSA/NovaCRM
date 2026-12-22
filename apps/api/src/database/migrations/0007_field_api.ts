import { type Kysely, sql } from 'kysely';

/**
 * Milestone 3-C: custom field API.
 *
 * - field_definitions.api_name is unique per object ignoring case
 *   ("Amount__c" and "amount__c" cannot both exist); the API also looks
 *   fields up by lower(api_name).
 * - A master-detail field is always required.
 * - Index to find the roll-up summary fields that summarize an object.
 * - picklist_values.api_name is stored trimmed and is unique per field
 *   ignoring case (records store it; a removed value is deactivated, and
 *   adding it again reactivates the same row).
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create unique index field_definitions_api_name_ci
    on field_definitions (tenant_id, object_id, lower(api_name))
  `.execute(db);

  await sql`
    alter table field_definitions
    add constraint field_definitions_master_detail_required_check
    check (type <> 'master_detail' or required)
  `.execute(db);

  await sql`
    create index field_definitions_summarized_object_idx
    on field_definitions (tenant_id, (config ->> 'summarized_object_id'))
    where type = 'roll_up_summary'
  `.execute(db);

  await sql`
    alter table picklist_values
    add constraint picklist_values_api_name_trimmed_check check (api_name = btrim(api_name))
  `.execute(db);
  await sql`
    create unique index picklist_values_api_name_ci
    on picklist_values (field_id, lower(api_name))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists picklist_values_api_name_ci`.execute(db);
  await sql`
    alter table picklist_values drop constraint if exists picklist_values_api_name_trimmed_check
  `.execute(db);
  await sql`drop index if exists field_definitions_summarized_object_idx`.execute(db);
  await sql`
    alter table field_definitions
    drop constraint if exists field_definitions_master_detail_required_check
  `.execute(db);
  await sql`drop index if exists field_definitions_api_name_ci`.execute(db);
}
