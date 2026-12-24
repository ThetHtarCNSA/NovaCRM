import { Injectable } from '@nestjs/common';
import {
  normalizeSearchText,
  SEARCH_LIMITS,
  type SearchHit,
  type SearchMatch,
  type SearchResponse,
  type SearchSection,
  type SearchSuggestResponse,
  searchWords,
} from '@novacrm/shared';
import { sql } from 'kysely';
import { z } from 'zod';
import { AppError } from '../../common/app-error';
import { TenantDbService } from '../../database/tenant-db.service';
import type { ObjectRow } from '../metadata/metadata-rows';
import { type ObjectScope, type RecordRow, RecordsService } from '../records/records.service';
import { matchVisibleFields, toSearchObject } from './search-match';

const q = z.string().trim().max(SEARCH_LIMITS.queryMaxLength).default('');
const locale = z.string().max(20).optional();

export const suggestQuerySchema = z.object({ q, locale });
export const searchQuerySchema = z.object({
  q,
  locale,
  object: z.string().max(100).optional(),
  cursor: z.string().max(500).optional(),
});
export type SuggestQuery = z.output<typeof suggestQuerySchema>;
export type SearchQuery = z.output<typeof searchQuerySchema>;

/** Position in an object's hits (order: rank, updated_at desc, id desc). */
const positionSchema = z.strictObject({
  rank: z.int().min(0).max(3),
  // As PostgreSQL text: a JavaScript Date would lose the microseconds.
  updated: z.string().regex(/^\d{4,6}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?\+00$/),
  id: z.uuid(),
});
type Position = z.output<typeof positionSchema>;

interface Candidate {
  row: RecordRow;
  position: Position;
}

interface Hit extends Candidate {
  match: SearchMatch | null;
}

interface ObjectHits {
  scope: ObjectScope;
  /** At most the number asked for. */
  hits: Hit[];
  /** There are more hits after the last one. */
  more: boolean;
}

/**
 * The index does not know field-level security, so candidates may be dropped
 * afterwards: this many times the needed records are read at first, and the
 * next batches grow by the same factor until there are enough hits.
 */
const CANDIDATE_FACTOR = 3;
/** Same cap as in search_records(). */
const MAX_BATCH = 1_000;

const QUERY_CANCELED = '57014';

/**
 * Global search (CLAUDE.md §7 "Allow Search"): objects with allow_search that
 * the caller can read.
 *
 * 1. search_records() (migration 0015, trigram index) gives candidate ids.
 * 2. The records are read under RLS and checked again with only the fields
 *    the caller can see (matchVisibleFields), so a value in a hidden field
 *    never brings up a record; missing hits are filled with more candidates.
 *
 * A search that takes longer than SEARCH_LIMITS.timeoutMs is stopped: 422
 * SEARCH_TOO_BROAD. An external engine (OpenSearch) can later replace step 1;
 * step 2 must stay.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly records: RecordsService,
  ) {}

  suggest(query: SuggestQuery): Promise<SearchSuggestResponse> {
    return this.limited(async (deadline) => {
      const words = searchWords(query.q);
      if (words.length === 0) return { groups: [] };
      const limit = SEARCH_LIMITS.suggestLimit;
      const objects = await this.searchableObjects();
      const found = await this.find(objects, words, limit, query.locale, null, deadline);
      const best = found
        .flatMap(({ scope, hits }) => hits.map((hit) => ({ object: scope.object, hit })))
        // Stable: within an object the hits keep their order.
        .sort((a, b) => a.hit.position.rank - b.hit.position.rank)
        .slice(0, limit);
      return {
        groups: [...new Set(best.map((b) => b.object))].map((object) => ({
          object: toSearchObject(object),
          hits: best
            .filter((b) => b.object === object)
            .map(({ hit }) => ({ id: hit.row.id, name: hit.row.name, match: hit.match })),
        })),
      };
    });
  }

  results(query: SearchQuery): Promise<SearchResponse> {
    return this.limited(async (deadline) => {
      const words = searchWords(query.q);
      let objects = await this.searchableObjects();
      let after: Position | null = null;
      if (query.object !== undefined) {
        const wanted = query.object.toLowerCase();
        objects = objects.filter((o) => o.api_name.toLowerCase() === wanted);
        if (objects.length === 0) throw new AppError(404, 'NOT_FOUND');
        if (query.cursor !== undefined) after = decodePosition(query.cursor);
      } else if (query.cursor !== undefined) {
        // A cursor belongs to one object.
        throw invalidCursor();
      }
      if (words.length === 0) return { sections: [] };

      const sections: SearchSection[] = [];
      for (const { scope, hits, more } of await this.find(
        objects,
        words,
        SEARCH_LIMITS.pageSize,
        query.locale,
        after,
        deadline,
      )) {
        const details = await this.records.details(
          scope,
          hits.map((h) => h.row),
        );
        sections.push({
          object: toSearchObject(scope.object),
          hits: hits.map((h, i): SearchHit => ({ record: details[i]!, match: h.match })),
          nextCursor: more ? encodePosition(hits.at(-1)!.position) : null,
        });
      }
      return { sections };
    });
  }

  /** Objects with Allow Search the caller can read, in the default tab order. */
  private async searchableObjects(): Promise<ObjectRow[]> {
    const objects = await this.tenantDb
      .trx()
      .selectFrom('object_definitions')
      .selectAll()
      .where('allow_search', '=', true)
      .orderBy('is_custom')
      .orderBy('created_at')
      .orderBy('api_name')
      .execute();
    const readable: ObjectRow[] = [];
    for (const object of objects) {
      if (await this.records.isReadable(object)) readable.push(object);
    }
    return readable;
  }

  /** The first `limit` hits (after `after`) of every object that has any, in the order of `objects`. */
  private async find(
    objects: readonly ObjectRow[],
    words: string[],
    limit: number,
    locale: string | undefined,
    after: Position | null,
    deadline: number,
  ): Promise<ObjectHits[]> {
    if (objects.length === 0) return [];
    const picks = await this.picklistMatches(objects, words);
    const firstBatch = limit * CANDIDATE_FACTOR;
    const first = await this.candidates(objects, words, picks, firstBatch, after);

    const found: ObjectHits[] = [];
    for (const object of objects) {
      let candidates = first.filter((c) => c.row.object_id === object.id);
      if (candidates.length === 0) continue;
      const scope = await this.records.readScope(object, locale);
      const hits: Hit[] = [];
      let batch = firstBatch;
      for (;;) {
        for (const candidate of candidates) {
          const visible = matchVisibleFields(candidate.row, scope.fields, words, scope);
          if (visible) hits.push({ ...candidate, match: visible.match });
        }
        // One more than needed tells whether there is a next page.
        if (hits.length > limit || candidates.length < batch) break;
        if (Date.now() > deadline) throw new AppError(422, 'SEARCH_TOO_BROAD');
        batch = Math.min(batch * CANDIDATE_FACTOR, MAX_BATCH);
        const last = candidates.at(-1)!.position;
        candidates = await this.candidates([object], words, picks, batch, last);
      }
      if (hits.length > 0) {
        found.push({ scope, hits: hits.slice(0, limit), more: hits.length > limit });
      }
    }
    return found;
  }

  /** Records found by the index, at most `limit` per object, best first. FLS is NOT applied yet. */
  private async candidates(
    objects: readonly ObjectRow[],
    words: string[],
    picks: string[][],
    limit: number,
    after: Position | null,
  ): Promise<Candidate[]> {
    const { rows } = await sql<RecordRow & { hit_rank: number; updated_text: string }>`
      select r.*, s.rank as hit_rank,
             (r.updated_at at time zone 'UTC')::text || '+00' as updated_text
      from search_records(
        ${objects.map((o) => o.id)}::uuid[], ${words}::text[], ${JSON.stringify(picks)}::jsonb,
        ${limit}::int, ${after?.rank ?? null}::int, ${after?.updated ?? null}::timestamptz,
        ${after?.id ?? null}::uuid
      ) s
      join records r on r.id = s.record_id
      order by s.rank, r.updated_at desc, r.id desc
    `.execute(this.tenantDb.trx());
    return rows.map(({ hit_rank, updated_text, ...row }) => ({
      row,
      position: { rank: hit_rank, updated: updated_text, id: row.id },
    }));
  }

  /** For each word: the picklist values whose ja / en label contains it, as in record_search.picks. */
  private async picklistMatches(
    objects: readonly ObjectRow[],
    words: string[],
  ): Promise<string[][]> {
    const values = await this.tenantDb
      .trx()
      .selectFrom('picklist_values as v')
      .innerJoin('field_definitions as f', 'f.id', 'v.field_id')
      .select(['v.field_id', 'v.api_name', 'v.label_ja', 'v.label_en'])
      .where(
        'f.object_id',
        'in',
        objects.map((o) => o.id),
      )
      .execute();
    const labels = values.map((v) => ({
      key: `${v.field_id}:${v.api_name}`,
      texts: [normalizeSearchText(v.label_ja), normalizeSearchText(v.label_en)],
    }));
    return words.map((w) =>
      labels.filter((l) => l.texts.some((text) => text.includes(w))).map((l) => l.key),
    );
  }

  /** Runs a search with the time limit (SET LOCAL: only this request's transaction). */
  private async limited<T>(search: (deadline: number) => Promise<T>): Promise<T> {
    const timeout = SEARCH_LIMITS.timeoutMs;
    await sql`select set_config('statement_timeout', ${String(timeout)}, true)`.execute(
      this.tenantDb.trx(),
    );
    try {
      return await search(Date.now() + timeout);
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === QUERY_CANCELED) {
        throw new AppError(422, 'SEARCH_TOO_BROAD');
      }
      throw error;
    }
  }
}

const invalidCursor = () =>
  new AppError(400, 'VALIDATION_FAILED', {}, [{ path: 'cursor', code: 'FIELD_INVALID_CURSOR' }]);

function encodePosition(position: Position): string {
  return Buffer.from(JSON.stringify(position), 'utf8').toString('base64url');
}

function decodePosition(cursor: string): Position {
  try {
    return positionSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw invalidCursor();
  }
}
