import { db, type UserAccount, type UserRole } from '../db/schema';

export interface AuthSession {
  userId: string;
  username: string;
  displayName: string;
  role: UserRole;
}

const SESSION_STORAGE_KEY = 'pos-lite-session';

/**
 * Akun superuser bawaan. Dipakai untuk login pertama kali (belum ada akun di
 * tabel users). Akun bawaan tidak berlaku lagi begitu:
 * - ada akun di tabel users dengan username "admin" (password mengikuti akun itu), atau
 * - akun bawaan ini sudah disimpan ke tabel users (id "admin"), mis. diubah
 *   jadi akun sales "general". Semua penjualan lama (id "admin" / tanpa salesId)
 *   tetap ikut akun tersebut.
 */
export const BUILTIN_ADMIN_SESSION: AuthSession = {
  userId: 'admin',
  username: 'admin',
  displayName: 'Admin',
  role: 'superuser',
};
const BUILTIN_ADMIN_PASSWORD = '123';

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function generateSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPassword(
  password: string,
  salt: string
): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

export async function findUserByUsername(
  username: string
): Promise<UserAccount | undefined> {
  const normalized = normalizeUsername(username);
  const matches = await db.users.where('username').equals(normalized).toArray();
  return matches.find((user) => !user.isDeleted);
}

function toSession(user: UserAccount): AuthSession {
  return {
    userId: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    role: user.role,
  };
}

function saveSession(session: AuthSession): void {
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export async function login(
  username: string,
  password: string
): Promise<AuthSession | null> {
  const normalized = normalizeUsername(username);
  if (!normalized || !password) return null;

  const user = await findUserByUsername(normalized);
  if (user) {
    if (!user.isActive) return null;
    const hash = await hashPassword(password, user.passwordSalt);
    if (hash !== user.passwordHash) return null;
    const session = toSession(user);
    saveSession(session);
    return session;
  }

  if (
    normalized === BUILTIN_ADMIN_SESSION.username &&
    password === BUILTIN_ADMIN_PASSWORD &&
    !(await db.users.get(BUILTIN_ADMIN_SESSION.userId))
  ) {
    const session = { ...BUILTIN_ADMIN_SESSION };
    saveSession(session);
    return session;
  }

  return null;
}

function isUserRole(value: unknown): value is UserRole {
  return value === 'superuser' || value === 'sales' || value === 'bazaar';
}

function parseStoredSession(raw: unknown): AuthSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;

  if (
    typeof record.userId === 'string' &&
    typeof record.username === 'string' &&
    isUserRole(record.role)
  ) {
    return {
      userId: record.userId,
      username: record.username,
      displayName:
        typeof record.displayName === 'string' && record.displayName
          ? record.displayName
          : record.username,
      role: record.role,
    };
  }

  // Sesi lama (sebelum ada role) hanya berisi { username: 'admin' }.
  if (record.username === 'admin' && record.userId === undefined) {
    return { ...BUILTIN_ADMIN_SESSION };
  }

  return null;
}

export function readSession(): AuthSession | null {
  const savedSession = window.localStorage.getItem(SESSION_STORAGE_KEY);
  const isLegacySession = savedSession === null;
  const storedSession =
    savedSession ?? window.sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (!storedSession) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(storedSession);
  } catch {
    logout();
    return null;
  }

  if (isLegacySession) {
    const record = raw as { expiresAt?: unknown } | null;
    if (
      !record ||
      typeof record.expiresAt !== 'number' ||
      record.expiresAt <= Date.now()
    ) {
      logout();
      return null;
    }
  }

  const session = parseStoredSession(raw);
  if (!session) {
    logout();
    return null;
  }

  saveSession(session);
  window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  return session;
}

/**
 * Cek ulang sesi terhadap tabel users (mis. akun dinonaktifkan / dihapus /
 * role berubah oleh superuser). Mengembalikan sesi terbaru, atau null jika
 * sesi tidak berlaku lagi.
 */
export async function revalidateSession(
  session: AuthSession
): Promise<AuthSession | null> {
  if (session.userId === BUILTIN_ADMIN_SESSION.userId) {
    const builtinRow = await db.users.get(BUILTIN_ADMIN_SESSION.userId);
    if (builtinRow) {
      if (builtinRow.isDeleted || !builtinRow.isActive) return null;
      const next = toSession(builtinRow);
      saveSession(next);
      return next;
    }
    const adminAccount = await findUserByUsername(BUILTIN_ADMIN_SESSION.username);
    if (!adminAccount) return session;
    if (!adminAccount.isActive) return null;
    const next = toSession(adminAccount);
    saveSession(next);
    return next;
  }

  const user = await db.users.get(session.userId);
  // Akun belum tersinkron ke perangkat ini: biarkan sesi tetap berlaku.
  if (!user) return session;
  if (user.isDeleted || !user.isActive) return null;

  const next = toSession(user);
  if (
    next.role !== session.role ||
    next.displayName !== session.displayName ||
    next.username !== session.username
  ) {
    saveSession(next);
  }
  return next;
}

export function logout(): void {
  window.localStorage.removeItem(SESSION_STORAGE_KEY);
  window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
}

export function isSuperuser(session: AuthSession | null | undefined): boolean {
  return session?.role === 'superuser';
}

export function isBazaarAccount(
  session: AuthSession | null | undefined
): boolean {
  return session?.role === 'bazaar';
}

export function roleLabel(role: UserRole): string {
  switch (role) {
    case 'superuser':
      return 'Superuser';
    case 'bazaar':
      return 'Bazaar';
    default:
      return 'Sales';
  }
}

/**
 * Sales hanya boleh melihat data miliknya sendiri. Superuser melihat semua.
 * Data lama tanpa salesId dianggap milik akun bawaan (id "admin").
 */
export function filterBySalesScope<T extends { salesId?: string }>(
  records: T[],
  session: AuthSession | null | undefined
): T[] {
  if (!session || isSuperuser(session)) return records;
  return records.filter(
    (record) =>
      (record.salesId ?? BUILTIN_ADMIN_SESSION.userId) === session.userId
  );
}

export function receiptCodeFor(session: AuthSession): string {
  const code = session.username.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.slice(0, 10) || session.userId.slice(0, 6).toUpperCase();
}
