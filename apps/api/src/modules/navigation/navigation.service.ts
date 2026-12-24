import { Injectable } from '@nestjs/common';
import type {
  DefaultNavigation,
  NavCustomLabel,
  Navigation,
  NavigationTab,
  UpdateDefaultNavigationInput,
  UpdateNavigationInput,
} from '@novacrm/shared';
import { type Selectable, sql } from 'kysely';
import { AppError } from '../../common/app-error';
import type { ObjectDefinitionsTable, UserNavigationItemsTable } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';
import { PermissionService } from '../permissions/permission.service';
import { arrangeNavigation, mergeOrder } from './navigation-order';

type ObjectRow = Selectable<ObjectDefinitionsTable>;
type UserItem = Pick<Selectable<UserNavigationItemsTable>, 'object_id' | 'hidden' | 'custom_label'>;

/** Main navigation: the tenant default and each user's own (milestone 6-A). */
@Injectable()
export class NavigationService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly permissions: PermissionService,
  ) {}

  /** The caller's tabs. Personal items are ignored while the tenant setting is off. */
  async mine(): Promise<Navigation> {
    const objects = await this.openObjects();
    const defaults = await this.defaultItems();
    const editable = await this.personalizationAllowed();
    const personal = editable ? await this.userItems() : [];

    const byId = new Map(objects.map((o) => [o.id, o]));
    const labels = new Map(personal.map((i) => [i.object_id, i.custom_label]));
    const items = arrangeNavigation(
      objects.map((o) => o.id),
      defaults,
      personal.map((i) => ({ objectId: i.object_id, hidden: i.hidden })),
    );
    return {
      tabs: items.map((i) =>
        toTab(byId.get(i.objectId)!, i.hidden, labels.get(i.objectId) ?? null),
      ),
      editable,
      defaultTabs: defaults.flatMap((id) => byId.get(id)?.api_name ?? []),
    };
  }

  async saveMine(input: UpdateNavigationInput): Promise<Navigation> {
    await this.assertPersonalizationAllowed();
    const trx = this.tenantDb.trx();
    const { tenantId, userId } = this.tenantDb.auth();
    await this.lockUser();

    const idByName = new Map((await this.openObjects()).map((o) => [o.api_name, o.id]));
    const current = await this.userItems();
    const items = new Map(
      current.map((i) => [i.object_id, { hidden: i.hidden, label: i.custom_label }]),
    );
    const sent = input.tabs.flatMap((t) => {
      const id = idByName.get(t.apiName);
      return id ? [{ id, hidden: t.hidden, label: t.customLabel }] : [];
    });
    for (const { id, hidden, label } of sent) items.set(id, { hidden, label });
    const order = await this.lockExisting(
      mergeOrder(
        current.map((i) => i.object_id),
        sent.map((i) => i.id),
      ),
    );

    await trx.deleteFrom('user_navigation_items').where('user_id', '=', userId).execute();
    if (order.length > 0) {
      await trx
        .insertInto('user_navigation_items')
        .values(
          order.map((id, i) => {
            const { hidden, label } = items.get(id)!;
            return {
              tenant_id: tenantId,
              user_id: userId,
              object_id: id,
              sort_order: (i + 1) * 10,
              hidden,
              custom_label: label && JSON.stringify(label),
            };
          }),
        )
        .execute();
    }
    return this.mine();
  }

  /** 「デフォルトに戻す」: the user follows the default again. */
  async resetMine(): Promise<Navigation> {
    await this.assertPersonalizationAllowed();
    await this.lockUser();
    await this.tenantDb
      .trx()
      .deleteFrom('user_navigation_items')
      .where('user_id', '=', this.tenantDb.auth().userId)
      .execute();
    return this.mine();
  }

  /** Setup > Navigation: every object with a tab (AdminGuard on the route). */
  async tenantDefault(): Promise<DefaultNavigation> {
    const objects = await this.tabObjects();
    const byId = new Map(objects.map((o) => [o.id, o]));
    const items = arrangeNavigation(
      objects.map((o) => o.id),
      await this.defaultItems(),
      [],
    );
    return {
      tabs: items.map((i) => toTab(byId.get(i.objectId)!, i.hidden, null)),
      allowPersonalization: await this.personalizationAllowed(),
    };
  }

  async saveTenantDefault(input: UpdateDefaultNavigationInput): Promise<DefaultNavigation> {
    const trx = this.tenantDb.trx();
    const { tenantId } = this.tenantDb.auth();
    // The settings row is also the lock: two admins save one after the other.
    await trx
      .insertInto('tenant_settings')
      .values({ tenant_id: tenantId, allow_nav_personalization: input.allowPersonalization })
      .onConflict((oc) =>
        oc
          .column('tenant_id')
          .doUpdateSet({ allow_nav_personalization: input.allowPersonalization }),
      )
      .execute();

    const idByName = new Map((await this.tabObjects()).map((o) => [o.api_name, o.id]));
    const sent = input.tabs.flatMap((t) => {
      const id = idByName.get(t.apiName);
      return id ? [{ id, hidden: t.hidden }] : [];
    });
    const removed = new Set(sent.filter((i) => i.hidden).map((i) => i.id));
    const current = await this.defaultItems();
    const order = await this.lockExisting(
      mergeOrder(
        current.filter((id) => !removed.has(id)),
        sent.filter((i) => !i.hidden).map((i) => i.id),
      ),
    );

    if (current.length > 0) {
      await trx.deleteFrom('nav_default_items').where('object_id', 'in', current).execute();
    }
    if (order.length > 0) {
      await trx
        .insertInto('nav_default_items')
        .values(
          order.map((id, i) => ({ tenant_id: tenantId, object_id: id, sort_order: (i + 1) * 10 })),
        )
        .execute();
    }
    return this.tenantDefault();
  }

  // --- helpers ------------------------------------------------------------------------

  /** Objects with a tab: standard objects first, then custom ones, in creation order. */
  private tabObjects(): Promise<ObjectRow[]> {
    return this.tenantDb
      .trx()
      .selectFrom('object_definitions')
      .selectAll()
      .where('has_tab', '=', true)
      .orderBy('is_custom')
      .orderBy('created_at')
      .orderBy('api_name')
      .execute();
  }

  /**
   * Objects with a tab the caller may open: readable (detail objects: their
   * masters too); In Development objects for admin profiles only (CLAUDE.md §7).
   */
  private async openObjects(): Promise<ObjectRow[]> {
    const ctx = { trx: this.tenantDb.trx(), auth: this.tenantDb.auth() };
    const rows = (await this.tabObjects()).filter(
      (o) => ctx.auth.isAdmin || o.deployment_status === 'deployed',
    );
    const readable = await this.permissions.readableObjectIds(
      rows.map((o) => o.id),
      ctx,
    );
    const open: ObjectRow[] = [];
    for (const o of rows) {
      if (readable.has(o.id) && (await this.permissions.masterAccess('read', o.id, ctx))) {
        open.push(o);
      }
    }
    return open;
  }

  /** Object ids of the default navigation, in order. */
  private async defaultItems(): Promise<string[]> {
    const rows = await this.tenantDb
      .trx()
      .selectFrom('nav_default_items')
      .select('object_id')
      .orderBy('sort_order')
      // Ids are UUID v7: objects created at the same moment stay in creation order.
      .orderBy('object_id')
      .execute();
    return rows.map((r) => r.object_id);
  }

  private userItems(): Promise<UserItem[]> {
    return this.tenantDb
      .trx()
      .selectFrom('user_navigation_items')
      .select(['object_id', 'hidden', 'custom_label'])
      .where('user_id', '=', this.tenantDb.auth().userId)
      .orderBy('sort_order')
      .execute();
  }

  private async personalizationAllowed(): Promise<boolean> {
    const row = await this.tenantDb
      .trx()
      .selectFrom('tenant_settings')
      .select('allow_nav_personalization')
      .executeTakeFirst();
    return row?.allow_nav_personalization ?? true;
  }

  private async assertPersonalizationAllowed(): Promise<void> {
    if (!(await this.personalizationAllowed())) {
      throw new AppError(403, 'NAV_PERSONALIZATION_DISABLED');
    }
  }

  /**
   * Keeps the ids of objects that still exist and locks them, so they cannot
   * be deleted before the save ends; a delete under way is waited for.
   */
  private async lockExisting(objectIds: string[]): Promise<string[]> {
    if (objectIds.length === 0) return [];
    const rows = await this.tenantDb
      .trx()
      .selectFrom('object_definitions')
      .select('id')
      .where('id', 'in', objectIds)
      .orderBy('id')
      .forKeyShare()
      .execute();
    const existing = new Set(rows.map((r) => r.id));
    return objectIds.filter((id) => existing.has(id));
  }

  /** Two saves of one user (two browser tabs) run one after the other. */
  private async lockUser(): Promise<void> {
    const { userId } = this.tenantDb.auth();
    await sql`select 1 from users where id = ${userId} for no key update`.execute(
      this.tenantDb.trx(),
    );
  }
}

function toTab(o: ObjectRow, hidden: boolean, customLabel: NavCustomLabel | null): NavigationTab {
  return {
    apiName: o.api_name,
    labelJa: o.label_ja,
    labelEn: o.label_en,
    pluralJa: o.plural_ja,
    pluralEn: o.plural_en,
    color: o.color,
    inDevelopment: o.deployment_status === 'in_development',
    hidden,
    customLabel,
  };
}
