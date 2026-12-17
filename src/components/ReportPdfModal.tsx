import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Search, X } from 'lucide-react';
import type {
  FreeItemType,
  Product,
  TransactionRecord,
} from '../db/schema';
import type { DateRange } from '../services/dashboardAnalytics';
import { FREE_ITEM_LABELS, FREE_ITEM_TYPES } from '../services/freeItem';
import { buildSalesReportData } from '../services/salesReport';

type PeriodPreset = 'today' | 'month' | 'lastMonth' | 'custom' | 'all';

const PERIOD_PRESETS: { key: PeriodPreset; label: string }[] = [
  { key: 'today', label: 'Hari ini' },
  { key: 'month', label: 'Bulan ini' },
  { key: 'lastMonth', label: 'Bulan lalu' },
  { key: 'custom', label: 'Pilih tanggal' },
  { key: 'all', label: 'Semua waktu' },
];

export interface ReportPdfModalProps {
  /** Transaksi yang sudah dibatasi hak akses + filter sales/channel (belum filter tanggal). */
  transactions: TransactionRecord[];
  products: Product[];
  salesNameOf: (trx: TransactionRecord) => string;
  salesLabel: string;
  channelLabel?: string;
  preparedBy: string;
  /** Periode awal (mis. dari Dashboard). Kosong = bulan ini. */
  initialRange?: DateRange;
  /** freeGoods = langsung mode Berita Acara (hanya barang gratis yang keluar). */
  initialContent?: 'all' | 'freeGoods';
  onClose: () => void;
}

function toInputDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fromInputDate(value: string): Date | null {
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

function presetRange(preset: PeriodPreset, now = new Date()): DateRange | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case 'today':
      return { from: today, to: addDays(today, 1) };
    case 'month':
      return {
        from: new Date(now.getFullYear(), now.getMonth(), 1),
        to: new Date(now.getFullYear(), now.getMonth() + 1, 1),
      };
    case 'lastMonth':
      return {
        from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
        to: new Date(now.getFullYear(), now.getMonth(), 1),
      };
    default:
      return null;
  }
}

function formatDay(d: Date): string {
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** "1 Des 2026 – 31 Des 2026" (to eksklusif, jadi dikurangi 1 hari). */
function rangeLabel(range: DateRange | null): string {
  if (!range) return 'Semua waktu';
  const last = addDays(range.to, -1);
  const from = formatDay(range.from);
  const to = formatDay(last);
  return from === to ? from : `${from} – ${to}`;
}

export function ReportPdfModal({
  transactions,
  products,
  salesNameOf,
  salesLabel,
  channelLabel,
  preparedBy,
  initialRange,
  initialContent = 'all',
  onClose,
}: ReportPdfModalProps) {
  const defaultRange = initialRange ?? presetRange('month')!;
  const [preset, setPreset] = useState<PeriodPreset>(
    initialRange ? 'custom' : 'month'
  );
  const [fromInput, setFromInput] = useState(toInputDate(defaultRange.from));
  const [toInput, setToInput] = useState(
    toInputDate(addDays(defaultRange.to, -1))
  );
  /** null = semua produk (semua tercentang); array = hanya produk terpilih. */
  const [selectedIds, setSelectedIds] = useState<string[] | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const [includeSales, setIncludeSales] = useState(initialContent !== 'freeGoods');
  const [includeFreeGoods, setIncludeFreeGoods] = useState(true);
  const [freeTypes, setFreeTypes] = useState<FreeItemType[]>(FREE_ITEM_TYPES);
  const [generating, setGenerating] = useState(false);

  const range = useMemo<DateRange | null>(() => {
    if (preset !== 'custom') return presetRange(preset);
    const from = fromInputDate(fromInput);
    const toDay = fromInputDate(toInput);
    if (!from || !toDay) return null;
    return { from, to: addDays(toDay, 1) };
  }, [preset, fromInput, toInput]);
  const customInvalid =
    preset === 'custom' && (!range || range.from >= range.to);

  const activeProducts = useMemo(
    () =>
      products
        .filter((p) => !p.isDeleted)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [products]
  );
  const visibleProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return activeProducts;
    return activeProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
    );
  }, [activeProducts, productSearch]);

  const allProductIds = useMemo(() => activeProducts.map((p) => p.id), [activeProducts]);
  const allSelected = selectedIds === null;
  const noneSelected = selectedIds !== null && selectedIds.length === 0;
  const selectedCount = selectedIds === null ? allProductIds.length : selectedIds.length;
  /** Untuk buildSalesReportData: array kosong = semua produk. */
  const productIds = useMemo(() => selectedIds ?? [], [selectedIds]);

  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = !allSelected && !noneSelected;
    }
  }, [allSelected, noneSelected]);

  const data = useMemo(
    () =>
      customInvalid
        ? null
        : buildSalesReportData(
            transactions,
            products,
            { range, productIds, freeTypes },
            salesNameOf
          ),
    [customInvalid, transactions, products, range, productIds, freeTypes, salesNameOf]
  );

  const productLabel = useMemo(() => {
    if (selectedIds === null) return 'Semua produk';
    const names = productIds.map(
      (id) => products.find((p) => p.id === id)?.name ?? id
    );
    return names.join(', ');
  }, [productIds, products, selectedIds]);

  const isProductChecked = (id: string) => selectedIds === null || selectedIds.includes(id);
  const toggleProduct = (id: string) =>
    setSelectedIds((prev) => {
      const base = prev ?? allProductIds;
      const next = base.includes(id) ? base.filter((p) => p !== id) : [...base, id];
      const coversAll =
        next.length === allProductIds.length && allProductIds.every((p) => next.includes(p));
      return coversAll ? null : next;
    });
  const toggleAllProducts = () => setSelectedIds(allSelected ? [] : null);
  const toggleFreeType = (type: FreeItemType) =>
    setFreeTypes((prev) =>
      prev.includes(type)
        ? prev.filter((t) => t !== type)
        : FREE_ITEM_TYPES.filter((t) => t === type || prev.includes(t))
    );

  const noSection = !includeSales && (!includeFreeGoods || freeTypes.length === 0);
  const canGenerate = Boolean(data) && !noSection && !noneSelected && !generating;

  const handleGenerate = async () => {
    if (!data || !canGenerate) return;
    setGenerating(true);
    try {
      const { downloadSalesReportPdf } = await import('../services/salesReportPdf');
      const stamp = range
        ? `${toInputDate(range.from)}_${toInputDate(addDays(range.to, -1))}`
        : 'all-time';
      const kind =
        includeSales && includeFreeGoods
          ? 'sales-report'
          : includeSales
            ? 'sales'
            : 'berita-acara';
      await downloadSalesReportPdf(
        {
          data,
          includeSales,
          includeFreeGoods: includeFreeGoods && freeTypes.length > 0,
          freeTypes,
          periodLabel: rangeLabel(range),
          productLabel,
          salesLabel,
          channelLabel,
          preparedBy,
        },
        `${kind}-${stamp}.pdf`
      );
      onClose();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Terjadi kesalahan saat ekspor.';
      window.alert(`Gagal mengekspor PDF: ${message}`);
    } finally {
      setGenerating(false);
    }
  };

  const chip = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
      active
        ? 'border-emerald-500 bg-emerald-600 text-white'
        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
    }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div
        role="dialog"
        aria-label="Export PDF report"
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              {includeSales ? 'Ekspor Laporan PDF' : 'Berita Acara (Barang Gratis)'}
            </h3>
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

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {/* Periode */}
          <section className="space-y-2">
            <p className="font-semibold text-slate-800">Periode</p>
            <div className="flex flex-wrap gap-1.5">
              {PERIOD_PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => setPreset(p.key)}
                  className={chip(preset === p.key)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {preset === 'custom' && (
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  aria-label="Dari tanggal"
                  value={fromInput}
                  onChange={(e) => setFromInput(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  aria-label="Sampai tanggal"
                  value={toInput}
                  onChange={(e) => setToInput(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            )}
            <p className="text-slate-500">
              {customInvalid ? (
                <span className="text-rose-600">
                  Tanggal akhir harus sama atau setelah tanggal awal.
                </span>
              ) : (
                rangeLabel(range)
              )}
            </p>
          </section>

          {/* Produk */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-800">Produk</p>
              <span className={noneSelected ? 'text-rose-600' : 'text-slate-500'}>
                {allSelected
                  ? `Semua ${allProductIds.length} produk`
                  : noneSelected
                    ? 'Pilih minimal satu produk'
                    : `${selectedCount} dari ${allProductIds.length} dipilih`}
              </span>
            </div>
            <label className="relative block">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Cari produk atau SKU..."
                className="w-full rounded-lg border border-slate-200 py-1.5 pr-3 pl-8 text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
            </label>
            <div className="overflow-hidden rounded-lg border border-slate-200">
              <label className="flex cursor-pointer items-center gap-2 border-b border-slate-100 bg-slate-50 px-3.5 py-2 font-semibold text-slate-800 hover:bg-slate-100">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAllProducts}
                  className="accent-emerald-600"
                />
                Semua produk
              </label>
              <div className="max-h-44 space-y-0.5 overflow-y-auto p-1.5">
                {visibleProducts.length === 0 ? (
                  <p className="py-3 text-center text-slate-400">Produk tidak ditemukan.</p>
                ) : (
                  visibleProducts.map((p) => (
                    <label
                      key={p.id}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={isProductChecked(p.id)}
                        onChange={() => toggleProduct(p.id)}
                        className="accent-emerald-600"
                      />
                      <span className="truncate text-slate-800">{p.name}</span>
                      {p.sku && (
                        <span className="ml-auto shrink-0 text-[10px] text-slate-400">{p.sku}</span>
                      )}
                    </label>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* Isi laporan */}
          <section className="space-y-2">
            <p className="font-semibold text-slate-800">Isi laporan</p>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeSales}
                onChange={(e) => setIncludeSales(e.target.checked)}
                className="accent-emerald-600"
              />
              <span className="text-slate-800">Laporan penjualan</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeFreeGoods}
                onChange={(e) => setIncludeFreeGoods(e.target.checked)}
                className="accent-emerald-600"
              />
              <span className="text-slate-800">
                Berita acara (barang gratis yang keluar)
              </span>
            </label>
            {includeFreeGoods && (
              <div className="flex flex-wrap gap-1.5 pl-6">
                {FREE_ITEM_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={freeTypes.includes(type)}
                    onClick={() => toggleFreeType(type)}
                    className={chip(freeTypes.includes(type))}
                  >
                    {FREE_ITEM_LABELS[type]}
                  </button>
                ))}
              </div>
            )}
          </section>

          {data && (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-600">
              {data.summary.trxCount} transaksi · {data.summary.qtySold} item
              terjual · {data.freeTotals.all} barang gratis (
              {FREE_ITEM_TYPES.filter((t) => freeTypes.includes(t))
                .map((t) => `${FREE_ITEM_LABELS[t]} ${data.freeTotals[t]}`)
                .join(', ') || '-'}
              )
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!canGenerate}
            onClick={handleGenerate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileText className="h-4 w-4" />
            {generating ? 'Membuat...' : 'Unduh PDF'}
          </button>
        </div>
      </div>
    </div>
  );
}
