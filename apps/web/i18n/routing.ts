import { defineRouting } from 'next-intl/routing';

/**
 * Product UI supports Japanese (default) and English only.
 * Browser-language detection is off: `/` always opens Japanese, and users
 * switch with the JA/EN toggle (a per-user preference is added later).
 */
export const routing = defineRouting({
  locales: ['ja', 'en'],
  defaultLocale: 'ja',
  localeDetection: false,
});

export type Locale = (typeof routing.locales)[number];
