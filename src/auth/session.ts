export interface AuthSession {
  username: string;
  expiresAt: number;
}

const SESSION_STORAGE_KEY = 'pos-lite-session';
const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;

export function login(username: string, password: string): AuthSession | null {
  if (username.trim() !== 'admin' || password !== '123') {
    return null;
  }

  const session: AuthSession = {
    username: 'admin',
    expiresAt: Date.now() + SESSION_DURATION_MS,
  };
  sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  return session;
}

export function readSession(): AuthSession | null {
  const storedSession = sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (!storedSession) return null;

  try {
    const session: unknown = JSON.parse(storedSession);
    if (
      typeof session === 'object' &&
      session !== null &&
      'username' in session &&
      session.username === 'admin' &&
      'expiresAt' in session &&
      typeof session.expiresAt === 'number' &&
      session.expiresAt > Date.now()
    ) {
      return { username: session.username, expiresAt: session.expiresAt };
    }
  } catch {
    // Discard malformed session data and require the user to sign in again.
  }

  logout();
  return null;
}

export function logout(): void {
  sessionStorage.removeItem(SESSION_STORAGE_KEY);
}
