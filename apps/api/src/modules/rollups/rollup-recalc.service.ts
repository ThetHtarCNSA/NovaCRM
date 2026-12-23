import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import { type Kysely, sql, type Transaction } from 'kysely';
import { getEnv } from '../../config/env';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.tokens';
import { TenantDbService } from '../../database/tenant-db.service';
import { withTenant } from '../../database/tenant-context';
import { recalculateMasterBatch } from './rollup-engine';

/** BullMQ queue of the roll-up recalculations. */
export const ROLLUP_QUEUE = 'rollup-recalc';

/** Data of one job: recalculate every master of a roll-up field (one generation). */
export interface RollUpJobData {
  tenantId: string;
  fieldId: string;
  generation: number;
}

/** Longest error text stored in field_definitions.recalc_error. */
const MAX_ERROR_LENGTH = 500;

type Trx = Transaction<Database>;

/**
 * Background recalculation of roll-up summary fields (BullMQ, Redis).
 *
 * requestRecalculation() (in the request's transaction) sets the field's
 * recalc_status to 'pending' and increments recalc_generation; the job is
 * queued after the commit, so the worker sees the committed definition. The
 * worker recalculates every master in batches (one transaction each) and
 * sets 'ready' (or 'failed' with the error) — unless a newer generation was
 * requested meanwhile: then the old job stops and the new one finishes.
 *
 * When the API starts, roll-ups still 'pending' / 'running' (queue lost,
 * Redis down when queuing, the API stopped mid-job) are queued again.
 */
@Injectable()
export class RollUpRecalcService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RollUpRecalcService.name);
  private queue: Queue<RollUpJobData> | null = null;
  private worker: Worker<RollUpJobData> | null = null;

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    private readonly tenantDb: TenantDbService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const env = getEnv();
    const connection = { url: env.REDIS_URL, maxRetriesPerRequest: null };
    this.queue = new Queue<RollUpJobData>(ROLLUP_QUEUE, {
      connection,
      prefix: env.BULLMQ_PREFIX,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: true,
        removeOnFail: 100,
      },
    });
    this.queue.on('error', (error) => this.logger.warn(`queue: ${error.message}`));
    this.worker = new Worker<RollUpJobData>(ROLLUP_QUEUE, (job) => this.process(job), {
      connection,
      prefix: env.BULLMQ_PREFIX,
      concurrency: 2,
    });
    this.worker.on('error', (error) => this.logger.warn(`worker: ${error.message}`));
    this.worker.on('failed', (job, error) => {
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        void this.markFailed(job.data, error).catch((e: unknown) =>
          this.logger.error('could not store the failure', e as Error),
        );
      }
    });

    // Do not delay the start (or fail it) when Redis is slow or down.
    void this.requeueUnfinished().catch((error: unknown) =>
      this.logger.warn(`could not re-queue unfinished recalculations: ${String(error)}`),
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  /**
   * Marks roll-up fields 'pending' (new generation) in the request's
   * transaction and queues their recalculation after the commit.
   */
  async requestRecalculation(trx: Trx, tenantId: string, fieldIds: readonly string[]) {
    if (fieldIds.length === 0) return;
    const rows = await trx
      .updateTable('field_definitions')
      .set((eb) => ({
        recalc_status: 'pending',
        recalc_generation: eb('recalc_generation', '+', 1),
        recalc_error: null,
      }))
      .where('id', 'in', fieldIds)
      .where('type', '=', 'roll_up_summary')
      .returning(['id', 'recalc_generation'])
      .execute();
    this.tenantDb.afterCommit(async () => {
      for (const r of rows) {
        await this.enqueue({ tenantId, fieldId: r.id, generation: r.recalc_generation });
      }
    });
  }

  /** Queues a job (one job per field and generation). */
  async enqueue(data: RollUpJobData): Promise<void> {
    if (!this.queue) throw new Error('roll-up queue is not started');
    await this.queue.add('recalculate', data, {
      jobId: `${data.tenantId}-${data.fieldId}-${data.generation}`,
    });
  }

  /** Roll-ups of every tenant whose recalculation did not finish: queued again. */
  async requeueUnfinished(): Promise<number> {
    const result = await sql<{
      tenant_id: string;
      field_id: string;
      generation: number;
    }>`select tenant_id, field_id, generation from rollup_pending_recalcs()`.execute(this.db);
    for (const r of result.rows) {
      await this.enqueue({ tenantId: r.tenant_id, fieldId: r.field_id, generation: r.generation });
    }
    return result.rows.length;
  }

  private async process(job: Job<RollUpJobData>): Promise<void> {
    await this.runJob(job.data);
  }

  /**
   * The job: recalculates every master, batch by batch, then sets 'ready'.
   * Stops (without changing the status) as soon as the field is gone or a
   * newer generation was requested: 'stale'.
   */
  async runJob(data: RollUpJobData): Promise<'done' | 'stale'> {
    const { tenantId, fieldId, generation } = data;
    const current = (trx: Trx) =>
      trx
        .selectFrom('field_definitions')
        .select(['recalc_generation', 'recalc_status'])
        .where('id', '=', fieldId)
        .where('type', '=', 'roll_up_summary')
        .executeTakeFirst();

    const started = await withTenant(this.db, tenantId, async (trx) => {
      const row = await current(trx);
      if (!row || row.recalc_generation !== generation) return false;
      if (row.recalc_status === 'ready') return false; // already done (duplicate job)
      await trx
        .updateTable('field_definitions')
        .set({ recalc_status: 'running' })
        .where('id', '=', fieldId)
        .where('recalc_generation', '=', generation)
        .execute();
      return true;
    });
    if (!started) return 'stale';

    let afterId: string | null = null;
    for (;;) {
      const step = await withTenant(this.db, tenantId, async (trx) => {
        // The batch locks the master object (FOR KEY SHARE) before reading the
        // definition: a definition change waits for the batch, and the next
        // batch sees the new generation and stops.
        const batch = await recalculateMasterBatch(trx, fieldId, afterId);
        const row = await current(trx);
        if (!batch || !row || row.recalc_generation !== generation) return null;
        return batch;
      });
      if (!step) return 'stale';
      if (step.lastId === null) break;
      afterId = step.lastId;
    }

    const finished = await withTenant(this.db, tenantId, (trx) =>
      trx
        .updateTable('field_definitions')
        .set({ recalc_status: 'ready', recalc_error: null, recalc_finished_at: new Date() })
        .where('id', '=', fieldId)
        .where('recalc_generation', '=', generation)
        .executeTakeFirst(),
    );
    return finished.numUpdatedRows > 0n ? 'done' : 'stale';
  }

  private async markFailed(data: RollUpJobData, error: Error): Promise<void> {
    this.logger.error(`roll-up recalculation failed (field ${data.fieldId})`, error);
    await withTenant(this.db, data.tenantId, (trx) =>
      trx
        .updateTable('field_definitions')
        .set({
          recalc_status: 'failed',
          recalc_error: error.message.slice(0, MAX_ERROR_LENGTH),
          recalc_finished_at: new Date(),
        })
        .where('id', '=', data.fieldId)
        .where('recalc_generation', '=', data.generation)
        .execute(),
    );
  }
}
