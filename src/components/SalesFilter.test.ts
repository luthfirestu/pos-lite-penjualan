import { describe, expect, it } from 'vitest';
import { filterByChannel, transactionChannelOf } from './SalesFilter';

describe('channel of a transaction', () => {
  const bazaarOwners = new Set(['admin']);
  const records = [
    { id: 1, salesId: 'admin' },
    { id: 2 },
    { id: 3, salesId: 'usr-budi' },
    { id: 4, salesId: 'usr-budi', channel: 'bazaar' as const },
  ];

  it('counts every sale of a bazaar account (e.g. general) as bazaar, old ones included', () => {
    expect(transactionChannelOf({ salesId: 'admin' }, bazaarOwners)).toBe('bazaar');
    expect(transactionChannelOf({}, bazaarOwners)).toBe('bazaar');
    expect(filterByChannel(records, 'bazaar', bazaarOwners).map((r) => r.id)).toEqual([1, 2, 4]);
    expect(filterByChannel(records, 'sales', bazaarOwners).map((r) => r.id)).toEqual([3]);
  });

  it('falls back to the stored channel when no account is bazaar', () => {
    expect(filterByChannel(records, 'bazaar').map((r) => r.id)).toEqual([4]);
  });
});
