import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiGet, ServerApiError } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  ServerApiError: class extends Error {
    constructor(readonly status: number) {
      super(String(status));
    }
  },
}));
vi.mock('../lib/server-api', () => ({ apiGet, ServerApiError }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND_PAGE');
  },
}));

const { loadDescribe, loadRelatedLists } = await import('../lib/load-records');

/** Answers by path; `status` for the describe of the child object Gone__c. */
function api(status: number) {
  apiGet.mockImplementation(async (path: string) => {
    if (path.includes('/related')) {
      return { relatedLists: [{ objectApiName: 'Contact' }, { objectApiName: 'Gone__c' }] };
    }
    if (path.includes('Gone__c')) throw new ServerApiError(status);
    return { apiName: 'Contact' };
  });
}

describe('loadRelatedLists', () => {
  beforeEach(() => {
    apiGet.mockReset();
  });

  it('leaves out the list of a child object deleted in the meantime', async () => {
    api(404);
    const lists = await loadRelatedLists('Account', 'id', 'ja');
    expect(lists.map((l) => l.list.objectApiName)).toEqual(['Contact']);
  });

  it('other errors are not hidden', async () => {
    api(500);
    await expect(loadRelatedLists('Account', 'id', 'ja')).rejects.toMatchObject({ status: 500 });
  });

  it('an unknown object itself is still the 404 page', async () => {
    api(404);
    await expect(loadDescribe('Gone__c', 'ja')).rejects.toThrow('NOT_FOUND_PAGE');
  });
});
