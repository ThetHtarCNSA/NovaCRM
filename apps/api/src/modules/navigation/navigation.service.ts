import { Injectable } from '@nestjs/common';
import {
  type DefaultNavigation,
  NAV_PAGES,
  type NavCustomLabel,
  type Navigation,
  type NavigationTab,
  type NavItemType,
  type UpdateDefaultNavigationInput,
  type UpdateNavigationInput,
} from '@novacrm/shared';
import { type Selectable, sql } from 'kysely';
import { AppError } from '../../common/app-error';
import type { ObjectDefinitionsTable, UserNavigationItemsTable } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';
import { PermissionService } from '../permissions/permission.service';
import { arrangeNavigation, mergeOrder } from './navigation-order';

type ObjectRow = Selectable<ObjectDefinitionsTable>;
type UserItem = Pick<Selectable<UserNavigationItemsTable>, 'hidden' | 'custom_label'> & {
  key: string;
};

/**
 * Something that can be a tab. `key` names it while ordering: the object's id,
 * or the page's "@reports" / "@dashboards" (which is also its API name).
 */
type NavItem = Omit<NavigationTab, 'hidden' | 'customLabel'> & { key: string };

const PAGES: readonly NavItem[] = NAV_PAGES.map((page) => ({
  key: page.apiName,
  ...page,
  pluralJa: page.labelJa,
  pluralEn: page.labelEn,
  color: null,
  inDevelopment: false,
}));

const keyOf = (row: { item_type: NavItemType; object_id: string | null }): string =>
  row.object_id ?? PAGES.find((p) => p.itemType === row.item_type)!.key;

/** The columns that say which item a row is. */
function itemColumns(key: string): { item_type: NavItemType; object_id: string | null } {
  const page = PAGES.find((p) => p.key === key);
  return page
    ? { item_type: page.itemType, object_id: null }
    : { item_type: 'object', object_id: key };
}

/** Main navigation: the tenant default and each user's own (milestone 6-A). */
@Injectable()
export class NavigationService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly permissions: PermissionService,
  ) {}

  /** The caller's tabs. Personal items are ignored while the tenant setting is off. */
  async mine(): Promise<Navigation> {
    const available = await this.openItems();
    const defaults = await this.defaultItems();
    const editable = await this.personalizationAllowed();
    const personal = editable ? await this.userItems() : [];

    const byKey = new Map(available.map((i) => [i.key, i]));
    const labels = new Map(personal.map((i) => [i.key, i.custom_label]));
    const items = arrangeNavigation(
      available.map((i) => i.key),
      defaults,
      personal,
    );
    return {
      tabs: items.map((i) => toTab(byKey.get(i.key)!, i.hidden, labels.get(i.key) ?? null)),
      editable,
      defaultTabs: defaults.flatMap((key) => byKey.get(key)?.apiName ?? []),
    };
  }

  async saveMine(input: UpdateNavigationInput): Promise<Navigation> {
    await this.assertPersonalizationAllowed();
    const trx = this.tenantDb.trx();
    const { tenantId, userId } = this.tenantDb.auth();
    await this.lockUser();

    const keyByName = new Map((await this.openItems()).map((i) => [i.apiName, i.key]));
    const current = await this.userItems();
    const items = new Map(current.map((i) => [i.key, { hidden: i.hidden, label: i.custom_label }]));
    const sent = input.tabs.flatMap((t) => {
      const key = keyByName.get(t.apiName);
      return key ? [{ key, hidden: t.hidden, label: t.customLabel }] : [];
    });
    for (const { key, hidden, label } of sent) items.set(key, { hidden, label });
    const order = await this.lockExisting(
      mergeOrder(
        current.map((i) => i.key),
        sent.map((i) => i.key),
      ),
    );

    await trx.deleteFrom('user_navigation_items').where('user_id', '=', userId).execute();
    if (order.length > 0) {
      await trx
        .insertInto('user_navigation_items')
        .values(
          order.map((key, i) => {
            const { hidden, label } = items.get(key)!;
            return {
              tenant_id: tenantId,
              user_id: userId,
              ...itemColumns(key),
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

  /** Setup > Navigation: every object with a tab and the pages (AdminGuard on the route). */
  async tenantDefault(): Promise<DefaultNavigation> {
    const available = [...(await this.tabObjects()).map(toItem), ...PAGES];
    const byKey = new Map(available.map((i) => [i.key, i]));
    const items = arrangeNavigation(
      available.map((i) => i.key),
      await this.defaultItems(),
      [],
    );
    return {
      tabs: items.map((i) => toTab(byKey.get(i.key)!, i.hidden, null)),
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

    const keyByName = new Map(
      [...(await this.tabObjects()).map(toItem), ...PAGES].map((i) => [i.apiName, i.key]),
    );
    const sent = input.tabs.flatMap((t) => {
      const key = keyByName.get(t.apiName);
      return key ? [{ key, hidden: t.hidden }] : [];
    });
    const removed = new Set(sent.filter((i) => i.hidden).map((i) => i.key));
    const current = await this.defaultItems();
    const order = await this.lockExisting(
      mergeOrder(
        current.filter((key) => !removed.has(key)),
        sent.filter((i) => !i.hidden).map((i) => i.key),
      ),
    );

    // Only the items read above: an object created meanwhile keeps its new row.
    if (current.length > 0) {
      const objectIds = current.filter((key) => itemColumns(key).item_type === 'object');
      await trx
        .deleteFrom('nav_default_items')
        .where((eb) =>
          eb.or([
            eb('item_type', '!=', 'object'),
            ...(objectIds.length > 0 ? [eb('object_id', 'in', objectIds)] : []),
          ]),
        )
        .execute();
    }
    if (order.length > 0) {
      await trx
        .insertInto('nav_default_items')
        .values(
          order.map((key, i) => ({
            tenant_id: tenantId,
            ...itemColumns(key),
            sort_order: (i + 1) * 10,
          })),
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

  /** The caller's objects, then the pages: everybody may open those. */
  private async openItems(): Promise<NavItem[]> {
    return [...(await this.openObjects()).map(toItem), ...PAGES];
  }

  /** Keys of the default navigation, in order. */
  private async defaultItems(): Promise<string[]> {
    const rows = await this.tenantDb
      .trx()
      .selectFrom('nav_default_items')
      .select(['item_type', 'object_id'])
      .orderBy('sort_order')
      // Ids are UUID v7: objects created at the same moment stay in creation order.
      .orderBy('object_id')
      .execute();
    return rows.map(keyOf);
  }

  private async userItems(): Promise<UserItem[]> {
    const rows = await this.tenantDb
      .trx()
      .selectFrom('user_navigation_items')
      .select(['item_type', 'object_id', 'hidden', 'custom_label'])
      .where('user_id', '=', this.tenantDb.auth().userId)
      .orderBy('sort_order')
      .execute();
    return rows.map((r) => ({ key: keyOf(r), hidden: r.hidden, custom_label: r.custom_label }));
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
   * Keeps the pages and the objects that still exist, and locks the objects, so they
   * cannot be deleted before the save ends; a delete under way is waited for.
   */
  private async lockExisting(keys: string[]): Promise<string[]> {
    const objectIds = keys.filter((key) => itemColumns(key).item_type === 'object');
    if (objectIds.length === 0) return keys;
    const rows = await this.tenantDb
      .trx()
      .selectFrom('object_definitions')
      .select('id')
      .where('id', 'in', objectIds)
      .orderBy('id')
      .forKeyShare()
      .execute();
    const existing = new Set([...rows.map((r) => r.id), ...PAGES.map((p) => p.key)]);
    return keys.filter((key) => existing.has(key));
  }

  /** Two saves of one user (two browser tabs) run one after the other. */
  private async lockUser(): Promise<void> {
    const { userId } = this.tenantDb.auth();
    await sql`select 1 from users where id = ${userId} for no key update`.execute(
      this.tenantDb.trx(),
    );
  }
}

const toItem = (o: ObjectRow): NavItem => ({
  key: o.id,
  itemType: 'object',
  apiName: o.api_name,
  labelJa: o.label_ja,
  labelEn: o.label_en,
  pluralJa: o.plural_ja,
  pluralEn: o.plural_en,
  color: o.color,
  inDevelopment: o.deployment_status === 'in_development',
});

function toTab(
  { key: _key, ...item }: NavItem,
  hidden: boolean,
  customLabel: NavCustomLabel | null,
): NavigationTab {
  return { ...item, hidden, customLabel };
}
