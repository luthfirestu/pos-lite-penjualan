// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { db, type UserAccount } from '../db/schema';
import {
  BUILTIN_ADMIN_SESSION,
  filterBySalesScope,
  generateSalt,
  hashPassword,
  login,
  logout,
  readSession,
  revalidateSession,
} from './session';

async function makeUser(overrides: Partial<UserAccount> & { password: string }) {
  const { password, ...rest } = overrides;
  const salt = generateSalt();
  const user: UserAccount = {
    id: 'usr-budi',
    username: 'budi',
    displayName: 'Budi',
    role: 'sales',
    passwordSalt: salt,
    passwordHash: await hashPassword(password, salt),
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    syncStatus: 'synced',
    ...rest,
  };
  await db.users.put(user);
  return user;
}

describe('authentication session', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await db.delete();
    await db.open();
  });

  it('logs in the built-in superuser while no admin account exists', async () => {
    expect(await login('admin', 'wrong')).toBeNull();
    expect(readSession()).toBeNull();

    const session = await login('admin', '123');
    expect(session).toEqual(BUILTIN_ADMIN_SESSION);
    expect(readSession()).toEqual(session);
  });

  it('logs in sales accounts with a hashed password and rejects inactive ones', async () => {
    await makeUser({ password: 'rahasia' });

    expect(await login('BUDI ', 'salah')).toBeNull();
    expect(await login('BUDI ', 'rahasia')).toEqual({
      userId: 'usr-budi',
      username: 'budi',
      displayName: 'Budi',
      role: 'sales',
    });

    await db.users.update('usr-budi', { isActive: false });
    expect(await login('budi', 'rahasia')).toBeNull();
  });

  it('disables the built-in admin password once an admin account exists', async () => {
    await makeUser({
      id: 'usr-admin',
      username: 'admin',
      displayName: 'Owner',
      role: 'superuser',
      password: 'baru123',
    });

    expect(await login('admin', '123')).toBeNull();
    expect(await login('admin', 'baru123')).toMatchObject({
      userId: 'usr-admin',
      role: 'superuser',
    });
  });

  it('turns the built-in admin into the sales account general, keeping its old sales', async () => {
    const builtinSession = await login('admin', '123');
    expect(builtinSession).toEqual(BUILTIN_ADMIN_SESSION);

    await makeUser({
      id: BUILTIN_ADMIN_SESSION.userId,
      username: 'general',
      displayName: 'General',
      role: 'sales',
      password: 'event123',
    });

    expect(await login('admin', '123')).toBeNull();
    expect(await revalidateSession(BUILTIN_ADMIN_SESSION)).toMatchObject({
      userId: 'admin',
      username: 'general',
      role: 'sales',
    });

    const general = await login('general', 'event123');
    expect(general).toEqual({
      userId: 'admin',
      username: 'general',
      displayName: 'General',
      role: 'sales',
    });

    const records = [{ salesId: 'admin' }, {}, { salesId: 'usr-budi' }];
    expect(filterBySalesScope(records, general)).toEqual([{ salesId: 'admin' }, {}]);
  });

  it('migrates legacy admin sessions and clears malformed sessions', () => {
    window.localStorage.setItem(
      'pos-lite-session',
      JSON.stringify({ username: 'admin' })
    );
    expect(readSession()).toEqual(BUILTIN_ADMIN_SESSION);

    window.localStorage.setItem('pos-lite-session', '{invalid');
    expect(readSession()).toBeNull();
    expect(window.localStorage.getItem('pos-lite-session')).toBeNull();
  });

  it('migrates a valid session from the previous temporary storage', () => {
    window.sessionStorage.setItem(
      'pos-lite-session',
      JSON.stringify({ username: 'admin', expiresAt: Date.now() + 60_000 })
    );

    expect(readSession()).toEqual(BUILTIN_ADMIN_SESSION);
    expect(window.sessionStorage.getItem('pos-lite-session')).toBeNull();
  });

  it('invalidates sessions of deactivated accounts', async () => {
    await makeUser({ password: 'rahasia' });
    const session = (await login('budi', 'rahasia'))!;
    expect(await revalidateSession(session)).toEqual(session);

    await db.users.update('usr-budi', { isActive: false });
    expect(await revalidateSession(session)).toBeNull();
  });

  it('removes the session on logout', async () => {
    await login('admin', '123');
    logout();
    expect(readSession()).toBeNull();
  });

  it('limits sales to their own records while superusers see everything', () => {
    const records = [{ salesId: 'usr-budi' }, { salesId: 'usr-ani' }, {}];
    expect(
      filterBySalesScope(records, {
        userId: 'usr-budi',
        username: 'budi',
        displayName: 'Budi',
        role: 'sales',
      })
    ).toEqual([{ salesId: 'usr-budi' }]);
    expect(filterBySalesScope(records, BUILTIN_ADMIN_SESSION)).toHaveLength(3);
  });
});
