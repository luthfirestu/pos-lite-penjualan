import { useMemo, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  KeyRound,
  Pencil,
  Plus,
  ShieldCheck,
  Store,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { db, type UserAccount, type UserRole } from '../db/schema';
import {
  BUILTIN_ADMIN_SESSION,
  roleLabel,
  generateSalt,
  hashPassword,
  normalizeUsername,
} from '../auth/session';
import { useAuthStore } from '../stores/authStore';

const ROLE_ORDER: Record<UserRole, number> = {
  superuser: 0,
  sales: 1,
  bazaar: 2,
};

const USERNAME_PATTERN = /^[a-z0-9._-]{3,20}$/;
const MIN_PASSWORD_LENGTH = 4;

function generateUserId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `usr-${Date.now()}-${randomPart}`;
}

async function saveUser(user: UserAccount, action: 'upsert' | 'delete' = 'upsert') {
  await db.transaction('rw', db.users, db.syncQueue, async () => {
    await db.users.put(user);
    await db.syncQueue.add({
      entity: 'users',
      entityId: user.id,
      action,
      payload: user,
      status: 'pending',
      updatedAt: user.updatedAt,
      createdAt: user.updatedAt,
    });
  });
}

interface FormState {
  mode: 'create' | 'edit' | 'password';
  user?: UserAccount;
  /** Mengubah akun bawaan admin/123 (belum tersimpan di tabel users). */
  isBuiltin?: boolean;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  password: string;
}

const EMPTY_FORM: FormState = {
  mode: 'create',
  username: '',
  displayName: '',
  role: 'sales',
  isActive: true,
  password: '',
};

export function UsersPage() {
  const currentUserId = useAuthStore((state) => state.session?.userId);
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const users =
    useLiveQuery(async () => {
      const list = await db.users.toArray();
      return list.filter((u) => !u.isDeleted);
    }, []) ?? [];

  const sortedUsers = useMemo(
    () =>
      [...users].sort((a, b) =>
        a.role === b.role
          ? a.username.localeCompare(b.username)
          : ROLE_ORDER[a.role] - ROLE_ORDER[b.role]
      ),
    [users]
  );

  const hasAdminAccount = users.some(
    (u) => u.username === BUILTIN_ADMIN_SESSION.username
  );

  // Akun bawaan admin/123 masih berlaku: belum ada akun "admin" di tabel users.
  const builtinActive =
    !hasAdminAccount &&
    !users.some((u) => u.id === BUILTIN_ADMIN_SESSION.userId);

  const listedUsers = useMemo<UserAccount[]>(
    () =>
      builtinActive
        ? [
            {
              id: BUILTIN_ADMIN_SESSION.userId,
              username: BUILTIN_ADMIN_SESSION.username,
              displayName: BUILTIN_ADMIN_SESSION.displayName,
              role: 'superuser',
              passwordHash: '',
              passwordSalt: '',
              isActive: true,
              createdAt: '',
              updatedAt: '',
              syncStatus: 'pending',
            },
            ...sortedUsers,
          ]
        : sortedUsers,
    [builtinActive, sortedUsers]
  );

  const openForm = (next: FormState) => {
    setError('');
    setForm(next);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form || saving) return;
    setError('');

    const username = normalizeUsername(form.username);
    const displayName = form.displayName.trim() || username;
    const now = new Date().toISOString();

    const usernameChanged =
      form.mode === 'create' || (form.mode === 'edit' && username !== form.user?.username);
    if (usernameChanged) {
      if (!USERNAME_PATTERN.test(username)) {
        setError(
          'Username must be 3–20 characters: lowercase letters, numbers, dots, hyphens, or underscores.'
        );
        return;
      }
      const taken = users.some(
        (u) => u.username === username && u.id !== form.user?.id
      );
      if (taken) {
        setError('Username is already taken.');
        return;
      }
    }

    const needsPassword = form.mode !== 'edit' || Boolean(form.isBuiltin);
    if (needsPassword && form.password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }

    if (form.user && form.user.id === currentUserId) {
      if (form.mode === 'edit' && (!form.isActive || form.role !== 'superuser')) {
        setError('You cannot deactivate or downgrade the role of your own account.');
        return;
      }
    }

    setSaving(true);
    try {
      if (form.mode === 'create') {
        const salt = generateSalt();
        await saveUser({
          id: generateUserId(),
          username,
          displayName,
          role: form.role,
          passwordSalt: salt,
          passwordHash: await hashPassword(form.password, salt),
          isActive: form.isActive,
          createdAt: now,
          updatedAt: now,
          syncStatus: 'pending',
        });
      } else if (form.user && form.mode === 'edit' && form.isBuiltin) {
        // Simpan akun bawaan ke tabel users dengan id "admin", supaya semua
        // penjualan lamanya tetap ikut akun ini (mis. diubah jadi "general").
        const salt = generateSalt();
        await saveUser({
          ...form.user,
          username,
          displayName,
          role: form.role,
          isActive: form.isActive,
          passwordSalt: salt,
          passwordHash: await hashPassword(form.password, salt),
          createdAt: now,
          updatedAt: now,
          syncStatus: 'pending',
        });
      } else if (form.user && form.mode === 'edit') {
        await saveUser({
          ...form.user,
          username,
          displayName,
          role: form.role,
          isActive: form.isActive,
          updatedAt: now,
          syncStatus: 'pending',
        });
      } else if (form.user && form.mode === 'password') {
        const salt = generateSalt();
        await saveUser({
          ...form.user,
          passwordSalt: salt,
          passwordHash: await hashPassword(form.password, salt),
          updatedAt: now,
          syncStatus: 'pending',
        });
      }
      setForm(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (user: UserAccount) => {
    if (user.id === currentUserId) {
      window.alert('You cannot delete the account currently in use.');
      return;
    }
    if (
      !window.confirm(
        `Delete account "${user.displayName}"? Its sales history will be kept.`
      )
    ) {
      return;
    }
    const now = new Date().toISOString();
    await saveUser(
      { ...user, isDeleted: true, isActive: false, updatedAt: now, syncStatus: 'pending' },
      'delete'
    );
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <Users className="h-5 w-5 text-emerald-600" />
          <h1 className="text-lg font-bold text-slate-900">User Accounts</h1>
        </div>
        <button
          type="button"
          onClick={() => openForm({ ...EMPTY_FORM })}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" />
          Add Account
        </button>
      </div>

      {!hasAdminAccount && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          The built-in account <b>admin / 123</b> is still active. Edit this account (e.g. turn it
          into the sales account <b>general</b>; its past sales move with it) or create a
          superuser account with the username <b>admin</b> — the built-in account will then
          stop working automatically.
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        {listedUsers.length === 0 ? (
          <p className="px-4 py-10 text-center text-xs text-slate-400">
            No accounts yet. Add an account for each salesperson.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {listedUsers.map((user) => {
              const isBuiltin =
                builtinActive && user.id === BUILTIN_ADMIN_SESSION.userId;
              return (
              <li
                key={user.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                      user.role === 'superuser'
                        ? 'bg-violet-100 text-violet-700'
                        : user.role === 'bazaar'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {user.role === 'superuser' ? (
                      <ShieldCheck className="h-4 w-4" />
                    ) : user.role === 'bazaar' ? (
                      <Store className="h-4 w-4" />
                    ) : (
                      <UserRound className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {user.displayName}
                      {isBuiltin && (
                        <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                          (built-in)
                        </span>
                      )}
                      {user.id === currentUserId && (
                        <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                          (you)
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500">
                      @{user.username} •{' '}
                      {roleLabel(user.role)}
                      {!user.isActive && (
                        <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          Inactive
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      openForm({
                        mode: 'edit',
                        user,
                        isBuiltin,
                        username: user.username,
                        displayName: user.displayName,
                        role: user.role,
                        isActive: user.isActive,
                        password: '',
                      })
                    }
                    title="Edit"
                    aria-label={`Edit ${user.username}`}
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  {!isBuiltin && (
                  <>
                  <button
                    type="button"
                    onClick={() =>
                      openForm({
                        mode: 'password',
                        user,
                        username: user.username,
                        displayName: user.displayName,
                        role: user.role,
                        isActive: user.isActive,
                        password: '',
                      })
                    }
                    title="Reset password"
                    aria-label={`Reset password ${user.username}`}
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  >
                    <KeyRound className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(user)}
                    title="Delete"
                    aria-label={`Delete ${user.username}`}
                    className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                  </>
                  )}
                </div>
              </li>
              );
            })}
          </ul>
        )}
      </div>

      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-lg"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {form.mode === 'create'
                  ? 'Add Account'
                  : form.mode === 'edit'
                    ? `Edit @${form.username}`
                    : `Reset Password @${form.username}`}
              </h3>
              <button
                type="button"
                onClick={() => setForm(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {form.mode !== 'password' && (
              <label className="block text-xs font-medium text-slate-700">
                Username
                <input
                  type="text"
                  autoFocus
                  autoCapitalize="none"
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                  placeholder="e.g. budi"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </label>
            )}

            {form.mode !== 'password' && (
              <>
                <label className="block text-xs font-medium text-slate-700">
                  Display name
                  <input
                    type="text"
                    value={form.displayName}
                    onChange={(e) =>
                      setForm({ ...form, displayName: e.target.value })
                    }
                    placeholder="e.g. Budi Santoso"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Role
                  <select
                    value={form.role}
                    onChange={(e) =>
                      setForm({ ...form, role: e.target.value as UserRole })
                    }
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="sales">Sales — sees only their own sales</option>
                    <option value="bazaar">
                      Bazaar — bazaar cashier, fixed prices from Items (can manage Items)
                    </option>
                    <option value="superuser">Superuser — sees all sales</option>
                  </select>
                </label>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) =>
                      setForm({ ...form, isActive: e.target.checked })
                    }
                    className="h-4 w-4 accent-emerald-600"
                  />
                  Active account (can log in)
                </label>
              </>
            )}

            {form.isBuiltin && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                The built-in account will be saved as a regular account. All of admin's past
                sales stay with this account. The password <b>123</b> will no longer work.
              </p>
            )}

            {(form.mode !== 'edit' || form.isBuiltin) && (
              <label className="block text-xs font-medium text-slate-700">
                {form.mode === 'password' ? 'New password' : 'Password'}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </label>
            )}

            {error && (
              <p role="alert" className="text-xs font-medium text-rose-600">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
