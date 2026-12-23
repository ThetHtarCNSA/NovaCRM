import type { DeleteImpact, RecordDeletePreview } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import {
  deletedMessageParams,
  deletePreviewLines,
  impactText,
  recordDeletePaths,
} from '../lib/record-delete';

const impact = (
  labelJa: string,
  labelEn: string,
  pluralEn: string,
  count: number,
): DeleteImpact => ({
  objectApiName: `${labelEn}__c`,
  labelJa,
  labelEn,
  pluralJa: labelJa,
  pluralEn,
  fieldApiName: 'Parent__c',
  fieldLabelJa: '親',
  fieldLabelEn: 'Parent',
  count,
});

const tasks = impact('タスク', 'Task', 'Tasks', 2);
const subtasks = impact('サブタスク', 'Subtask', 'Subtasks', 1);

describe('delete preview lines', () => {
  it('shows each kind of impact in the UI locale; null when there is none', () => {
    const preview: RecordDeletePreview = {
      canDelete: true,
      cascade: [tasks, subtasks],
      cleared: [impact('メモ', 'Memo', 'Memos', 3)],
      blocking: [],
    };
    expect(deletePreviewLines(preview, 'ja')).toEqual({
      cascade: 'タスク 2件、サブタスク 1件',
      cleared: 'メモ 3件',
      blocking: null,
    });
    expect(deletePreviewLines(preview, 'en')).toEqual({
      cascade: '2 Tasks, 1 Subtask',
      cleared: '3 Memos',
      blocking: null,
    });
  });

  it('blocking lookups are reported (the dialog disables 削除)', () => {
    const preview: RecordDeletePreview = {
      canDelete: false,
      cascade: [],
      cleared: [],
      blocking: [impact('請求書', 'Invoice', 'Invoices', 2)],
    };
    expect(deletePreviewLines(preview, 'ja').blocking).toBe('請求書 2件');
  });

  it('impactText is null for no impacts', () => {
    expect(impactText([], 'ja')).toBeNull();
  });
});

describe('deleted message', () => {
  it('names the record and the details deleted with it', () => {
    expect(deletedMessageParams({ name: 'P-1', cascade: [tasks] }, 'ja')).toEqual({
      name: 'P-1',
      details: 'タスク 2件',
    });
    expect(deletedMessageParams({ name: 'P-1', cascade: [] }, 'en')).toEqual({
      name: 'P-1',
      details: null,
    });
  });

  it('API paths encode the object and id', () => {
    expect(recordDeletePaths('Proj__c', 'a b')).toEqual({
      preview: '/records/Proj__c/a%20b/delete-preview',
      delete: '/records/Proj__c/a%20b',
    });
  });
});
