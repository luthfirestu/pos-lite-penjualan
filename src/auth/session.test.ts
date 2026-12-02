// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { login, logout, readSession } from './session';

describe('demo authentication session', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('creates a session only for the template admin credentials', () => {
    expect(login('admin', 'wrong')).toBeNull();
    expect(readSession()).toBeNull();

    const session = login('admin', '123');
    expect(session).toMatchObject({ username: 'admin' });
    expect(readSession()).toEqual(session);
  });

  it('clears expired and malformed sessions', () => {
    sessionStorage.setItem(
      'pos-lite-session',
      JSON.stringify({ username: 'admin', expiresAt: 0 })
    );
    expect(readSession()).toBeNull();
    expect(sessionStorage.getItem('pos-lite-session')).toBeNull();

    sessionStorage.setItem('pos-lite-session', '{invalid');
    expect(readSession()).toBeNull();
    expect(sessionStorage.getItem('pos-lite-session')).toBeNull();
  });

  it('removes the session on logout', () => {
    login('admin', '123');
    logout();
    expect(readSession()).toBeNull();
  });
});
