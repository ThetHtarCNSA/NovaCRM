import type { ObjectDetail } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  apiNameBase,
  autoNumberPreview,
  emptyObjectForm,
  isEditableSetting,
  objectFormFromDetail,
  type ObjectFormValues,
  parseObjectTab,
  referencesOf,
  suggestApiName,
  toCreateBody,
  toUpdateBody,
  validateObjectForm,
} from '../lib/object-form';

function detail(overrides: Partial<ObjectDetail> = {}): ObjectDetail {
  return {
    id: 'obj-1',
    apiName: 'Project__c',
    isCustom: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    fields: [],
    layout: null,
    childRelationships: [],
    labelJa: 'プロジェクト',
    labelEn: 'Project',
    pluralJa: 'プロジェクト',
    pluralEn: 'Projects',
    description: null,
    helpType: 'standard',
    helpUrl: null,
    recordNameLabelJa: 'プロジェクト名',
    recordNameLabelEn: 'Project Name',
    recordNameType: 'auto_number',
    autoNumberFormat: 'PRJ-{0000}',
    autoNumberNext: 12,
    allowReports: true,
    allowActivities: false,
    trackFieldHistory: false,
    allowChatter: false,
    allowSharing: true,
    allowBulkApi: true,
    allowStreamingApi: true,
    deploymentStatus: 'deployed',
    allowSearch: true,
    notesAndAttachments: false,
    hasTab: true,
    color: null,
    ...overrides,
  };
}

function validForm(overrides: Partial<ObjectFormValues> = {}): ObjectFormValues {
  return {
    ...emptyObjectForm(),
    labelJa: 'プロジェクト',
    labelEn: 'Project',
    pluralJa: 'プロジェクト',
    pluralEn: 'Projects',
    apiName: 'Project',
    ...overrides,
  };
}

describe('emptyObjectForm', () => {
  it('uses the Salesforce defaults of New Custom Object', () => {
    const f = emptyObjectForm();
    expect(f.recordNameType).toBe('text');
    expect(f.deploymentStatus).toBe('in_development');
    expect(f.allowSharing && f.allowBulkApi && f.allowStreamingApi).toBe(true);
    expect(f.allowReports || f.allowSearch || f.hasTab).toBe(false);
    expect(f.autoNumberStart).toBe('1');
  });
});

describe('suggestApiName', () => {
  it.each([
    ['Project Task', 'Project_Task'],
    ['  Invoice  ', 'Invoice'],
    ['2nd Project', 'nd_Project'],
    ['Ｐｒｏｊｅｃｔ', 'Project'],
    ['案件', ''],
    ['A--B__C', 'A_B_C'],
  ])('%j -> %j', (label, expected) => {
    expect(suggestApiName(label)).toBe(expected);
  });

  it('keeps at most 40 characters and never ends with an underscore', () => {
    const name = suggestApiName(`${'a'.repeat(39)} b`);
    expect(name.length).toBeLessThanOrEqual(40);
    expect(name.endsWith('_')).toBe(false);
  });
});

describe('validateObjectForm (create)', () => {
  it('accepts a valid form', () => {
    expect(validateObjectForm(validForm(), null)).toEqual({});
  });

  it('reports empty labels as required', () => {
    const errors = validateObjectForm(validForm({ labelJa: ' ', pluralEn: '' }), null);
    expect(errors).toMatchObject({ labelJa: 'required', pluralEn: 'required' });
  });

  it.each(['1abc', 'a__b', 'a_', 'has space', 'x'.repeat(41)])('refuses API name %j', (name) => {
    expect(validateObjectForm(validForm({ apiName: name }), null).apiName).toBe('apiNameInvalid');
  });

  it('accepts a name typed with __c', () => {
    expect(validateObjectForm(validForm({ apiName: 'Project__c' }), null)).toEqual({});
  });

  it('needs an https:// help URL when the custom URL help is chosen', () => {
    expect(validateObjectForm(validForm({ helpType: 'url', helpUrl: '' }), null).helpUrl).toBe(
      'required',
    );
    for (const url of ['http://example.com', 'javascript:alert(1)', 'example.com', 'https://']) {
      expect(validateObjectForm(validForm({ helpType: 'url', helpUrl: url }), null).helpUrl).toBe(
        'helpUrlInvalid',
      );
    }
    expect(
      validateObjectForm(
        validForm({ helpType: 'url', helpUrl: 'https://help.example.com/a' }),
        null,
      ),
    ).toEqual({});
  });

  it('ignores the help URL when the standard help is chosen', () => {
    expect(validateObjectForm(validForm({ helpUrl: 'not a url' }), null)).toEqual({});
  });

  it('checks the auto number format and starting number', () => {
    const auto = { recordNameType: 'auto_number' as const };
    expect(
      validateObjectForm(validForm({ ...auto, autoNumberFormat: 'INV-' }), null).autoNumberFormat,
    ).toBe('autoNumberFormatInvalid');
    expect(
      validateObjectForm(validForm({ ...auto, autoNumberFormat: '' }), null).autoNumberFormat,
    ).toBe('required');
    for (const start of ['', '-1', '1.5', 'abc']) {
      expect(
        validateObjectForm(validForm({ ...auto, autoNumberStart: start }), null).autoNumberStart,
      ).toBe('startNumberInvalid');
    }
    expect(validateObjectForm(validForm({ ...auto, autoNumberFormat: 'INV-{000}' }), null)).toEqual(
      {},
    );
  });

  it('ignores the auto number settings for a Text record name', () => {
    expect(
      validateObjectForm(validForm({ autoNumberFormat: 'bad', autoNumberStart: 'x' }), null),
    ).toEqual({});
  });
});

describe('validateObjectForm (edit)', () => {
  it('accepts the form of an existing object unchanged', () => {
    const current = detail();
    expect(validateObjectForm(objectFormFromDetail(current), current)).toEqual({});
  });

  it('checks the rules between settings of a custom object', () => {
    const current = detail();
    const form = { ...objectFormFromDetail(current), helpType: 'url' as const, helpUrl: '' };
    expect(validateObjectForm(form, current).helpUrl).toBe('required');
  });
});

describe('toCreateBody', () => {
  it('sends null for unused help URL and auto number format', () => {
    const body = toCreateBody(
      validForm({ helpUrl: 'https://x.example', autoNumberFormat: 'A-{0}' }),
    );
    expect(body.helpUrl).toBeNull();
    expect(body.autoNumberFormat).toBeNull();
    expect(body.apiName).toBe('Project');
    expect(body).not.toHaveProperty('autoNumberStart');
    expect(
      toCreateBody(validForm({ recordNameType: 'auto_number', autoNumberStart: '5' }))
        .autoNumberStart,
    ).toBe(5);
  });
});

describe('toUpdateBody', () => {
  it('does not restart the numbering when the next number is unchanged', () => {
    const current = detail();
    const body = toUpdateBody({ ...objectFormFromDetail(current), labelEn: 'Job' }, current);
    expect(body).not.toHaveProperty('autoNumberStart');
    expect(body.labelEn).toBe('Job');
    expect(body).not.toHaveProperty('apiName');
  });

  it('sends a changed starting number', () => {
    const current = detail();
    const body = toUpdateBody(
      { ...objectFormFromDetail(current), autoNumberStart: '100' },
      current,
    );
    expect(body.autoNumberStart).toBe(100);
  });

  it('sends the starting number when switching Text -> Auto Number', () => {
    const current = detail({ recordNameType: 'text', autoNumberFormat: null, autoNumberNext: 1 });
    const form = {
      ...objectFormFromDetail(current),
      recordNameType: 'auto_number' as const,
      autoNumberStart: '1',
    };
    expect(toUpdateBody(form, current).autoNumberStart).toBe(1);
  });

  it('sends only labels, description and help for a standard object', () => {
    const current = detail({ apiName: 'Account', isCustom: false });
    const body = toUpdateBody({ ...objectFormFromDetail(current), allowReports: false }, current);
    expect(Object.keys(body).sort()).toEqual(
      ['description', 'helpType', 'helpUrl', 'labelEn', 'labelJa', 'pluralEn', 'pluralJa'].sort(),
    );
  });
});

describe('isEditableSetting', () => {
  it('allows everything on a new object', () => {
    expect(isEditableSetting('apiName', null)).toBe(true);
  });

  it('never allows renaming the API name of an existing object', () => {
    expect(isEditableSetting('apiName', detail())).toBe(false);
    expect(isEditableSetting('hasTab', detail())).toBe(true);
  });

  it('allows only labels, description and help on a standard object', () => {
    const account = detail({ apiName: 'Account', isCustom: false });
    expect(isEditableSetting('labelJa', account)).toBe(true);
    expect(isEditableSetting('description', account)).toBe(true);
    expect(isEditableSetting('recordNameLabelJa', account)).toBe(false);
    expect(isEditableSetting('allowReports', account)).toBe(false);
    expect(isEditableSetting('deploymentStatus', account)).toBe(false);
  });
});

describe('objectFormFromDetail', () => {
  it('shows the API name without __c and the next auto number', () => {
    const form = objectFormFromDetail(detail());
    expect(form.apiName).toBe('Project');
    expect(form.autoNumberStart).toBe('12');
    expect(apiNameBase('Account')).toBe('Account');
  });
});

describe('autoNumberPreview', () => {
  it('formats the starting number', () => {
    const form = validForm({ autoNumberFormat: 'INV-{YYYY}-{000}', autoNumberStart: '7' });
    expect(autoNumberPreview(form, new Date('2026-06-01T00:00:00Z'))).toBe('INV-2026-007');
  });

  it('is null for an invalid format or number', () => {
    expect(autoNumberPreview(validForm({ autoNumberFormat: 'INV' }))).toBeNull();
    expect(autoNumberPreview(validForm({ autoNumberStart: '-3' }))).toBeNull();
  });
});

describe('parseObjectTab', () => {
  it.each([
    ['fields', 'fields'],
    ['layout', 'layout'],
    ['details', 'details'],
    ['other', 'details'],
    [undefined, 'details'],
    [['layout'], 'details'],
  ] as const)('%j -> %j', (value, expected) => {
    expect(parseObjectTab(value as string | string[] | undefined)).toBe(expected);
  });
});

describe('referencesOf', () => {
  it('keeps well-formed references only', () => {
    const good = {
      objectApiName: 'Task__c',
      objectLabelJa: 'タスク',
      objectLabelEn: 'Task',
      fieldApiName: 'Project__c',
      fieldLabelJa: 'プロジェクト',
      fieldLabelEn: 'Project',
      type: 'lookup',
    };
    expect(referencesOf({ referencedBy: [good, null, { objectApiName: 1 }] })).toEqual([good]);
    expect(referencesOf({})).toEqual([]);
    expect(referencesOf({ referencedBy: 'x' })).toEqual([]);
  });
});
