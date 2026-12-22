import {
  createObjectSchema,
  type CreateObjectRequest,
  type DeploymentStatus,
  formatAutoNumber,
  type HelpType,
  NEW_OBJECT_DEFAULTS,
  type ObjectDetail,
  type ObjectReference,
  type ObjectSettingKey,
  OBJECT_LIMITS,
  objectSettingIssues,
  type RecordNameType,
  STANDARD_OBJECT_EDITABLE_SETTINGS,
  updateObjectSchema,
  type UpdateObjectRequest,
} from '@novacrm/shared';

/*
 * New / Edit Custom Object page (Setup > Object Manager): the form state and
 * how it maps to the API bodies. Kept free of React so it can be unit tested.
 */

/** What the form holds. Numbers are kept as typed text until they are sent. */
export interface ObjectFormValues {
  labelJa: string;
  labelEn: string;
  pluralJa: string;
  pluralEn: string;
  /** Without the `__c` suffix (shown next to the input). */
  apiName: string;
  description: string;
  helpType: HelpType;
  helpUrl: string;
  recordNameLabelJa: string;
  recordNameLabelEn: string;
  recordNameType: RecordNameType;
  autoNumberFormat: string;
  autoNumberStart: string;
  allowReports: boolean;
  allowActivities: boolean;
  trackFieldHistory: boolean;
  allowChatter: boolean;
  allowSharing: boolean;
  allowBulkApi: boolean;
  allowStreamingApi: boolean;
  deploymentStatus: DeploymentStatus;
  allowSearch: boolean;
  notesAndAttachments: boolean;
  hasTab: boolean;
}

export type ObjectFormKey = keyof ObjectFormValues;

/** The Salesforce example format offered when Auto Number is picked. */
export const DEFAULT_AUTO_NUMBER_FORMAT = 'A-{0000}';

/** Defaults of Salesforce's "New Custom Object" page. */
export function emptyObjectForm(): ObjectFormValues {
  const d = NEW_OBJECT_DEFAULTS;
  return {
    labelJa: '',
    labelEn: '',
    pluralJa: '',
    pluralEn: '',
    apiName: '',
    description: '',
    helpType: d.helpType,
    helpUrl: '',
    recordNameLabelJa: d.recordNameLabelJa,
    recordNameLabelEn: d.recordNameLabelEn,
    recordNameType: d.recordNameType,
    autoNumberFormat: DEFAULT_AUTO_NUMBER_FORMAT,
    autoNumberStart: String(d.autoNumberStart),
    allowReports: d.allowReports,
    allowActivities: d.allowActivities,
    trackFieldHistory: d.trackFieldHistory,
    allowChatter: d.allowChatter,
    allowSharing: d.allowSharing,
    allowBulkApi: d.allowBulkApi,
    allowStreamingApi: d.allowStreamingApi,
    deploymentStatus: d.deploymentStatus,
    allowSearch: d.allowSearch,
    notesAndAttachments: d.notesAndAttachments,
    hasTab: d.hasTab,
  };
}

/** The api_name without its `__c` suffix (standard names stay as they are). */
export function apiNameBase(apiName: string): string {
  return apiName.endsWith('__c') ? apiName.slice(0, -3) : apiName;
}

/** The form for editing an existing object. */
export function objectFormFromDetail(o: ObjectDetail): ObjectFormValues {
  return {
    labelJa: o.labelJa,
    labelEn: o.labelEn,
    pluralJa: o.pluralJa,
    pluralEn: o.pluralEn,
    apiName: apiNameBase(o.apiName),
    description: o.description ?? '',
    helpType: o.helpType,
    helpUrl: o.helpUrl ?? '',
    recordNameLabelJa: o.recordNameLabelJa,
    recordNameLabelEn: o.recordNameLabelEn,
    recordNameType: o.recordNameType,
    autoNumberFormat: o.autoNumberFormat ?? DEFAULT_AUTO_NUMBER_FORMAT,
    // Editing shows the next number; it is sent only when the admin changes it.
    autoNumberStart: String(o.autoNumberNext),
    allowReports: o.allowReports,
    allowActivities: o.allowActivities,
    trackFieldHistory: o.trackFieldHistory,
    allowChatter: o.allowChatter,
    allowSharing: o.allowSharing,
    allowBulkApi: o.allowBulkApi,
    allowStreamingApi: o.allowStreamingApi,
    deploymentStatus: o.deploymentStatus,
    allowSearch: o.allowSearch,
    notesAndAttachments: o.notesAndAttachments,
    hasTab: o.hasTab,
  };
}

/**
 * Suggests an object name from the English label, as Salesforce does:
 * "Project Task" -> "Project_Task". Characters that are not allowed are
 * dropped; returns '' when nothing usable is left.
 */
export function suggestApiName(label: string): string {
  const base = label
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^[^A-Za-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, OBJECT_LIMITS.apiNameMaxLength)
    .replace(/_+$/, '');
  return base;
}

/** Whole number text → number; anything else → NaN (refused by the schema). */
function toInteger(text: string): number {
  return /^\s*\d+\s*$/.test(text) ? Number(text) : Number.NaN;
}

function settingsBody(f: ObjectFormValues) {
  const isAuto = f.recordNameType === 'auto_number';
  return {
    labelJa: f.labelJa,
    labelEn: f.labelEn,
    pluralJa: f.pluralJa,
    pluralEn: f.pluralEn,
    description: f.description,
    helpType: f.helpType,
    helpUrl: f.helpType === 'url' ? f.helpUrl : null,
    recordNameLabelJa: f.recordNameLabelJa,
    recordNameLabelEn: f.recordNameLabelEn,
    recordNameType: f.recordNameType,
    autoNumberFormat: isAuto ? f.autoNumberFormat : null,
    allowReports: f.allowReports,
    allowActivities: f.allowActivities,
    trackFieldHistory: f.trackFieldHistory,
    allowChatter: f.allowChatter,
    allowSharing: f.allowSharing,
    allowBulkApi: f.allowBulkApi,
    allowStreamingApi: f.allowStreamingApi,
    deploymentStatus: f.deploymentStatus,
    allowSearch: f.allowSearch,
    notesAndAttachments: f.notesAndAttachments,
    hasTab: f.hasTab,
  };
}

/** Body of POST /metadata/objects. */
export function toCreateBody(f: ObjectFormValues): CreateObjectRequest {
  return {
    apiName: f.apiName.trim(),
    ...settingsBody(f),
    // Only an Auto Number record name has a starting number.
    ...(f.recordNameType === 'auto_number'
      ? { autoNumberStart: toInteger(f.autoNumberStart) }
      : {}),
  };
}

/**
 * Body of PATCH /metadata/objects/:apiName. A standard object sends only the
 * settings admins may change. The starting number is sent only when it was
 * changed, so saving other settings never restarts the numbering.
 */
export function toUpdateBody(f: ObjectFormValues, current: ObjectDetail): UpdateObjectRequest {
  const all = settingsBody(f);
  if (!current.isCustom) {
    const body: Record<string, unknown> = {};
    for (const key of STANDARD_OBJECT_EDITABLE_SETTINGS) {
      if (key in all) body[key] = all[key as keyof typeof all];
    }
    return body as UpdateObjectRequest;
  }
  const startChanged =
    f.recordNameType === 'auto_number' &&
    (current.recordNameType !== 'auto_number' ||
      f.autoNumberStart.trim() !== String(current.autoNumberNext));
  return startChanged ? { ...all, autoNumberStart: toInteger(f.autoNumberStart) } : all;
}

/** Whether a setting can be changed on this object (standard objects: a few only). */
export function isEditableSetting(key: ObjectFormKey, current: ObjectDetail | null): boolean {
  if (current === null) return true;
  if (key === 'apiName') return false;
  if (current.isCustom) return true;
  return (STANDARD_OBJECT_EDITABLE_SETTINGS as readonly string[]).includes(key);
}

/** Message keys (ObjectForm.errors.*) the form shows under an input. */
export type ObjectFormError =
  | 'required'
  | 'tooLong'
  | 'apiNameInvalid'
  | 'helpUrlInvalid'
  | 'autoNumberFormatInvalid'
  | 'startNumberInvalid'
  | 'invalid';

const CODE_TO_ERROR: Record<string, ObjectFormError> = {
  FIELD_REQUIRED: 'required',
  FIELD_API_NAME_INVALID: 'apiNameInvalid',
  FIELD_INVALID_URL: 'helpUrlInvalid',
  FIELD_INVALID_AUTO_NUMBER_FORMAT: 'autoNumberFormatInvalid',
};

/**
 * Checks the form with the same zod schemas as the API (so the browser shows
 * the errors before sending), plus the rules between settings. Returns the
 * first error of each input; empty when the form can be sent.
 */
export function validateObjectForm(
  f: ObjectFormValues,
  current: ObjectDetail | null,
): Partial<Record<ObjectFormKey, ObjectFormError>> {
  const errors: Partial<Record<ObjectFormKey, ObjectFormError>> = {};
  const add = (key: string, error: ObjectFormError) => {
    if (key in f && !(key in errors)) errors[key as ObjectFormKey] = error;
  };

  const parsed =
    current === null
      ? createObjectSchema.safeParse(toCreateBody(f))
      : updateObjectSchema.safeParse(toUpdateBody(f, current));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '');
      const code = (issue as { params?: { code?: string } }).params?.code;
      if (key === 'autoNumberStart') add(key, 'startNumberInvalid');
      else if (code && CODE_TO_ERROR[code]) add(key, CODE_TO_ERROR[code]);
      else if (issue.code === 'too_small') add(key, 'required');
      else if (issue.code === 'too_big') add(key, 'tooLong');
      else add(key, 'invalid');
    }
  }
  // The create schema checks these itself; an update is checked on the merged result.
  if (current !== null && current.isCustom) {
    for (const issue of objectSettingIssues({
      helpType: f.helpType,
      helpUrl: f.helpType === 'url' ? f.helpUrl.trim() || null : null,
      recordNameType: f.recordNameType,
      autoNumberFormat: f.autoNumberFormat.trim() || null,
    })) {
      add(issue.path, CODE_TO_ERROR[issue.code] ?? 'invalid');
    }
  }
  return errors;
}

/** "Preview: A-0001" text of the auto number settings, or null when invalid. */
export function autoNumberPreview(f: ObjectFormValues, now: Date = new Date()): string | null {
  return formatAutoNumber(f.autoNumberFormat.trim(), toInteger(f.autoNumberStart), now);
}

/** The settings shown on the Details tab and in the form, in page order. */
export const OBJECT_SETTING_GROUPS = {
  optionalFeatures: ['allowReports', 'allowActivities', 'trackFieldHistory', 'allowChatter'],
  classification: ['allowSharing', 'allowBulkApi', 'allowStreamingApi'],
  search: ['allowSearch'],
  creationOptions: ['notesAndAttachments', 'hasTab'],
} as const satisfies Record<string, readonly (ObjectSettingKey & ObjectFormKey)[]>;

/** `details.referencedBy` of a 409 OBJECT_IN_USE error, read defensively. */
export function referencesOf(details: Record<string, unknown>): ObjectReference[] {
  const list = details.referencedBy;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (r): r is ObjectReference =>
      !!r &&
      typeof r === 'object' &&
      typeof (r as ObjectReference).objectApiName === 'string' &&
      typeof (r as ObjectReference).fieldApiName === 'string',
  );
}

/** Tabs of an object in Object Manager (prototype order). */
export const OBJECT_TABS = ['details', 'fields', 'layout'] as const;
export type ObjectTab = (typeof OBJECT_TABS)[number];

/** The `?tab=` value of the object page; unknown values open Details. */
export function parseObjectTab(value: string | string[] | undefined): ObjectTab {
  return typeof value === 'string' && (OBJECT_TABS as readonly string[]).includes(value)
    ? (value as ObjectTab)
    : 'details';
}
