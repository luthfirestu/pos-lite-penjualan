import type { FreeItemType, Product, TransactionRecord } from '../db/schema';
import { freeTypeOf, stripFreeSuffix } from './freeItem';
import { lineGrossOf } from './lineAmount';
import { getAmountDue, getPaymentState, paymentStateLabel } from './payment';
import { salesIdOf } from '../components/SalesFilter';

export interface ReportProductRow {
  id: string;
  name: string;
  qty: number;
  revenue: number;
}

export interface ReportFreeRow {
  id: string;
  name: string;
  qty: number;
  byType: Record<FreeItemType, number>;
}

export interface ReportSalesRow {
  id: string;
  name: string;
  trxCount: number;
  netSales: number;
  refunds: number;
}

export interface ReportSummary {
  grossSales: number;
  totalDiscount: number;
  totalRefund: number;
  netSales: number;
  totalUnpaid: number;
  unpaidCount: number;
  totalBonusQty: number;
  paymentRows: [string, number][];
  productRows: ReportProductRow[];
  bonusRows: ReportFreeRow[];
  salesRows: ReportSalesRow[];
}

/**
 * Ringkasan laporan penjualan untuk transaksi yang sudah
 * difilter (periode, sales, channel). Transaksi refunded hanya dihitung
 * sebagai refund, tidak masuk penjualan.
 */
export function summarizeReport(
  transactions: TransactionRecord[],
  products: Product[],
  salesNameOf: (trx: TransactionRecord) => string
): ReportSummary {
  let grossSales = 0;
  let totalDiscount = 0;
  let totalRefund = 0;
  let netSales = 0;
  let totalUnpaid = 0;
  let unpaidCount = 0;
  let totalBonusQty = 0;

  const productNameById = new Map(products.map((p) => [p.id, p.name]));
  const byPayment = new Map<string, number>();
  const byProduct = new Map<string, ReportProductRow>();
  const bonusByProduct = new Map<string, ReportFreeRow>();
  const bySales = new Map<string, ReportSalesRow>();

  for (const trx of transactions) {
    const salesId = salesIdOf(trx);
    const salesRow = bySales.get(salesId) ?? {
      id: salesId,
      name: salesNameOf(trx),
      trxCount: 0,
      netSales: 0,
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

    grossSales += trx.subtotal;
    totalDiscount += trx.discountTotal;
    netSales += trx.total;

    const due = getAmountDue(trx);
    if (due > 0) {
      totalUnpaid += due;
      unpaidCount += 1;
    }

    for (const p of trx.payments) {
      byPayment.set(p.method, (byPayment.get(p.method) ?? 0) + p.amount);
    }

    for (const item of trx.items) {
      const freeType = freeTypeOf(item);
      const name =
        productNameById.get(item.productId) ??
        (freeType ? stripFreeSuffix(item.productName) : item.productName);

      if (freeType) {
        const bonus = bonusByProduct.get(item.productId) ?? {
          id: item.productId,
          name,
          qty: 0,
          byType: { tester: 0, gift: 0, bonus: 0 },
        };
        totalBonusQty += item.qty;
        bonus.qty += item.qty;
        bonus.byType[freeType] += item.qty;
        bonusByProduct.set(item.productId, bonus);
        continue;
      }

      const lineRevenue = Math.max(0, lineGrossOf(item) - item.discountAmount);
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
    totalUnpaid,
    unpaidCount,
    totalBonusQty,
    paymentRows: Array.from(byPayment.entries()),
    productRows: Array.from(byProduct.values()).sort((a, b) => b.revenue - a.revenue),
    bonusRows: Array.from(bonusByProduct.values()).sort((a, b) => b.qty - a.qty),
    salesRows: Array.from(bySales.values()).sort((a, b) => b.netSales - a.netSales),
  };
}

function toStamp(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Unduh laporan Excel (Summary, Transactions, per produk, free goods, per sales). */
export async function exportReportExcel({
  transactions,
  summary,
  salesNameOf,
  includeSalesSheet,
  range,
}: {
  transactions: TransactionRecord[];
  summary: ReportSummary;
  salesNameOf: (trx: TransactionRecord) => string;
  includeSalesSheet: boolean;
  /** Periode laporan (to eksklusif); kosong = pakai tanggal hari ini di nama file. */
  range?: { from: Date; to: Date };
}): Promise<void> {
  const { buildExcelWorkbook, downloadExcelWorkbook } = await import('./excelExport');

  const summaryRows = [
    { 'Metrik': 'Penjualan Kotor', 'Jumlah': summary.grossSales },
    { 'Metrik': 'Diskon', 'Jumlah': -summary.totalDiscount },
    { 'Metrik': 'Refund', 'Jumlah': -summary.totalRefund },
    { 'Metrik': 'Penjualan Bersih', 'Jumlah': summary.netSales },
    { 'Metrik': 'Belum Dibayar (Sisa Tagihan)', 'Jumlah': summary.totalUnpaid },
    { 'Metrik': 'Barang Gratis (Tester/Gift/Bonus)', 'Jumlah': summary.totalBonusQty },
  ];

  const transactionRows = transactions.map((t) => ({
    'No. Struk': t.receiptNo,
    'Tanggal & Waktu': new Date(t.createdAt).toLocaleString('id-ID'),
    Sales: salesNameOf(t),
    Status: paymentStateLabel(getPaymentState(t)),
    Subtotal: t.subtotal,
    'Diskon': t.discountTotal,
    'Pajak': t.taxAmount,
    Total: t.total,
    'Metode Pembayaran': t.payments.map((p) => p.method.toUpperCase()).join(' + '),
    'Sisa Tagihan': getAmountDue(t),
  }));

  const dateStamp = range
    ? `${toStamp(range.from)}_${toStamp(new Date(range.to.getTime() - 1))}`
    : new Date().toISOString().slice(0, 10);

  const workbook = buildExcelWorkbook([
    {
      name: 'Ringkasan',
      columns: [
        { header: 'Metrik', width: 24 },
        { header: 'Jumlah', width: 18 },
      ],
      rows: summaryRows,
    },
    {
      name: 'Transaksi',
      columns: [
        { header: 'No. Struk', width: 22 },
        { header: 'Tanggal & Waktu', width: 22 },
        { header: 'Sales', width: 18 },
        { header: 'Status', width: 14 },
        { header: 'Subtotal', width: 14 },
        { header: 'Diskon', width: 14 },
        { header: 'Pajak', width: 12 },
        { header: 'Total', width: 16 },
        { header: 'Metode Pembayaran', width: 18 },
        { header: 'Sisa Tagihan', width: 16 },
      ],
      rows: transactionRows,
    },
    {
      name: 'Penjualan per Produk',
      columns: [
        { header: 'Produk', width: 30 },
        { header: 'Qty Terjual', width: 12 },
        { header: 'Pendapatan', width: 18 },
      ],
      rows: summary.productRows.map((row) => ({
        'Produk': row.name,
        'Qty Terjual': row.qty,
        'Pendapatan': row.revenue,
      })),
    },
    {
      name: 'Barang Gratis',
      columns: [
        { header: 'Produk', width: 30 },
        { header: 'Tester', width: 10 },
        { header: 'Gift', width: 10 },
        { header: 'Bonus', width: 10 },
        { header: 'Total Qty Gratis', width: 16 },
      ],
      rows: summary.bonusRows.map((row) => ({
        'Produk': row.name,
        Tester: row.byType.tester,
        Gift: row.byType.gift,
        Bonus: row.byType.bonus,
        'Total Qty Gratis': row.qty,
      })),
    },
    ...(includeSalesSheet
      ? [
          {
            name: 'Penjualan per Sales',
            columns: [
              { header: 'Sales', width: 24 },
              { header: 'Transaksi', width: 14 },
              { header: 'Penjualan Bersih', width: 18 },
              { header: 'Refund', width: 16 },
            ],
            rows: summary.salesRows.map((row) => ({
              Sales: row.name,
              'Transaksi': row.trxCount,
              'Penjualan Bersih': row.netSales,
              'Refund': row.refunds,
            })),
          },
        ]
      : []),
  ]);
  await downloadExcelWorkbook(workbook, `sales-report-${dateStamp}.xlsx`);
}
