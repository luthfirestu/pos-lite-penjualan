import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BarChart3, Download, FileText, Gift, Users } from 'lucide-react';
import { db, type Product, type TransactionRecord } from '../db/schema';
import { FREE_ITEM_LABELS, FREE_ITEM_TYPES } from '../services/freeItem';
import { ReportPdfModal } from '../components/ReportPdfModal';
import { FreeGoodsDetailModal } from '../components/FreeGoodsDetailModal';
import { useAuthStore } from '../stores/authStore';
import { filterBySalesScope, isSuperuser } from '../auth/session';
import {
  ALL_SALES,
  SalesFilterSelect,
  ChannelFilterSelect,
  filterByChannel,
  useBazaarOwnerIds,
  type ChannelFilter,
  salesIdOf,
  useSalesNameOf,
  useSalesOptions,
} from '../components/SalesFilter';
import { exportReportExcel, summarizeReport } from '../services/reportSummary';

const EMPTY_PRODUCTS: Product[] = [];
const EMPTY_TRANSACTIONS: TransactionRecord[] = [];
const PRODUCT_BAR_COLORS = [
  '#059669', // emerald-600
  '#2563eb', // blue-600
  '#7c3aed', // violet-600
  '#db2777', // pink-600
  '#d97706', // amber-600
  '#0891b2', // cyan-600
  '#e11d48', // rose-600
  '#4f46e5', // indigo-600
] as const;

function getProductColor(index: number): string {
  return PRODUCT_BAR_COLORS[index % PRODUCT_BAR_COLORS.length];
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

function formatCompactIdr(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (value >= 1_000) {
    const k = value / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(0)}k`;
  }
  return String(Math.round(value));
}

/**
 * Laporan penjualan untuk akun non-superuser (sales/bazaar). Superuser melihat
 * laporan yang sama langsung di Dashboard.
 */
export function ReportsPage() {
  const [exporting, setExporting] = useState(false);
  /** null = tertutup; 'all' = laporan penjualan; 'freeGoods' = berita acara. */
  const [pdfContent, setPdfContent] = useState<'all' | 'freeGoods' | null>(null);
  const [showFreeGoods, setShowFreeGoods] = useState(false);
  const [selectedSalesId, setSelectedSalesId] = useState<string>(ALL_SALES);
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const session = useAuthStore((state) => state.session);
  const canSeeAllSales = isSuperuser(session);

  const scopedTransactions =
    useLiveQuery(async () => {
      const all = await db.transactions.toArray();
      return filterBySalesScope(
        all.filter((t) => !t.isDeleted),
        session
      );
    }, [session]) ?? EMPTY_TRANSACTIONS;
  const salesNameOf = useSalesNameOf();
  const bazaarOwnerIds = useBazaarOwnerIds();
  const salesOptions = useSalesOptions(
    canSeeAllSales ? scopedTransactions : EMPTY_TRANSACTIONS
  );

  const transactions = useMemo(() => {
    const result =
      canSeeAllSales && selectedSalesId !== ALL_SALES
        ? scopedTransactions.filter((t) => salesIdOf(t) === selectedSalesId)
        : scopedTransactions;
    return canSeeAllSales
      ? filterByChannel(result, channelFilter, bazaarOwnerIds)
      : result;
  }, [canSeeAllSales, scopedTransactions, selectedSalesId, channelFilter, bazaarOwnerIds]);

  const pdfSalesLabel = !canSeeAllSales
    ? session?.displayName ?? 'Admin'
    : selectedSalesId === ALL_SALES
      ? 'Semua sales'
      : salesOptions.find((o) => o.id === selectedSalesId)?.name ?? selectedSalesId;
  const pdfChannelLabel = canSeeAllSales
    ? { all: 'Harian + Bazaar', sales: 'Penjualan harian', bazaar: 'Bazar' }[
        channelFilter
      ]
    : undefined;

  const products = useLiveQuery(() => db.products.toArray(), []) ?? EMPTY_PRODUCTS;

  const summary = useMemo(
    () => summarizeReport(transactions, products, salesNameOf),
    [products, transactions, salesNameOf]
  );

  const maxProductRevenue = useMemo(() => {
    if (summary.productRows.length === 0) return 0;
    return Math.max(...summary.productRows.map((p) => p.revenue));
  }, [summary.productRows]);

  const handleExportExcel = async () => {
    if (transactions.length === 0 || exporting) return;
    setExporting(true);
    try {
      await exportReportExcel({
        transactions,
        summary,
        salesNameOf,
        includeSalesSheet: canSeeAllSales,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Terjadi kesalahan saat ekspor.';
      window.alert(`Gagal mengekspor laporan penjualan: ${message}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-emerald-600" />
          <h1 className="text-lg font-bold text-slate-900">
            Laporan Penjualan
          </h1>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {canSeeAllSales && (
            <ChannelFilterSelect value={channelFilter} onChange={setChannelFilter} />
          )}
          {canSeeAllSales && (
            <SalesFilterSelect
              value={selectedSalesId}
              onChange={setSelectedSalesId}
              options={salesOptions}
            />
          )}
          <button
            type="button"
            disabled={transactions.length === 0 || exporting}
            onClick={handleExportExcel}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
            <span>{exporting ? 'Mengekspor...' : 'Ekspor Excel'}</span>
          </button>
          <button
            type="button"
            onClick={() => setPdfContent('all')}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-600 bg-white px-4 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
          >
            <FileText className="h-4 w-4" />
            <span>Ekspor PDF</span>
          </button>
          <button
            type="button"
            onClick={() => setPdfContent('freeGoods')}
            title="Berita acara: barang gratis (bonus / tester / gift) yang keluar"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-4 py-2 text-xs font-semibold text-violet-700 transition hover:bg-violet-100"
          >
            <Gift className="h-4 w-4" />
            <span>Berita Acara</span>
          </button>
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Penjualan Kotor</p>
          <p className="mt-1 text-base font-bold text-slate-900">
            {formatCurrency(summary.grossSales)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Diskon</p>
          <p className="mt-1 text-base font-bold text-amber-600">
            -{formatCurrency(summary.totalDiscount)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Refunds</p>
          <p className="mt-1 text-base font-bold text-rose-600">
            -{formatCurrency(summary.totalRefund)}
          </p>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
          <p className="text-xs font-medium text-emerald-800">Penjualan Bersih</p>
          <p className="mt-1 text-base font-bold text-emerald-900">
            {formatCurrency(summary.netSales)}
          </p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
          <p className="text-xs font-medium text-amber-800">
            Unpaid ({summary.unpaidCount})
          </p>
          <p className="mt-1 text-base font-bold text-amber-700">
            {formatCurrency(summary.totalUnpaid)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowFreeGoods(true)}
          className="rounded-xl border border-violet-200 bg-violet-50/60 p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md"
        >
          <p className="text-xs font-medium text-violet-800">Barang Gratis</p>
          <p className="mt-1 text-base font-bold text-violet-900">
            {summary.totalBonusQty}
          </p>
          <p className="mt-0.5 text-[10px] text-violet-700">Tap untuk detail</p>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Penjualan per Sales (hanya superuser) */}
        {canSeeAllSales && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-slate-900">
                Penjualan per Sales
              </h2>
            </div>
            {summary.salesRows.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">
                Belum ada data.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="px-3 py-2">Sales</th>
                      <th className="px-3 py-2 text-right">Transaksi</th>
                      <th className="px-3 py-2 text-right">Penjualan Bersih</th>
                      <th className="px-3 py-2 text-right">Refund</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.salesRows.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2.5 font-semibold text-slate-800">
                          {row.name}
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-700">
                          {row.trxCount}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-emerald-700">
                          {formatCurrency(row.netSales)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-rose-600">
                          {row.refunds > 0
                            ? `-${formatCurrency(row.refunds)}`
                            : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* By Payment Method */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-sm font-bold text-slate-900">
            Per Metode Pembayaran
          </h2>
          <div className="mt-3 space-y-2 text-xs">
            {summary.paymentRows.length === 0 ? (
              <p className="py-4 text-center text-slate-400">Belum ada data.</p>
            ) : (
              summary.paymentRows.map(([method, amount]) => (
                <div
                  key={method}
                  className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5"
                >
                  <span className="font-semibold uppercase text-slate-700">
                    {method}
                  </span>
                  <span className="font-bold text-emerald-700">
                    {formatCurrency(amount)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Sales by Product (Vertical Bar Chart + Breakdown) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              Penjualan per Produk
            </h2>
            <span className="text-[11px] font-medium text-slate-400">
              Pendapatan (Rp)
            </span>
          </div>

          {summary.productRows.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              Belum ada data.
            </p>
          ) : (
            <>
              <div className="mt-4 overflow-x-auto pb-2">
                <div
                  className="flex h-48 items-end gap-3 border-b border-slate-200 px-2 pt-6"
                  style={{
                    minWidth: `${Math.max(summary.productRows.length * 64, 240)}px`,
                  }}
                >
                  {summary.productRows.map((row, idx) => {
                    const barColor = getProductColor(idx);
                    const ratio =
                      maxProductRevenue > 0
                        ? row.revenue / maxProductRevenue
                        : 0;
                    const barHeightPx =
                      row.revenue > 0 ? Math.max(12, Math.round(ratio * 124)) : 4;

                    return (
                      <div
                        key={row.id}
                        className="group flex min-w-[52px] flex-1 flex-col items-center justify-end"
                      >
                        <span className="mb-1 text-[10px] font-semibold text-slate-600">
                          {formatCompactIdr(row.revenue)}
                        </span>

                        <div
                          title={`${row.name}: ${formatCurrency(row.revenue)} (${row.qty} terjual)`}
                          style={{
                            height: `${barHeightPx}px`,
                            backgroundColor: barColor,
                          }}
                          className="w-8 rounded-t-lg transition-opacity group-hover:opacity-85"
                        />

                        <span
                          title={row.name}
                          className="mt-2 w-full truncate text-center text-[10px] font-medium text-slate-600"
                        >
                          {row.name}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-3 space-y-2 text-xs">
                {summary.productRows.map((row, idx) => {
                  const barColor = getProductColor(idx);
                  return (
                    <div
                      key={row.id}
                      className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          style={{ backgroundColor: barColor }}
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                        />
                        <div>
                          <p className="font-semibold text-slate-800">
                            {row.name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Terjual: {row.qty} item
                          </p>
                        </div>
                      </div>
                      <span className="font-bold text-slate-900">
                        {formatCurrency(row.revenue)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Bonus Products */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-sm font-bold text-slate-900">
            Barang Gratis (Tester / Gift / Bonus)
          </h2>
          <div className="mt-3 space-y-2 text-xs">
            {summary.bonusRows.length === 0 ? (
              <p className="py-4 text-center text-slate-400">
                Belum ada barang gratis.
              </p>
            ) : (
              summary.bonusRows.map((row) => (
                <div
                  key={row.id}
                  className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5"
                >
                  <div>
                    <p className="font-semibold text-slate-700">{row.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {FREE_ITEM_TYPES.filter((t) => row.byType[t] > 0)
                        .map((t) => `${FREE_ITEM_LABELS[t]}: ${row.byType[t]}`)
                        .join(' · ')}
                    </p>
                  </div>
                  <span className="font-bold text-violet-700">
                    {row.qty} item
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {showFreeGoods && (
        <FreeGoodsDetailModal
          transactions={transactions}
          products={products}
          salesNameOf={salesNameOf}
          periodLabel={`Semua waktu · ${pdfSalesLabel}`}
          onClose={() => setShowFreeGoods(false)}
        />
      )}

      {pdfContent && (
        <ReportPdfModal
          initialContent={pdfContent}
          transactions={transactions}
          products={products}
          salesNameOf={salesNameOf}
          salesLabel={pdfSalesLabel}
          channelLabel={pdfChannelLabel}
          preparedBy={session?.displayName ?? 'Admin'}
          onClose={() => setPdfContent(null)}
        />
      )}
    </div>
  );
}