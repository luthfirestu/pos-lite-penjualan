import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/schema';
import { runSync, startAutoSync } from './syncEngine';

const { createClientMock, getNetworkStatusMock, addNetworkListenerMock } =
  vi.hoisted(() => ({
    createClientMock: vi.fn(),
    getNetworkStatusMock: vi.fn(),
    addNetworkListenerMock: vi.fn(),
  }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}));

vi.mock('@capacitor/network', () => ({
  Network: {
    getStatus: getNetworkStatusMock,
    addListener: addNetworkListenerMock,
  },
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
  beforeEach(() => {
    getNetworkStatusMock.mockResolvedValue({
      connected: true,
      connectionType: 'wifi',
    });
    addNetworkListenerMock.mockResolvedValue({ remove: vi.fn() });
  });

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
    getNetworkStatusMock.mockResolvedValue({
      connected: false,
      connectionType: 'none',
    });

    await expect(runSync()).resolves.toMatchObject({
      pushed: 0,
      pulled: 0,
      failed: 0,
      skipped: true,
      message: 'Perangkat sedang offline.',
    });
    expect(await db.syncQueue.count()).toBe(0);
  });

  it('retries failed queue items during automatic synchronization', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-key');
    configureSupabaseMock();
    await db.syncQueue.add({
      entity: 'categories',
      entityId: 'category-1',
      action: 'upsert',
      payload: {
        id: 'category-1',
        name: 'Offline category',
        color: '#000000',
        sortOrder: 0,
      },
      status: 'error',
      updatedAt: '2025-01-01T00:00:00.000Z',
      createdAt: '2025-01-01T00:00:00.000Z',
    });

    await expect(runSync({ retryFailed: true })).resolves.toMatchObject({
      pushed: 1,
      failed: 0,
    });
    expect(await db.syncQueue.count()).toBe(0);
  });

  it('retries the queue when the network reconnects', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-key');
    configureSupabaseMock();
    getNetworkStatusMock.mockResolvedValue({
      connected: false,
      connectionType: 'none',
    });
    await db.syncQueue.add({
      entity: 'categories',
      entityId: 'category-1',
      action: 'upsert',
      payload: {
        id: 'category-1',
        name: 'Offline category',
        color: '#000000',
        sortOrder: 0,
      },
      status: 'error',
      updatedAt: '2025-01-01T00:00:00.000Z',
      createdAt: '2025-01-01T00:00:00.000Z',
    });

    let handleNetworkChange:
      | ((status: { connected: boolean; connectionType: string }) => void)
      | undefined;
    addNetworkListenerMock.mockImplementation((_event, listener) => {
      handleNetworkChange = listener;
      return Promise.resolve({ remove: vi.fn() });
    });
    const stopAutoSync = startAutoSync(60000);

    await new Promise((resolve) => setTimeout(resolve, 0));
    getNetworkStatusMock.mockResolvedValue({
      connected: true,
      connectionType: 'wifi',
    });
    handleNetworkChange?.({ connected: true, connectionType: 'wifi' });

    await vi.waitFor(async () => {
      expect(await db.syncQueue.count()).toBe(0);
    });
    stopAutoSync();
  });
});
