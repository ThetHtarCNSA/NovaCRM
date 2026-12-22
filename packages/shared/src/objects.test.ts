import { describe, expect, it } from 'vitest';
import {
  createObjectSchema,
  normalizeHelpUrl,
  normalizeObjectApiName,
  objectSettingIssues,
  updateObjectSchema,
} from './objects';

const minimal = {
  apiName: 'Invoice',
  labelJa: '請求書',
  labelEn: 'Invoice',
  pluralJa: '請求書',
  pluralEn: 'Invoices',
};

/** The `params.code` of every issue, by path. */
function issueCodes(result: { success: boolean; error?: { issues: unknown[] } }) {
  return (result.error?.issues ?? []).map((i) => {
    const issue = i as { path: PropertyKey[]; code: string; params?: { code?: string } };
    return [issue.path.join('.'), issue.params?.code ?? issue.code];
  });
}

describe('normalizeObjectApiName', () => {
  it.each([
    ['Invoice', 'Invoice__c'],
    ['  Invoice  ', 'Invoice__c'],
    ['Invoice__c', 'Invoice__c'],
    ['Invoice__C', 'Invoice__c'],
    ['invoice__c', 'invoice__c'],
    ['Sales_Order_2', 'Sales_Order_2__c'],
    ['A', 'A__c'],
    ['x1', 'x1__c'],
    ['A'.repeat(40), `${'A'.repeat(40)}__c`],
    [`${'A'.repeat(40)}__C`, `${'A'.repeat(40)}__c`],
  ])('%j -> %j', (input, expected) => {
    expect(normalizeObjectApiName(input)).toBe(expected);
  });

  it.each([
    '',
    '__c',
    '__C',
    '1Invoice', // starts with a digit
    '_Invoice', // starts with an underscore
    'Invoice_', // trailing underscore
    'Invoice___c', // base "Invoice_" ends with an underscore
    'Sales__Order', // double underscore
    'Invoice__c__c', // the suffix is removed once: base "Invoice__c"
    'Invoice__C__c',
    'Invoice__x',
    'In voice',
    'Invoice-1',
    '請求書',
    'Invoïce',
    'A'.repeat(41), // 41 characters without __c
    `${'A'.repeat(41)}__c`,
  ])('refuses %j', (input) => {
    expect(normalizeObjectApiName(input)).toBeNull();
  });
});

describe('normalizeHelpUrl', () => {
  it.each([
    ['https://help.example.co.jp/invoice', 'https://help.example.co.jp/invoice'],
    ['  https://example.com/a?b=1#c ', 'https://example.com/a?b=1#c'],
    ['HTTPS://example.com', 'https://example.com'],
  ])('%j -> %j', (input, expected) => {
    expect(normalizeHelpUrl(input)).toBe(expected);
  });

  it.each([
    'javascript:alert(1)',
    'JavaScript://example.com/%0Aalert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://example.com',
    '//example.com',
    '/help',
    'https://',
    'https:// example.com',
    'https://exa mple.com',
    'https://user:pass@example.com',
    'ftp://example.com',
  ])('refuses %j', (input) => {
    expect(normalizeHelpUrl(input)).toBeNull();
  });
});

describe('createObjectSchema', () => {
  it('normalizes the API name and fills in the New Custom Object defaults', () => {
    const value = createObjectSchema.parse({ ...minimal, apiName: 'Invoice__C' });
    expect(value).toMatchObject({
      apiName: 'Invoice__c',
      recordNameType: 'text',
      recordNameLabelJa: '名前',
      recordNameLabelEn: 'Name',
      autoNumberStart: 1,
      allowSharing: true,
      allowBulkApi: true,
      allowStreamingApi: true,
      allowReports: false,
      deploymentStatus: 'in_development',
      helpType: 'standard',
      helpUrl: null,
      color: null,
    });
  });

  it('reports an invalid API name with FIELD_API_NAME_INVALID', () => {
    const result = createObjectSchema.safeParse({ ...minimal, apiName: 'Bad__Name' });
    expect(issueCodes(result)).toEqual([['apiName', 'FIELD_API_NAME_INVALID']]);
  });

  it('accepts #RRGGBB colors only', () => {
    expect(createObjectSchema.parse({ ...minimal, color: '#0b5cab' }).color).toBe('#0B5CAB');
    for (const color of ['#FFF', '0B5CAB', '#0B5CAG', 'red', '#0B5CAB80', 'url(x)']) {
      const result = createObjectSchema.safeParse({ ...minimal, color });
      expect(issueCodes(result), color).toEqual([['color', 'FIELD_INVALID_COLOR']]);
    }
  });

  it('accepts https help URLs only and needs one for help type "url"', () => {
    expect(
      createObjectSchema.parse({ ...minimal, helpType: 'url', helpUrl: 'https://example.com/h' })
        .helpUrl,
    ).toBe('https://example.com/h');
    expect(
      issueCodes(
        createObjectSchema.safeParse({ ...minimal, helpType: 'url', helpUrl: 'javascript:x' }),
      ),
    ).toEqual([['helpUrl', 'FIELD_INVALID_URL']]);
    expect(issueCodes(createObjectSchema.safeParse({ ...minimal, helpType: 'url' }))).toEqual([
      ['helpUrl', 'FIELD_REQUIRED'],
    ]);
  });

  it('needs a valid display format for an auto number record name', () => {
    const ok = createObjectSchema.parse({
      ...minimal,
      recordNameType: 'auto_number',
      autoNumberFormat: 'INV-{0000}',
      autoNumberStart: 100,
    });
    expect(ok).toMatchObject({ autoNumberFormat: 'INV-{0000}', autoNumberStart: 100 });

    expect(
      issueCodes(createObjectSchema.safeParse({ ...minimal, recordNameType: 'auto_number' })),
    ).toEqual([['autoNumberFormat', 'FIELD_REQUIRED']]);
    expect(
      issueCodes(
        createObjectSchema.safeParse({
          ...minimal,
          recordNameType: 'auto_number',
          autoNumberFormat: 'INV-0000',
        }),
      ),
    ).toEqual([['autoNumberFormat', 'FIELD_INVALID_AUTO_NUMBER_FORMAT']]);
  });

  it('refuses unknown settings and missing labels', () => {
    const result = createObjectSchema.safeParse({ apiName: 'X', isCustom: false });
    const paths = issueCodes(result).map(([p]) => p);
    expect(paths).toEqual(expect.arrayContaining(['labelJa', 'labelEn', 'pluralJa', 'pluralEn']));
    expect(result.error?.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
  });
});

describe('updateObjectSchema', () => {
  it('has no defaults: only the settings sent are present', () => {
    expect(updateObjectSchema.parse({ labelEn: 'Bill' })).toEqual({ labelEn: 'Bill' });
  });
});

describe('objectSettingIssues', () => {
  it('is empty for a valid combination', () => {
    expect(
      objectSettingIssues({
        helpType: 'standard',
        helpUrl: null,
        recordNameType: 'text',
        autoNumberFormat: null,
      }),
    ).toEqual([]);
  });
});
