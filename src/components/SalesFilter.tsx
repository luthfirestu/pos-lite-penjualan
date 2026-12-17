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

/** Nama sales memakai nama akun terbaru (mis. akun admin yang diganti jadi "Umum"). */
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
        aria-label="Filter sales"
        className="bg-transparent font-medium text-slate-800 focus:outline-none"
      >
        <option value={ALL_SALES}>Semua Sales</option>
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

type ChannelRecord = Pick<TransactionRecord, 'salesId' | 'channel'>;

/**
 * Jenis transaksi untuk laporan. Semua penjualan akun ber-role bazaar
 * (mis. "general") dihitung Bazar, termasuk transaksi lamanya yang belum
 * punya channel.
 */
export function transactionChannelOf(
  trx: ChannelRecord,
  bazaarOwnerIds: ReadonlySet<string>
): SalesChannel {
  return bazaarOwnerIds.has(salesIdOf(trx)) ? 'bazaar' : channelOf(trx);
}

/** Id akun ber-role bazaar (aktif maupun tidak, selama belum dihapus). */
export function useBazaarOwnerIds(): ReadonlySet<string> {
  const users = useLiveQuery(() => db.users.toArray(), []);
  return useMemo(
    () =>
      new Set(
        (users ?? [])
          .filter((u) => !u.isDeleted && u.role === 'bazaar')
          .map((u) => u.id)
      ),
    [users]
  );
}

export function filterByChannel<T extends ChannelRecord>(
  records: T[],
  filter: ChannelFilter,
  bazaarOwnerIds: ReadonlySet<string> = new Set()
): T[] {
  if (filter === 'all') return records;
  return records.filter(
    (record) => transactionChannelOf(record, bazaarOwnerIds) === filter
  );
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
        aria-label="Filter jenis transaksi"
        className="bg-transparent font-medium text-slate-800 focus:outline-none"
      >
        <option value="all">Harian + Bazar</option>
        <option value="sales">Penjualan Harian</option>
        <option value="bazaar">Bazar</option>
      </select>
    </label>
  );
}
