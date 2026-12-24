import { type Kysely, sql } from 'kysely';

/**
 * Milestone 6-C: global search and recently viewed records.
 *
 * - search_normalize(): the SQL twin of normalizeSearchText() in
 *   packages/shared/src/search.ts (NFKC, lower case, katakana as hiragana;
 *   compared by search.db.test.ts). Collation pg_c_utf8 is built into
 *   PostgreSQL 17, so the result does not depend on the server's locale.
 * - record_search: one row per live record with the normalized texts of its
 *   searchable fields, and its picklist values as "<field id>:<api_name>".
 *   Kept by a trigger on records. The app role has no access to it at all:
 *   it holds values of fields the caller may not see.
 * - search_records(): the only way to read it. PostgreSQL does not use a
 *   trigram index for ILIKE / LIKE under row-level security (the operators are
 *   not leakproof), so this function is SECURITY DEFINER. It takes the tenant
 *   from app.tenant_id only (error when missing) and returns record ids and
 *   ranks, never texts. The API then reads the records under RLS and
 *   checks the fields the caller can see (field-level security).
 * - recent_records: when each user last opened a record.
 */

const KATAKANA = codePoints(0x30a1, 0x30f6);
const HIRAGANA = codePoints(0x3041, 0x3096);

function codePoints(from: number, to: number): string {
  return Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i)).join('');
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create extension if not exists pg_trgm`.execute(db);

  await sql`
    create function search_normalize(p_text text) returns text
    language sql immutable strict parallel safe
    as $$
      -- ASCII only (phones, URLs, emails): nothing but the case changes. translate() is slow.
      select case
        when octet_length(p_text) = length(p_text) then lower(p_text collate "pg_c_utf8")
        else translate(
          lower(normalize(p_text, NFKC) collate "pg_c_utf8"),
          ${sql.lit(KATAKANA)}, ${sql.lit(HIRAGANA)}
        )
      end
    $$
  `.execute(db);

  await sql`
    create table record_search (
      record_id uuid primary key,
      tenant_id uuid not null references tenants (id) on delete cascade,
      object_id uuid not null,
      name      text not null,
      body      text not null,
      picks     text[] not null,
      foreign key (tenant_id, record_id) references records (tenant_id, id) on delete cascade
    )
  `.execute(db);
  await sql`alter table record_search enable row level security`.execute(db);
  await sql`
    create policy tenant_isolation on record_search
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id())
  `.execute(db);
  await sql`revoke all on record_search from public`.execute(db);

  // The searchable content of one record (types: GLOBAL_SEARCH_FIELD_TYPES).
  // "body" starts with the name; values are separated by line breaks.
  await sql`
    create function record_search_content(
      p_tenant_id uuid, p_object_id uuid, p_name text, p_data jsonb,
      out name text, out body text, out picks text[]
    )
    language sql stable
    set search_path = pg_catalog, public, pg_temp
    as $$
      with fields as (
        select f.id, f.type, d.value
        from jsonb_each(p_data) d
        join field_definitions f
          on f.tenant_id = p_tenant_id and f.object_id = p_object_id and f.api_name = d.key
        where f.type in ('auto_number', 'text', 'text_area', 'phone', 'email', 'url',
                         'picklist', 'multi_picklist')
      )
      select
        regexp_replace(btrim(search_normalize(p_name)), '\\s+', ' ', 'g'),
        concat_ws(E'\\n', search_normalize(p_name), (
          select string_agg(search_normalize(value #>> '{}'), E'\\n' order by id)
          from fields
          where type not in ('picklist', 'multi_picklist') and jsonb_typeof(value) = 'string'
        )),
        coalesce((
          select array_agg(id::text || ':' || v order by id, v)
          from fields
          cross join lateral jsonb_array_elements_text(
            case jsonb_typeof(value)
              when 'array' then value
              when 'string' then jsonb_build_array(value)
              else '[]'::jsonb
            end
          ) v
          where type in ('picklist', 'multi_picklist')
        ), '{}')
    $$
  `.execute(db);
  await sql`
    revoke all on function record_search_content(uuid, uuid, text, jsonb) from public
  `.execute(db);

  // Backfill, then the indexes, then the trigger.
  await sql`
    insert into record_search (record_id, tenant_id, object_id, name, body, picks)
    select r.id, r.tenant_id, r.object_id, c.name, c.body, c.picks
    from records r
    cross join lateral record_search_content(r.tenant_id, r.object_id, r.name, r.data) c
    where not r.is_deleted
  `.execute(db);
  await sql`create index record_search_object_idx on record_search (tenant_id, object_id)`.execute(
    db,
  );
  // For the foreign key (cascade when a record is removed).
  await sql`create index record_search_record_idx on record_search (tenant_id, record_id)`.execute(
    db,
  );
  await sql`
    create index record_search_body_trgm on record_search using gin (body gin_trgm_ops)
  `.execute(db);
  await sql`create index record_search_picks_gin on record_search using gin (picks)`.execute(db);

  await sql`
    create function records_sync_search() returns trigger
    language plpgsql security definer
    set search_path = pg_catalog, public, pg_temp
    as $$
    begin
      if new.is_deleted then
        delete from record_search where record_id = new.id;
        return null;
      end if;
      insert into record_search as s (record_id, tenant_id, object_id, name, body, picks)
      select new.id, new.tenant_id, new.object_id, c.name, c.body, c.picks
      from record_search_content(new.tenant_id, new.object_id, new.name, new.data) c
      on conflict (record_id) do update
        set name = excluded.name, body = excluded.body, picks = excluded.picks
        where (s.name, s.body, s.picks) is distinct from
              (excluded.name, excluded.body, excluded.picks);
      return null;
    end
    $$
  `.execute(db);
  await sql`revoke all on function records_sync_search() from public`.execute(db);
  await sql`
    create trigger records_search_insert
    after insert on records
    for each row execute function records_sync_search()
  `.execute(db);
  await sql`
    create trigger records_search_update
    after update on records
    for each row when (
      old.name is distinct from new.name
      or old.data is distinct from new.data
      or old.is_deleted is distinct from new.is_deleted
    )
    execute function records_sync_search()
  `.execute(db);

  // p_words: normalized words; a record must contain all of them (in any fields).
  // p_picks: for each word, the "<field id>:<api_name>" of the picklist values whose label
  //   contains it (jsonb array of arrays, same order as p_words).
  // p_limit: records per object. p_after_*: only what comes after that record in the
  //   order rank, updated_at desc, id desc (for one object).
  // Ranks: 0 name = query, 1 name starts with it, 2 all words in the name, 3 other fields.
  // The first word of 3+ letters uses the trigram index; shorter words have no trigrams,
  // so those searches read the object's rows (tenant + object index).
  await sql`
    create function search_records(
      p_object_ids uuid[], p_words text[], p_picks jsonb, p_limit integer,
      p_after_rank integer default null,
      p_after_updated timestamptz default null,
      p_after_id uuid default null
    ) returns table (record_id uuid, rank integer)
    language plpgsql stable security definer
    set search_path = pg_catalog, public, pg_temp
    set plan_cache_mode = force_custom_plan
    as $$
    #variable_conflict use_column
    declare
      v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
      v_phrase text := array_to_string(p_words, ' ');
      v_driver integer;
      v_pattern text;
      v_driver_picks text[];
    begin
      if v_tenant is null then
        raise exception 'search_records: app.tenant_id is not set'
          using errcode = 'insufficient_privilege';
      end if;
      if coalesce(cardinality(p_words), 0) = 0 or '' = any (p_words) then
        return;
      end if;

      select i into v_driver
      from generate_subscripts(p_words, 1) i
      where p_words[i] ~ '[[:alnum:]]{3}'
      order by length(p_words[i]) desc, i
      limit 1;
      if v_driver is not null then
        v_pattern := '%' || regexp_replace(p_words[v_driver], '([\\\\%_])', '\\\\\\1', 'g') || '%';
        v_driver_picks := array(select jsonb_array_elements_text(p_picks -> (v_driver - 1)));
      end if;

      return query
      with hits as materialized (
        select s.record_id, s.object_id, s.name
        from record_search s
        where v_driver is not null
          and s.tenant_id = v_tenant
          and s.object_id = any (p_object_ids)
          and (s.body like v_pattern or s.picks && v_driver_picks)
          and not exists (
            select from generate_subscripts(p_words, 1) i
            where i <> v_driver
              and strpos(s.body, p_words[i]) = 0
              and not s.picks && array(select jsonb_array_elements_text(p_picks -> (i - 1)))
          )
        union all
        select s.record_id, s.object_id, s.name
        from record_search s
        where v_driver is null
          and s.tenant_id = v_tenant
          and s.object_id = any (p_object_ids)
          and not exists (
            select from generate_subscripts(p_words, 1) i
            where strpos(s.body, p_words[i]) = 0
              and not s.picks && array(select jsonb_array_elements_text(p_picks -> (i - 1)))
          )
      ),
      ranked as (
        select h.record_id, h.object_id, r.updated_at,
          case
            when h.name = v_phrase then 0
            when starts_with(h.name, v_phrase) then 1
            when not exists (select from unnest(p_words) w where strpos(h.name, w) = 0) then 2
            else 3
          end as hit_rank
        from hits h
        join records r on r.id = h.record_id
        where r.tenant_id = v_tenant and not r.is_deleted
      ),
      numbered as (
        select k.record_id, k.hit_rank, k.updated_at,
          row_number() over (
            partition by k.object_id
            order by k.hit_rank, k.updated_at desc, k.record_id desc
          ) as n
        from ranked k
        where p_after_rank is null
          or k.hit_rank > p_after_rank
          or (k.hit_rank = p_after_rank
              and (k.updated_at, k.record_id) < (p_after_updated, p_after_id))
      )
      select m.record_id, m.hit_rank
      from numbered m
      where m.n <= least(p_limit, 1000)
      order by m.hit_rank, m.updated_at desc, m.record_id desc;
    end
    $$
  `.execute(db);
  const signature = sql`search_records(uuid[], text[], jsonb, integer, integer, timestamptz, uuid)`;
  await sql`revoke all on function ${signature} from public`.execute(db);
  await sql`grant execute on function ${signature} to novacrm_app_rw`.execute(db);

  await sql`
    create table recent_records (
      tenant_id uuid not null references tenants (id) on delete cascade,
      user_id   uuid not null,
      record_id uuid not null,
      viewed_at timestamptz not null default now(),
      primary key (tenant_id, user_id, record_id),
      foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
      foreign key (tenant_id, record_id) references records (tenant_id, id) on delete cascade
    )
  `.execute(db);
  await sql`create index recent_records_record_idx on recent_records (tenant_id, record_id)`.execute(
    db,
  );
  await sql`alter table recent_records enable row level security`.execute(db);
  await sql`
    create policy tenant_isolation on recent_records
    using (tenant_id = current_tenant_id())
    with check (tenant_id = current_tenant_id())
  `.execute(db);
  await sql`grant select, insert, update, delete on recent_records to novacrm_app_rw`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists recent_records`.execute(db);
  await sql`
    drop function if exists search_records(uuid[], text[], jsonb, integer, integer, timestamptz, uuid)
  `.execute(db);
  await sql`drop trigger if exists records_search_update on records`.execute(db);
  await sql`drop trigger if exists records_search_insert on records`.execute(db);
  await sql`drop function if exists records_sync_search()`.execute(db);
  await sql`drop function if exists record_search_content(uuid, uuid, text, jsonb)`.execute(db);
  await sql`drop table if exists record_search`.execute(db);
  await sql`drop function if exists search_normalize(text)`.execute(db);
  await sql`drop extension if exists pg_trgm`.execute(db);
}
