import type { LocalizedText } from '@novacrm/shared';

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
  AUTH_FORBIDDEN: 'この操作を行う権限がありません。',
  PERMISSION_DENIED: 'このオブジェクトに対する権限がありません。',
  USER_EMAIL_TAKEN: 'このメールアドレスは既に使用されています。',
  USER_CANNOT_CHANGE_SELF: '自分自身の有効状態やプロファイルは変更できません。',
  USER_LAST_ADMIN: '有効なシステム管理者が1人もいなくなるため、変更できません。',
  PROFILE_NOT_EDITABLE: '管理者プロファイルは常にすべての権限を持つため、変更できません。',
  NAV_PERSONALIZATION_DISABLED: 'ナビゲーション項目の編集は、管理者によって許可されていません。',
  VALIDATION_FAILED: '入力内容に誤りがあります。',
  UNSUPPORTED_MEDIA_TYPE: 'Content-Type は application/json である必要があります。',
  NOT_FOUND: '指定されたリソースが見つかりません。',
  REQUEST_FAILED: 'リクエストを処理できませんでした。',
  // Metadata (Object Manager)
  OBJECT_API_NAME_TAKEN: 'この API 参照名のオブジェクトは既に存在します。',
  OBJECT_STANDARD_PROTECTED: '標準オブジェクトは削除できません。',
  OBJECT_STANDARD_SETTING_NOT_EDITABLE:
    '標準オブジェクトで変更できるのは表示ラベル、説明、ヘルプ設定のみです。',
  OBJECT_IN_USE:
    '他のオブジェクトの参照関係または主従関係の項目がこのオブジェクトを参照しているため、削除できません。',
  // Metadata (Fields & Relationships, page layouts)
  FIELD_API_NAME_TAKEN: 'この API 参照名の項目は既にこのオブジェクトに存在します。',
  FIELD_STANDARD_PROTECTED: '標準項目は削除できません。',
  FIELD_STANDARD_SETTING_NOT_EDITABLE:
    '標準項目で変更できるのは表示ラベル、説明、ヘルプテキスト、履歴管理、項目レベルセキュリティ、ページレイアウトのみです。',
  FIELD_IN_USE: '他の数式または積み上げ集計項目がこの項目を使用しているため、削除できません。',
  FIELD_TYPE_DISABLED: 'このデータ型は使用できません（外部オブジェクトが必要です）。',
  FIELD_DUPLICATE_VALUES:
    '既存のレコードに重複した値があるため、一意または外部 ID に設定できません。重複を解消してから再試行してください。',
  FIELD_LENGTH_BELOW_DATA:
    '既存のレコードに{max}文字の値があるため、文字数を{max}より小さくできません。',
  RECORD_DUPLICATE_VALUE: '項目「{field}」に同じ値を持つレコードが既に存在します。',
  RECORD_DELETE_RESTRICTED:
    '次のレコードがこのレコードを参照しているため、削除できません: {references}。先に参照を解除するか、それらのレコードを削除してください。',
  RECORD_REPARENTING_NOT_ALLOWED:
    'この主従関係項目は親の変更（親の付け替え）が許可されていないため、作成後は変更できません。',
  RECORD_OWNER_FOLLOWS_MASTER:
    'このレコードの所有者は主レコードの所有者と同じになるため、変更できません。主レコードの所有者を変更してください。',
  ACTIVITY_EDIT_DENIED: 'この活動を作成または変更する権限がありません。',
  SEARCH_TOO_BROAD: '検索条件をもう少し詳しく入力してください',
  LIST_VIEW_NEEDS_FIX:
    'このリストビューの絞り込み条件で使用している項目が削除されています。条件を修正してください。',
  LIST_VIEW_NO_ACCESS:
    'このリストビューの絞り込み条件には、参照権限のない項目が含まれているため表示できません。',
  LIST_VIEW_LIMIT: '作成できるリストビューは1つのオブジェクトにつき{max}個までです。',
  EXPORT_TOO_MANY_ROWS:
    'エクスポートできるのは{max}件までです（現在{count}件）。条件で絞り込んでから再試行してください。',
  REPORT_NEEDS_FIX:
    'このレポートで使用している項目が削除されています。レポートを修正してください。',
  REPORT_NO_ACCESS: 'このレポートには、参照権限のない項目が含まれているため表示できません。',
  REPORT_LIMIT: '作成できる非公開レポートは{max}個までです。',
  REPORT_TOO_MANY_GROUPS:
    'グループが{max}個を超えています。グループ化する項目を変更するか、条件で絞り込んでください。',
  REPORT_TIMEOUT:
    'レポートの集計に時間がかかりすぎたため中止しました。条件で絞り込んでから再試行してください。',
  DASHBOARD_LIMIT: '作成できる非公開ダッシュボードは{max}個までです。',
  DASHBOARD_IS_DEFAULT:
    'このダッシュボードはデフォルトに設定されているため、削除や非公開への変更はできません。先に別のダッシュボードをデフォルトに設定してください。',
  DASHBOARD_DEFAULT_NOT_PUBLIC: 'デフォルトに設定できるのは公開ダッシュボードのみです。',
  DASHBOARD_REPORT_NOT_PUBLIC: '公開ダッシュボードで使用できるのは公開レポートのみです。',
  DASHBOARD_REPORT_NOT_GROUPED:
    'グラフには、グループ化されたレポート（サマリー形式）を選択してください。',
  DASHBOARD_COMPONENTS_OVERLAP: 'コンポーネントが重なっています。',
  RECORD_DELETED: '「{name}」を削除しました。',
  RECORD_HISTORY_CREATED: '作成されました。',
  ATTACHMENT_TOO_LARGE: 'ファイルサイズは{max}MB以下にしてください。',
  ATTACHMENT_EMPTY: '空のファイルは添付できません。',
  ATTACHMENT_FILE_MISSING: '添付ファイルの本体が見つかりません。管理者に連絡してください。',
  UPLOAD_INVALID:
    'アップロードの形式が正しくありません。multipart/form-data の「file」に1つのファイルを指定してください。',
  UPLOAD_HEADER_REQUIRED: 'アップロードには X-NovaCRM-Upload: 1 ヘッダーが必要です。',
  RECORD_DELETED_WITH_DETAILS: '「{name}」を削除しました。関連する {details} も削除されました。',
  INTERNAL_ERROR: 'サーバーエラーが発生しました。しばらくしてから再試行してください。',
  // Field-level validation errors
  FIELD_REQUIRED: '必須項目です。',
  FIELD_INVALID_EMAIL: 'メールアドレスの形式が正しくありません。',
  FIELD_TOO_LONG: '{max}文字以内で入力してください。',
  FIELD_INVALID_TYPE: '値の形式が正しくありません。',
  FIELD_UNKNOWN: '不明な項目です。',
  FIELD_INVALID: '値が正しくありません。',
  FIELD_INVALID_REFERENCE: '選択した値が存在しません。',
  FIELD_DUPLICATE: '同じ値が重複しています。',
  FIELD_NOT_EDITABLE: 'この項目は変更できません。',
  FIELD_API_NAME_INVALID:
    'API 参照名は英字で始め、英数字と単一のアンダースコアのみ使用できます（末尾のアンダースコア不可、最大40文字、「__c」は自動で付きます）。',
  FIELD_INVALID_URL: 'https:// で始まる URL を入力してください。',
  FIELD_INVALID_COLOR: '色は #RRGGBB 形式で入力してください。',
  FIELD_INVALID_AUTO_NUMBER_FORMAT:
    '表示形式には {0000} のような連番を1つ含めてください（使用可能: {YYYY} {YY} {MM} {DD}）。',
  FIELD_OPTION_NOT_ALLOWED: 'このデータ型ではこの設定は使用できません。',
  FIELD_REQUIRED_IN_LAYOUT: '必須項目はページレイアウトから外せません。',
  FIELD_MASTER_DETAIL_CUSTOM_ONLY: '主従関係はカスタムオブジェクトにのみ作成できます。',
  FIELD_HISTORY_LIMIT: '履歴管理できる項目は1つのオブジェクトにつき{max}個までです。',
  FIELD_HISTORY_NOT_SUPPORTED: '数式、積み上げ集計、自動採番の項目は履歴管理できません。',
  FIELD_MASTER_DETAIL_LIMIT: '1つのオブジェクトに作成できる主従関係は2つまでです。',
  FIELD_MASTER_DETAIL_SELF: '主従関係で自分自身のオブジェクトを主にすることはできません。',
  FIELD_MASTER_DETAIL_CIRCULAR: '主従関係が循環するため作成できません。',
  FIELD_MASTER_DETAIL_TOO_DEEP: '主従関係は3階層までしか作成できません。',
  FIELD_LOOKUP_REQUIRED_RESTRICT:
    '必須の参照関係項目では、参照先レコードの削除時の動作に「削除を許可しない」を選択してください。',
  FIELD_ROLL_UP_NOT_MASTER:
    '積み上げ集計は、選択したオブジェクトの主従関係の主オブジェクトにのみ作成できます。',
  FIELD_ROLL_UP_FIELD_NOT_NUMERIC:
    '合計・最小・最大には数値・通貨・パーセントの項目を選択してください。',
  FIELD_ROLL_UP_RELATIONSHIP_REQUIRED:
    '集計対象オブジェクトには、このオブジェクトへの主従関係項目が複数あります。使用する主従関係項目を選択してください。',
  FIELD_ROLL_UP_RELATIONSHIP_INVALID:
    '選択した項目は、集計対象オブジェクトからこのオブジェクトへの主従関係項目ではありません。',
  FIELD_NOT_ROLL_UP: '再計算できるのは積み上げ集計項目のみです。',
  FIELD_FORMULA_SYNTAX: '数式の{position}文字目付近に構文エラーがあります。',
  FIELD_FORMULA_UNKNOWN_FIELD: '数式で使われている項目「{name}」が存在しません。',
  FIELD_FORMULA_CIRCULAR: '数式が循環参照しています。',
  FIELD_FORMULA_TYPE: '数式の{position}文字目付近でデータ型が正しくありません。',
  // Record values (records API)
  FIELD_READ_ONLY: 'この項目は読み取り専用のため変更できません。',
  FIELD_INVALID_NUMBER: '数値を入力してください（例: 1234.5）。',
  FIELD_TOO_MANY_DIGITS: '整数部は{max}桁以内で入力してください。',
  FIELD_TOO_MANY_DECIMALS: '小数点以下は{max}桁以内で入力してください。',
  FIELD_INVALID_DATE: '日付は YYYY-MM-DD 形式で入力してください。',
  FIELD_INVALID_DATETIME:
    '日時はタイムゾーン付きの ISO 8601 形式で入力してください（例: 2026-12-23T09:00:00+09:00）。',
  FIELD_INVALID_TIME: '時刻は HH:mm または HH:mm:ss 形式で入力してください。',
  FIELD_INVALID_GEOLOCATION: '緯度は -90〜90、経度は -180〜180 の数値で入力してください。',
  FIELD_INVALID_PICKLIST: '選択リストに定義されていない値です。',
  FIELD_INACTIVE_PICKLIST: 'この選択肢は無効になっているため選択できません。',
  FIELD_MASKED_VALUE:
    'マスクされた値は保存できません。変更する場合は新しい値をそのまま入力してください。',
  // Activities
  FIELD_END_NOT_AFTER_START: '終了日時は開始日時より後にしてください。',
  FIELD_END_DATE_BEFORE_START: '終了日は開始日以降にしてください。',
  FIELD_ASSIGNEE_INACTIVE: '有効なユーザーを選択してください。',
  FIELD_ASSIGNEE_NO_ACCESS: '任命先のユーザーには、関連するレコードの参照権限がありません。',
  FIELD_NOT_SORTABLE: 'この項目では並べ替えできません。',
  FIELD_NOT_FILTERABLE: 'この項目ではこの条件で絞り込みできません。',
  FIELD_NOT_LIST_COLUMN: 'この項目は列に表示できません。',
  FIELD_INVALID_CURSOR:
    'ページ位置（cursor）が正しくありません。最初のページから取得し直してください。',
} as const;

export type MessageKey = keyof typeof ja;

const en: Record<MessageKey, string> = {
  AUTH_INVALID_CREDENTIALS: 'Invalid email or password.',
  AUTH_ACCOUNT_LOCKED:
    'Your account is locked. Try again in {minutes} minutes or contact your administrator.',
  AUTH_ACCOUNT_LOCKED_BY_ADMIN: 'Your account is locked. Please contact your administrator.',
  AUTH_UNAUTHENTICATED: 'Authentication required.',
  AUTH_FORBIDDEN: 'You do not have permission to do this.',
  PERMISSION_DENIED: 'You do not have access to this object.',
  USER_EMAIL_TAKEN: 'This email address is already in use.',
  USER_CANNOT_CHANGE_SELF: 'You cannot change your own active status or profile.',
  USER_LAST_ADMIN: 'This change would leave no active system administrator.',
  PROFILE_NOT_EDITABLE: 'Admin profiles always have full access and cannot be changed.',
  NAV_PERSONALIZATION_DISABLED: 'Your administrator does not allow editing the navigation items.',
  VALIDATION_FAILED: 'Some fields are invalid.',
  UNSUPPORTED_MEDIA_TYPE: 'Content-Type must be application/json.',
  NOT_FOUND: 'The requested resource was not found.',
  REQUEST_FAILED: 'The request could not be processed.',
  OBJECT_API_NAME_TAKEN: 'An object with this API name already exists.',
  OBJECT_STANDARD_PROTECTED: 'Standard objects cannot be deleted.',
  OBJECT_STANDARD_SETTING_NOT_EDITABLE:
    'On a standard object, only the labels, description and help settings can be changed.',
  OBJECT_IN_USE:
    'This object cannot be deleted because lookup or master-detail fields on other objects refer to it.',
  FIELD_API_NAME_TAKEN: 'A field with this API name already exists on this object.',
  FIELD_STANDARD_PROTECTED: 'Standard fields cannot be deleted.',
  FIELD_STANDARD_SETTING_NOT_EDITABLE:
    'On a standard field, only the labels, description, help text, history tracking, field-level security and page layout can be changed.',
  FIELD_IN_USE: 'This field cannot be deleted because a formula or roll-up summary field uses it.',
  FIELD_TYPE_DISABLED: 'This data type is not available (requires an external object).',
  FIELD_DUPLICATE_VALUES:
    'Existing records hold duplicate values, so this field cannot be made unique or an external ID. Remove the duplicates and try again.',
  FIELD_LENGTH_BELOW_DATA:
    'An existing record has a value of {max} characters, so the length cannot be less than {max}.',
  RECORD_DUPLICATE_VALUE: 'A record with the same value in the field "{field}" already exists.',
  RECORD_DELETE_RESTRICTED:
    'This record cannot be deleted because other records refer to it: {references}. Remove those references or delete those records first.',
  RECORD_REPARENTING_NOT_ALLOWED:
    'This master-detail field does not allow reparenting, so it cannot change after the record is created.',
  RECORD_OWNER_FOLLOWS_MASTER:
    'The owner of this record is always the owner of its master record. Change the owner of the master record instead.',
  ACTIVITY_EDIT_DENIED: 'You do not have permission to create or change this activity.',
  SEARCH_TOO_BROAD: 'Please make your search a little more specific.',
  RECORD_DELETED: '"{name}" was deleted.',
  RECORD_HISTORY_CREATED: 'Created.',
  ATTACHMENT_TOO_LARGE: 'The file must be {max} MB or smaller.',
  ATTACHMENT_EMPTY: 'An empty file cannot be attached.',
  ATTACHMENT_FILE_MISSING:
    'The content of this attachment could not be found. Contact your administrator.',
  UPLOAD_INVALID:
    'The upload is not valid. Send exactly one file in the multipart/form-data field "file".',
  UPLOAD_HEADER_REQUIRED: 'Uploads must send the header X-NovaCRM-Upload: 1.',
  RECORD_DELETED_WITH_DETAILS: '"{name}" was deleted. Also deleted: {details}.',
  INTERNAL_ERROR: 'A server error occurred. Please try again later.',
  FIELD_REQUIRED: 'This field is required.',
  FIELD_INVALID_EMAIL: 'Enter a valid email address.',
  FIELD_TOO_LONG: 'Must be {max} characters or fewer.',
  FIELD_INVALID_TYPE: 'Invalid value type.',
  FIELD_UNKNOWN: 'Unknown field.',
  FIELD_INVALID: 'Invalid value.',
  FIELD_INVALID_REFERENCE: 'The selected value does not exist.',
  FIELD_DUPLICATE: 'This value appears more than once.',
  FIELD_NOT_EDITABLE: 'This field cannot be changed.',
  FIELD_API_NAME_INVALID:
    'The API name must start with a letter and use only letters, numbers and single underscores (no trailing underscore, at most 40 characters; "__c" is added automatically).',
  FIELD_INVALID_URL: 'Enter a URL that starts with https://.',
  FIELD_INVALID_COLOR: 'Enter the color as #RRGGBB.',
  FIELD_INVALID_AUTO_NUMBER_FORMAT:
    'The display format must contain one number placeholder such as {0000} (allowed: {YYYY} {YY} {MM} {DD}).',
  FIELD_OPTION_NOT_ALLOWED: 'This option is not available for this data type.',
  FIELD_REQUIRED_IN_LAYOUT: 'Required fields cannot be removed from the page layout.',
  FIELD_MASTER_DETAIL_CUSTOM_ONLY:
    'Master-detail relationships can only be created on custom objects.',
  FIELD_HISTORY_LIMIT: 'An object can track the history of at most {max} fields.',
  FIELD_HISTORY_NOT_SUPPORTED:
    'The history of formula, roll-up summary and auto number fields cannot be tracked.',
  FIELD_MASTER_DETAIL_LIMIT: 'An object can have at most 2 master-detail relationships.',
  FIELD_MASTER_DETAIL_SELF: 'An object cannot be its own master.',
  FIELD_MASTER_DETAIL_CIRCULAR: 'This master-detail relationship would create a cycle.',
  FIELD_MASTER_DETAIL_TOO_DEEP: 'Master-detail relationships can be at most 3 levels deep.',
  FIELD_LOOKUP_REQUIRED_RESTRICT:
    'A required lookup must use "Don\'t allow deletion of the lookup record" when the related record is deleted.',
  FIELD_ROLL_UP_NOT_MASTER:
    'A roll-up summary can only be created on the master object of a master-detail relationship with the selected object.',
  FIELD_ROLL_UP_FIELD_NOT_NUMERIC: 'SUM, MIN and MAX need a number, currency or percent field.',
  FIELD_ROLL_UP_RELATIONSHIP_REQUIRED:
    'The summarized object has more than one master-detail field to this object. Choose the master-detail field to use.',
  FIELD_ROLL_UP_RELATIONSHIP_INVALID:
    'The selected field is not a master-detail field of the summarized object pointing at this object.',
  FIELD_NOT_ROLL_UP: 'Only roll-up summary fields can be recalculated.',
  FIELD_FORMULA_SYNTAX: 'Syntax error in the formula near character {position}.',
  FIELD_FORMULA_UNKNOWN_FIELD: 'The formula uses a field that does not exist: {name}.',
  FIELD_FORMULA_CIRCULAR: 'The formula refers to itself (circular reference).',
  FIELD_FORMULA_TYPE: 'Wrong data type in the formula near character {position}.',
  FIELD_READ_ONLY: 'This field is read-only and cannot be changed.',
  FIELD_INVALID_NUMBER: 'Enter a number (e.g. 1234.5).',
  FIELD_TOO_MANY_DIGITS: 'Use at most {max} digits before the decimal point.',
  FIELD_TOO_MANY_DECIMALS: 'Use at most {max} decimal places.',
  FIELD_INVALID_DATE: 'Enter the date as YYYY-MM-DD.',
  FIELD_INVALID_DATETIME:
    'Enter the date/time in ISO 8601 with a time zone (e.g. 2026-12-23T09:00:00+09:00).',
  FIELD_INVALID_TIME: 'Enter the time as HH:mm or HH:mm:ss.',
  FIELD_INVALID_GEOLOCATION:
    'Enter a latitude from -90 to 90 and a longitude from -180 to 180 as numbers.',
  FIELD_INVALID_PICKLIST: 'This value is not defined in the picklist.',
  FIELD_INACTIVE_PICKLIST: 'This picklist value is inactive and cannot be chosen.',
  FIELD_MASKED_VALUE:
    'A masked value cannot be saved. To change the value, enter the new value in full.',
  FIELD_END_NOT_AFTER_START: 'The end must be later than the start.',
  FIELD_END_DATE_BEFORE_START: 'The end date cannot be before the start date.',
  FIELD_ASSIGNEE_INACTIVE: 'Choose an active user.',
  FIELD_ASSIGNEE_NO_ACCESS: 'The assigned user does not have read access to the related record.',
  FIELD_NOT_SORTABLE: 'Records cannot be sorted by this field.',
  FIELD_NOT_FILTERABLE: 'This filter is not available for this field.',
  FIELD_NOT_LIST_COLUMN: 'This field cannot be shown as a column.',
  LIST_VIEW_NEEDS_FIX: 'A filter of this list view uses a deleted field. Please fix the filter.',
  LIST_VIEW_NO_ACCESS:
    'This list view cannot be shown because a filter uses a field you do not have access to.',
  REPORT_NEEDS_FIX: 'A field this report uses was deleted. Please fix the report.',
  REPORT_NO_ACCESS:
    'This report cannot be shown because it uses a field you do not have access to.',
  REPORT_LIMIT: 'You can create at most {max} private reports.',
  REPORT_TOO_MANY_GROUPS:
    'There are more than {max} groups. Group by another field or filter the report.',
  REPORT_TIMEOUT: 'The report took too long and was stopped. Filter the report and try again.',
  DASHBOARD_LIMIT: 'You can create at most {max} private dashboards.',
  DASHBOARD_IS_DEFAULT:
    'This is the default dashboard, so it cannot be deleted or made private. Set another dashboard as the default first.',
  DASHBOARD_DEFAULT_NOT_PUBLIC: 'Only a public dashboard can be the default.',
  DASHBOARD_REPORT_NOT_PUBLIC: 'A public dashboard can only use public reports.',
  DASHBOARD_REPORT_NOT_GROUPED: 'Choose a grouped report (summary format) for a chart.',
  DASHBOARD_COMPONENTS_OVERLAP: 'The components overlap.',
  LIST_VIEW_LIMIT: 'You can create at most {max} list views per object.',
  EXPORT_TOO_MANY_ROWS:
    'At most {max} records can be exported (now {count}). Filter the list and try again.',
  FIELD_INVALID_CURSOR: 'The page cursor is not valid. Start again from the first page.',
};

const catalogs: Record<Locale, Record<MessageKey, string>> = { ja, en };

/**
 * Values of `{name}` placeholders. A `{ ja, en }` value is shown in the
 * message's language (e.g. object labels).
 */
export type MessageParams = Record<string, string | number | LocalizedText>;

export function isMessageKey(value: unknown): value is MessageKey {
  return typeof value === 'string' && Object.hasOwn(ja, value);
}

/** The message in both product languages (error responses carry both). */
export function translateAll(key: MessageKey, params: MessageParams = {}): Record<Locale, string> {
  return { ja: translate('ja', key, params), en: translate('en', key, params) };
}

export function translate(locale: Locale, key: MessageKey, params: MessageParams = {}): string {
  return catalogs[locale][key].replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!(name in params)) return match;
    const value = params[name]!;
    return typeof value === 'object' ? value[locale] : String(value);
  });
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
