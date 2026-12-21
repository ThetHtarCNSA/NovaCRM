import { type Kysely, sql } from 'kysely';

/**
 * Adds uuid_generate_v7(): time-ordered UUIDs (RFC 9562) used as primary keys
 * for records. PostgreSQL 17 has no built-in v7 generator.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function uuid_generate_v7() returns uuid
    language plpgsql volatile as $$
    declare
      ts_ms bytea := substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3);
      b bytea := ts_ms || substring(uuid_send(gen_random_uuid()) from 1 for 10);
    begin
      b := set_byte(b, 6, (get_byte(b, 6) & 15) | 112);  -- version 7
      b := set_byte(b, 8, (get_byte(b, 8) & 63) | 128);  -- RFC 4122 variant
      return encode(b, 'hex')::uuid;
    end
    $$;
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists uuid_generate_v7()`.execute(db);
}
