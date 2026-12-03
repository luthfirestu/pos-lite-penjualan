import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/schema';
import { runSync } from './syncEngine';

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}));

let remoteTables: Record<string, Record<string, unknown>[]> = {};

function configureSupabaseMock() {
  createClientMock.mockReturnValue({
    from: (tableName: string) => ({
      upsert: vi.fn().mockResolvedValue({ error: null }),
      select: () => ({
        range: (from: number, to: number) =>
          Promise.resolve({
            data: (remoteTables[tableName] ?? []).slice(from, to + 1),
            error: null,
          }),
      }),
    }),
  });
}

describe('sync behavior', () => {
  afterEach(async () => {
    remoteTables = {};
    await Promise.all(db.tables.map((table) => table.clear()));
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('removes synced local records deleted remotely but keeps pending local data', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-key');
    configureSupabaseMock();

    await db.categories.bulkPut([
      {
        id: 'deleted-remotely',
        name: 'Deleted',
        color: '#000000',
        sortOrder: 0,
        updatedAt: '2025-01-01T00:00:00.000Z',
        syncStatus: 'synced',
      },
      {
        id: 'local-pending',
        name: 'Offline item',
        color: '#000000',
        sortOrder: 0,
        updatedAt: '2025-01-01T00:00:00.000Z',
        syncStatus: 'pending',
      },
    ]);

    await expect(runSync()).resolves.toMatchObject({ failed: 0 });

    expect(await db.categories.get('deleted-remotely')).toBeUndefined();
    expect(await db.categories.get('local-pending')).toMatchObject({
      name: 'Offline item',
      syncStatus: 'pending',
    });
  });

  it('applies server edits even when the server timestamp did not advance', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-key');
    configureSupabaseMock();
    remoteTables.categories = [
      {
        id: 'category-1',
        name: 'Server name',
        color: '#059669',
        sort_order: 0,
        updated_at: '2020-01-01T00:00:00.000Z',
        is_deleted: false,
        payload: {
          id: 'category-1',
          name: 'Server name',
          color: '#059669',
          sortOrder: 0,
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      },
    ];
    await db.categories.put({
      id: 'category-1',
      name: 'Old local name',
      color: '#059669',
      sortOrder: 0,
      updatedAt: '2025-01-01T00:00:00.000Z',
      syncStatus: 'synced',
    });

    await runSync();

    expect(await db.categories.get('category-1')).toMatchObject({
      name: 'Server name',
      syncStatus: 'synced',
    });
  });

  it('skips remote synchronization while the device is offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });

    await expect(runSync()).resolves.toMatchObject({
      pushed: 0,
      pulled: 0,
      failed: 0,
      skipped: true,
      message: 'Perangkat sedang offline.',
    });
    expect(await db.syncQueue.count()).toBe(0);
  });
});
