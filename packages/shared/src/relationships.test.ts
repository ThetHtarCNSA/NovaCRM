import { describe, expect, it } from 'vitest';
import { type DeleteImpact, summarizeDeleteImpacts } from './relationships';

const impact = (over: Partial<DeleteImpact>): DeleteImpact => ({
  objectApiName: 'Task__c',
  labelJa: 'タスク',
  labelEn: 'Task',
  pluralJa: 'タスク',
  pluralEn: 'Tasks',
  fieldApiName: 'Proj__c',
  fieldLabelJa: 'プロジェクト',
  fieldLabelEn: 'Project',
  count: 1,
  ...over,
});

describe('summarizeDeleteImpacts', () => {
  it('lists objects with counts in both languages (singular / plural in English)', () => {
    expect(
      summarizeDeleteImpacts([
        impact({ count: 3 }),
        impact({
          objectApiName: 'Sub__c',
          labelJa: 'サブタスク',
          labelEn: 'Subtask',
          pluralEn: 'Subtasks',
        }),
      ]),
    ).toEqual({ ja: 'タスク 3件、サブタスク 1件', en: '3 Tasks, 1 Subtask' });
  });

  it('sums the impacts of one object reached through two fields', () => {
    expect(
      summarizeDeleteImpacts([
        impact({ count: 2 }),
        impact({ fieldApiName: 'Other__c', count: 1 }),
      ]),
    ).toEqual({ ja: 'タスク 3件', en: '3 Tasks' });
  });

  it('is empty for no impacts', () => {
    expect(summarizeDeleteImpacts([])).toEqual({ ja: '', en: '' });
  });
});
