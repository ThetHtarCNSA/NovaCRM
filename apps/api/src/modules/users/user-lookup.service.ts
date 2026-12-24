import { Injectable } from '@nestjs/common';
import {
  formatUserName,
  type RecordLocale,
  USER_LOOKUP_LIMIT,
  USER_LOOKUP_QUERY_MAX_LENGTH,
  type UserLookupItem,
} from '@novacrm/shared';
import { sql } from 'kysely';
import { TenantDbService } from '../../database/tenant-db.service';
import { containsPattern } from '../records/record-query';

/** Finds active users of the caller's tenant by name (owner picker). */
@Injectable()
export class UserLookupService {
  constructor(private readonly tenantDb: TenantDbService) {}

  async search(text: string, locale: RecordLocale): Promise<UserLookupItem[]> {
    // Never select more columns than the response needs (no email domain, status, login data).
    const localPart = sql<string>`split_part(u.email, '@', 1)`;
    let query = this.tenantDb
      .trx()
      .selectFrom('users as u')
      .leftJoin('roles as r', (join) =>
        join.onRef('r.tenant_id', '=', 'u.tenant_id').onRef('r.id', '=', 'u.role_id'),
      )
      .select([
        'u.id',
        'u.last_name',
        'u.first_name',
        locale === 'en' ? 'r.label_en as role' : 'r.label_ja as role',
        localPart.as('local_part'),
      ])
      .where('u.status', '=', 'active');
    // Spaces (half or full width) do not matter: 「山田太郎」 finds 「山田 太郎」.
    const q = text.slice(0, USER_LOOKUP_QUERY_MAX_LENGTH).replace(/[\s\u3000]/g, '');
    if (q) {
      const pattern = containsPattern(q);
      query = query.where(
        sql<boolean>`(
          replace(concat(u.last_name, u.first_name), ' ', '') ilike ${pattern}
          or replace(concat(u.first_name, u.last_name), ' ', '') ilike ${pattern}
          or ${localPart} ilike ${pattern}
        )`,
      );
    }
    const rows = await query
      .orderBy('u.last_name')
      .orderBy('u.first_name')
      .orderBy('u.id')
      .limit(USER_LOOKUP_LIMIT)
      .execute();

    const users = rows.map((u) => ({
      id: u.id,
      name: formatUserName({ lastName: u.last_name, firstName: u.first_name }, locale),
      role: u.role,
      localPart: u.local_part,
    }));
    return users.map((u) => {
      // The role does not tell two people with the same name and role apart.
      const ambiguous = users.some((o) => o.id !== u.id && o.name === u.name && o.role === u.role);
      return {
        id: u.id,
        name: u.name,
        secondary: ambiguous ? u.localPart : (u.role ?? u.localPart),
      };
    });
  }
}
