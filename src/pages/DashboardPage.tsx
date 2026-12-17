import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  CalendarDays,
  CircleCheck,
  Clock,
  FileText,
  Gift,
  HandCoins,
  LayoutDashboard,
  Lightbulb,
  OctagonAlert,
  Package,
  Receipt,
  ShoppingCart,
  TriangleAlert,
  Trophy,
  Wallet,
  X,
} from 'lucide-react';
import {
  db,
  type OpenTicket,
  type PaymentMethod,
  type Product,
  type TransactionRecord,
  type UserAccount,
} from '../db/schema';
import { useAuthStore } from '../stores/authStore';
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
import {
  addDays,
  buildInsights,
  buildTrend,
  computeMetrics,
  getPeriod,
  inRange,
  paymentMix,
  rankProducts,
  rankSales,
  receivables,
  salesHeatmap,
  startOfDay,
  type BucketUnit,
  type Insight,
  type InsightTarget,
  type PeriodKey,
  type RankRow,
  type TrendPoint,
} from '../services/dashboardAnalytics';
import { ReportPdfModal } from '../components/ReportPdfModal';
import { FreeGoodsDetailModal } from '../components/FreeGoodsDetailModal';
import { FREE_ITEM_LABELS, FREE_ITEM_TYPES, freeTypeOf } from '../services/freeItem';
import { summarizeReport, type ReportFreeRow } from '../services/reportSummary';

export type DashboardNavTarget = Exclude<InsightTarget, 'report'>;

const EMPTY_TRANSACTIONS: TransactionRecord[] = [];
const EMPTY_PRODUCTS: Product[] = [];
const EMPTY_USERS: UserAccount[] = [];
const EMPTY_TICKETS: OpenTicket[] = [];

/** Slot kategorikal 1–4 (urutan tetap, tervalidasi) untuk metode bayar. */
const PAYMENT_COLORS: Record<PaymentMethod, string> = {
  cash: '#257de0',
  qris: '#f47230',
  transfer: '#00b894',
  card: '#f2a600',
};
const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Tunai',
  qris: 'QRIS',
  transfer: 'Transfer',
  card: 'Kartu',
};

/** Skala sekuensial satu hue (emerald) untuk heatmap, terang → gelap. */
const HEAT_STEPS = ['#d1fae5', '#6ee7b7', '#10b981', '#047857', '#064e3b'];
const DAY_LABELS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
/** Urutan baris heatmap: Senin dulu. */
const HEAT_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(value);
}

function formatCompact(value: number): string {
  if (value >= 1_000_000_000) return `${formatNumber(value / 1_000_000_000)}M`;
  if (value >= 1_000_000) return `${formatNumber(value / 1_000_000)}jt`;
  if (value >= 1_000) return `${formatNumber(Math.round(value / 1_000))}rb`;
  return formatNumber(Math.round(value));
}

/** Batas atas sumbu yang "bulat" (1, 2, 5 × 10^n). */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(value)));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (value <= step * exp) return step * exp;
  }
  return 10 * exp;
}

function greeting(now: Date): string {
  const h = now.getHours();
  if (h < 11) return 'Selamat pagi';
  if (h < 15) return 'Selamat siang';
  if (h < 18) return 'Selamat siang';
  return 'Selamat malam';
}

/** Date -> "YYYY-MM-DD" (waktu lokal) untuk <input type="date">. */
function toDateInput(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

function fromDateInput(value: string, fallback: Date): Date {
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return startOfDay(fallback);
  return new Date(y, m - 1, d);
}

function formatRange(from: Date, to: Date): string {
  const last = new Date(to.getTime() - 1);
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  if (startOfDay(from).getTime() === startOfDay(last).getTime()) {
    return from.toLocaleDateString('id-ID', { weekday: 'long', ...opts });
  }
  const fromOpts: Intl.DateTimeFormatOptions =
    from.getFullYear() === last.getFullYear() ? { day: 'numeric', month: 'short' } : opts;
  return `${from.toLocaleDateString('id-ID', fromOpts)} – ${last.toLocaleDateString('id-ID', opts)}`;
}

/** Pilihan periode di dashboard: bulan ini, semua waktu, atau rentang tanggal sendiri. */
const DASHBOARD_PERIOD_OPTIONS: { key: PeriodKey; label: string }[] = [
  { key: 'month', label: 'Bulan ini' },
  { key: 'all', label: 'Semua waktu' },
  { key: 'custom', label: 'Pilih tanggal' },
];

export function DashboardPage({
  onNavigate,
}: {
  onNavigate?: (target: DashboardNavTarget) => void;
}) {
  const session = useAuthStore((state) => state.session);
  const [periodKey, setPeriodKey] = useState<PeriodKey>('month');
  const [customFrom, setCustomFrom] = useState(() => toDateInput(new Date()));
  const [customTo, setCustomTo] = useState(() => toDateInput(new Date()));
  const [salesId, setSalesId] = useState<string>(ALL_SALES);
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [showPdf, setShowPdf] = useState(false);
  const [showFreeGoods, setShowFreeGoods] = useState(false);
  const [showCustomRange, setShowCustomRange] = useState(false);
  const [now, setNow] = useState(() => new Date());

  // Segarkan "sekarang" tiap menit supaya "Hari ini" ikut berganti hari.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const allTransactions =
    useLiveQuery(
      async () => (await db.transactions.toArray()).filter((t) => !t.isDeleted),
      []
    ) ?? EMPTY_TRANSACTIONS;
  const products = useLiveQuery(() => db.products.toArray(), []) ?? EMPTY_PRODUCTS;
  const users = useLiveQuery(() => db.users.toArray(), []) ?? EMPTY_USERS;
  const openTickets =
    useLiveQuery(() => db.openTickets.toArray(), []) ?? EMPTY_TICKETS;
  const syncCounts = useLiveQuery(async () => {
    const [errors, pending] = await Promise.all([
      db.syncQueue.where('status').equals('error').count(),
      db.syncQueue.where('status').equals('pending').count(),
    ]);
    return { errors, pending };
  }, []) ?? { errors: 0, pending: 0 };

  const salesNameOf = useSalesNameOf();
  const salesOptions = useSalesOptions(allTransactions);
  const bazaarOwnerIds = useBazaarOwnerIds();

  // Transaksi paling lama: batas "Semua waktu".
  const earliest = useMemo(() => {
    let min: Date | undefined;
    for (const t of allTransactions) {
      const d = new Date(t.createdAt);
      if (!Number.isNaN(d.getTime()) && (!min || d < min)) min = d;
    }
    return min;
  }, [allTransactions]);

  const period = useMemo(
    () =>
      getPeriod(periodKey, now, {
        custom: { from: fromDateInput(customFrom, now), to: fromDateInput(customTo, now) },
        earliest,
      }),
    [periodKey, now, customFrom, customTo, earliest]
  );

  const data = useMemo(() => {
    const byChannel = filterByChannel(allTransactions, channelFilter, bazaarOwnerIds);
    const bySales =
      salesId === ALL_SALES
        ? byChannel
        : byChannel.filter((t) => salesIdOf(t) === salesId);

    const currentTrx = bySales.filter((t) => inRange(t.createdAt, period.current));
    const previousTrx = bySales.filter((t) => inRange(t.createdAt, period.previous));
    const current = computeMetrics(currentTrx);
    const previous = computeMetrics(previousTrx);

    const productNameById = new Map(products.map((p) => [p.id, p.name]));
    const productRanking = rankProducts(currentTrx, productNameById);
    const allCurrentTrx = byChannel.filter((t) => inRange(t.createdAt, period.current));
    const salesRanking = rankSales(allCurrentTrx, salesIdOf, salesNameOf);
    const refundsBySales = new Map<string, number>();
    for (const t of allCurrentTrx) {
      if (t.status !== 'refunded') continue;
      const id = salesIdOf(t);
      refundsBySales.set(id, (refundsBySales.get(id) ?? 0) + t.total);
    }

    const today = startOfDay(now);
    const last28 = { from: addDays(today, -27), to: addDays(today, 1) };
    const heat = salesHeatmap(bySales.filter((t) => inRange(t.createdAt, last28)));
    let peak: { day: number; hour: number; total: number } | undefined;
    heat.cells.forEach((row, day) =>
      row.forEach((cell, hour) => {
        if (cell.total > 0 && (!peak || cell.total > peak.total)) {
          peak = { day, hour, total: cell.total };
        }
      })
    );

    const receivable = receivables(bySales, now);
    // Stok tidak dipakai (item unlimited) — tidak ada peringatan stok.
    const stock: { out: Product[]; low: Product[] } = { out: [], low: [] };
    const slow: Product[] = [];

    const activeSalesIds = new Set(salesRanking.map((r) => r.id));
    const idleSales =
      period.key === 'today' || salesId !== ALL_SALES || channelFilter === 'bazaar'
        ? []
        : users.filter(
            (u) =>
              !u.isDeleted &&
              u.isActive &&
              u.role === 'sales' &&
              !activeSalesIds.has(u.id)
          );
    const staleTickets = openTickets.filter(
      (t) => !t.isDeleted && now.getTime() - new Date(t.updatedAt).getTime() > 24 * 60 * 60 * 1000
    );

    const insights = buildInsights({
      period,
      current,
      previous,
      topProduct: productRanking[0],
      topSales: salesId === ALL_SALES ? salesRanking[0] : undefined,
      salesRanking,
      receivable,
      stock,
      slow,
      peak,
      idleSales,
      staleTickets,
      syncErrors: syncCounts.errors,
      syncPending: syncCounts.pending,
      formatCurrency,
    });

    return {
      filteredTrx: bySales,
      currentTrx,
      refundsBySales,
      current,
      previous,
      trend: buildTrend(currentTrx, previousTrx, period, now),
      productRanking,
      salesRanking,
      payments: paymentMix(currentTrx),
      heat,
      receivable,
      stock,
      insights,
    };
  }, [
    allTransactions,
    products,
    users,
    openTickets,
    syncCounts.errors,
    syncCounts.pending,
    period,
    salesId,
    channelFilter,
    bazaarOwnerIds,
    salesNameOf,
    now,
  ]);

  const { current } = data;

  // Rincian laporan (diskon, refund, free goods) untuk periode & filter yang sama.
  const report = useMemo(
    () => summarizeReport(data.currentTrx, products, salesNameOf),
    [data.currentTrx, products, salesNameOf]
  );

  // Barang gratis periode ini per jenis.
  const freeStats = useMemo(() => {
    const byType: Record<'bonus' | 'tester' | 'gift', number> = { bonus: 0, tester: 0, gift: 0 };
    for (const trx of data.currentTrx) {
      if (trx.status === 'refunded') continue;
      for (const item of trx.items) {
        const type = freeTypeOf(item);
        if (type) byType[type] += item.qty;
      }
    }
    return { byType };
  }, [data.currentTrx]);

  const navigate = (target: InsightTarget) => {
    if (target === 'report') {
      document.getElementById('dashboard-products')?.scrollIntoView({ behavior: 'smooth' });
    } else onNavigate?.(target);
  };

  const salesLabel =
    salesId === ALL_SALES
      ? 'Semua sales'
      : salesOptions.find((o) => o.id === salesId)?.name ?? salesId;
  const channelLabel = { all: 'Harian + Bazaar', sales: 'Penjualan harian', bazaar: 'Bazar' }[
    channelFilter
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {/* Header + filter (satu baris di atas semua chart) */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <LayoutDashboard className="h-5 w-5 text-emerald-600" />
            <h1 className="text-lg font-bold text-slate-900">
              {greeting(now)}, {session?.displayName ?? 'Admin'}
            </h1>
          </div>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
            <CalendarDays className="h-3.5 w-3.5" />
            {formatRange(period.current.from, period.current.to)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Periode"
            className="flex overflow-x-auto rounded-xl border border-slate-200 bg-white p-0.5"
          >
            {DASHBOARD_PERIOD_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={periodKey === option.key}
                onClick={() =>
                  option.key === 'custom' ? setShowCustomRange(true) : setPeriodKey(option.key)
                }
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                  periodKey === option.key
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          {showCustomRange && (
            <CustomRangeDialog
              initialFrom={customFrom}
              initialTo={customTo}
              max={toDateInput(now)}
              onClose={() => setShowCustomRange(false)}
              onApply={(from, to) => {
                setCustomFrom(from);
                setCustomTo(to);
                setPeriodKey('custom');
                setShowCustomRange(false);
              }}
            />
          )}
          <ChannelFilterSelect value={channelFilter} onChange={setChannelFilter} />
          <SalesFilterSelect value={salesId} onChange={setSalesId} options={salesOptions} />
          <div className="flex items-center gap-1.5 sm:ml-1 sm:border-l sm:border-slate-200 sm:pl-3">
            <button
              type="button"
              onClick={() => setShowPdf(true)}
              title="Unduh laporan PDF"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
            >
              <FileText className="h-3.5 w-3.5" />
              PDF
            </button>
          </div>
        </div>
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          icon={Wallet}
          label="Penjualan Bersih"
          value={formatCurrency(current.netSales)}
          hint={
            report.totalDiscount > 0 || report.totalRefund > 0
              ? [
                  `Kotor ${formatCompact(report.grossSales)}`,
                  report.totalDiscount > 0 ? `diskon −${formatCompact(report.totalDiscount)}` : '',
                  report.totalRefund > 0 ? `refund −${formatCompact(report.totalRefund)}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined
          }
          emphasis
        />
        <KpiCard
          icon={Receipt}
          label="Transaksi"
          value={formatNumber(current.trxCount)}
        />
        <KpiCard
          icon={ShoppingCart}
          label="Rata-rata / Transaksi"
          value={formatCurrency(current.avgTicket)}
        />
        <KpiCard
          icon={Package}
          label="Item Terjual"
          value={formatNumber(current.itemsSold)}
        />
        <KpiCard
          icon={Gift}
          label="Bonus & Barang Gratis"
          value={`${formatNumber(report.totalBonusQty)} item`}
          hint={
            report.totalBonusQty > 0
              ? FREE_ITEM_TYPES.filter((t) => freeStats.byType[t] > 0)
                  .map((t) => `${FREE_ITEM_LABELS[t]} ${formatNumber(freeStats.byType[t])}`)
                  .join(' · ')
              : 'Belum ada · tap untuk detail'
          }
          onClick={() => setShowFreeGoods(true)}
        />
        <KpiCard
          icon={HandCoins}
          label="Piutang (semua)"
          value={formatCurrency(data.receivable.total)}
          hint={
            data.receivable.rows.length === 0
              ? 'Semua invoice lunas'
              : `${data.receivable.rows.length} invoice · ${data.receivable.overdueCount} > 7 hari`
          }
          tone={data.receivable.overdueCount > 0 ? 'warning' : 'neutral'}
          onClick={() => navigate('transactions')}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="Tren Penjualan"
          subtitle={`Penjualan bersih per ${({ hour: 'jam', day: 'hari', month: 'bulan' } as Record<string, string>)[period.bucket] ?? period.bucket}`}
        >
          <TrendChart points={data.trend} bucket={period.bucket} />
        </Card>

        <Card title="Insight & Peringatan" subtitle="Dihitung otomatis dari data terbaru">
          <InsightList insights={data.insights} onAction={navigate} />
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card title="Peringkat Sales" subtitle={`${period.label} · semua sales`} icon={Trophy}>
          <RankBars
            rows={data.salesRanking}
            highlightId={salesId === ALL_SALES ? undefined : salesId}
            total={data.salesRanking.reduce((s, r) => s + r.value, 0)}
            detail={(r) => {
              const refund = data.refundsBySales.get(r.id) ?? 0;
              return `${r.trxCount} trx · ${formatNumber(r.qty)} item${
                refund > 0 ? ` · refund −${formatCompact(refund)}` : ''
              }`;
            }}
            empty="Belum ada penjualan."
          />
        </Card>

        <Card
          id="dashboard-products"
          title="Penjualan per Produk"
          subtitle={`Berdasarkan pendapatan · ${data.productRanking.length} produk terjual`}
          icon={Package}
        >
          <RankBars
            rows={data.productRanking}
            limit={6}
            total={current.netSales}
            detail={(r) => `${formatNumber(r.qty)} terjual · ${r.trxCount} trx`}
            empty="Belum ada produk terjual."
          />
        </Card>

        <div className="flex flex-col gap-4 lg:col-span-2 xl:col-span-1">
          <Card title="Metode Pembayaran" subtitle="Uang diterima dari transaksi periode ini" icon={Wallet}>
            <PaymentMix rows={data.payments} />
          </Card>

          <Card
            title="Barang Gratis"
            subtitle={`Tester / gift / bonus · ${formatNumber(report.totalBonusQty)} item`}
            icon={Gift}
            action={<LinkButton onClick={() => setShowFreeGoods(true)}>Detail</LinkButton>}
          >
            <FreeGoods rows={report.bonusRows} />
          </Card>
        </div>

        <Card
          className="lg:col-span-2"
          title="Jam Ramai"
          subtitle="Penjualan bersih per hari & jam · 4 minggu terakhir"
          icon={Clock}
        >
          <Heatmap heat={data.heat} />
        </Card>

        <Card
          title="Piutang"
          subtitle="Invoice belum lunas, terlama dulu"
          icon={HandCoins}
          action={
            data.receivable.rows.length > 0 ? (
              <LinkButton onClick={() => navigate('transactions')}>Struk</LinkButton>
            ) : undefined
          }
        >
          <Receivables data={data.receivable} salesNameOf={salesNameOf} />
        </Card>

      </div>

      {showPdf && (
        <ReportPdfModal
          transactions={data.filteredTrx}
          products={products}
          salesNameOf={salesNameOf}
          salesLabel={salesLabel}
          channelLabel={channelLabel}
          preparedBy={session?.displayName ?? 'Admin'}
          initialRange={period.current}
          onClose={() => setShowPdf(false)}
        />
      )}

      {showFreeGoods && (
        <FreeGoodsDetailModal
          transactions={data.currentTrx}
          products={products}
          salesNameOf={salesNameOf}
          periodLabel={`${formatRange(period.current.from, period.current.to)} · ${channelLabel} · ${salesLabel}`}
          onClose={() => setShowFreeGoods(false)}
        />
      )}
    </div>
  );
}

/* ---------- Komponen kecil ---------- */

function Card({
  id,
  title,
  subtitle,
  icon: Icon,
  action,
  className = '',
  children,
}: {
  id?: string;
  title: string;
  subtitle?: string;
  icon?: typeof Package;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={`scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs ${className}`}
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            {Icon && <Icon className="h-4 w-4 text-emerald-600" />}
            {title}
          </h2>
          {subtitle && <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50"
    >
      {children}
      <ArrowRight className="h-3 w-3" />
    </button>
  );
}

function CustomRangeDialog({
  initialFrom,
  initialTo,
  max,
  onClose,
  onApply,
}: {
  initialFrom: string;
  initialTo: string;
  max: string;
  onClose: () => void;
  onApply: (from: string, to: string) => void;
}) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const inputClass =
    'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Rentang tanggal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">Rentang tanggal</h3>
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
        <div className="grid grid-cols-2 gap-3 px-4 py-4">
          <label className="space-y-1 text-xs font-medium text-slate-600">
            <span>From</span>
            <input
              type="date"
              aria-label="Dari tanggal"
              value={from}
              max={max}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                setFrom(v);
                if (v > to) setTo(v);
              }}
              className={inputClass}
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-slate-600">
            <span>To</span>
            <input
              type="date"
              aria-label="Sampai tanggal"
              value={to}
              min={from}
              max={max}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                setTo(v);
                if (v < from) setFrom(v);
              }}
              className={inputClass}
            />
          </label>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => onApply(from, to)}
            className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Terapkan
          </button>
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
  hint,
  emphasis,
  tone = 'neutral',
  onClick,
}: {
  icon: typeof Package;
  label: string;
  value: string;
  hint?: string;
  emphasis?: boolean;
  tone?: 'neutral' | 'warning';
  onClick?: () => void;
}) {
  const border = emphasis
    ? 'border-emerald-200 bg-emerald-50/60'
    : tone === 'warning'
      ? 'border-amber-200 bg-amber-50/60'
      : 'border-slate-200 bg-white';
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      className={`rounded-xl border p-3.5 text-left ${border} ${
        onClick ? 'cursor-pointer transition hover:-translate-y-0.5 hover:shadow-md' : ''
      }`}
    >
      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
        <Icon className="h-3.5 w-3.5 text-slate-400" />
        {label}
      </p>
      <p className="mt-1 truncate text-lg font-bold text-slate-900" title={value}>
        {value}
      </p>
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
    </Wrapper>
  );
}

const TONE_STYLE = {
  critical: { icon: OctagonAlert, color: 'text-rose-600', bg: 'bg-rose-50', label: 'Kritis' },
  warning: { icon: TriangleAlert, color: 'text-amber-600', bg: 'bg-amber-50', label: 'Peringatan' },
  good: { icon: CircleCheck, color: 'text-emerald-600', bg: 'bg-emerald-50', label: 'Baik' },
  info: { icon: Lightbulb, color: 'text-sky-600', bg: 'bg-sky-50', label: 'Info' },
} as const;

function InsightList({
  insights,
  onAction,
}: {
  insights: Insight[];
  onAction: (target: InsightTarget) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (insights.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-slate-500">
        <CircleCheck className="h-6 w-6 text-emerald-500" />
        Semua aman. Belum ada yang perlu diperhatikan.
      </div>
    );
  }
  const visible = expanded ? insights : insights.slice(0, 5);
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {visible.map((insight) => {
          const style = TONE_STYLE[insight.tone];
          const Icon = style.icon;
          return (
            <li key={insight.id} className={`flex gap-2.5 rounded-xl ${style.bg} px-3 py-2.5`}>
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${style.color}`} aria-label={style.label} />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-900">{insight.title}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{insight.detail}</p>
                {insight.action && (
                  <button
                    type="button"
                    onClick={() => onAction(insight.action!.target)}
                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
                  >
                    {insight.action.label}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {insights.length > 5 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full rounded-lg py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
        >
          {expanded ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${insights.length})`}
        </button>
      )}
    </div>
  );
}

function TrendChart({
  points,
  bucket,
}: {
  points: TrendPoint[];
  bucket: BucketUnit;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const rawMax = Math.max(0, ...points.map((p) => p.value));
  const max = niceMax(rawMax);
  const hasData = rawMax > 0;
  const labelStep = points.length > 16 ? Math.ceil(points.length / 10) : bucket === 'hour' ? 3 : 1;
  const hovered = hover !== null ? points[hover] : null;

  return (
    <div>
      <div className="relative mt-2 h-52 pl-11" onMouseLeave={() => setHover(null)}>
        {/* Grid & sumbu Y */}
        {[1, 0.5, 0].map((ratio) => (
          <div
            key={ratio}
            className="absolute right-0 left-11 border-t border-slate-100"
            style={{ bottom: `${ratio * 100}%` }}
          >
            <span className="absolute -top-2 -left-11 w-10 text-right text-[10px] text-slate-400">
              {formatCompact(max * ratio)}
            </span>
          </div>
        ))}

        <div className="absolute inset-0 left-11 flex items-end">
          {points.map((p, i) => {
            const h = (p.value / max) * 100;
            const active = hover === i;
            return (
              <button
                key={p.key}
                type="button"
                aria-label={`${p.title}: ${formatCurrency(p.value)}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onClick={() => setHover(i)}
                className={`relative h-full flex-1 focus:outline-none ${active ? 'bg-slate-50' : ''}`}
              >
                {p.value > 0 && (
                  <span
                    className={`absolute bottom-0 left-1/2 w-[70%] max-w-6 -translate-x-1/2 rounded-t-[4px] ${
                      active ? 'bg-emerald-700' : 'bg-emerald-600'
                    }`}
                    style={{ height: `max(${h}%, 2px)` }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {hovered && (
          <div
            className="pointer-events-none absolute top-0 z-10 w-44 -translate-x-1/2 rounded-lg border border-slate-200 bg-white p-2 text-[11px] shadow-lg"
            style={{
              left: `calc(2.75rem + (100% - 2.75rem) * ${(hover! + 0.5) / points.length})`,
            }}
          >
            <p className="font-semibold text-slate-900">{hovered.title}</p>
            {hovered.future ? (
              <p className="text-slate-500">Belum</p>
            ) : (
              <>
                <p className="mt-1 flex justify-between gap-2 text-slate-700">
                  <span>Penjualan bersih</span>
                  <span className="font-semibold">{formatCurrency(hovered.value)}</span>
                </p>
                <p className="flex justify-between gap-2 text-slate-500">
                  <span>{hovered.trxCount} transactions</span>
                </p>
              </>
            )}
          </div>
        )}

        {!hasData && (
          <div className="absolute inset-0 left-11 flex items-center justify-center text-xs text-slate-400">
            Belum ada penjualan pada periode ini.
          </div>
        )}
      </div>

      <div className="mt-1 flex pl-11">
        {points.map((p, i) => (
          <span key={p.key} className="flex-1 text-center text-[10px] text-slate-400">
            {i % labelStep === 0 ? p.label : ''}
          </span>
        ))}
      </div>

      <details className="mt-2 text-[11px] text-slate-500">
        <summary className="cursor-pointer select-none">Lihat sebagai tabel</summary>
        <div className="mt-2 max-h-48 overflow-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-200">
                <th className="py-1">{bucket === 'hour' ? 'Jam' : bucket === 'month' ? 'Bulan' : 'Tanggal'}</th>
                <th className="py-1 text-right">Transaksi</th>
                <th className="py-1 text-right">Penjualan Bersih</th>
              </tr>
            </thead>
            <tbody>
              {points
                .filter((p) => p.value > 0)
                .map((p) => (
                  <tr key={p.key} className="border-b border-slate-50 text-slate-700">
                    <td className="py-1">{p.title}</td>
                    <td className="py-1 text-right">{p.trxCount}</td>
                    <td className="py-1 text-right">{formatCurrency(p.value)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function RankBars({
  rows,
  total,
  detail,
  empty,
  highlightId,
  limit,
}: {
  rows: RankRow[];
  total: number;
  detail: (row: RankRow) => string;
  empty: string;
  highlightId?: string;
  /** Tampilkan N teratas dulu, sisanya lewat tombol "Show all". */
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (rows.length === 0) {
    return <p className="py-6 text-center text-xs text-slate-400">{empty}</p>;
  }
  const max = rows[0].value || 1;
  const collapsible = limit !== undefined && rows.length > limit;
  const visible = collapsible && !expanded ? rows.slice(0, limit) : rows;
  return (
    <div>
      <ol className={`space-y-2.5 ${expanded ? 'max-h-[28rem] overflow-y-auto pr-1' : ''}`}>
        {visible.map((row, i) => {
          const highlighted = highlightId === row.id;
          const share = total > 0 ? Math.round((row.value / total) * 100) : 0;
          return (
            <li key={row.id} className={highlighted ? 'rounded-lg bg-emerald-50 p-1.5' : ''}>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 truncate font-semibold text-slate-800">
                  <span className="mr-1.5 text-slate-400">{i + 1}.</span>
                  {row.name}
                </span>
                <span className="shrink-0 font-bold text-slate-900">{formatCurrency(row.value)}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-emerald-600"
                  style={{ width: `${Math.max(2, (row.value / max) * 100)}%` }}
                />
              </div>
              <p className="mt-0.5 text-[10px] text-slate-500">
                {detail(row)} · {share}%
              </p>
            </li>
          );
        })}
      </ol>
      {collapsible && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 w-full rounded-lg py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
        >
          {expanded ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${rows.length})`}
        </button>
      )}
    </div>
  );
}

function FreeGoods({ rows }: { rows: ReportFreeRow[] }) {
  const [expanded, setExpanded] = useState(false);
  if (rows.length === 0) {
    return <p className="py-4 text-center text-xs text-slate-400">Tidak ada barang gratis yang keluar pada periode ini.</p>;
  }
  const visible = expanded ? rows : rows.slice(0, 4);
  return (
    <div>
      <ul className="divide-y divide-slate-100 text-xs">
        {visible.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="truncate font-semibold text-slate-800">{row.name}</p>
              <p className="text-[10px] text-slate-500">
                {FREE_ITEM_TYPES.filter((t) => row.byType[t] > 0)
                  .map((t) => `${FREE_ITEM_LABELS[t]}: ${row.byType[t]}`)
                  .join(' · ')}
              </p>
            </div>
            <span className="shrink-0 font-bold text-emerald-700">
              {row.qty} item
            </span>
          </li>
        ))}
      </ul>
      {rows.length > 4 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 w-full rounded-lg py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
        >
          {expanded ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${rows.length})`}
        </button>
      )}
    </div>
  );
}

function PaymentMix({ rows }: { rows: { method: PaymentMethod; amount: number }[] }) {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  if (total === 0) {
    return <p className="py-6 text-center text-xs text-slate-400">Belum ada pembayaran.</p>;
  }
  return (
    <div>
      <div className="flex h-4 gap-[2px] overflow-hidden rounded-[4px]">
        {rows.map((r) => (
          <div
            key={r.method}
            title={`${PAYMENT_LABELS[r.method]}: ${formatCurrency(r.amount)}`}
            style={{ width: `${(r.amount / total) * 100}%`, backgroundColor: PAYMENT_COLORS[r.method] }}
          />
        ))}
      </div>
      <ul className="mt-3 space-y-2 text-xs">
        {rows.map((r) => (
          <li key={r.method} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-slate-700">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: PAYMENT_COLORS[r.method] }} />
              {PAYMENT_LABELS[r.method]}
            </span>
            <span className="text-slate-900">
              <span className="font-semibold">{formatCurrency(r.amount)}</span>
              <span className="ml-1.5 text-slate-500">{Math.round((r.amount / total) * 100)}%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Heatmap({ heat }: { heat: ReturnType<typeof salesHeatmap> }) {
  const [hover, setHover] = useState<{ day: number; hour: number } | null>(null);
  // Tampilkan jam operasional: 07–21, diperluas bila ada transaksi di luar itu.
  let minHour = 7;
  let maxHour = 21;
  heat.cells.forEach((row) =>
    row.forEach((cell, hour) => {
      if (cell.count > 0) {
        minHour = Math.min(minHour, hour);
        maxHour = Math.max(maxHour, hour);
      }
    })
  );
  const hours = Array.from({ length: maxHour - minHour + 1 }, (_, i) => minHour + i);
  const colorFor = (total: number) => {
    if (total <= 0 || heat.max <= 0) return '#f1f5f9';
    const idx = Math.min(HEAT_STEPS.length - 1, Math.floor((total / heat.max) * HEAT_STEPS.length));
    return HEAT_STEPS[idx];
  };
  const hoveredCell = hover ? heat.cells[hover.day][hover.hour] : null;

  if (heat.max === 0) {
    return <p className="py-6 text-center text-xs text-slate-400">Belum ada data 4 minggu terakhir.</p>;
  }

  return (
    <div>
      <div className="overflow-x-auto">
        <div className="min-w-[480px]" onMouseLeave={() => setHover(null)}>
          {HEAT_DAY_ORDER.map((day) => (
            <div key={day} className="flex items-center gap-[2px] py-[1px]">
              <span className="w-8 shrink-0 text-[10px] text-slate-500">{DAY_LABELS[day]}</span>
              {hours.map((hour) => {
                const cell = heat.cells[day][hour];
                const active = hover?.day === day && hover.hour === hour;
                return (
                  <button
                    key={hour}
                    type="button"
                    aria-label={`${DAY_NAMES[day]} ${hour}:00, ${formatCurrency(cell.total)}`}
                    onMouseEnter={() => setHover({ day, hour })}
                    onFocus={() => setHover({ day, hour })}
                    onClick={() => setHover({ day, hour })}
                    className={`h-6 flex-1 rounded-[3px] ${active ? 'ring-2 ring-slate-900' : ''}`}
                    style={{ backgroundColor: colorFor(cell.total) }}
                  />
                );
              })}
            </div>
          ))}
          <div className="flex gap-[2px] pt-1">
            <span className="w-8 shrink-0" />
            {hours.map((hour) => (
              <span key={hour} className="flex-1 text-center text-[10px] text-slate-400">
                {hour % 2 === 0 ? String(hour).padStart(2, '0') : ''}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <p className="min-h-4 text-slate-700">
          {hover && hoveredCell ? (
            <>
              <span className="font-semibold">
                {DAY_NAMES[hover.day]} {String(hover.hour).padStart(2, '0')}:00
              </span>{' '}
              · {formatCurrency(hoveredCell.total)} · {hoveredCell.count} transactions
            </>
          ) : (
            <span className="text-slate-400">Arahkan / tap sel untuk detail</span>
          )}
        </p>
        <div className="flex items-center gap-1 text-slate-500">
          Quiet
          {HEAT_STEPS.map((c) => (
            <span key={c} className="h-2.5 w-4 rounded-[2px]" style={{ backgroundColor: c }} />
          ))}
          Busy
        </div>
      </div>
    </div>
  );
}

function Receivables({
  data,
  salesNameOf,
}: {
  data: ReturnType<typeof receivables>;
  salesNameOf: (trx: TransactionRecord) => string;
}) {
  if (data.rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-6 text-center text-xs text-slate-500">
        <CircleCheck className="h-6 w-6 text-emerald-500" />
        Tidak ada piutang. Semua invoice lunas.
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {data.aging.map((bucket, i) => (
          <div
            key={bucket.label}
            className={`rounded-lg p-2 ${
              i === 2 && bucket.count > 0
                ? 'bg-rose-50'
                : i === 1 && bucket.count > 0
                  ? 'bg-amber-50'
                  : 'bg-slate-50'
            }`}
          >
            <p className="text-[10px] text-slate-500">{bucket.label}</p>
            <p className="text-xs font-bold text-slate-900">{formatCompact(bucket.total)}</p>
            <p className="text-[10px] text-slate-500">{bucket.count} invoices</p>
          </div>
        ))}
      </div>
      <ul className="divide-y divide-slate-100 text-xs">
        {data.rows.slice(0, 5).map((row) => (
          <li key={row.trx.id} className="flex items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="truncate font-semibold text-slate-800">
                {row.trx.customerName || row.trx.receiptNo}
              </p>
              <p className="truncate text-[10px] text-slate-500">
                {row.trx.customerName ? `${row.trx.receiptNo} · ` : ''}
                {salesNameOf(row.trx)}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="font-bold text-slate-900">{formatCurrency(row.due)}</p>
              <p
                className={`text-[10px] font-medium ${
                  row.ageDays > 30 ? 'text-rose-700' : row.ageDays > 7 ? 'text-amber-700' : 'text-slate-500'
                }`}
              >
                {row.ageDays === 0 ? 'today' : `${row.ageDays} hari`}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
