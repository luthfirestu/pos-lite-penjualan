import type {
  FreeItemType,
  Product,
  TransactionRecord,
} from '../db/schema';
import { inRange, type DateRange } from './dashboardAnalytics';
import { freeTypeOf, stripFreeSuffix } from './freeItem';
import { lineGrossOf } from './lineAmount';
import { getAmountDue, getPaymentState, type PaymentState } from './payment';

/**
 * Data laporan PDF (penjualan + berita acara barang gratis). Murni tanpa
 * akses database supaya mudah dites; halaman mengirim transaksi dari Dexie
 * yang sudah dibatasi hak akses & filter sales/channel.
 */

export interface SalesReportFilter {
  /** null = semua waktu. `to` eksklusif. */
  range: DateRange | null;
  /** Kosong = semua produk. */
  productIds: string[];
  /** Jenis barang gratis yang masuk berita acara. */
  freeTypes: FreeItemType[];
}

export interface ReportProductRow {
  productId: string;
  name: string;
  qty: number;
  /** Total berat baris harga per kg. */
  weightKg: number;
  /** Pendapatan baris setelah diskon item (belum termasuk diskon order). */
  revenue: number;
  trxCount: number;
}

export interface ReportTransactionRow {
  id: string;
  receiptNo: string;
  createdAt: string;
  salesName: string;
  customerName: string;
  /** Ringkasan item berbayar yang lolos filter produk, mis. "Kopi x2, Teh x1". */
  itemsText: string;
  /** Total transaksi; bila produk difilter = pendapatan baris produk tsb. */
  amount: number;
  amountDue: number;
  paymentState: PaymentState;
}

export interface ReportFreeDetailRow {
  key: string;
  createdAt: string;
  receiptNo: string;
  salesName: string;
  customerName: string;
  productId: string;
  productName: string;
  type: FreeItemType;
  qty: number;
  weightKg: number;
  note: string;
}

export interface ReportFreeSummaryRow {
  productId: string;
  name: string;
  qtyByType: Record<FreeItemType, number>;
  totalQty: number;
}

export interface SalesReportData {
  /** true bila semua produk: ringkasan memakai angka level transaksi. */
  allProducts: boolean;
  summary: {
    trxCount: number;
    qtySold: number;
    productRevenue: number;
    grossSales: number;
    discounts: number;
    refunds: number;
    refundCount: number;
    netSales: number;
    unpaid: number;
    unpaidCount: number;
  };
  productRows: ReportProductRow[];
  transactionRows: ReportTransactionRow[];
  freeSummaryRows: ReportFreeSummaryRow[];
  freeDetailRows: ReportFreeDetailRow[];
  freeTotals: Record<FreeItemType, number> & { all: number };
}

function emptyByType(): Record<FreeItemType, number> {
  return { tester: 0, gift: 0, bonus: 0 };
}

export function buildSalesReportData(
  transactions: TransactionRecord[],
  products: Product[],
  filter: SalesReportFilter,
  salesNameOf: (trx: TransactionRecord) => string
): SalesReportData {
  const productNameById = new Map(products.map((p) => [p.id, p.name]));
  const productFilter = new Set(filter.productIds);
  const allProducts = productFilter.size === 0;
  const matchesProduct = (productId: string) =>
    allProducts || productFilter.has(productId);
  const freeTypes = new Set(filter.freeTypes);

  const summary: SalesReportData['summary'] = {
    trxCount: 0,
    qtySold: 0,
    productRevenue: 0,
    grossSales: 0,
    discounts: 0,
    refunds: 0,
    refundCount: 0,
    netSales: 0,
    unpaid: 0,
    unpaidCount: 0,
  };
  const byProduct = new Map<string, ReportProductRow>();
  const transactionRows: ReportTransactionRow[] = [];
  const freeDetailRows: ReportFreeDetailRow[] = [];
  const freeByProduct = new Map<string, ReportFreeSummaryRow>();
  const freeTotals = { ...emptyByType(), all: 0 };

  const sorted = transactions
    .filter((t) => !t.isDeleted)
    .filter((t) => !filter.range || inRange(t.createdAt, filter.range))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const trx of sorted) {
    if (trx.status === 'refunded') {
      if (allProducts) {
        summary.refunds += trx.total;
        summary.refundCount += 1;
      }
      continue;
    }

    const salesName = salesNameOf(trx);
    const customerName = trx.customerName?.trim() ?? '';
    const itemsText: string[] = [];
    let matchedRevenue = 0;
    const productsInTrx = new Set<string>();

    for (const item of trx.items) {
      if (!matchesProduct(item.productId)) continue;
      const freeType = freeTypeOf(item);
      const name =
        productNameById.get(item.productId) ?? stripFreeSuffix(item.productName);
      const weightKg = item.priceUnit === 'kg' ? item.weightKg ?? 0 : 0;

      if (freeType) {
        if (!freeTypes.has(freeType)) continue;
        freeDetailRows.push({
          key: `${trx.id}:${item.lineId}`,
          createdAt: trx.createdAt,
          receiptNo: trx.receiptNo,
          salesName,
          customerName,
          productId: item.productId,
          productName: name,
          type: freeType,
          qty: item.qty,
          weightKg,
          note: item.note ?? '',
        });
        const row = freeByProduct.get(item.productId) ?? {
          productId: item.productId,
          name,
          qtyByType: emptyByType(),
          totalQty: 0,
        };
        row.qtyByType[freeType] += item.qty;
        row.totalQty += item.qty;
        freeByProduct.set(item.productId, row);
        freeTotals[freeType] += item.qty;
        freeTotals.all += item.qty;
        continue;
      }

      const revenue = Math.max(0, lineGrossOf(item) - item.discountAmount);
      const row = byProduct.get(item.productId) ?? {
        productId: item.productId,
        name,
        qty: 0,
        weightKg: 0,
        revenue: 0,
        trxCount: 0,
      };
      row.qty += item.qty;
      row.weightKg += weightKg;
      row.revenue += revenue;
      if (!productsInTrx.has(item.productId)) {
        row.trxCount += 1;
        productsInTrx.add(item.productId);
      }
      byProduct.set(item.productId, row);

      matchedRevenue += revenue;
      summary.qtySold += item.qty;
      summary.productRevenue += revenue;
      const variant = item.variantName ? ` (${item.variantName})` : '';
      itemsText.push(`${name}${variant} x${item.qty}`);
    }

    // Transaksi yang hanya berisi barang gratis tidak dihitung sebagai penjualan.
    if (itemsText.length === 0) continue;

    const amountDue = getAmountDue(trx);
    summary.trxCount += 1;
    if (allProducts) {
      summary.grossSales += trx.subtotal;
      summary.discounts += trx.discountTotal;
      summary.netSales += trx.total;
      if (amountDue > 0) {
        summary.unpaid += amountDue;
        summary.unpaidCount += 1;
      }
    }

    transactionRows.push({
      id: trx.id,
      receiptNo: trx.receiptNo,
      createdAt: trx.createdAt,
      salesName,
      customerName,
      itemsText: itemsText.join(', '),
      amount: allProducts ? trx.total : matchedRevenue,
      amountDue,
      paymentState: getPaymentState(trx),
    });
  }

  return {
    allProducts,
    summary,
    productRows: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue),
    transactionRows,
    freeSummaryRows: [...freeByProduct.values()].sort(
      (a, b) => b.totalQty - a.totalQty
    ),
    freeDetailRows,
    freeTotals,
  };
}
