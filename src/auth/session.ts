export interface AuthSession {
  username: string;
}

const SESSION_STORAGE_KEY = 'pos-lite-session';

export function login(username: string, password: string): AuthSession | null {
  if (username.trim() !== 'admin' || password !== '123') {
    return null;
  }

  const session: AuthSession = { username: 'admin' };
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  return session;
}

export function readSession(): AuthSession | null {
  const savedSession = window.localStorage.getItem(SESSION_STORAGE_KEY);
  const isLegacySession = savedSession === null;
  const storedSession =
    savedSession ?? window.sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (!storedSession) return null;

  let session: unknown;
  try {
    session = JSON.parse(storedSession);
  } catch {
    logout();
    return null;
  }

  if (
    typeof session === 'object' &&
    session !== null &&
    'username' in session &&
    session.username === 'admin' &&
    (!isLegacySession ||
      ('expiresAt' in session &&
        typeof session.expiresAt === 'number' &&
        session.expiresAt > Date.now()))
  ) {
    const currentSession = { username: session.username };
    window.localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify(currentSession)
    );
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    return currentSession;
  }

  logout();
  return null;
}

export function logout(): void {
  window.localStorage.removeItem(SESSION_STORAGE_KEY);
  window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
}
