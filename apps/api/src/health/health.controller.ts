import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import { HealthService, type HealthResult } from './health.service';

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
