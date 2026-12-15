import type {
  OpenTicket,
  PaymentMethod,
  Product,
  TransactionRecord,
  UserAccount,
} from '../db/schema';
import { getAmountDue } from './payment';

/**
 * Perhitungan untuk Dashboard superuser. Semua fungsi di sini murni (tanpa
 * akses database) supaya mudah dites; halaman cukup mengirim data dari Dexie.
 */

export type PeriodKey = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'lastMonth';

export interface DateRange {
  /** Inklusif. */
  from: Date;
  /** Eksklusif. */
  to: Date;
}

export type BucketUnit = 'hour' | 'day';

export interface PeriodInfo {
  key: PeriodKey;
  label: string;
  /** Teks pembanding, mis. "vs kemarin". */
  compareLabel: string;
  current: DateRange;
  previous: DateRange;
  bucket: BucketUnit;
}

export const PERIOD_OPTIONS: { key: PeriodKey; label: string }[] = [
  { key: 'today', label: 'Hari ini' },
  { key: 'yesterday', label: 'Kemarin' },
  { key: '7d', label: '7 hari' },
  { key: '30d', label: '30 hari' },
  { key: 'month', label: 'Bulan ini' },
  { key: 'lastMonth', label: 'Bulan lalu' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function startOfMonth(date: Date, offsetMonths = 0): Date {
  return new Date(date.getFullYear(), date.getMonth() + offsetMonths, 1);
}

export function getPeriod(key: PeriodKey, now: Date = new Date()): PeriodInfo {
  const today = startOfDay(now);
  const label = PERIOD_OPTIONS.find((p) => p.key === key)?.label ?? key;

  switch (key) {
    case 'today': {
      // Bandingkan dengan kemarin sampai jam yang sama, supaya adil.
      const elapsed = now.getTime() - today.getTime();
      const yesterday = addDays(today, -1);
      return {
        key,
        label,
        compareLabel: 'vs kemarin di jam yang sama',
        current: { from: today, to: addDays(today, 1) },
        previous: { from: yesterday, to: new Date(yesterday.getTime() + elapsed) },
        bucket: 'hour',
      };
    }
    case 'yesterday': {
      const yesterday = addDays(today, -1);
      return {
        key,
        label,
        compareLabel: 'vs hari sebelumnya',
        current: { from: yesterday, to: today },
        previous: { from: addDays(today, -2), to: yesterday },
        bucket: 'hour',
      };
    }
    case '7d':
    case '30d': {
      const days = key === '7d' ? 7 : 30;
      const from = addDays(today, -(days - 1));
      return {
        key,
        label,
        compareLabel: `vs ${days} hari sebelumnya`,
        current: { from, to: addDays(today, 1) },
        previous: { from: addDays(from, -days), to: from },
        bucket: 'day',
      };
    }
    case 'month': {
      // Month-to-date dibandingkan dengan jumlah hari yang sama bulan lalu.
      const from = startOfMonth(now);
      const prevFrom = startOfMonth(now, -1);
      const elapsedDays = Math.round((today.getTime() - from.getTime()) / DAY_MS) + 1;
      const prevTo = addDays(prevFrom, elapsedDays);
      return {
        key,
        label,
        compareLabel: 'vs periode yang sama bulan lalu',
        current: { from, to: startOfMonth(now, 1) },
        previous: { from: prevFrom, to: prevTo < from ? prevTo : from },
        bucket: 'day',
      };
    }
    case 'lastMonth': {
      const from = startOfMonth(now, -1);
      return {
        key,
        label,
        compareLabel: 'vs bulan sebelumnya',
        current: { from, to: startOfMonth(now) },
        previous: { from: startOfMonth(now, -2), to: from },
        bucket: 'day',
      };
    }
  }
}

export function inRange(iso: string, range: DateRange): boolean {
  const t = new Date(iso).getTime();
  return t >= range.from.getTime() && t < range.to.getTime();
}

export function isBonusLine(item: TransactionRecord['items'][number]): boolean {
  return item.isBonus ?? item.lineId.endsWith('__bonus');
}

export interface PeriodMetrics {
  netSales: number;
  grossSales: number;
  discountTotal: number;
  grossProfit: number;
  /** 0..1, terhadap net sales. */
  margin: number;
  trxCount: number;
  avgTicket: number;
  itemsSold: number;
  refundTotal: number;
  refundCount: number;
  /** Uang yang benar-benar diterima dari transaksi periode ini. */
  collected: number;
}

/** Sama dengan logika ReportsPage: transaksi refunded tidak dihitung ke penjualan. */
export function computeMetrics(transactions: TransactionRecord[]): PeriodMetrics {
  const m: PeriodMetrics = {
    netSales: 0,
    grossSales: 0,
    discountTotal: 0,
    grossProfit: 0,
    margin: 0,
    trxCount: 0,
    avgTicket: 0,
    itemsSold: 0,
    refundTotal: 0,
    refundCount: 0,
    collected: 0,
  };
  for (const trx of transactions) {
    if (trx.isDeleted) continue;
    if (trx.status === 'refunded') {
      m.refundTotal += trx.total;
      m.refundCount += 1;
      continue;
    }
    m.trxCount += 1;
    m.netSales += trx.total;
    m.grossSales += trx.subtotal;
    m.discountTotal += trx.discountTotal;
    m.grossProfit += Math.max(0, trx.total - trx.totalCost);
    m.collected += Math.min(
      trx.total,
      trx.payments.reduce((sum, p) => sum + Math.max(0, p.amount), 0)
    );
    for (const item of trx.items) {
      if (!isBonusLine(item)) m.itemsSold += item.qty;
    }
  }
  m.avgTicket = m.trxCount > 0 ? m.netSales / m.trxCount : 0;
  m.margin = m.netSales > 0 ? m.grossProfit / m.netSales : 0;
  return m;
}

/** Perubahan relatif. null = tidak bisa dibandingkan (periode lalu nol). */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return (current - previous) / previous;
}

export interface TrendPoint {
  key: string;
  label: string;
  /** Label panjang untuk tooltip. */
  title: string;
  value: number;
  previous: number;
  trxCount: number;
  /** Bucket yang belum terjadi (mis. sisa hari di bulan ini). */
  future: boolean;
}

const DAY_NAMES_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function bucketCount(range: DateRange, unit: BucketUnit): number {
  if (unit === 'hour') return 24;
  return Math.max(1, Math.round((startOfDay(range.to).getTime() - startOfDay(range.from).getTime()) / DAY_MS));
}

function bucketIndex(iso: string, range: DateRange, unit: BucketUnit): number {
  const d = new Date(iso);
  if (unit === 'hour') return d.getHours();
  return Math.round((startOfDay(d).getTime() - startOfDay(range.from).getTime()) / DAY_MS);
}

export function buildTrend(
  current: TransactionRecord[],
  previous: TransactionRecord[],
  period: PeriodInfo,
  now: Date = new Date()
): TrendPoint[] {
  const { bucket } = period;
  const n = bucketCount(period.current, bucket);
  const points: TrendPoint[] = Array.from({ length: n }, (_, i) => {
    if (bucket === 'hour') {
      const start = new Date(period.current.from.getTime() + i * 60 * 60 * 1000);
      const hh = String(i).padStart(2, '0');
      return {
        key: `h${i}`,
        label: hh,
        title: `${hh}:00–${hh}:59`,
        value: 0,
        previous: 0,
        trxCount: 0,
        future: start.getTime() > now.getTime(),
      };
    }
    const day = addDays(period.current.from, i);
    return {
      key: `d${i}`,
      label: String(day.getDate()),
      title: `${DAY_NAMES_SHORT[day.getDay()]}, ${day.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}`,
      value: 0,
      previous: 0,
      trxCount: 0,
      future: day.getTime() > now.getTime(),
    };
  });

  for (const trx of current) {
    if (trx.isDeleted || trx.status === 'refunded') continue;
    const i = bucketIndex(trx.createdAt, period.current, bucket);
    if (i >= 0 && i < n) {
      points[i].value += trx.total;
      points[i].trxCount += 1;
    }
  }
  for (const trx of previous) {
    if (trx.isDeleted || trx.status === 'refunded') continue;
    const i = bucketIndex(trx.createdAt, period.previous, bucket);
    if (i >= 0 && i < n) points[i].previous += trx.total;
  }
  return points;
}

export interface RankRow {
  id: string;
  name: string;
  value: number;
  qty: number;
  trxCount: number;
  profit: number;
}

export function rankProducts(
  transactions: TransactionRecord[],
  productNameById: Map<string, string>
): RankRow[] {
  const rows = new Map<string, RankRow>();
  for (const trx of transactions) {
    if (trx.isDeleted || trx.status === 'refunded') continue;
    for (const item of trx.items) {
      if (isBonusLine(item)) continue;
      const revenue = Math.max(0, item.unitPrice * item.qty - item.discountAmount);
      const row = rows.get(item.productId) ?? {
        id: item.productId,
        name: productNameById.get(item.productId) ?? item.productName,
        value: 0,
        qty: 0,
        trxCount: 0,
        profit: 0,
      };
      row.value += revenue;
      row.qty += item.qty;
      row.trxCount += 1;
      row.profit += revenue - item.unitCost * item.qty;
      rows.set(item.productId, row);
    }
  }
  return Array.from(rows.values()).sort((a, b) => b.value - a.value);
}

export function rankSales(
  transactions: TransactionRecord[],
  salesIdOf: (trx: TransactionRecord) => string,
  salesNameOf: (trx: TransactionRecord) => string
): RankRow[] {
  const rows = new Map<string, RankRow>();
  for (const trx of transactions) {
    if (trx.isDeleted || trx.status === 'refunded') continue;
    const id = salesIdOf(trx);
    const row = rows.get(id) ?? {
      id,
      name: salesNameOf(trx),
      value: 0,
      qty: 0,
      trxCount: 0,
      profit: 0,
    };
    row.value += trx.total;
    row.trxCount += 1;
    row.profit += Math.max(0, trx.total - trx.totalCost);
    for (const item of trx.items) if (!isBonusLine(item)) row.qty += item.qty;
    rows.set(id, row);
  }
  return Array.from(rows.values()).sort((a, b) => b.value - a.value);
}

export const PAYMENT_METHOD_ORDER: PaymentMethod[] = ['cash', 'qris', 'transfer', 'card'];

export function paymentMix(transactions: TransactionRecord[]): { method: PaymentMethod; amount: number }[] {
  const totals = new Map<PaymentMethod, number>();
  for (const trx of transactions) {
    if (trx.isDeleted || trx.status === 'refunded') continue;
    for (const p of trx.payments) {
      totals.set(p.method, (totals.get(p.method) ?? 0) + Math.max(0, p.amount));
    }
  }
  return PAYMENT_METHOD_ORDER.map((method) => ({ method, amount: totals.get(method) ?? 0 })).filter(
    (row) => row.amount > 0
  );
}

/** Matriks [hari 0=Minggu..6][jam 0..23] berisi net sales. */
export function salesHeatmap(transactions: TransactionRecord[]): {
  cells: { total: number; count: number }[][];
  max: number;
} {
  const cells = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ total: 0, count: 0 }))
  );
  let max = 0;
  for (const trx of transactions) {
    if (trx.isDeleted || trx.status === 'refunded') continue;
    const d = new Date(trx.createdAt);
    const cell = cells[d.getDay()][d.getHours()];
    cell.total += trx.total;
    cell.count += 1;
    if (cell.total > max) max = cell.total;
  }
  return { cells, max };
}

export interface ReceivableRow {
  trx: TransactionRecord;
  due: number;
  ageDays: number;
}

export function receivables(transactions: TransactionRecord[], now: Date = new Date()): {
  rows: ReceivableRow[];
  total: number;
  overdueTotal: number;
  overdueCount: number;
  aging: { label: string; total: number; count: number }[];
} {
  const rows: ReceivableRow[] = [];
  for (const trx of transactions) {
    if (trx.isDeleted) continue;
    const due = getAmountDue(trx);
    if (due <= 0) continue;
    const ageDays = Math.max(
      0,
      Math.floor((startOfDay(now).getTime() - startOfDay(new Date(trx.createdAt)).getTime()) / DAY_MS)
    );
    rows.push({ trx, due, ageDays });
  }
  rows.sort((a, b) => b.ageDays - a.ageDays || b.due - a.due);
  const aging = [
    { label: '0–7 hari', min: 0, max: 7 },
    { label: '8–30 hari', min: 8, max: 30 },
    { label: '> 30 hari', min: 31, max: Infinity },
  ].map(({ label, min, max }) => {
    const inBucket = rows.filter((r) => r.ageDays >= min && r.ageDays <= max);
    return {
      label,
      total: inBucket.reduce((s, r) => s + r.due, 0),
      count: inBucket.length,
    };
  });
  const overdue = rows.filter((r) => r.ageDays > 7);
  return {
    rows,
    total: rows.reduce((s, r) => s + r.due, 0),
    overdueTotal: overdue.reduce((s, r) => s + r.due, 0),
    overdueCount: overdue.length,
    aging,
  };
}

export function stockAlerts(products: Product[]): { out: Product[]; low: Product[] } {
  const active = products.filter((p) => !p.isDeleted && p.trackStock);
  const out = active.filter((p) => p.stock <= 0).sort((a, b) => a.name.localeCompare(b.name));
  const low = active
    .filter((p) => p.stock > 0 && p.stock <= p.lowStockThreshold)
    .sort((a, b) => a.stock - b.stock);
  return { out, low };
}

/** Produk dengan stok tapi tidak terjual sama sekali dalam transaksi yang diberikan. */
export function slowMovers(products: Product[], recentTransactions: TransactionRecord[]): Product[] {
  const sold = new Set<string>();
  for (const trx of recentTransactions) {
    if (trx.isDeleted || trx.status === 'refunded') continue;
    for (const item of trx.items) if (!isBonusLine(item)) sold.add(item.productId);
  }
  return products
    .filter((p) => !p.isDeleted && p.trackStock && p.stock > 0 && !sold.has(p.id))
    .sort((a, b) => b.stock * b.cost - a.stock * a.cost);
}

export function unprofitableProducts(products: Product[]): Product[] {
  return products.filter((p) => !p.isDeleted && p.price > 0 && p.cost >= p.price);
}

export type InsightTone = 'critical' | 'warning' | 'good' | 'info';
export type InsightTarget = 'transactions' | 'products' | 'users' | 'pos' | 'report';

export interface Insight {
  id: string;
  tone: InsightTone;
  title: string;
  detail: string;
  action?: { label: string; target: InsightTarget };
}

export interface InsightContext {
  period: PeriodInfo;
  current: PeriodMetrics;
  previous: PeriodMetrics;
  topProduct?: RankRow;
  topSales?: RankRow;
  salesRanking: RankRow[];
  receivable: ReturnType<typeof receivables>;
  stock: { out: Product[]; low: Product[] };
  slow: Product[];
  unprofitable: Product[];
  peak?: { day: number; hour: number; total: number };
  idleSales: UserAccount[];
  staleTickets: OpenTicket[];
  syncErrors: number;
  syncPending: number;
  formatCurrency: (value: number) => string;
}

const TONE_ORDER: Record<InsightTone, number> = { critical: 0, warning: 1, good: 2, info: 3 };
const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

function pct(value: number): string {
  return `${Math.round(Math.abs(value) * 100)}%`;
}

function listNames(items: { name: string }[], max = 3): string {
  const names = items.slice(0, max).map((i) => i.name);
  const rest = items.length - names.length;
  return rest > 0 ? `${names.join(', ')} +${rest} lainnya` : names.join(', ');
}

export function buildInsights(ctx: InsightContext): Insight[] {
  const out: Insight[] = [];
  const fmt = ctx.formatCurrency;
  const { current, previous } = ctx;

  if (ctx.syncErrors > 0) {
    out.push({
      id: 'sync-error',
      tone: 'critical',
      title: `${ctx.syncErrors} data gagal sinkron`,
      detail: 'Data ini belum tersimpan di server. Tekan tombol Sync saat online, atau cek koneksi perangkat.',
    });
  } else if (ctx.syncPending > 10) {
    out.push({
      id: 'sync-pending',
      tone: 'info',
      title: `${ctx.syncPending} perubahan menunggu sinkron`,
      detail: 'Akan terkirim otomatis begitu perangkat online.',
    });
  }

  if (ctx.stock.out.length > 0) {
    out.push({
      id: 'stock-out',
      tone: 'critical',
      title: `${ctx.stock.out.length} produk stok habis`,
      detail: listNames(ctx.stock.out),
      action: { label: 'Kelola item', target: 'products' },
    });
  }
  if (ctx.stock.low.length > 0) {
    out.push({
      id: 'stock-low',
      tone: 'warning',
      title: `${ctx.stock.low.length} produk hampir habis`,
      detail: ctx.stock.low
        .slice(0, 3)
        .map((p) => `${p.name} (sisa ${p.stock})`)
        .join(', ') + (ctx.stock.low.length > 3 ? ` +${ctx.stock.low.length - 3} lainnya` : ''),
      action: { label: 'Kelola item', target: 'products' },
    });
  }

  if (ctx.receivable.overdueCount > 0) {
    out.push({
      id: 'receivable-overdue',
      tone: ctx.receivable.aging[2].count > 0 ? 'critical' : 'warning',
      title: `Piutang lewat 7 hari: ${fmt(ctx.receivable.overdueTotal)}`,
      detail: `${ctx.receivable.overdueCount} invoice belum lunas lebih dari seminggu. Total piutang semua: ${fmt(ctx.receivable.total)}.`,
      action: { label: 'Lihat receipts', target: 'transactions' },
    });
  }

  if (ctx.unprofitable.length > 0) {
    out.push({
      id: 'unprofitable',
      tone: 'warning',
      title: `${ctx.unprofitable.length} produk dijual di bawah/sama dengan modal`,
      detail: listNames(ctx.unprofitable),
      action: { label: 'Cek harga', target: 'products' },
    });
  }

  const salesChange = percentChange(current.netSales, previous.netSales);
  if (salesChange !== null && previous.netSales > 0 && Math.abs(salesChange) >= 0.1) {
    const up = salesChange > 0;
    out.push({
      id: 'sales-trend',
      tone: up ? 'good' : 'warning',
      title: `Penjualan ${up ? 'naik' : 'turun'} ${pct(salesChange)} ${ctx.period.compareLabel}`,
      detail: up
        ? `${fmt(current.netSales)} dibanding ${fmt(previous.netSales)}.`
        : `${fmt(current.netSales)} dibanding ${fmt(previous.netSales)}. ${
            current.trxCount < previous.trxCount
              ? 'Jumlah transaksi berkurang.'
              : 'Jumlah transaksi tetap, tapi nilai per transaksi turun.'
          }`,
    });
  } else if (current.trxCount === 0 && ctx.period.key !== 'today') {
    out.push({
      id: 'no-sales',
      tone: 'warning',
      title: 'Belum ada penjualan di periode ini',
      detail: 'Pastikan semua perangkat sales sudah sinkron.',
    });
  }

  if (current.netSales > 0) {
    const refundRate = current.refundTotal / (current.netSales + current.refundTotal);
    if (refundRate >= 0.05) {
      out.push({
        id: 'refund-rate',
        tone: 'warning',
        title: `Tingkat refund ${pct(refundRate)}`,
        detail: `${current.refundCount} transaksi direfund senilai ${fmt(current.refundTotal)}.`,
        action: { label: 'Lihat receipts', target: 'transactions' },
      });
    }
    if (current.grossSales > 0) {
      const discountRate = current.discountTotal / current.grossSales;
      if (discountRate >= 0.1) {
        out.push({
          id: 'discount-rate',
          tone: 'warning',
          title: `Diskon memakan ${pct(discountRate)} penjualan kotor`,
          detail: `Total diskon ${fmt(current.discountTotal)}. Margin kotor saat ini ${pct(current.margin)}.`,
        });
      }
    }
    if (previous.netSales > 0 && previous.margin - current.margin >= 0.05) {
      out.push({
        id: 'margin-drop',
        tone: 'warning',
        title: `Margin turun dari ${pct(previous.margin)} ke ${pct(current.margin)}`,
        detail: 'Cek diskon, harga modal, atau pergeseran ke produk margin rendah.',
      });
    }
  }

  if (ctx.topProduct && ctx.topProduct.value > 0 && current.netSales > 0) {
    const share = ctx.topProduct.value / current.netSales;
    out.push({
      id: 'top-product',
      tone: 'info',
      title: `Produk terlaris: ${ctx.topProduct.name}`,
      detail: `${ctx.topProduct.qty} terjual, ${fmt(ctx.topProduct.value)} (${pct(share)} dari penjualan).`,
    });
  }

  if (ctx.topSales && ctx.salesRanking.length > 1) {
    const share = ctx.topSales.value / Math.max(1, current.netSales);
    out.push({
      id: 'top-sales',
      tone: 'good',
      title: `Sales terbaik: ${ctx.topSales.name}`,
      detail: `${ctx.topSales.trxCount} transaksi, ${fmt(ctx.topSales.value)} (${pct(share)} dari total).`,
    });
  }

  if (ctx.idleSales.length > 0) {
    out.push({
      id: 'idle-sales',
      tone: 'info',
      title: `${ctx.idleSales.length} sales belum ada transaksi`,
      detail: listNames(ctx.idleSales.map((u) => ({ name: u.displayName || u.username }))),
      action: { label: 'Kelola user', target: 'users' },
    });
  }

  if (ctx.staleTickets.length > 0) {
    out.push({
      id: 'stale-tickets',
      tone: 'info',
      title: `${ctx.staleTickets.length} open ticket tertahan > 24 jam`,
      detail: 'Keranjang tersimpan yang belum dibayar. Selesaikan atau hapus agar stok & laporan akurat.',
      action: { label: 'Buka Sales', target: 'pos' },
    });
  }

  if (ctx.slow.length > 0) {
    out.push({
      id: 'slow-movers',
      tone: 'info',
      title: `${ctx.slow.length} produk tidak terjual 30 hari`,
      detail: `${listNames(ctx.slow)}. Pertimbangkan promo atau bundling.`,
      action: { label: 'Lihat item', target: 'products' },
    });
  }

  if (ctx.peak && ctx.peak.total > 0) {
    const hh = String(ctx.peak.hour).padStart(2, '0');
    out.push({
      id: 'peak',
      tone: 'info',
      title: `Jam paling ramai: ${DAY_NAMES[ctx.peak.day]} ${hh}:00`,
      detail: 'Berdasarkan 4 minggu terakhir. Pastikan stok & staf siap di jam ini.',
    });
  }

  return out.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);
}
