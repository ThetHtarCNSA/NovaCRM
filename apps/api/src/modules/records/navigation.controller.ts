import { Controller, Get } from '@nestjs/common';
import type { NavigationTab } from '@novacrm/shared';
import { RecordsService } from './records.service';

/** Main navigation of signed-in users (any profile). */
@Controller('navigation')
export class NavigationController {
  constructor(private readonly records: RecordsService) {}

  /** Object tabs the caller may open, in display order. */
  @Get('tabs')
  tabs(): Promise<NavigationTab[]> {
    return this.records.tabs();
  }
}
