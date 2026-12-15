import { useCallback, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Store, UserRound } from 'lucide-react';
import { channelOf, db, type SalesChannel, type TransactionRecord } from '../db/schema';
import { BUILTIN_ADMIN_SESSION } from '../auth/session';

export const ALL_SALES = 'all';

/** Transaksi lama (sebelum ada role) tidak punya salesId: dianggap milik admin. */
export function salesIdOf(trx: Pick<TransactionRecord, 'salesId'>): string {
  return trx.salesId ?? BUILTIN_ADMIN_SESSION.userId;
}

export function salesNameOf(
  trx: Pick<TransactionRecord, 'salesId' | 'salesName'>
): string {
  return trx.salesName ?? (trx.salesId ? trx.salesId : BUILTIN_ADMIN_SESSION.displayName);
}

/** Nama sales memakai nama akun terbaru (mis. akun admin yang diganti jadi "General"). */
export function useSalesNameOf(): (
  trx: Pick<TransactionRecord, 'salesId' | 'salesName'>
) => string {
  const users = useLiveQuery(() => db.users.toArray(), []);
  return useCallback(
    (trx) => {
      const user = users?.find((u) => u.id === salesIdOf(trx));
      return user ? user.displayName || user.username : salesNameOf(trx);
    },
    [users]
  );
}

export interface SalesOption {
  id: string;
  name: string;
}

/** Daftar sales untuk filter superuser: akun di tabel users + pemilik transaksi yang ada. */
export function useSalesOptions(transactions: TransactionRecord[]): SalesOption[] {
  const users = useLiveQuery(() => db.users.toArray(), []) ?? [];

  return useMemo(() => {
    const byId = new Map<string, string>();
    for (const trx of transactions) {
      byId.set(salesIdOf(trx), salesNameOf(trx));
    }
    for (const user of users) {
      if (user.isDeleted) continue;
      byId.set(user.id, user.displayName || user.username);
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [transactions, users]);
}

export function SalesFilterSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SalesOption[];
}) {
  return (
    <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
      <UserRound className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Filter by sales"
        className="bg-transparent font-medium text-slate-800 focus:outline-none"
      >
        <option value={ALL_SALES}>All Sales</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export type ChannelFilter = 'all' | SalesChannel;

export function filterByChannel<T extends { channel?: SalesChannel }>(
  records: T[],
  filter: ChannelFilter
): T[] {
  if (filter === 'all') return records;
  return records.filter((record) => channelOf(record) === filter);
}

/** Pilih transaksi harian sales, bazaar, atau semuanya. */
export function ChannelFilterSelect({
  value,
  onChange,
}: {
  value: ChannelFilter;
  onChange: (value: ChannelFilter) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
      <Store className="h-3.5 w-3.5 shrink-0 text-amber-600" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as ChannelFilter)}
        aria-label="Filter by transaction type"
        className="bg-transparent font-medium text-slate-800 focus:outline-none"
      >
        <option value="all">Daily + Bazaar</option>
        <option value="sales">Daily Sales</option>
        <option value="bazaar">Bazaar</option>
      </select>
    </label>
  );
}
