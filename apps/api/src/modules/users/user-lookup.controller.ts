import { Controller, Get, Query } from '@nestjs/common';
import type { UserLookupItem } from '@novacrm/shared';
import { UserLookupService } from './user-lookup.service';

/**
 * GET /users/lookup?q=&locale= — active users for the owner picker. For every
 * signed-in user (GET /users is for admins), so it returns only what the
 * picker shows: see UserLookupItem.
 */
@Controller('users/lookup')
export class UserLookupController {
  constructor(private readonly users: UserLookupService) {}

  @Get()
  search(@Query('q') q?: unknown, @Query('locale') locale?: unknown): Promise<UserLookupItem[]> {
    return this.users.search(typeof q === 'string' ? q : '', locale === 'en' ? 'en' : 'ja');
  }
}
