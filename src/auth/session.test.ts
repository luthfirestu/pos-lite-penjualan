// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { login, logout, readSession } from './session';

describe('demo authentication session', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('creates a session only for the template admin credentials', () => {
    expect(login('admin', 'wrong')).toBeNull();
    expect(readSession()).toBeNull();

    const session = login('admin', '123');
    expect(session).toMatchObject({ username: 'admin' });
    expect(readSession()).toEqual(session);
    expect(window.localStorage.getItem('pos-lite-session')).toBe(
      JSON.stringify(session)
    );
  });

  it('keeps a valid session until logout and clears malformed sessions', () => {
    window.localStorage.setItem(
      'pos-lite-session',
      JSON.stringify({ username: 'admin' })
    );
    expect(readSession()).toEqual({ username: 'admin' });

    window.localStorage.setItem('pos-lite-session', '{invalid');
    expect(readSession()).toBeNull();
    expect(window.localStorage.getItem('pos-lite-session')).toBeNull();
  });

  it('migrates a valid session from the previous temporary storage', () => {
    window.sessionStorage.setItem(
      'pos-lite-session',
      JSON.stringify({ username: 'admin', expiresAt: Date.now() + 60_000 })
    );

    expect(readSession()).toEqual({ username: 'admin' });
    expect(window.localStorage.getItem('pos-lite-session')).toBe(
      JSON.stringify({ username: 'admin' })
    );
    expect(window.sessionStorage.getItem('pos-lite-session')).toBeNull();
  });

  it('removes the session on logout', () => {
    login('admin', '123');
    logout();
    expect(readSession()).toBeNull();
    expect(window.localStorage.getItem('pos-lite-session')).toBeNull();
  });
});
