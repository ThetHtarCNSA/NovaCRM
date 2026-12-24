import { ATTACHMENT_LIMITS } from '@novacrm/shared';
import { describe, expect, it } from 'vitest';
import { fileIssue, formatDateTime, formatFileSize, historyPath } from '../lib/record-extras';

describe('attachments', () => {
  it('refuses files over the limit and empty files before sending', () => {
    expect(fileIssue({ size: ATTACHMENT_LIMITS.maxBytes })).toBeNull();
    expect(fileIssue({ size: ATTACHMENT_LIMITS.maxBytes + 1 })).toBe('tooLarge');
    expect(fileIssue({ size: 0 })).toBe('emptyFile');
  });

  it('shows sizes in B, KB and MB', () => {
    expect([532, 1536, 10 * 1024 * 1024].map(formatFileSize)).toEqual(['532 B', '1.5 KB', '10 MB']);
  });
});

describe('field history', () => {
  it('builds the API path, with the cursor of the next page', () => {
    expect(historyPath('Account', 'a b', 'ja')).toBe(
      '/records/Account/a%20b/history?limit=10&locale=ja',
    );
    expect(historyPath('Account', 'x', 'en', 'c1')).toContain('&cursor=c1');
  });

  it('shows times in Asia/Tokyo', () => {
    expect(formatDateTime('2027-01-01T15:30:00Z', 'ja')).toBe('2027/01/02 0:30');
  });
});
