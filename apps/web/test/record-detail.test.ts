import type { RecordDescribeField, RecordPicklistValue } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  buildStagePath,
  canChangeOwner,
  canChangeStage,
  canCreateRelated,
  CLOSED_STEP,
  closedStages,
  highlightFields,
  historyChange,
  isCustomField,
  layoutFields,
  nextStageStep,
  stagePathField,
  stageUpdateBody,
} from '../lib/record-detail';

function field(
  apiName: string,
  layoutOrder: number | null,
  extra: Partial<RecordDescribeField> = {},
): RecordDescribeField {
  return {
    apiName,
    type: 'text',
    length: null,
    decimalPlaces: null,
    config: {},
    picklistValues: [],
    labelJa: apiName,
    labelEn: apiName,
    helpText: null,
    required: false,
    readOnly: false,
    isNameField: false,
    isCustom: false,
    defaultValue: null,
    visibleLines: null,
    layoutOrder,
    sortable: true,
    relatedObject: null,
    ...extra,
  };
}

const value = (apiName: string, isActive = true): RecordPicklistValue => ({
  apiName,
  labelJa: apiName,
  labelEn: apiName,
  isActive,
  isDefault: false,
});

const stage = field('StageName', 1, {
  type: 'picklist',
  picklistValues: [
    value('Prospecting'),
    value('Qualification'),
    value('Proposal'),
    value('Negotiation'),
    value('ClosedWon'),
    value('ClosedLost'),
  ],
});

const statuses = (stored: unknown) =>
  buildStagePath(stage, stored).steps.map((s) => `${s.key}:${s.status}`);

describe('highlightFields / layoutFields', () => {
  const fields = [
    field('Off', null),
    field('E', 5),
    field('Name', 0, { isNameField: true }),
    field('B', 2),
    field('A', 1),
    field('D', 4),
    field('C', 3),
  ];

  it('takes the first four non-name fields of the layout, in layout order', () => {
    expect(highlightFields({ fields }).map((f) => f.apiName)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('shows fewer when the layout has fewer', () => {
    expect(
      highlightFields({ fields: [field('Name', 0, { isNameField: true }), field('A', 1)] }),
    ).toHaveLength(1);
  });

  it('lists every layout field (name included) in layout order', () => {
    expect(layoutFields({ fields }).map((f) => f.apiName)).toEqual([
      'Name',
      'A',
      'B',
      'C',
      'D',
      'E',
    ]);
  });
});

describe('isCustomField', () => {
  it('uses the describe flag first', () => {
    expect(isCustomField({ apiName: 'Amount', isCustom: true })).toBe(true);
    expect(isCustomField({ apiName: 'Odd__c', isCustom: false })).toBe(false);
  });

  it('falls back to the last three characters of the api_name', () => {
    expect(isCustomField({ apiName: 'Amount__c' })).toBe(true);
    expect(isCustomField({ apiName: 'Amount__c', isCustom: null })).toBe(true);
    expect(isCustomField({ apiName: 'Amount' })).toBe(false);
    // "_" is not a wildcard here (unlike LIKE '%__c').
    expect(isCustomField({ apiName: 'Abc' })).toBe(false);
    expect(isCustomField({ apiName: 'X_c' })).toBe(false);
  });
});

describe('stage path', () => {
  it('is shown only for Opportunity with a visible StageName picklist', () => {
    expect(stagePathField({ apiName: 'Opportunity', fields: [stage] })).toBe(stage);
    expect(stagePathField({ apiName: 'Account', fields: [stage] })).toBeNull();
    expect(stagePathField({ apiName: 'Opportunity', fields: [] })).toBeNull();
    expect(
      stagePathField({ apiName: 'Opportunity', fields: [{ ...stage, type: 'text' }] }),
    ).toBeNull();
  });

  it('marks earlier stages complete and the stored one current; one final closed step', () => {
    expect(statuses('Proposal')).toEqual([
      'Prospecting:complete',
      'Qualification:complete',
      'Proposal:current',
      'Negotiation:upcoming',
      `${CLOSED_STEP}:upcoming`,
    ]);
  });

  it('closed won: only the final step, green; no earlier step complete', () => {
    const path = buildStagePath(stage, 'ClosedWon');
    expect(path.closed).toBe('won');
    expect(statuses('ClosedWon')).toEqual([
      'Prospecting:upcoming',
      'Qualification:upcoming',
      'Proposal:upcoming',
      'Negotiation:upcoming',
      `${CLOSED_STEP}:won`,
    ]);
  });

  it('closed lost: the final step is red (lost)', () => {
    expect(buildStagePath(stage, 'ClosedLost').closed).toBe('lost');
    expect(statuses('ClosedLost').at(-1)).toBe(`${CLOSED_STEP}:lost`);
    expect(statuses('ClosedLost').filter((s) => s.endsWith(':complete'))).toEqual([]);
  });

  it('a blank stage has no current step', () => {
    expect(statuses(null).every((s) => s.endsWith(':upcoming'))).toBe(true);
    expect(buildStagePath(stage, '').current).toBeNull();
  });

  it('hides inactive stages unless the record has one', () => {
    const withInactive: RecordDescribeField = {
      ...stage,
      picklistValues: [value('Prospecting'), value('Old', false), value('Proposal')],
    };
    expect(buildStagePath(withInactive, 'Proposal').steps.map((s) => s.key)).toEqual([
      'Prospecting',
      'Proposal',
      CLOSED_STEP,
    ]);
    expect(buildStagePath(withInactive, 'Old').steps.map((s) => `${s.key}:${s.status}`)).toEqual([
      'Prospecting:complete',
      'Old:current',
      'Proposal:upcoming',
      `${CLOSED_STEP}:upcoming`,
    ]);
  });

  it('「フェーズを完了」 goes to the next stage, then to the closed step', () => {
    expect(nextStageStep(buildStagePath(stage, null))).toBe('Prospecting');
    expect(nextStageStep(buildStagePath(stage, 'Prospecting'))).toBe('Qualification');
    expect(nextStageStep(buildStagePath(stage, 'Negotiation'))).toBe(CLOSED_STEP);
    expect(nextStageStep(buildStagePath(stage, 'ClosedWon'))).toBeNull();
    expect(nextStageStep(buildStagePath(stage, 'ClosedLost'))).toBeNull();
  });

  it('offers the active closed stages for the 成約 / 失注 choice', () => {
    expect(closedStages(stage).map((v) => v.apiName)).toEqual(['ClosedWon', 'ClosedLost']);
    const noLost = {
      ...stage,
      picklistValues: [value('ClosedWon'), value('ClosedLost', false)],
    };
    expect(closedStages(noLost).map((v) => v.apiName)).toEqual(['ClosedWon']);
  });

  it('saves only the stage', () => {
    expect(stageUpdateBody('Proposal')).toEqual({ data: { StageName: 'Proposal' } });
  });

  it('needs object edit permission and a stage field that is not read-only', () => {
    const perms = (edit: boolean) => ({
      permissions: { read: true, create: true, edit, delete: false },
    });
    expect(canChangeStage(perms(true), { readOnly: false })).toBe(true);
    expect(canChangeStage(perms(false), { readOnly: false })).toBe(false);
    expect(canChangeStage(perms(true), { readOnly: true })).toBe(false);
  });
});

describe('canCreateRelated', () => {
  const info = { canCreate: true, fieldApiName: 'Parent__c' };
  it('needs create access and a writable relationship field', () => {
    const link = field('Parent__c', 0);
    expect(canCreateRelated(info, { fields: [link] })).toBe(true);
    expect(canCreateRelated({ ...info, canCreate: false }, { fields: [link] })).toBe(false);
    expect(canCreateRelated(info, { fields: [{ ...link, readOnly: true }] })).toBe(false);
    expect(canCreateRelated(info, { fields: [] })).toBe(false);
  });
});

describe('historyChange', () => {
  const entry = { message: null, valuesRecorded: true, oldValue: null, newValue: null };
  it('old → new, with blank and unreadable values', () => {
    expect(historyChange({ ...entry, newValue: { value: '15', display: '¥15' } }, 'ja')).toEqual({
      kind: 'values',
      from: { kind: 'blank' },
      to: { kind: 'text', text: '¥15' },
    });
    expect(
      historyChange({ ...entry, oldValue: { value: 'some-id', display: null } }, 'ja'),
    ).toEqual({ kind: 'values', from: { kind: 'hidden' }, to: { kind: 'blank' } });
  });

  it('values not recorded: only that it changed; the created row: its message', () => {
    expect(historyChange({ ...entry, valuesRecorded: false }, 'ja')).toEqual({ kind: 'changed' });
    const created = { ...entry, valuesRecorded: false, message: { ja: '作成', en: 'Created.' } };
    expect(historyChange(created, 'en')).toEqual({ kind: 'message', text: 'Created.' });
  });
});

describe('canChangeOwner', () => {
  const describeWith = (edit: boolean, ownerFollowsMaster: boolean, readOnly: boolean | null) => ({
    permissions: { read: true, create: true, edit, delete: false },
    ownerFollowsMaster,
    fields:
      readOnly === null
        ? []
        : [field('OwnerId', 0, { type: 'lookup', systemColumn: 'owner_id', readOnly })],
  });

  it('needs edit permission and an editable OwnerId; never on detail records', () => {
    expect(canChangeOwner(describeWith(true, false, false))).toBe(true);
    expect(canChangeOwner(describeWith(false, false, false))).toBe(false);
    expect(canChangeOwner(describeWith(true, false, true))).toBe(false);
    expect(canChangeOwner(describeWith(true, false, null))).toBe(false);
    expect(canChangeOwner(describeWith(true, true, false))).toBe(false);
  });
});
