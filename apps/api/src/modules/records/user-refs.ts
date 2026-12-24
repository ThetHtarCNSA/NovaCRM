import { formatUserName, type RecordLocale, type RecordUserRef } from '@novacrm/shared';
import type { Transaction } from 'kysely';
import type { Database } from '../../database/database';

/** Loads the users once and returns id → { id, name, isActive } with the name in the locale. */
export async function loadUserRefs(
  trx: Transaction<Database>,
  ids: Iterable<string>,
  locale: RecordLocale,
): Promise<(id: string) => RecordUserRef> {
  const unique = [...new Set(ids)];
  const users = unique.length
    ? await trx
        .selectFrom('users')
        .select(['id', 'last_name', 'first_name', 'status'])
        .where('id', 'in', unique)
        .execute()
    : [];
  const refs = new Map(
    users.map((u) => [
      u.id,
      {
        id: u.id,
        name: formatUserName({ lastName: u.last_name, firstName: u.first_name }, locale),
        isActive: u.status !== 'inactive',
      },
    ]),
  );
  return (id) => refs.get(id) ?? { id, name: '', isActive: true };
}
