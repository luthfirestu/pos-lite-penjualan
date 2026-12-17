import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Receipt,
  RotateCcw,
  X,
  Search,
  Download,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Wallet,
  Filter,
  XCircle,
} from 'lucide-react';
import {
  db,
  type Product,
  type TransactionRecord,
} from '../db/schema';
import { lineGrossOf } from '../services/lineAmount';
import { useAuthStore } from '../stores/authStore';
import { filterBySalesScope, isSuperuser } from '../auth/session';
import {
  ALL_SALES,
  SalesFilterSelect,
  ChannelFilterSelect,
  filterByChannel,
  transactionChannelOf,
  useBazaarOwnerIds,
  type ChannelFilter,
  salesIdOf,
  useSalesNameOf,
  useSalesOptions,
} from '../components/SalesFilter';
import { InvoiceActions, InvoiceView } from '../components/InvoiceView';
import { RegisterPaymentForm } from '../components/RegisterPaymentForm';
import {
  getAmountDue,
  getAmountPaid,
  getPaymentState,
  paymentStateBadgeClass,
  paymentStateLabel,
} from '../services/payment';

type PaymentFilter = 'all' | 'due' | 'paid' | 'refunded';

const PAGE_SIZE = 10;

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

function formatPurchasedItemsSummary(trx: TransactionRecord): string {
  return trx.items
    .map((item) => {
      const variantPart = item.variantName ? ` (${item.variantName})` : '';
      return `${item.productName}${variantPart} x${item.qty}`;
    })
    .join(', ');
}

function getMonthYearKey(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '0000-00';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function formatMonthYearLabel(monthYearKey: string): string {
  const [yearStr, monthStr] = monthYearKey.split('-');
  const year = Number(yearStr);
  const monthIndex = Number(monthStr) - 1;
  if (!year || monthIndex < 0 || monthIndex > 11) return monthYearKey;
  return new Date(year, monthIndex, 1).toLocaleDateString('id-ID', {
    month: 'long',
    year: 'numeric',
  });
}

export function ReceiptsPage() {
  const [searchReceipt, setSearchReceipt] = useState('');
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [pageByMonth, setPageByMonth] = useState<Record<string, number>>({});
  const [selectedTrx, setSelectedTrx] = useState<TransactionRecord | null>(
    null
  );
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [selectedSalesId, setSelectedSalesId] = useState<string>(ALL_SALES);
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [registeringId, setRegisteringId] = useState<string | null>(null);
  const session = useAuthStore((state) => state.session);
  const canSeeAllSales = isSuperuser(session);

  const scopedTransactions =
    useLiveQuery(async () => {
      const all = await db.transactions.orderBy('createdAt').reverse().toArray();
      return filterBySalesScope(
        all.filter((t) => !t.isDeleted),
        session
      );
    }, [session]) ?? [];
  const salesNameOf = useSalesNameOf();
  const salesOptions = useSalesOptions(canSeeAllSales ? scopedTransactions : []);
  const bazaarOwnerIds = useBazaarOwnerIds();

  const transactions = useMemo(() => {
    const bySales =
      canSeeAllSales && selectedSalesId !== ALL_SALES
        ? scopedTransactions.filter((t) => salesIdOf(t) === selectedSalesId)
        : scopedTransactions;
    return canSeeAllSales
      ? filterByChannel(bySales, channelFilter, bazaarOwnerIds)
      : bySales;
  }, [canSeeAllSales, scopedTransactions, selectedSalesId, channelFilter, bazaarOwnerIds]);

  const availableMonths = useMemo(() => {
    const unique = new Set<string>();
    for (const trx of transactions) {
      unique.add(getMonthYearKey(trx.createdAt));
    }
    return Array.from(unique).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const filtered = useMemo(() => {
    const q = searchReceipt.trim().toLowerCase();
    return transactions.filter((t) => {
      const matchesMonth =
        selectedMonth === 'all' || getMonthYearKey(t.createdAt) === selectedMonth;
      if (!matchesMonth) return false;
      if (paymentFilter !== 'all') {
        const state = getPaymentState(t);
        const group =
          state === 'paid'
            ? 'paid'
            : state === 'refunded' || state === 'cancelled'
              ? 'refunded'
              : 'due';
        if (group !== paymentFilter) return false;
      }
      if (!q) return true;
      return (
        t.receiptNo.toLowerCase().includes(q) ||
        (t.customerName ?? '').toLowerCase().includes(q) ||
        t.items.some((i) => i.productName.toLowerCase().includes(q))
      );
    });
  }, [transactions, searchReceipt, selectedMonth, paymentFilter]);

  const groupedByMonth = useMemo(() => {
    const groupsMap = new Map<string, TransactionRecord[]>();
    for (const trx of filtered) {
      const key = getMonthYearKey(trx.createdAt);
      const list = groupsMap.get(key) ?? [];
      list.push(trx);
      groupsMap.set(key, list);
    }

    return Array.from(groupsMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([monthKey, items]) => ({
        monthKey,
        label: formatMonthYearLabel(monthKey),
        items,
      }));
  }, [filtered]);

  useEffect(() => {
    setPageByMonth({});
  }, [searchReceipt, selectedMonth, selectedSalesId, paymentFilter]);

  const getPageForMonth = (monthKey: string, totalItems: number): number => {
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    const current = pageByMonth[monthKey] ?? 1;
    return Math.min(Math.max(1, current), totalPages);
  };

  const setPageForMonth = (monthKey: string, nextPage: number) => {
    setPageByMonth((prev) => ({
      ...prev,
      [monthKey]: nextPage,
    }));
  };

  const handleExportExcel = async () => {
    if (filtered.length === 0 || exporting) return;
    setExporting(true);

    try {
      const { buildExcelWorkbook, downloadExcelWorkbook } = await import(
        '../services/excelExport'
      );
      const receiptsRows = filtered.map((trx) => {
        const totalQty = trx.items.reduce((sum, item) => sum + item.qty, 0);
        return {
          'No. Struk': trx.receiptNo,
          'Tanggal & Waktu': new Date(trx.createdAt).toLocaleString('id-ID'),
          Sales: salesNameOf(trx),
          'Pelanggan': trx.customerName ?? '',
          'Item Dibeli': formatPurchasedItemsSummary(trx),
          'Total Qty': totalQty,
          'Pembayaran': trx.payments.map((p) => p.method.toUpperCase()).join(', '),
          Subtotal: trx.subtotal,
          'Diskon': trx.discountTotal,
          'Pajak': trx.taxAmount,
          Total: trx.total,
          'Jumlah Dibayar': getAmountPaid(trx),
          'Sisa Tagihan': getAmountDue(trx),
          Status: paymentStateLabel(getPaymentState(trx)),
          'Catatan': trx.note ?? '',
        };
      });

      const lineItemsRows = filtered.flatMap((trx) =>
        trx.items.map((item) => {
          const lineTotal = Math.max(
            0,
            lineGrossOf(item) - item.discountAmount
          );
          return {
            'No. Struk': trx.receiptNo,
            'Tanggal & Waktu': new Date(trx.createdAt).toLocaleString('id-ID'),
            Sales: salesNameOf(trx),
            'Pelanggan': trx.customerName ?? '',
            Status: paymentStateLabel(getPaymentState(trx)),
            'Nama Item': item.productName,
            'Varian': item.variantName ?? '-',
            Qty: item.qty,
            'Berat (kg)': item.priceUnit === 'kg' ? item.weightKg ?? 0 : '',
            'Satuan Harga': item.priceUnit === 'kg' ? 'per kg' : 'per pcs',
            'Harga Satuan': item.unitPrice,
            'Diskon': item.discountAmount,
            'Total Baris': lineTotal,
          };
        })
      );

      const dateStamp = new Date().toISOString().slice(0, 10);
      const workbook = buildExcelWorkbook([
        {
          name: 'Struk',
          columns: [
            { header: 'No. Struk', width: 22 },
            { header: 'Tanggal & Waktu', width: 22 },
            { header: 'Sales', width: 18 },
            { header: 'Pelanggan', width: 22 },
            { header: 'Item Dibeli', width: 45 },
            { header: 'Total Qty', width: 12 },
            { header: 'Pembayaran', width: 14 },
            { header: 'Subtotal', width: 14 },
            { header: 'Diskon', width: 14 },
            { header: 'Pajak', width: 12 },
            { header: 'Total', width: 16 },
            { header: 'Jumlah Dibayar', width: 16 },
            { header: 'Sisa Tagihan', width: 16 },
            { header: 'Status', width: 16 },
            { header: 'Catatan', width: 24 },
          ],
          rows: receiptsRows,
        },
        {
          name: 'Item Dibeli',
          columns: [
            { header: 'No. Struk', width: 22 },
            { header: 'Tanggal & Waktu', width: 22 },
            { header: 'Sales', width: 18 },
            { header: 'Pelanggan', width: 22 },
            { header: 'Status', width: 14 },
            { header: 'Nama Item', width: 28 },
            { header: 'Varian', width: 18 },
            { header: 'Qty', width: 10 },
            { header: 'Harga Satuan', width: 14 },
            { header: 'Diskon', width: 14 },
            { header: 'Total Baris', width: 16 },
          ],
          rows: lineItemsRows,
        },
      ]);
      await downloadExcelWorkbook(workbook, `receipts-${dateStamp}.xlsx`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Terjadi kesalahan saat ekspor.';
      window.alert(`Gagal mengekspor struk: ${message}`);
    } finally {
      setExporting(false);
    }
  };

  const handleFullRefund = async (trx: TransactionRecord) => {
    if (trx.status === 'refunded' || refundingId) return;
    setRefundingId(trx.id);

    try {
      const now = new Date().toISOString();

      await db.transaction(
        'rw',
        [db.transactions, db.products, db.syncQueue],
        async () => {
          const refundedTrx: TransactionRecord = {
            ...trx,
            status: 'refunded',
            refundedAmount: getAmountPaid(trx),
            updatedAt: now,
            syncStatus: 'pending',
          };

          await db.transactions.put(refundedTrx);
          await db.syncQueue.add({
            entity: 'transactions',
            entityId: refundedTrx.id,
            action: 'upsert',
            payload: refundedTrx,
            status: 'pending',
            updatedAt: now,
            createdAt: now,
          });

          const qtyByProduct = new Map<string, number>();
          for (const item of trx.items) {
            qtyByProduct.set(
              item.productId,
              (qtyByProduct.get(item.productId) ?? 0) + item.qty
            );
          }

          for (const [productId, restoredQty] of qtyByProduct.entries()) {
            const product = await db.products.get(productId);
            if (!product || !product.trackStock) continue;

            const updatedProduct: Product = {
              ...product,
              stock: product.stock + restoredQty,
              updatedAt: now,
              syncStatus: 'pending',
            };

            await db.products.put(updatedProduct);
            await db.syncQueue.add({
              entity: 'products',
              entityId: updatedProduct.id,
              action: 'upsert',
              payload: updatedProduct,
              status: 'pending',
              updatedAt: now,
              createdAt: now,
            });
          }
        }
      );

      if (selectedTrx?.id === trx.id) {
        setSelectedTrx({
          ...trx,
          status: 'refunded',
          refundedAmount: getAmountPaid(trx),
        });
      }
    } finally {
      setRefundingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <Receipt className="h-5 w-5 text-emerald-600" />
          <h1 className="text-lg font-bold text-slate-900">Struk</h1>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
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
          <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
            <Filter className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as PaymentFilter)}
              aria-label="Filter status pembayaran"
              className="bg-transparent font-medium text-slate-800 focus:outline-none"
            >
              <option value="all">Semua Status</option>
              <option value="due">Belum Lunas / Sebagian</option>
              <option value="paid">Lunas</option>
              <option value="refunded">Refund / Dibatalkan</option>
            </select>
          </label>

          <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              aria-label="Filter bulan dan tahun"
              className="bg-transparent font-medium text-slate-800 focus:outline-none"
            >
              <option value="all">Semua Bulan</option>
              {availableMonths.map((monthKey) => (
                <option key={monthKey} value={monthKey}>
                  {formatMonthYearLabel(monthKey)}
                </option>
              ))}
            </select>
          </label>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchReceipt}
              onChange={(e) => setSearchReceipt(e.target.value)}
              placeholder="Cari no. struk, pelanggan, atau item..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <button
            type="button"
            disabled={filtered.length === 0 || exporting}
            onClick={handleExportExcel}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exporting ? 'Mengekspor...' : 'Ekspor Excel'}</span>
          </button>
        </div>
      </div>

      {groupedByMonth.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-xs text-slate-400 shadow-2xs">
          Belum ada struk.
        </div>
      ) : (
        <div className="space-y-5">
          {groupedByMonth.map(({ monthKey, label, items }) => {
            const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
            const currentPage = getPageForMonth(monthKey, items.length);
            const startIndex = (currentPage - 1) * PAGE_SIZE;
            const paginatedItems = items.slice(
              startIndex,
              startIndex + PAGE_SIZE
            );
            const monthTotalAmount = items
              .filter((t) => t.status !== 'refunded')
              .reduce((sum, t) => sum + t.total, 0);
            const monthDueAmount = items.reduce(
              (sum, t) => sum + getAmountDue(t),
              0
            );

            return (
              <section
                key={monthKey}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs"
              >
                {/* Month & Year Group Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
                    <h2 className="text-sm font-bold text-slate-900">
                      {label}
                    </h2>
                    <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {items.length} {items.length === 1 ? 'trx' : 'trx'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-semibold">
                    {monthDueAmount > 0 && (
                      <p className="text-amber-700">
                        Unpaid: {formatCurrency(monthDueAmount)}
                      </p>
                    )}
                    <p className="text-emerald-700">
                      Net: {formatCurrency(monthTotalAmount)}
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-500">
                        <th className="px-4 py-2.5">No. Struk</th>
                        <th className="px-4 py-2.5">Tanggal &amp; Waktu</th>
                        {canSeeAllSales && (
                          <th className="px-4 py-2.5">Sales</th>
                        )}
                        <th className="px-4 py-2.5">Pelanggan</th>
                        <th className="px-4 py-2.5">Item Dibeli</th>
                        <th className="px-4 py-2.5">Pembayaran</th>
                        <th className="px-4 py-2.5">Total</th>
                        <th className="px-4 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedItems.map((trx) => {
                        const totalQty = trx.items.reduce(
                          (s, i) => s + i.qty,
                          0
                        );
                        return (
                          <tr
                            key={trx.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedTrx(trx)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedTrx(trx);
                              }
                            }}
                            className="cursor-pointer transition hover:bg-emerald-50/40 active:bg-slate-100/70"
                          >
                            <td className="px-4 py-3 font-semibold text-slate-900">
                              {trx.receiptNo}
                              {transactionChannelOf(trx, bazaarOwnerIds) === 'bazaar' && (
                                <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                  Bazar
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {new Date(trx.createdAt).toLocaleString('id-ID')}
                            </td>
                            {canSeeAllSales && (
                              <td className="px-4 py-3 font-medium text-slate-700">
                                {salesNameOf(trx)}
                              </td>
                            )}
                            <td className="px-4 py-3 text-slate-700">
                              {trx.customerName || (
                                <span className="text-slate-400">-</span>
                              )}
                            </td>
                            <td className="max-w-xs px-4 py-3 text-slate-700">
                              <p className="line-clamp-2 font-medium text-slate-800">
                                {formatPurchasedItemsSummary(trx)}
                              </p>
                              <span className="text-[11px] text-slate-400">
                                {totalQty} item
                              </span>
                            </td>
                            <td className="px-4 py-3 uppercase text-slate-600">
                              {trx.payments.length > 0
                                ? Array.from(
                                    new Set(trx.payments.map((p) => p.method))
                                  ).join(', ')
                                : '-'}
                            </td>
                            <td className="px-4 py-3 font-bold text-emerald-700">
                              {formatCurrency(trx.total)}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${paymentStateBadgeClass(
                                  getPaymentState(trx)
                                )}`}
                              >
                                {paymentStateLabel(getPaymentState(trx))}
                              </span>
                              {getAmountDue(trx) > 0 && (
                                <p className="mt-1 text-[11px] whitespace-nowrap text-amber-700">
                                  Sisa {formatCurrency(getAmountDue(trx))}
                                </p>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar per Month */}
                {items.length > PAGE_SIZE && (
                  <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/50 px-4 py-2.5 text-xs">
                    <span className="text-[11px] text-slate-500">
                      Menampilkan {startIndex + 1}–
                      {Math.min(startIndex + PAGE_SIZE, items.length)} dari{' '}
                      {items.length}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() =>
                          setPageForMonth(monthKey, currentPage - 1)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Sebelumnya</span>
                      </button>

                      <span className="px-2 text-[11px] font-semibold text-slate-700">
                        {currentPage} / {totalPages}
                      </span>

                      <button
                        type="button"
                        disabled={currentPage >= totalPages}
                        onClick={() =>
                          setPageForMonth(monthKey, currentPage + 1)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Receipt Detail Modal (Invoice) */}
      {selectedTrx && (
        <div
          onClick={() => setSelectedTrx(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-2xl bg-slate-50 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {selectedTrx.receiptNo}
                </h3>
                <p className="text-xs text-slate-500">
                  {new Date(selectedTrx.createdAt).toLocaleString('id-ID')}
                  {' • '}
                  {salesNameOf(selectedTrx)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTrx(null)}
                aria-label="Tutup struk"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              <InvoiceView
                trx={selectedTrx}
                salesName={salesNameOf(selectedTrx)}
              />
            </div>

            <div className="space-y-2 border-t border-slate-200 px-5 py-3">
              {registeringId === selectedTrx.id ? (
                <RegisterPaymentForm
                  trx={selectedTrx}
                  confirmedBy={session?.displayName}
                  onRegistered={(updated) => {
                    setSelectedTrx(updated);
                    setRegisteringId(null);
                  }}
                  onCancel={() => setRegisteringId(null)}
                />
              ) : (
                getAmountDue(selectedTrx) > 0 && (
                  <button
                    type="button"
                    onClick={() => setRegisteringId(selectedTrx.id)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    <span>Catat Pembayaran</span>
                  </button>
                )
              )}
              <InvoiceActions
                trx={selectedTrx}
                salesName={salesNameOf(selectedTrx)}
              />
              {selectedTrx.status !== 'refunded' &&
                registeringId !== selectedTrx.id && (
                <button
                  type="button"
                  disabled={refundingId === selectedTrx.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleFullRefund(selectedTrx);
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                >
                  {getAmountPaid(selectedTrx) > 0 ? (
                    <RotateCcw className="h-3.5 w-3.5" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {refundingId === selectedTrx.id
                      ? 'Memproses...'
                      : getAmountPaid(selectedTrx) > 0
                        ? 'Refund'
                        : 'Batalkan Invoice'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}