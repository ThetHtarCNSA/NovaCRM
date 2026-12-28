import type { Transaction } from 'kysely';
import type { AuthContext } from '../../common/http';
import type { Database } from '../../database/database';
import type { ObjectRow } from '../metadata/metadata-rows';
import type { PermissionService } from '../permissions/permission.service';
import type { RecordsService } from '../records/records.service';

/** The user whose access is checked: the caller, or a new assignee. */
export type ActivityUser = Pick<AuthContext, 'userId' | 'profileId' | 'isAdmin'>;

/**
 * What one user may do with the activities of an object's records, cached
 * for the request. Objects with "Allow Activities" off count as unreadable.
 */
export class ActivityAccess {
  private readonly objects = new Map<string, Promise<ObjectRow | undefined>>();
  private readonly reads = new Map<string, Promise<boolean>>();
  private readonly edits = new Map<string, Promise<boolean>>();
  private editActivities: Promise<boolean> | undefined;

  constructor(
    private readonly trx: Transaction<Database>,
    readonly user: ActivityUser,
    private readonly permissions: PermissionService,
    private readonly records: RecordsService,
  ) {}

  object(id: string): Promise<ObjectRow | undefined> {
    return cached(this.objects, id, () =>
      this.trx.selectFrom('object_definitions').selectAll().where('id', '=', id).executeTakeFirst(),
    );
  }

  /** The user reads the object's records, and it allows activities. */
  canRead(objectId: string): Promise<boolean> {
    return cached(this.reads, objectId, async () => {
      const object = await this.object(objectId);
      if (!object?.allow_activities) return false;
      return this.records.isReadable(object, this.user);
    });
  }

  async readable(objectIds: string[]): Promise<string[]> {
    const result: string[] = [];
    for (const id of objectIds) if (await this.canRead(id)) result.push(id);
    return result;
  }

  /** The user may edit the object's records (master-detail rule included). */
  canEditRecords(objectId: string): Promise<boolean> {
    return cached(this.edits, objectId, async () => {
      const ctx = { trx: this.trx, auth: this.user };
      return (
        (await this.permissions.can('edit', { id: objectId }, ctx)) &&
        (await this.permissions.masterAccess('edit', objectId, ctx))
      );
    });
  }

  /** 「活動の編集」 of the user's profile. */
  canEditActivities(): Promise<boolean> {
    this.editActivities ??= this.permissions.canEditActivities({ trx: this.trx, auth: this.user });
    return this.editActivities;
  }
}

function cached<T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let value = map.get(key);
  if (!value) {
    value = load();
    map.set(key, value);
  }
  return value;
}
