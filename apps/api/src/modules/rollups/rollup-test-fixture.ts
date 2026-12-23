/**
 * Helpers of the roll-up tests (rollups.db.test.ts, rollups.perf.test.ts):
 * a real Nest app (with the BullMQ worker) and one provisioned test tenant.
 * Not a test file itself.
 */
import { randomUUID } from 'node:crypto';
import type {
  FieldDetail,
  ObjectDetail,
  RecordDeleteResult,
  RecordDetail,
  RecordListResponse,
} from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';
import { RollUpRecalcService } from './rollup-recalc.service';

export interface RollUpFixture {
  owner: Kysely<Database>;
  api: ApiHarness;
  tenant: TenantFixture;
  admin: string;
  standard: string;
  service: RollUpRecalcService;
  createObject(labelEn: string): Promise<ObjectDetail>;
  addField(object: string, body: Record<string, unknown>): Promise<FieldDetail>;
  getField(object: string, field: string): Promise<FieldDetail>;
  /** Waits until the roll-up's background recalculation is ready (throws on failed / timeout). */
  waitReady(object: string, field: string, timeoutMs?: number): Promise<FieldDetail>;
  created(object: string, data: Record<string, unknown>): Promise<RecordDetail>;
  get(object: string, id: string): Promise<RecordDetail>;
  update(object: string, id: string, data: Record<string, unknown>): Promise<RecordDetail>;
  remove(object: string, id: string): Promise<RecordDeleteResult>;
  list(object: string, query: string): Promise<RecordListResponse>;
  /** Stored data of a record (owner connection, no RLS). */
  stored(id: string): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

const rec = (o: string, id?: string) => `/records/${encodeURIComponent(o)}${id ? `/${id}` : ''}`;
const fieldPath = (o: string, f: string) =>
  `/metadata/objects/${encodeURIComponent(o)}/fields/${encodeURIComponent(f)}`;

function expectStatus<T>(res: { status: number; body: T }, status: number, what: string): T {
  if (res.status !== status) {
    throw new Error(`${what}: expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

export async function startRollUpFixture(prefix: string): Promise<RollUpFixture> {
  const owner = createDatabase(getEnv().DATABASE_URL, 2);
  const run = randomUUID().slice(0, 8);
  const slug = `${prefix}-${run}`;
  const tenant = await createTenantFixture(owner, slug);
  const api = await startApi();
  const admin = await loginToken(api, tenant.admin.email);
  const standard = await loginToken(api, tenant.standard.email);
  let counter = 0;

  const fixture: RollUpFixture = {
    owner,
    api,
    tenant,
    admin,
    standard,
    service: api.app.get(RollUpRecalcService),

    async createObject(labelEn) {
      const res = await call<ObjectDetail>(api, '/metadata/objects', {
        method: 'POST',
        token: admin,
        body: {
          apiName: `RU_${run}_${++counter}`,
          labelJa: labelEn,
          labelEn,
          pluralJa: labelEn,
          pluralEn: `${labelEn}s`,
          deploymentStatus: 'deployed',
        },
      });
      return expectStatus(res, 201, 'create object');
    },

    async addField(object, body) {
      const res = await call<FieldDetail>(
        api,
        `/metadata/objects/${encodeURIComponent(object)}/fields`,
        { method: 'POST', token: admin, body: { labelJa: '項目', labelEn: 'Field', ...body } },
      );
      return expectStatus(res, 201, `create field ${String(body.apiName)}`);
    },

    async getField(object, field) {
      return expectStatus(
        await call<FieldDetail>(api, fieldPath(object, field), { token: admin }),
        200,
        'get field',
      );
    },

    async waitReady(object, field, timeoutMs = 20_000) {
      const until = Date.now() + timeoutMs;
      for (;;) {
        const detail = await fixture.getField(object, field);
        const status = detail.rollUpRecalc?.status;
        if (status === 'ready') return detail;
        if (status === 'failed')
          throw new Error(`recalculation failed: ${detail.rollUpRecalc?.error}`);
        if (Date.now() > until)
          throw new Error(`recalculation still ${status} after ${timeoutMs} ms`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    },

    async created(object, data) {
      const res = await call<RecordDetail>(api, rec(object), {
        method: 'POST',
        token: admin,
        body: { data },
      });
      return expectStatus(res, 201, 'create record');
    },

    async get(object, id) {
      return expectStatus(
        await call<RecordDetail>(api, rec(object, id), { token: admin }),
        200,
        'get',
      );
    },

    async update(object, id, data) {
      const res = await call<RecordDetail>(api, rec(object, id), {
        method: 'PATCH',
        token: admin,
        body: { data },
      });
      return expectStatus(res, 200, 'update record');
    },

    async remove(object, id) {
      const res = await call<RecordDeleteResult>(api, rec(object, id), {
        method: 'DELETE',
        token: admin,
      });
      return expectStatus(res, 200, 'delete record');
    },

    async list(object, query) {
      const res = await call<RecordListResponse>(api, `${rec(object)}?${query}`, { token: admin });
      return expectStatus(res, 200, 'list');
    },

    async stored(id) {
      const row = await owner
        .selectFrom('records')
        .select('data')
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      return row.data;
    },

    async close() {
      await api.app.close();
      await owner.deleteFrom('tenants').where('slug', '=', slug).execute();
      await owner.destroy();
    },
  };
  return fixture;
}
