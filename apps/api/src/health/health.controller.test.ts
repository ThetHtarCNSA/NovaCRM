import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { HealthController } from './health.controller';
import { HealthService, type HealthResult } from './health.service';

async function createController(result: HealthResult): Promise<HealthController> {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [{ provide: HealthService, useValue: { check: () => Promise.resolve(result) } }],
  }).compile();
  return moduleRef.get(HealthController);
}

describe('HealthController', () => {
  it('returns ok when all checks are up', async () => {
    const ok: HealthResult = { status: 'ok', checks: { database: 'up', redis: 'up' } };
    const controller = await createController(ok);
    await expect(controller.get()).resolves.toEqual(ok);
  });

  it('responds 503 when a dependency is down', async () => {
    const down: HealthResult = { status: 'error', checks: { database: 'down', redis: 'up' } };
    const controller = await createController(down);
    const error = await controller.get().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(503);
  });
});
