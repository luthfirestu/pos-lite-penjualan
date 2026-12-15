import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BarChart3, Download, Users } from 'lucide-react';
import { db, type Product, type TransactionRecord } from '../db/schema';
import { lineGrossOf } from '../services/lineAmount';
import { useAuthStore } from '../stores/authStore';
import {
  getAmountDue,
  getPaymentState,
  paymentStateLabel,
} from '../services/payment';
import { filterBySalesScope, isSuperuser } from '../auth/session';
import {
  ALL_SALES,
  SalesFilterSelect,
  ChannelFilterSelect,
  filterByChannel,
  type ChannelFilter,
  salesIdOf,
  useSalesNameOf,
  useSalesOptions,
} from '../components/SalesFilter';
import { inRange, type DateRange } from '../services/dashboardAnalytics';

export interface ReportsPageProps {
  /**
   * Dipakai saat laporan ditanam di Dashboard superuser: periode & filter
   * sales dikendalikan dari luar, judul dan pilihan sales disembunyikan.
   */
  embedded?: {
    range: DateRange;
    salesId: string;
    channel?: ChannelFilter;
    periodLabel: string;
  };
}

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

export function ReportsPage({ embedded }: ReportsPageProps = {}) {
  const [exporting, setExporting] = useState(false);
  const [ownSalesId, setSelectedSalesId] = useState<string>(ALL_SALES);
  const selectedSalesId = embedded?.salesId ?? ownSalesId;
  const [ownChannel, setOwnChannel] = useState<ChannelFilter>('all');
  const channelFilter = embedded?.channel ?? ownChannel;
  const rangeFrom = embedded?.range.from.getTime();
  const rangeTo = embedded?.range.to.getTime();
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
  const salesOptions = useSalesOptions(
    canSeeAllSales ? scopedTransactions : EMPTY_TRANSACTIONS
  );

  const transactions = useMemo(() => {
    let result =
      canSeeAllSales && selectedSalesId !== ALL_SALES
        ? scopedTransactions.filter((t) => salesIdOf(t) === selectedSalesId)
        : scopedTransactions;
    if (canSeeAllSales) result = filterByChannel(result, channelFilter);
    if (rangeFrom !== undefined && rangeTo !== undefined) {
      const range = { from: new Date(rangeFrom), to: new Date(rangeTo) };
      result = result.filter((t) => inRange(t.createdAt, range));
    }
    return result;
  }, [
    canSeeAllSales,
    scopedTransactions,
    selectedSalesId,
    channelFilter,
    rangeFrom,
    rangeTo,
  ]);

  const products = useLiveQuery(() => db.products.toArray(), []) ?? EMPTY_PRODUCTS;

  const summary = useMemo(() => {
    let grossSales = 0;
    let totalDiscount = 0;
    let totalRefund = 0;
    let netSales = 0;
    let grossProfit = 0;
    let totalUnpaid = 0;
    let unpaidCount = 0;

    const productNameById = new Map(
      products.map((product) => [product.id, product.name])
    );
    const byPayment = new Map<string, number>();
    const byProduct = new Map<
      string,
      { id: string; name: string; qty: number; revenue: number }
    >();
    const bonusByProduct = new Map<
      string,
      { id: string; name: string; qty: number }
    >();
    let totalBonusQty = 0;
    const bySales = new Map<
      string,
      {
        id: string;
        name: string;
        trxCount: number;
        netSales: number;
        grossProfit: number;
        refunds: number;
      }
    >();

    for (const trx of transactions) {
      const salesId = salesIdOf(trx);
      const salesRow = bySales.get(salesId) ?? {
        id: salesId,
        name: salesNameOf(trx),
        trxCount: 0,
        netSales: 0,
        grossProfit: 0,
        refunds: 0,
      };
      bySales.set(salesId, salesRow);

      if (trx.status === 'refunded') {
        totalRefund += trx.total;
        salesRow.refunds += trx.total;
        continue;
      }

      salesRow.trxCount += 1;
      salesRow.netSales += trx.total;
      salesRow.grossProfit += Math.max(0, trx.total - trx.totalCost);

      grossSales += trx.subtotal;
      totalDiscount += trx.discountTotal;
      netSales += trx.total;
      grossProfit += Math.max(0, trx.total - trx.totalCost);

      const due = getAmountDue(trx);
      if (due > 0) {
        totalUnpaid += due;
        unpaidCount += 1;
      }

      for (const p of trx.payments) {
        byPayment.set(p.method, (byPayment.get(p.method) ?? 0) + p.amount);
      }

      for (const item of trx.items) {
        const isBonus = item.isBonus ?? item.lineId.endsWith('__bonus');
        const name =
          productNameById.get(item.productId) ??
          (isBonus
            ? item.productName.replace(/ \(Bonus\)$/, '')
            : item.productName);

        if (isBonus) {
          const existingBonus = bonusByProduct.get(item.productId);
          totalBonusQty += item.qty;
          if (existingBonus) {
            existingBonus.qty += item.qty;
          } else {
            bonusByProduct.set(item.productId, {
              id: item.productId,
              name,
              qty: item.qty,
            });
          }
          continue;
        }

        const lineRevenue = Math.max(
          0,
          lineGrossOf(item) - item.discountAmount
        );
        const existing = byProduct.get(item.productId);
        if (existing) {
          existing.qty += item.qty;
          existing.revenue += lineRevenue;
        } else {
          byProduct.set(item.productId, {
            id: item.productId,
            name,
            qty: item.qty,
            revenue: lineRevenue,
          });
        }
      }
    }

    return {
      grossSales,
      totalDiscount,
      totalRefund,
      netSales,
      grossProfit,
      totalUnpaid,
      unpaidCount,
      totalBonusQty,
      paymentRows: Array.from(byPayment.entries()),
      productRows: Array.from(byProduct.values()).sort(
        (a, b) => b.revenue - a.revenue
      ),
      bonusRows: Array.from(bonusByProduct.values()).sort(
        (a, b) => b.qty - a.qty
      ),
      salesRows: Array.from(bySales.values()).sort(
        (a, b) => b.netSales - a.netSales
      ),
    };
  }, [products, transactions, salesNameOf]);

  const maxProductRevenue = useMemo(() => {
    if (summary.productRows.length === 0) return 0;
    return Math.max(...summary.productRows.map((p) => p.revenue));
  }, [summary.productRows]);

  const handleExportExcel = async () => {
    if (transactions.length === 0 || exporting) return;
    setExporting(true);

    try {
      const { buildExcelWorkbook, downloadExcelWorkbook } = await import(
        '../services/excelExport'
      );
      const summaryRows = [
        { Metric: 'Gross Sales', Amount: summary.grossSales },
        { Metric: 'Discounts', Amount: -summary.totalDiscount },
        { Metric: 'Refunds', Amount: -summary.totalRefund },
        { Metric: 'Net Sales', Amount: summary.netSales },
        { Metric: 'Unpaid (Amount Due)', Amount: summary.totalUnpaid },
        { Metric: 'Gross Profit (Est.)', Amount: summary.grossProfit },
        { Metric: 'Bonus Items', Amount: summary.totalBonusQty },
      ];

      const transactionRows = transactions.map((t) => ({
        'Receipt No.': t.receiptNo,
        'Date & Time': new Date(t.createdAt).toLocaleString('en-GB'),
        Sales: salesNameOf(t),
        Status: paymentStateLabel(getPaymentState(t)),
        Subtotal: t.subtotal,
        Discount: t.discountTotal,
        Tax: t.taxAmount,
        Total: t.total,
        'Payment Method': t.payments.map((p) => p.method.toUpperCase()).join(' + '),
        'Amount Due': getAmountDue(t),
      }));

      const productSalesRows = summary.productRows.map((row) => ({
        Product: row.name,
        'Qty Sold': row.qty,
        Revenue: row.revenue,
      }));
      const bonusProductRows = summary.bonusRows.map((row) => ({
        Product: row.name,
        'Qty Given as Bonus': row.qty,
      }));

      const salesSheetRows = summary.salesRows.map((row) => ({
        Sales: row.name,
        Transactions: row.trxCount,
        'Net Sales': row.netSales,
        'Gross Profit (Est.)': row.grossProfit,
        Refunds: row.refunds,
      }));

      const toStamp = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const dateStamp = embedded
        ? `${toStamp(embedded.range.from)}_${toStamp(new Date(embedded.range.to.getTime() - 1))}`
        : new Date().toISOString().slice(0, 10);
      const workbook = buildExcelWorkbook([
        {
          name: 'Summary',
          columns: [
            { header: 'Metric', width: 24 },
            { header: 'Amount', width: 18 },
          ],
          rows: summaryRows,
        },
        {
          name: 'Transactions',
          columns: [
            { header: 'Receipt No.', width: 22 },
            { header: 'Date & Time', width: 22 },
            { header: 'Sales', width: 18 },
            { header: 'Status', width: 14 },
            { header: 'Subtotal', width: 14 },
            { header: 'Discount', width: 14 },
            { header: 'Tax', width: 12 },
            { header: 'Total', width: 16 },
            { header: 'Payment Method', width: 18 },
            { header: 'Amount Due', width: 16 },
          ],
          rows: transactionRows,
        },
        {
          name: 'Sales by Product',
          columns: [
            { header: 'Product', width: 30 },
            { header: 'Qty Sold', width: 12 },
            { header: 'Revenue', width: 18 },
          ],
          rows: productSalesRows,
        },
        {
          name: 'Bonus Products',
          columns: [
            { header: 'Product', width: 30 },
            { header: 'Qty Given as Bonus', width: 22 },
          ],
          rows: bonusProductRows,
        },
        ...(canSeeAllSales
          ? [
              {
                name: 'Sales by Salesperson',
                columns: [
                  { header: 'Sales', width: 24 },
                  { header: 'Transactions', width: 14 },
                  { header: 'Net Sales', width: 18 },
                  { header: 'Gross Profit (Est.)', width: 20 },
                  { header: 'Refunds', width: 16 },
                ],
                rows: salesSheetRows,
              },
            ]
          : []),
      ]);
      await downloadExcelWorkbook(workbook, `sales-report-${dateStamp}.xlsx`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unexpected export error.';
      window.alert(`Failed to export sales report: ${message}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className={embedded ? 'space-y-5' : 'mx-auto max-w-6xl space-y-5'}>
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        {embedded ? (
          <p className="text-xs text-slate-500">
            Sales &amp; gross profit report · {embedded.periodLabel} ·{' '}
            {transactions.length} transactions
          </p>
        ) : (
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-emerald-600" />
            <h1 className="text-lg font-bold text-slate-900">
              Sales &amp; Gross Profit Report
            </h1>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {canSeeAllSales && !embedded && (
            <ChannelFilterSelect value={ownChannel} onChange={setOwnChannel} />
          )}
          {canSeeAllSales && !embedded && (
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
            <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
          </button>
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Gross Sales</p>
          <p className="mt-1 text-base font-bold text-slate-900">
            {formatCurrency(summary.grossSales)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Discounts</p>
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
          <p className="text-xs font-medium text-emerald-800">Net Sales</p>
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

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Gross Profit (Est.)</p>
          <p className="mt-1 text-base font-bold text-sky-700">
            {formatCurrency(summary.grossProfit)}
          </p>
        </div>

        <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-4">
          <p className="text-xs font-medium text-violet-800">Bonus Items</p>
          <p className="mt-1 text-base font-bold text-violet-900">
            {summary.totalBonusQty}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Penjualan per Sales (hanya superuser) */}
        {canSeeAllSales && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-slate-900">
                Sales by Salesperson
              </h2>
            </div>
            {summary.salesRows.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">
                No data yet.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="px-3 py-2">Sales</th>
                      <th className="px-3 py-2 text-right">Transactions</th>
                      <th className="px-3 py-2 text-right">Net Sales</th>
                      <th className="px-3 py-2 text-right">Gross Profit</th>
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
                        <td className="px-3 py-2.5 text-right text-sky-700">
                          {formatCurrency(row.grossProfit)}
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
            By Payment Method
          </h2>
          <div className="mt-3 space-y-2 text-xs">
            {summary.paymentRows.length === 0 ? (
              <p className="py-4 text-center text-slate-400">No data yet.</p>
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
              Sales by Product
            </h2>
            <span className="text-[11px] font-medium text-slate-400">
              Revenue (IDR)
            </span>
          </div>

          {summary.productRows.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              No data yet.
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
                          title={`${row.name}: ${formatCurrency(row.revenue)} (${row.qty} sold)`}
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
                            Sold: {row.qty} {row.qty === 1 ? 'item' : 'items'}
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
            Products Given as Bonus
          </h2>
          <div className="mt-3 space-y-2 text-xs">
            {summary.bonusRows.length === 0 ? (
              <p className="py-4 text-center text-slate-400">
                No bonus items yet.
              </p>
            ) : (
              summary.bonusRows.map((row) => (
                <div
                  key={row.id}
                  className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5"
                >
                  <span className="font-semibold text-slate-700">
                    {row.name}
                  </span>
                  <span className="font-bold text-violet-700">
                    {row.qty} {row.qty === 1 ? 'item' : 'items'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}