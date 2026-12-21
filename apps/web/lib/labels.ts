/** Picks the label for the UI language (ja | en) from a `{ labelJa, labelEn }` object. */
export function localizedLabel(item: { labelJa: string; labelEn: string }, locale: string): string {
  return locale === 'en' ? item.labelEn : item.labelJa;
}

/** Picks the plural label (object tabs, permission matrix rows). */
export function localizedPlural(item: { pluralJa: string; pluralEn: string }, locale: string) {
  return locale === 'en' ? item.pluralEn : item.pluralJa;
}

/**
 * The profile the permission screen opens with: Standard User when present
 * (the one admins change most), else the first editable profile, else the first.
 */
export function defaultPermissionProfile<T extends { apiName: string; isAdmin: boolean }>(
  profiles: readonly T[],
): T | undefined {
  return (
    profiles.find((p) => p.apiName === 'standard_user') ??
    profiles.find((p) => !p.isAdmin) ??
    profiles[0]
  );
}
