import type {
  ChildRelationship,
  FieldDetail,
  FieldSummary,
  ObjectDetail,
  ProfileSummary,
} from '@novacrm/shared';
import { createFieldSchema, FIELD_TYPE_KEYS } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  defaultPermissionRows,
  emptyFieldForm,
  fieldAutoNumberPreview,
  fieldFormFromDetail,
  type FieldFormValues,
  fieldReferencesOf,
  fieldTypeAvailability,
  formKeyOfPath,
  formulaFieldPath,
  hasCrossObjectReference,
  insertAtCursor,
  insertIntoEditor,
  insertableFields,
  isFieldFormChanged,
  lookupClearAllowed,
  mustBeInLayout,
  operatorToken,
  picklistLines,
  rollUpRelationshipLabel,
  rollUpRelationships,
  selectRollUpRelationship,
  setPermission,
  stepOfKey,
  suggestFieldApiName,
  toCreateFieldBody,
  toSettings,
  toUpdateFieldBody,
  validateFieldForm,
  withDefaultRollUpRelationship,
  withType,
} from '../lib/field-form';

const UUID = '0193f7a0-0000-7000-8000-000000000001';
const P_ADMIN = '0193f7a0-0000-7000-8000-0000000000a1';
const P_STANDARD = '0193f7a0-0000-7000-8000-0000000000a2';
const P_READONLY = '0193f7a0-0000-7000-8000-0000000000a3';
const P_CUSTOM = '0193f7a0-0000-7000-8000-0000000000a4';

const profiles: ProfileSummary[] = [
  {
    id: P_ADMIN,
    apiName: 'system_administrator',
    labelJa: 'システム管理者',
    labelEn: 'System Administrator',
    description: null,
    isAdmin: true,
    isSystem: true,
    editActivities: false,
    exportData: false,
  },
  {
    id: P_STANDARD,
    apiName: 'standard_user',
    labelJa: '標準ユーザー',
    labelEn: 'Standard User',
    description: null,
    isAdmin: false,
    isSystem: true,
    editActivities: false,
    exportData: false,
  },
  {
    id: P_READONLY,
    apiName: 'read_only',
    labelJa: '参照のみ',
    labelEn: 'Read Only',
    description: null,
    isAdmin: false,
    isSystem: true,
    editActivities: false,
    exportData: false,
  },
  {
    id: P_CUSTOM,
    apiName: 'sales',
    labelJa: '営業',
    labelEn: 'Sales',
    description: null,
    isAdmin: false,
    isSystem: false,
    editActivities: false,
    exportData: false,
  },
];

function summary(overrides: Partial<FieldSummary> = {}): FieldSummary {
  return {
    id: 'f-1',
    apiName: 'Amount__c',
    labelJa: '金額',
    labelEn: 'Amount',
    type: 'number',
    isCustom: true,
    isNameField: false,
    required: false,
    unique: false,
    caseSensitive: false,
    externalId: false,
    defaultValue: null,
    length: 18,
    decimalPlaces: 0,
    visibleLines: null,
    description: null,
    helpText: null,
    trackHistory: false,
    sortOrder: 20,
    inLayout: true,
    config: {},
    picklistValues: [],
    ...overrides,
  };
}

const child = (
  type: ChildRelationship['type'],
  objectId = 'child-1',
  fieldId = `${objectId}-field`,
  fieldLabel = { ja: 'プロジェクト', en: 'Project' },
): ChildRelationship => ({
  objectId,
  objectApiName: 'Task__c',
  objectLabelJa: 'タスク',
  objectLabelEn: 'Task',
  fieldId,
  fieldApiName: 'Project__c',
  fieldLabelJa: fieldLabel.ja,
  fieldLabelEn: fieldLabel.en,
  type,
});

function object(overrides: Partial<ObjectDetail> = {}): ObjectDetail {
  return {
    id: 'obj-1',
    apiName: 'Project__c',
    isCustom: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    fields: [
      summary({ id: 'f-name', apiName: 'Name', type: 'text', isNameField: true, sortOrder: 10 }),
    ],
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
    recordNameType: 'text',
    autoNumberFormat: null,
    autoNumberNext: 1,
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

function form(overrides: Partial<FieldFormValues> = {}): FieldFormValues {
  const base = withType(emptyFieldForm(profiles), overrides.type ?? 'text', profiles);
  return { ...base, labelJa: '項目', labelEn: 'Field', apiName: 'Field', ...overrides };
}

function detail(overrides: Partial<FieldDetail> = {}): FieldDetail {
  return {
    ...summary(),
    objectApiName: 'Project__c',
    fieldPermissions: [
      {
        profileId: P_ADMIN,
        profileApiName: 'system_administrator',
        profileLabelJa: 'システム管理者',
        profileLabelEn: 'System Administrator',
        isAdmin: true,
        visible: true,
        readOnly: false,
      },
    ],
    ...overrides,
  };
}

describe('fieldTypeAvailability (step 1)', () => {
  it('external lookup is always disabled', () => {
    expect(fieldTypeAvailability('external_lookup', object())).toEqual({
      disabled: true,
      reason: 'externalLookup',
    });
  });

  it('roll-up needs a master-detail child (a lookup child is not enough)', () => {
    expect(fieldTypeAvailability('roll_up_summary', object())).toMatchObject({
      reason: 'rollUpNoChild',
    });
    expect(
      fieldTypeAvailability('roll_up_summary', object({ childRelationships: [child('lookup')] })),
    ).toMatchObject({ disabled: true });
    expect(
      fieldTypeAvailability(
        'roll_up_summary',
        object({ childRelationships: [child('master_detail')] }),
      ),
    ).toEqual({ disabled: false });
  });

  it('master-detail: custom objects only, at most 2', () => {
    expect(fieldTypeAvailability('master_detail', object({ isCustom: false }))).toMatchObject({
      reason: 'masterDetailCustomOnly',
    });
    const md = (id: string) => summary({ id, apiName: `${id}__c`, type: 'master_detail' });
    expect(fieldTypeAvailability('master_detail', object({ fields: [md('A')] }))).toEqual({
      disabled: false,
    });
    expect(
      fieldTypeAvailability('master_detail', object({ fields: [md('A'), md('B')] })),
    ).toMatchObject({ reason: 'masterDetailLimit' });
  });

  it('every other type is available', () => {
    const others = FIELD_TYPE_KEYS.filter(
      (t) => !['external_lookup', 'roll_up_summary', 'master_detail'].includes(t),
    );
    for (const t of others) expect(fieldTypeAvailability(t, object())).toEqual({ disabled: false });
  });
});

describe('API name suggestion', () => {
  it('follows the English label; no English label → blank', () => {
    expect(suggestFieldApiName('Annual Revenue')).toBe('Annual_Revenue');
    expect(suggestFieldApiName('')).toBe('');
    expect(suggestFieldApiName('   ')).toBe('');
    expect(suggestFieldApiName('売上')).toBe('');
  });
});

describe('withType', () => {
  it('applies the type defaults of the registry and the default FLS of the type', () => {
    const f = withType(emptyFieldForm(profiles), 'currency', profiles);
    expect(f.length).toBe('16');
    expect(f.decimalPlaces).toBe('0');
    const formula = withType(f, 'formula', profiles);
    // Computed types are read-only for every visible profile.
    expect(formula.fieldPermissions.map((p) => [p.visible, p.readOnly])).toEqual([
      [true, true],
      [true, true],
      [true, true],
      [false, true],
    ]);
  });

  it('master-detail is always required and on the layout', () => {
    const f = withType(
      { ...emptyFieldForm(profiles), addToLayout: false },
      'master_detail',
      profiles,
    );
    expect(f.required).toBe(true);
    expect(f.addToLayout).toBe(true);
    expect(mustBeInLayout(f)).toBe(true);
  });

  it('keeps labels and the API name', () => {
    const f = withType(form({ labelJa: 'A', apiName: 'A' }), 'number', profiles);
    expect([f.labelJa, f.apiName, f.type]).toEqual(['A', 'A', 'number']);
  });
});

describe('default FLS rows', () => {
  it('admins and Standard User edit, Read Only reads, other profiles are hidden', () => {
    expect(defaultPermissionRows(profiles, 'text').map((p) => [p.visible, p.readOnly])).toEqual([
      [true, false],
      [true, false],
      [true, true],
      [false, false],
    ]);
  });
});

describe('setPermission (step 3)', () => {
  it('Read-Only ticks Visible; unticking Visible unticks Read-Only', () => {
    let f = form();
    f = setPermission(f, P_CUSTOM, { readOnly: true });
    expect(f.fieldPermissions[3]).toMatchObject({ visible: true, readOnly: true });
    f = setPermission(f, P_CUSTOM, { visible: false });
    expect(f.fieldPermissions[3]).toMatchObject({ visible: false, readOnly: false });
  });

  it.each(['formula', 'roll_up_summary', 'auto_number'] as const)(
    '%s is always read-only',
    (type) => {
      let f = form({ type });
      f = setPermission(f, P_STANDARD, { readOnly: false });
      expect(f.fieldPermissions[1]).toMatchObject({ visible: true, readOnly: true });
      f = setPermission(f, P_STANDARD, { visible: false });
      expect(f.fieldPermissions[1]).toMatchObject({ visible: false, readOnly: true });
    },
  );
});

describe('toSettings / toCreateFieldBody', () => {
  it('text: only the keys of the type (strict registry schema accepts them)', () => {
    const body = toCreateFieldBody(form({ length: '80', unique: true, caseSensitive: true }));
    expect(body.settings).toEqual({
      length: 80,
      unique: true,
      case_sensitive: true,
      external_id: false,
    });
    expect(createFieldSchema.safeParse(body).success).toBe(true);
  });

  it('case sensitive is sent only with unique', () => {
    expect(toSettings(form({ unique: false, caseSensitive: true })).case_sensitive).toBe(false);
  });

  it('picklist: one value per line, blank lines dropped', () => {
    const body = toCreateFieldBody(
      form({ type: 'picklist', picklistValues: ' Gold \n\nSilver\r\nBronze\n' }),
    );
    expect(body.picklistValues).toEqual(['Gold', 'Silver', 'Bronze']);
    expect(body.settings).toEqual({
      restricted: true,
      sort_alphabetically: false,
      first_value_default: false,
    });
    expect(picklistLines('')).toEqual([]);
  });

  it('formula: decimals only for numeric return types; blank = default', () => {
    const base = { type: 'formula' as const, formula: 'Amount__c * 2' };
    expect(toSettings(form({ ...base, returnType: 'number', decimalPlaces: '2' }))).toEqual({
      return_type: 'number',
      formula: 'Amount__c * 2',
      decimal_places: 2,
      blank_handling: 'zero',
    });
    expect(
      toSettings(form({ ...base, returnType: 'text', decimalPlaces: '2' })),
    ).not.toHaveProperty('decimal_places');
    expect(
      toSettings(form({ ...base, returnType: 'number', decimalPlaces: '' })),
    ).not.toHaveProperty('decimal_places');
  });

  it('roll-up: COUNT has no field to aggregate', () => {
    const f = form({ type: 'roll_up_summary', summarizedObjectId: UUID, fieldToAggregate: 'X__c' });
    expect(toSettings(f)).toEqual({ summarized_object_id: UUID, function: 'COUNT' });
    expect(toSettings({ ...f, function: 'SUM' })).toMatchObject({ field_to_aggregate: 'X__c' });
    expect(toSettings({ ...f, relationshipFieldId: UUID })).toMatchObject({
      relationship_field_id: UUID,
    });
  });

  it('lookup: related list labels only when typed', () => {
    const f = form({ type: 'lookup', relatedObjectId: UUID, relatedListLabelEn: 'Tasks' });
    expect(toSettings(f)).toEqual({
      related_object_id: UUID,
      related_list_label_en: 'Tasks',
      on_delete: 'clear',
    });
  });

  it('sends every FLS row and keeps required fields on the layout', () => {
    const body = toCreateFieldBody(form({ required: true, addToLayout: false }));
    expect(body.fieldPermissions).toHaveLength(4);
    expect(body.addToLayout).toBe(true);
  });

  it('types without required / default value do not send them', () => {
    const body = toCreateFieldBody(form({ type: 'formula', formula: '1', required: true }));
    expect(body).not.toHaveProperty('required');
    expect(body).not.toHaveProperty('defaultValue');
    expect(body.trackHistory).toBe(false);
  });

  it('every available type builds a body the API schema accepts', () => {
    const extra: Partial<Record<string, Partial<FieldFormValues>>> = {
      formula: { formula: '1' },
      roll_up_summary: { summarizedObjectId: UUID },
      lookup: { relatedObjectId: UUID },
      master_detail: { relatedObjectId: UUID },
      picklist: { picklistValues: 'A' },
      multi_picklist: { picklistValues: 'A' },
    };
    for (const type of FIELD_TYPE_KEYS) {
      const result = createFieldSchema.safeParse(toCreateFieldBody(form({ type, ...extra[type] })));
      expect(result.success, type).toBe(true);
    }
  });
});

describe('roll-up: the master-detail field to summarize through', () => {
  const twoFields = object({
    childRelationships: [
      child('master_detail', 'transfer', 'md-from', { ja: '送金元', en: 'From' }),
      child('master_detail', 'transfer', 'md-to', { ja: '送金先', en: 'To' }),
      child('lookup', 'memo', 'lookup-1'),
      child('master_detail', 'task', 'md-task'),
    ],
  });

  it('one option per master-detail field ("Object — Field"), lookups left out', () => {
    const options = rollUpRelationships(twoFields);
    expect(options.map((r) => r.fieldId)).toEqual(['md-from', 'md-to', 'md-task']);
    expect(rollUpRelationshipLabel(options[0]!, 'ja')).toBe('タスク — 送金元');
    expect(rollUpRelationshipLabel(options[1]!, 'en')).toBe('Task — To');
  });

  it('choosing a field sets the summarized object; another object clears the field to aggregate', () => {
    let f = form({ type: 'roll_up_summary', function: 'SUM' });
    f = selectRollUpRelationship(f, twoFields, 'md-from');
    expect(f).toMatchObject({ relationshipFieldId: 'md-from', summarizedObjectId: 'transfer' });
    f = { ...f, fieldToAggregate: 'Amount__c' };
    expect(selectRollUpRelationship(f, twoFields, 'md-to').fieldToAggregate).toBe('Amount__c');
    expect(selectRollUpRelationship(f, twoFields, 'md-task')).toMatchObject({
      summarizedObjectId: 'task',
      fieldToAggregate: '',
    });
    expect(selectRollUpRelationship(f, twoFields, 'unknown')).toMatchObject({
      relationshipFieldId: '',
      summarizedObjectId: '',
    });
  });

  it('chosen automatically when the object has exactly one master-detail child field', () => {
    const rollUp = form({ type: 'roll_up_summary' });
    const one = object({ childRelationships: [child('master_detail', 'task', 'md-task')] });
    expect(withDefaultRollUpRelationship(rollUp, one)).toMatchObject({
      relationshipFieldId: 'md-task',
      summarizedObjectId: 'task',
    });
    expect(withDefaultRollUpRelationship(rollUp, twoFields).relationshipFieldId).toBe('');
    expect(withDefaultRollUpRelationship(form({ type: 'text' }), one).relationshipFieldId).toBe('');
  });

  it('a missing choice is reported on the field select', () => {
    expect(formKeyOfPath('settings.summarized_object_id')).toBe('relationshipFieldId');
    expect(formKeyOfPath('settings.relationship_field_id')).toBe('relationshipFieldId');
    expect(validateFieldForm(form({ type: 'roll_up_summary' }), null)).toHaveProperty(
      'relationshipFieldId',
    );
  });
});

describe('required lookup: restrict only', () => {
  it('lookupClearAllowed is false only for a required lookup', () => {
    expect(lookupClearAllowed({ type: 'lookup', required: false })).toBe(true);
    expect(lookupClearAllowed({ type: 'lookup', required: true })).toBe(false);
    expect(lookupClearAllowed({ type: 'text', required: true })).toBe(true);
  });

  it('validateFieldForm reports a required lookup that clears (same rule as the API)', () => {
    const lookup = { type: 'lookup' as const, relatedObjectId: UUID, required: true };
    expect(validateFieldForm(form({ ...lookup, onDelete: 'clear' }), null)).toEqual({
      onDelete: 'lookupRequiredRestrict',
    });
    expect(validateFieldForm(form({ ...lookup, onDelete: 'restrict' }), null)).toEqual({});
  });
});

describe('validateFieldForm (same zod schemas as the API)', () => {
  it('a valid form has no errors', () => {
    expect(validateFieldForm(form(), null)).toEqual({});
  });

  it('labels and API name are required; API name format is checked', () => {
    expect(validateFieldForm(form({ labelEn: '', apiName: '' }), null)).toMatchObject({
      labelEn: 'required',
      apiName: 'apiNameInvalid',
    });
    expect(validateFieldForm(form({ apiName: '1abc' }), null)).toEqual({
      apiName: 'apiNameInvalid',
    });
    expect(validateFieldForm(form({ apiName: 'a__b' }), null)).toEqual({
      apiName: 'apiNameInvalid',
    });
  });

  it('type settings come from the registry schema', () => {
    expect(validateFieldForm(form({ length: '300' }), null)).toEqual({ length: 'outOfRange' });
    expect(validateFieldForm(form({ length: 'abc' }), null)).toEqual({ length: 'wholeNumber' });
    expect(
      validateFieldForm(form({ type: 'number', length: '15', decimalPlaces: '5' }), null),
    ).toEqual({ decimalPlaces: 'digitsTooMany' });
    expect(validateFieldForm(form({ type: 'auto_number', displayFormat: 'A-' }), null)).toEqual({
      displayFormat: 'autoNumberFormatInvalid',
    });
    expect(validateFieldForm(form({ type: 'lookup' }), null)).toEqual({
      relatedObjectId: 'required',
    });
    expect(validateFieldForm(form({ type: 'formula' }), null)).toEqual({ formula: 'required' });
    expect(
      validateFieldForm(
        form({ type: 'roll_up_summary', summarizedObjectId: UUID, function: 'SUM' }),
        null,
      ),
    ).toEqual({ fieldToAggregate: 'required' });
  });

  it('picklist values: required and unique ignoring case', () => {
    expect(validateFieldForm(form({ type: 'picklist' }), null)).toEqual({
      picklistValues: 'required',
    });
    expect(validateFieldForm(form({ type: 'picklist', picklistValues: 'A\na' }), null)).toEqual({
      picklistValues: 'duplicateValue',
    });
  });

  it('default value must fit the type', () => {
    expect(validateFieldForm(form({ type: 'number', defaultValue: 'x' }), null)).toEqual({
      defaultValue: 'defaultValueInvalid',
    });
    expect(validateFieldForm(form({ type: 'date', defaultValue: '2026-12-31' }), null)).toEqual({});
  });

  it('editing keeps the stored API name', () => {
    const current = detail();
    expect(validateFieldForm({ ...fieldFormFromDetail(current), apiName: '' }, current)).toEqual(
      {},
    );
  });
});

describe('edit', () => {
  it('fieldFormFromDetail reads columns, config, picklist values and FLS', () => {
    const f = fieldFormFromDetail(
      detail({
        type: 'picklist',
        apiName: 'Stage__c',
        length: null,
        decimalPlaces: null,
        config: { restricted: false, sort_alphabetically: true, first_value_default: true },
        picklistValues: [
          {
            id: 'v1',
            apiName: 'A',
            labelJa: 'A',
            labelEn: 'A',
            sortOrder: 10,
            isDefault: true,
            isActive: true,
          },
          {
            id: 'v2',
            apiName: 'Old',
            labelJa: 'Old',
            labelEn: 'Old',
            sortOrder: 20,
            isDefault: false,
            isActive: false,
          },
        ],
      }),
    );
    expect(f.apiName).toBe('Stage');
    expect(f.picklistValues).toBe('A');
    expect([f.restricted, f.sortAlphabetically, f.firstValueDefault]).toEqual([false, true, true]);
    expect(f.fieldPermissions).toEqual([
      {
        profileId: P_ADMIN,
        labelJa: 'システム管理者',
        labelEn: 'System Administrator',
        isAdmin: true,
        visible: true,
        readOnly: false,
      },
    ]);
  });

  it('toUpdateFieldBody: standard fields send only labels, help, history, FLS, layout', () => {
    const current = detail({ isCustom: false, apiName: 'Phone', type: 'phone' });
    const body = toUpdateFieldBody(fieldFormFromDetail(current), current);
    expect(Object.keys(body).sort()).toEqual(
      [
        'description',
        'fieldPermissions',
        'helpText',
        'inLayout',
        'labelEn',
        'labelJa',
        'trackHistory',
      ].sort(),
    );
  });

  it('toUpdateFieldBody: custom fields also send settings; never type or apiName', () => {
    const current = detail();
    const body = toUpdateFieldBody({ ...fieldFormFromDetail(current), length: '10' }, current);
    expect(body).toMatchObject({ settings: { length: 10, decimal_places: 0 } });
    expect(body).not.toHaveProperty('type');
    expect(body).not.toHaveProperty('apiName');
  });

  it('isFieldFormChanged', () => {
    const f = form();
    expect(isFieldFormChanged(f, { ...f })).toBe(false);
    expect(isFieldFormChanged(f, { ...f, labelJa: 'x' })).toBe(true);
  });
});

describe('formula editor', () => {
  it('Insert Field inserts at the cursor, replacing the selection', () => {
    expect(insertAtCursor('A + B', 2, 2, 'X__c ')).toEqual({ text: 'A X__c + B', cursor: 7 });
    expect(insertAtCursor('A + B', 4, 5, 'C')).toEqual({ text: 'A + C', cursor: 5 });
    expect(insertAtCursor('AB', 0, 0, 'X')).toEqual({ text: 'XAB', cursor: 1 });
  });

  it('never focused / out of range → end of text', () => {
    expect(insertAtCursor('AB', null, null, 'X')).toEqual({ text: 'ABX', cursor: 3 });
    expect(insertAtCursor('AB', 99, 99, 'X')).toEqual({ text: 'ABX', cursor: 3 });
  });

  describe('insertIntoEditor reads the caret from the editor at insert time', () => {
    const caret = (selectionStart: number, selectionEnd = selectionStart) => ({
      selectionStart,
      selectionEnd,
    });

    it('caret at the start', () => {
      expect(insertIntoEditor(caret(0), ' * 2', 'Amount__c')).toEqual({
        text: 'Amount__c * 2',
        cursor: 9,
      });
    });

    it('caret in the middle', () => {
      expect(insertIntoEditor(caret(9), 'Amount__c * 2', ' + ')).toEqual({
        text: 'Amount__c +  * 2',
        cursor: 12,
      });
    });

    it('caret at the end', () => {
      expect(insertIntoEditor(caret(13), 'Amount__c * 2', ' + ')).toEqual({
        text: 'Amount__c * 2 + ',
        cursor: 16,
      });
    });

    it('a selection is replaced', () => {
      expect(insertIntoEditor(caret(12, 13), 'Amount__c * 2', 'Tax__c')).toEqual({
        text: 'Amount__c * Tax__c',
        cursor: 18,
      });
    });

    it('the caret moved since the last insert: the current one is used', () => {
      // Insert Field at the start leaves the caret after the field (9)...
      const editor = caret(0);
      const first = insertIntoEditor(editor, ' * 2', 'Amount__c');
      editor.selectionStart = editor.selectionEnd = first.cursor;
      // ...then the user presses End: the operator goes to the end, not to 9.
      editor.selectionStart = editor.selectionEnd = first.text.length;
      expect(insertIntoEditor(editor, first.text, ' + ').text).toBe('Amount__c * 2 + ');
    });

    it('no editor yet → end of text', () => {
      expect(insertIntoEditor(null, 'A', 'B')).toEqual({ text: 'AB', cursor: 2 });
    });
  });

  it('operators get spaces, brackets do not', () => {
    expect(operatorToken('+')).toBe(' + ');
    expect(operatorToken('<>')).toBe(' <> ');
    expect(operatorToken('(')).toBe('(');
  });

  it('insertable fields exclude the field being edited', () => {
    const o = object({ fields: [summary({ apiName: 'A__c' }), summary({ apiName: 'B__c' })] });
    expect(insertableFields(o, 'A__c').map((f) => f.apiName)).toEqual(['B__c']);
  });
});

describe('helpers', () => {
  it('formKeyOfPath maps API error paths to inputs', () => {
    expect(formKeyOfPath('settings.decimal_places')).toBe('decimalPlaces');
    expect(formKeyOfPath('settings.related_object_id')).toBe('relatedObjectId');
    expect(formKeyOfPath('settings.function')).toBe('function');
    expect(formKeyOfPath('picklistValues.2.apiName')).toBe('picklistValues');
    expect(formKeyOfPath('fieldPermissions.0.profileId')).toBe('fieldPermissions');
    expect(formKeyOfPath('inLayout')).toBe('addToLayout');
    expect(formKeyOfPath('type')).toBeNull();
    expect(formKeyOfPath('nonsense')).toBeNull();
  });

  it('stepOfKey', () => {
    expect(stepOfKey('labelJa')).toBe(2);
    expect(stepOfKey('fieldPermissions')).toBe(3);
    expect(stepOfKey('addToLayout')).toBe(4);
  });

  it('auto number preview', () => {
    const f = form({ type: 'auto_number', displayFormat: 'INV-{000}', startingNumber: '7' });
    expect(fieldAutoNumberPreview(f)).toBe('INV-007');
    expect(fieldAutoNumberPreview({ ...f, displayFormat: 'INV' })).toBeNull();
  });

  it('fieldReferencesOf reads FIELD_IN_USE details defensively', () => {
    expect(fieldReferencesOf({})).toEqual([]);
    expect(fieldReferencesOf({ referencedBy: [null, { objectApiName: 'A' }] })).toEqual([]);
    const ref = { objectApiName: 'Account', fieldApiName: 'Count__c' };
    expect(fieldReferencesOf({ referencedBy: [ref] })).toEqual([ref]);
  });
});

describe('cross-object formulas (Milestone 5-C)', () => {
  it('hasCrossObjectReference: relationship paths, not numbers or text', () => {
    expect(hasCrossObjectReference('Account__r.Name')).toBe(true);
    expect(hasCrossObjectReference('1 + Company__r.Owner__r.Name')).toBe(true);
    expect(hasCrossObjectReference('IF(x__c, Account.Name, "")')).toBe(true);
    expect(hasCrossObjectReference('Amount__c * 1.5')).toBe(false);
    expect(hasCrossObjectReference('"Account__r.Name" & Name')).toBe(false);
    expect(hasCrossObjectReference("'a.b' & Name")).toBe(false);
    expect(hasCrossObjectReference('Account__r.')).toBe(false);
    expect(hasCrossObjectReference('')).toBe(false);
  });

  it('formulaFieldPath joins relationship names and the field', () => {
    expect(formulaFieldPath([], 'Amount__c')).toBe('Amount__c');
    expect(formulaFieldPath(['Company__r', 'Owner__r'], 'Name')).toBe('Company__r.Owner__r.Name');
  });
});
