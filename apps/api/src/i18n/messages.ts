/**
 * API error messages in the two product languages (ja = default, en).
 * Keys are stable error codes that clients may also use for their own text.
 * `{name}` placeholders are filled from the error's params.
 */
export const LOCALES = ['ja', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'ja';

const ja = {
  // Request-level errors
  AUTH_INVALID_CREDENTIALS: 'メールアドレスまたはパスワードが正しくありません。',
  AUTH_ACCOUNT_LOCKED:
    'アカウントがロックされています。{minutes}分後に再試行するか、管理者に連絡してください。',
  AUTH_ACCOUNT_LOCKED_BY_ADMIN: 'アカウントがロックされています。管理者に連絡してください。',
  AUTH_UNAUTHENTICATED: 'ログインが必要です。',
  VALIDATION_FAILED: '入力内容に誤りがあります。',
  UNSUPPORTED_MEDIA_TYPE: 'Content-Type は application/json である必要があります。',
  NOT_FOUND: '指定されたリソースが見つかりません。',
  INTERNAL_ERROR: 'サーバーエラーが発生しました。しばらくしてから再試行してください。',
  // Field-level validation errors
  FIELD_REQUIRED: '必須項目です。',
  FIELD_INVALID_EMAIL: 'メールアドレスの形式が正しくありません。',
  FIELD_TOO_LONG: '{max}文字以内で入力してください。',
  FIELD_INVALID_TYPE: '値の形式が正しくありません。',
  FIELD_UNKNOWN: '不明な項目です。',
  FIELD_INVALID: '値が正しくありません。',
} as const;

export type MessageKey = keyof typeof ja;

const en: Record<MessageKey, string> = {
  AUTH_INVALID_CREDENTIALS: 'Invalid email or password.',
  AUTH_ACCOUNT_LOCKED:
    'Your account is locked. Try again in {minutes} minutes or contact your administrator.',
  AUTH_ACCOUNT_LOCKED_BY_ADMIN: 'Your account is locked. Please contact your administrator.',
  AUTH_UNAUTHENTICATED: 'Authentication required.',
  VALIDATION_FAILED: 'Some fields are invalid.',
  UNSUPPORTED_MEDIA_TYPE: 'Content-Type must be application/json.',
  NOT_FOUND: 'The requested resource was not found.',
  INTERNAL_ERROR: 'A server error occurred. Please try again later.',
  FIELD_REQUIRED: 'This field is required.',
  FIELD_INVALID_EMAIL: 'Enter a valid email address.',
  FIELD_TOO_LONG: 'Must be {max} characters or fewer.',
  FIELD_INVALID_TYPE: 'Invalid value type.',
  FIELD_UNKNOWN: 'Unknown field.',
  FIELD_INVALID: 'Invalid value.',
};

const catalogs: Record<Locale, Record<MessageKey, string>> = { ja, en };

export type MessageParams = Record<string, string | number>;

export function translate(locale: Locale, key: MessageKey, params: MessageParams = {}): string {
  return catalogs[locale][key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/**
 * Picks `ja` or `en` from an Accept-Language header, honouring q-values.
 * Anything else (missing, other languages) falls back to Japanese.
 */
export function localeFromAcceptLanguage(header: string | undefined): Locale {
  if (!header) return DEFAULT_LOCALE;
  const candidates = header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...rest] = part.trim().split(';');
      const qParam = rest.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const q = qParam ? Number(qParam.slice(2)) : 1;
      return { lang: tag.trim().toLowerCase().split('-')[0], q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((c) => c.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const c of candidates) {
    if (c.lang === 'ja' || c.lang === 'en') return c.lang;
  }
  return DEFAULT_LOCALE;
}
