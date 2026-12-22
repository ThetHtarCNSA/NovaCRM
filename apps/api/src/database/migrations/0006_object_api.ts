import { type Kysely, sql } from 'kysely';

/**
 * Milestone 3-B: custom object API.
 *
 * - object_definitions.api_name is unique per tenant ignoring case
 *   ("Invoice__c" and "invoice__c" cannot both exist); the API also looks
 *   objects up by lower(api_name).
 * - help_url must be an https:// URL (it is opened from the product UI).
 * - Index to find the lookup / master-detail fields that point at an object
 *   (an object cannot be deleted while such fields on other objects exist).
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create unique index object_definitions_api_name_ci
    on object_definitions (tenant_id, lower(api_name))
  `.execute(db);

  await sql`
    alter table object_definitions
      drop constraint object_definitions_help_url_check,
      add constraint object_definitions_help_url_check check (
        (help_url is null or help_url ~ '^https://[^[:space:]]+$')
        and (help_type <> 'url' or help_url is not null)
      )
  `.execute(db);

  await sql`
    create index field_definitions_related_object_idx
    on field_definitions (tenant_id, (config ->> 'related_object_id'))
    where type in ('lookup', 'master_detail')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists field_definitions_related_object_idx`.execute(db);
  await sql`
    alter table object_definitions
      drop constraint object_definitions_help_url_check,
      add constraint object_definitions_help_url_check check (
        help_type <> 'url' or coalesce(help_url ~ '^https?://', false)
      )
  `.execute(db);
  await sql`drop index if exists object_definitions_api_name_ci`.execute(db);
}
