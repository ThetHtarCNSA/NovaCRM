import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import { Public } from '../common/public.decorator';
import { HealthService, type HealthResult } from './health.service';

/** Public: used by load balancers and uptime checks without a session. */
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  async get(): Promise<HealthResult> {
    const result = await this.health.check();
    if (result.status !== 'ok') {
      throw new HttpException(result, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
