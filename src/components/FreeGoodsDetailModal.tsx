import { useEffect, useMemo, useState } from 'react';
import { Gift, Search, X } from 'lucide-react';
import type { FreeItemType, Product, TransactionRecord } from '../db/schema';
import { FREE_ITEM_LABELS, FREE_ITEM_TYPES } from '../services/freeItem';
import { formatKg } from '../services/lineAmount';
import { buildSalesReportData } from '../services/salesReport';

/**
 * Rincian barang gratis (bonus / tester / gift) yang keluar pada transaksi
 * yang diberikan: siapa yang memberi, ke pelanggan siapa, barang apa, berapa.
 * Transaksi sudah difilter periode/sales/channel oleh halaman pemanggil.
 */
export interface FreeGoodsDetailModalProps {
  transactions: TransactionRecord[];
  products: Product[];
  salesNameOf: (trx: TransactionRecord) => string;
  periodLabel: string;
  onClose: () => void;
}

type TypeFilter = 'all' | FreeItemType;
type ViewMode = 'transactions' | 'products';

const TYPE_STYLE: Record<FreeItemType, string> = {
  bonus: 'bg-emerald-100 text-emerald-700',
  tester: 'bg-teal-50 text-teal-700',
  gift: 'bg-slate-100 text-slate-700',
};

function formatNumber(value: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(value);
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function FreeGoodsDetailModal({
  transactions,
  products,
  salesNameOf,
  periodLabel,
  onClose,
}: FreeGoodsDetailModalProps) {
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [view, setView] = useState<ViewMode>('transactions');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Total per jenis selalu dari semua jenis, supaya angka di chip tidak ikut hilang.
  const data = useMemo(
    () =>
      buildSalesReportData(
        transactions,
        products,
        { range: null, productIds: [], freeTypes: FREE_ITEM_TYPES },
        salesNameOf
      ),
    [transactions, products, salesNameOf]
  );

  const q = query.trim().toLowerCase();
  const detailRows = useMemo(
    () =>
      data.freeDetailRows
        .filter((r) => typeFilter === 'all' || r.type === typeFilter)
        .filter(
          (r) =>
            !q ||
            r.productName.toLowerCase().includes(q) ||
            r.receiptNo.toLowerCase().includes(q) ||
            r.salesName.toLowerCase().includes(q) ||
            r.customerName.toLowerCase().includes(q)
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [data.freeDetailRows, typeFilter, q]
  );

  const productRows = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; byType: Record<FreeItemType, number>; qty: number }
    >();
    for (const r of detailRows) {
      const row = map.get(r.productId) ?? {
        id: r.productId,
        name: r.productName,
        byType: { bonus: 0, tester: 0, gift: 0 },
        qty: 0,
      };
      row.byType[r.type] += r.qty;
      row.qty += r.qty;
      map.set(r.productId, row);
    }
    return [...map.values()].sort((a, b) => b.qty - a.qty);
  }, [detailRows]);

  const shownQty = detailRows.reduce((s, r) => s + r.qty, 0);

  const chip = (active: boolean) =>
    `inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition ${
      active
        ? 'border-emerald-600 bg-emerald-600 text-white'
        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Detail bonus dan barang gratis"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Gift className="h-4 w-4 text-emerald-600" />
              Bonus &amp; Barang Gratis yang Keluar
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500">{periodLabel}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Ringkasan */}
        <div className="grid grid-cols-2 gap-2 border-b border-slate-100 p-4 sm:grid-cols-4">
          <SummaryTile label="Total barang gratis" value={formatNumber(data.freeTotals.all)} strong />
          {FREE_ITEM_TYPES.map((t) => (
            <SummaryTile key={t} label={FREE_ITEM_LABELS[t]} value={formatNumber(data.freeTotals[t])} />
          ))}
        </div>

        {/* Filter */}
        <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jenis barang gratis">
            <button type="button" aria-pressed={typeFilter === 'all'} onClick={() => setTypeFilter('all')} className={chip(typeFilter === 'all')}>
              Semua
            </button>
            {FREE_ITEM_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={typeFilter === t}
                onClick={() => setTypeFilter(t)}
                className={chip(typeFilter === t)}
              >
                {FREE_ITEM_LABELS[t]}
                <span className="opacity-75">{formatNumber(data.freeTotals[t])}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <label className="relative flex-1 sm:w-48 sm:flex-none">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Produk, sales, pelanggan..."
                aria-label="Cari barang gratis"
                className="w-full rounded-lg border border-slate-200 py-1.5 pr-3 pl-8 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
            </label>
            <div className="flex rounded-lg border border-slate-200 p-0.5" role="tablist" aria-label="Tampilan">
              {(
                [
                  ['transactions', 'Per struk'],
                  ['products', 'Per produk'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={view === id}
                  onClick={() => setView(id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                    view === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Isi */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {detailRows.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-400">
              {data.freeDetailRows.length === 0
                ? 'Tidak ada barang gratis yang keluar pada periode ini.'
                : 'Tidak ada barang gratis yang cocok dengan filter ini.'}
            </p>
          ) : view === 'transactions' ? (
            <ul className="divide-y divide-slate-100">
              {detailRows.map((r) => (
                <li key={r.key} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                      <span className="truncate">{r.productName}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${TYPE_STYLE[r.type]}`}>
                        {FREE_ITEM_LABELS[r.type]}
                      </span>
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">
                      {formatDateTime(r.createdAt)} · {r.receiptNo} · {r.salesName}
                      {r.customerName ? ` → ${r.customerName}` : ''}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-bold text-slate-900">
                      {formatNumber(r.qty)}
                      {r.weightKg > 0 ? ` · ${formatKg(r.weightKg)}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="divide-y divide-slate-100">
              {productRows.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{r.name}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {FREE_ITEM_TYPES.filter((t) => r.byType[t] > 0)
                        .map((t) => `${FREE_ITEM_LABELS[t]}: ${formatNumber(r.byType[t])}`)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-bold text-emerald-700">{formatNumber(r.qty)} item</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] text-slate-500">
            Ditampilkan {formatNumber(shownQty)} item
          </p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  strong,
  className = '',
}: {
  label: string;
  value: string;
  strong?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border px-3 py-2 ${
        strong ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-white'
      } ${className}`}
    >
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className={`truncate text-base font-bold ${strong ? 'text-emerald-800' : 'text-slate-900'}`}>
        {value}
      </p>
    </div>
  );
}
