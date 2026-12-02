import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db/schema';
import { runSync } from './syncEngine';

describe('sync behavior', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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
