import { z } from 'zod';

/*
 * Main navigation (milestone 6-A): the tenant's default tabs, and each user's
 * own order, hidden tabs and tab names. ホーム is not an item: it is always first.
 * Items are objects, and since 6-G the レポート and ダッシュボード pages.
 */

export const NAV_LABEL_MAX_LENGTH = 80;
export const NAV_ITEM_TYPES = ['object', 'reports', 'dashboards'] as const;
export type NavItemType = (typeof NAV_ITEM_TYPES)[number];

/** Items that are pages. Their `apiName` starts with "@", so it is never an object's. */
export const NAV_PAGES = [
  { itemType: 'reports', apiName: '@reports', labelJa: 'レポート', labelEn: 'Reports' },
  {
    itemType: 'dashboards',
    apiName: '@dashboards',
    labelJa: 'ダッシュボード',
    labelEn: 'Dashboards',
  },
] as const satisfies readonly {
  itemType: NavItemType;
  apiName: `@${string}`;
  labelJa: string;
  labelEn: string;
}[];

/** Most items accepted in one PUT (one per object). */
export const MAX_NAV_ITEMS = 1000;

/** A user's own name for a tab; null = the object's label in that language. */
export interface NavCustomLabel {
  ja: string | null;
  en: string | null;
}

/** A tab of the main navigation. */
export interface NavigationTab {
  itemType: NavItemType;
  /** The object's API name, or the page's key of NAV_PAGES. */
  apiName: string;
  labelJa: string;
  labelEn: string;
  pluralJa: string;
  pluralEn: string;
  color: string | null;
  /** Shown to admins only, with an "In Development" badge. */
  inDevelopment: boolean;
  /** Not in the bar, but offered in 「項目を追加」. */
  hidden: boolean;
  customLabel: NavCustomLabel | null;
}

/** GET / PUT / DELETE /navigation/tabs: the caller's navigation. */
export interface Navigation {
  /** Every tab the caller may open: shown tabs in order, then the hidden ones. */
  tabs: NavigationTab[];
  /** The caller may personalize the navigation (tenant setting). */
  editable: boolean;
  /** The shown tabs of the tenant default (API names, in order), for 「デフォルトに戻す」. */
  defaultTabs: string[];
}

/** GET / PUT /navigation/default (admins). */
export interface DefaultNavigation {
  /** Every object with a tab and every page: the default's tabs in order, then the others (hidden). */
  tabs: NavigationTab[];
  allowPersonalization: boolean;
}

/** Blank = back to the object's label. */
const customLabelText = z
  .string()
  .trim()
  .max(NAV_LABEL_MAX_LENGTH)
  .nullable()
  .transform((v) => v || null);

const customLabel = z
  .strictObject({ ja: customLabelText, en: customLabelText })
  .nullable()
  .transform((v) => (v && (v.ja || v.en) ? v : null));

const uniqueApiNames = (items: readonly { apiName: string }[], ctx: z.RefinementCtx) => {
  const seen = new Set<string>();
  items.forEach(({ apiName }, i) => {
    if (seen.has(apiName)) {
      ctx.addIssue({
        code: 'custom',
        path: [i, 'apiName'],
        params: { code: 'FIELD_DUPLICATE' },
      });
    }
    seen.add(apiName);
  });
};

const apiName = z.string().min(1).max(100);

/**
 * Body of PUT /navigation/tabs: items in display order. Objects that are not
 * listed keep their state (created or made visible while the user was editing);
 * listed objects the caller cannot open any more are ignored.
 */
export const updateNavigationSchema = z.strictObject({
  tabs: z
    .array(
      z.strictObject({
        apiName,
        hidden: z.boolean(),
        customLabel: customLabel.optional().default(null),
      }),
    )
    .max(MAX_NAV_ITEMS)
    .superRefine(uniqueApiNames),
});

/** Body of PUT /navigation/default. Same rules for objects that are not listed. */
export const updateDefaultNavigationSchema = z.strictObject({
  allowPersonalization: z.boolean(),
  tabs: z
    .array(z.strictObject({ apiName, hidden: z.boolean() }))
    .max(MAX_NAV_ITEMS)
    .superRefine(uniqueApiNames),
});

export type UpdateNavigationRequest = z.input<typeof updateNavigationSchema>;
export type UpdateNavigationInput = z.output<typeof updateNavigationSchema>;
export type UpdateDefaultNavigationRequest = z.input<typeof updateDefaultNavigationSchema>;
export type UpdateDefaultNavigationInput = z.output<typeof updateDefaultNavigationSchema>;
