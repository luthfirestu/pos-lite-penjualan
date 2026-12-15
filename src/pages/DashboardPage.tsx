import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  CalendarDays,
  ChartColumn,
  CircleCheck,
  Clock,
  Coins,
  HandCoins,
  LayoutDashboard,
  Lightbulb,
  Minus,
  OctagonAlert,
  Package,
  Receipt,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Trophy,
  Wallet,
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
  percentChange,
  PERIOD_OPTIONS,
  rankProducts,
  rankSales,
  receivables,
  salesHeatmap,
  slowMovers,
  startOfDay,
  stockAlerts,
  unprofitableProducts,
  type BucketUnit,
  type Insight,
  type InsightTarget,
  type PeriodKey,
  type RankRow,
  type TrendPoint,
} from '../services/dashboardAnalytics';
import { ReportsPage } from './ReportsPage';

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
  cash: 'Cash',
  qris: 'QRIS',
  transfer: 'Transfer',
  card: 'Card',
};

/** Skala sekuensial satu hue (emerald) untuk heatmap, terang → gelap. */
const HEAT_STEPS = ['#d1fae5', '#6ee7b7', '#10b981', '#047857', '#064e3b'];
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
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
  if (value >= 1_000_000_000) return `${formatNumber(value / 1_000_000_000)}B`;
  if (value >= 1_000_000) return `${formatNumber(value / 1_000_000)}M`;
  if (value >= 1_000) return `${formatNumber(Math.round(value / 1_000))}K`;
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
  if (h < 11) return 'Good morning';
  if (h < 15) return 'Good afternoon';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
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
    return from.toLocaleDateString('en-GB', { weekday: 'long', ...opts });
  }
  const fromOpts: Intl.DateTimeFormatOptions =
    from.getFullYear() === last.getFullYear() ? { day: 'numeric', month: 'short' } : opts;
  return `${from.toLocaleDateString('en-GB', fromOpts)} – ${last.toLocaleDateString('en-GB', opts)}`;
}

export function DashboardPage({
  onNavigate,
}: {
  onNavigate?: (target: DashboardNavTarget) => void;
}) {
  const session = useAuthStore((state) => state.session);
  const [periodKey, setPeriodKey] = useState<PeriodKey>('today');
  const [customFrom, setCustomFrom] = useState(() => toDateInput(new Date()));
  const [customTo, setCustomTo] = useState(() => toDateInput(new Date()));
  const [pickedYear, setPickedYear] = useState(() => new Date().getFullYear());
  const [salesId, setSalesId] = useState<string>(ALL_SALES);
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all');
  const [view, setView] = useState<'overview' | 'report'>('overview');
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

  // Transaksi paling lama: batas "All time" dan daftar tahun.
  const earliest = useMemo(() => {
    let min: Date | undefined;
    for (const t of allTransactions) {
      const d = new Date(t.createdAt);
      if (!Number.isNaN(d.getTime()) && (!min || d < min)) min = d;
    }
    return min;
  }, [allTransactions]);

  const yearOptions = useMemo(() => {
    const thisYear = now.getFullYear();
    const oldest = earliest ? Math.min(earliest.getFullYear(), thisYear) : thisYear;
    const years: number[] = [];
    for (let y = thisYear; y >= oldest; y--) years.push(y);
    return years;
  }, [earliest, now]);

  const period = useMemo(
    () =>
      getPeriod(periodKey, now, {
        custom: { from: fromDateInput(customFrom, now), to: fromDateInput(customTo, now) },
        year: pickedYear,
        earliest,
      }),
    [periodKey, now, customFrom, customTo, pickedYear, earliest]
  );

  const data = useMemo(() => {
    const byChannel = filterByChannel(allTransactions, channelFilter);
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

    const last30 = { from: addDays(today, -29), to: addDays(today, 1) };
    const receivable = receivables(bySales, now);
    const stock = stockAlerts(products);
    const slow = slowMovers(
      products,
      allTransactions.filter((t) => inRange(t.createdAt, last30))
    );
    const unprofitable = unprofitableProducts(products);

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
      unprofitable,
      peak,
      idleSales,
      staleTickets,
      syncErrors: syncCounts.errors,
      syncPending: syncCounts.pending,
      formatCurrency,
    });

    return {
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
    salesNameOf,
    now,
  ]);

  const { current, previous } = data;
  const navigate = (target: InsightTarget) => {
    if (target === 'report') setView('report');
    else onNavigate?.(target);
  };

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
            {period.hasComparison && (
              <>
                <span className="text-slate-300">·</span>
                compared with {formatRange(period.previous.from, period.previous.to)}
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Period"
            className="flex overflow-x-auto rounded-xl border border-slate-200 bg-white p-0.5"
          >
            {PERIOD_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={periodKey === option.key}
                onClick={() => setPeriodKey(option.key)}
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
          {periodKey === 'custom' && (
            <div className="flex items-center gap-1 text-xs text-slate-500">
              <input
                type="date"
                aria-label="From date"
                value={customFrom}
                max={toDateInput(now)}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  setCustomFrom(v);
                  if (v > customTo) setCustomTo(v);
                }}
                className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700"
              />
              <span>–</span>
              <input
                type="date"
                aria-label="To date"
                value={customTo}
                min={customFrom}
                max={toDateInput(now)}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  setCustomTo(v);
                  if (v < customFrom) setCustomFrom(v);
                }}
                className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700"
              />
            </div>
          )}
          {periodKey === 'year' && (
            <select
              aria-label="Year"
              value={pickedYear}
              onChange={(e) => setPickedYear(Number(e.target.value))}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          )}
          <ChannelFilterSelect value={channelFilter} onChange={setChannelFilter} />
          <SalesFilterSelect value={salesId} onChange={setSalesId} options={salesOptions} />
        </div>
      </div>

      <div className="flex gap-1 border-b border-slate-200">
        {(
          [
            { id: 'overview', label: 'Overview', icon: LayoutDashboard },
            { id: 'report', label: 'Detailed Report', icon: ChartColumn },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = view === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setView(tab.id)}
              className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition ${
                active
                  ? 'border-emerald-600 text-emerald-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {view === 'report' ? (
        <ReportsPage
          embedded={{
            range: period.current,
            salesId,
            channel: channelFilter,
            periodLabel: `${period.label} (${formatRange(period.current.from, period.current.to)})`,
          }}
        />
      ) : (
        <>
          {/* KPI */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <KpiCard
              icon={Wallet}
              label="Net Sales"
              value={formatCurrency(current.netSales)}
              change={period.hasComparison ? percentChange(current.netSales, previous.netSales) : undefined}
              compareLabel={period.compareLabel}
              emphasis
            />
            <KpiCard
              icon={Receipt}
              label="Transactions"
              value={formatNumber(current.trxCount)}
              change={period.hasComparison ? percentChange(current.trxCount, previous.trxCount) : undefined}
              compareLabel={period.compareLabel}
            />
            <KpiCard
              icon={ShoppingCart}
              label="Average / Transaction"
              value={formatCurrency(current.avgTicket)}
              change={period.hasComparison ? percentChange(current.avgTicket, previous.avgTicket) : undefined}
              compareLabel={period.compareLabel}
            />
            <KpiCard
              icon={Coins}
              label="Gross Profit (Est.)"
              value={formatCurrency(current.grossProfit)}
              change={period.hasComparison ? percentChange(current.grossProfit, previous.grossProfit) : undefined}
              compareLabel={period.compareLabel}
              hint={`Margin ${Math.round(current.margin * 100)}%`}
            />
            <KpiCard
              icon={Package}
              label="Items Sold"
              value={formatNumber(current.itemsSold)}
              change={period.hasComparison ? percentChange(current.itemsSold, previous.itemsSold) : undefined}
              compareLabel={period.compareLabel}
            />
            <KpiCard
              icon={HandCoins}
              label="Receivables (all)"
              value={formatCurrency(data.receivable.total)}
              hint={
                data.receivable.rows.length === 0
                  ? 'All invoices paid'
                  : `${data.receivable.rows.length} invoice · ${data.receivable.overdueCount} > 7 days`
              }
              tone={data.receivable.overdueCount > 0 ? 'warning' : 'neutral'}
              onClick={() => navigate('transactions')}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card
              className="xl:col-span-2"
              title="Sales Trend"
              subtitle={`Net sales per ${period.bucket}`}
            >
              <TrendChart
                points={data.trend}
                bucket={period.bucket}
                compareLabel={period.hasComparison ? period.compareLabel : ''}
              />
            </Card>

            <Card title="Insights & Alerts" subtitle="Calculated automatically from the latest data">
              <InsightList insights={data.insights} onAction={navigate} />
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <Card title="Sales Ranking" subtitle={`${period.label} · all sales`} icon={Trophy}>
              <RankBars
                rows={data.salesRanking}
                highlightId={salesId === ALL_SALES ? undefined : salesId}
                total={data.salesRanking.reduce((s, r) => s + r.value, 0)}
                detail={(r) => `${r.trxCount} trx · profit ${formatCompact(r.profit)}`}
                empty="No sales yet."
              />
            </Card>

            <Card title="Best-Selling Products" subtitle="By revenue" icon={Package}>
              <RankBars
                rows={data.productRanking.slice(0, 6)}
                total={current.netSales}
                detail={(r) => `${formatNumber(r.qty)} sold · profit ${formatCompact(r.profit)}`}
                empty="No products sold yet."
              />
            </Card>

            <Card title="Payment Methods" subtitle="Money received from this period's transactions" icon={Wallet}>
              <PaymentMix rows={data.payments} />
            </Card>

            <Card
              className="lg:col-span-2"
              title="Peak Hours"
              subtitle="Net sales by day & hour · last 4 weeks"
              icon={Clock}
            >
              <Heatmap heat={data.heat} />
            </Card>

            <Card
              title="Receivables"
              subtitle="Unpaid invoices, oldest first"
              icon={HandCoins}
              action={
                data.receivable.rows.length > 0 ? (
                  <LinkButton onClick={() => navigate('transactions')}>Receipts</LinkButton>
                ) : undefined
              }
            >
              <Receivables data={data.receivable} salesNameOf={salesNameOf} />
            </Card>

            <Card
              className="lg:col-span-2 xl:col-span-3"
              title="Stock Alerts"
              icon={TriangleAlert}
              action={<LinkButton onClick={() => navigate('products')}>Manage items</LinkButton>}
            >
              <StockAlerts out={data.stock.out} low={data.stock.low} />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- Komponen kecil ---------- */

function Card({
  title,
  subtitle,
  icon: Icon,
  action,
  className = '',
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: typeof Package;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs ${className}`}>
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

function KpiCard({
  icon: Icon,
  label,
  value,
  change,
  compareLabel,
  hint,
  emphasis,
  tone = 'neutral',
  onClick,
}: {
  icon: typeof Package;
  label: string;
  value: string;
  change?: number | null;
  compareLabel?: string;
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
      className={`rounded-xl border p-3.5 text-left ${border} ${onClick ? 'transition hover:shadow-sm' : ''}`}
    >
      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
        <Icon className="h-3.5 w-3.5 text-slate-400" />
        {label}
      </p>
      <p className="mt-1 truncate text-lg font-bold text-slate-900" title={value}>
        {value}
      </p>
      {change !== undefined && (
        <p className="mt-1 text-[11px]" title={compareLabel}>
          <ChangeBadge change={change} />
        </p>
      )}
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
    </Wrapper>
  );
}

function ChangeBadge({ change }: { change: number | null }) {
  if (change === null) {
    return (
      <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
        <TrendingUp className="h-3 w-3" /> New
      </span>
    );
  }
  const pctText = `${Math.abs(Math.round(change * 100))}%`;
  if (Math.abs(change) < 0.005) {
    return (
      <span className="inline-flex items-center gap-0.5 font-medium text-slate-500">
        <Minus className="h-3 w-3" /> Stable
      </span>
    );
  }
  return change > 0 ? (
    <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
      <TrendingUp className="h-3 w-3" /> up {pctText}
    </span>
  ) : (
    <span className="inline-flex items-center gap-0.5 font-semibold text-rose-700">
      <TrendingDown className="h-3 w-3" /> down {pctText}
    </span>
  );
}

const TONE_STYLE = {
  critical: { icon: OctagonAlert, color: 'text-rose-600', bg: 'bg-rose-50', label: 'Critical' },
  warning: { icon: TriangleAlert, color: 'text-amber-600', bg: 'bg-amber-50', label: 'Warning' },
  good: { icon: CircleCheck, color: 'text-emerald-600', bg: 'bg-emerald-50', label: 'Good' },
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
        All good. Nothing needs attention yet.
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
          {expanded ? 'Show less' : `Show all (${insights.length})`}
        </button>
      )}
    </div>
  );
}

function TrendChart({
  points,
  bucket,
  compareLabel,
}: {
  points: TrendPoint[];
  bucket: BucketUnit;
  compareLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const rawMax = Math.max(0, ...points.map((p) => Math.max(p.value, p.previous)));
  const max = niceMax(rawMax);
  const hasData = rawMax > 0;
  const labelStep = points.length > 16 ? Math.ceil(points.length / 10) : bucket === 'hour' ? 3 : 1;
  const hovered = hover !== null ? points[hover] : null;

  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-[11px] text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" /> This period
        </span>
        {compareLabel && (
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full bg-slate-400" /> Comparison ({compareLabel.replace(/^vs /, '')})
          </span>
        )}
      </div>

      <div className="relative h-52 pl-11" onMouseLeave={() => setHover(null)}>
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
            const prevH = (p.previous / max) * 100;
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
                {p.previous > 0 && (
                  <span
                    className="absolute left-1/2 h-0.5 w-[85%] max-w-8 -translate-x-1/2 rounded-full bg-slate-400 ring-2 ring-white"
                    style={{ bottom: `calc(${prevH}% - 1px)` }}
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
              <p className="text-slate-500">Not yet</p>
            ) : (
              <>
                <p className="mt-1 flex justify-between gap-2 text-slate-700">
                  <span>This period</span>
                  <span className="font-semibold">{formatCurrency(hovered.value)}</span>
                </p>
                <p className="flex justify-between gap-2 text-slate-500">
                  <span>{hovered.trxCount} transactions</span>
                </p>
              </>
            )}
            {compareLabel && (
              <p className="mt-0.5 flex justify-between gap-2 text-slate-500">
                <span>Comparison</span>
                <span>{formatCurrency(hovered.previous)}</span>
              </p>
            )}
          </div>
        )}

        {!hasData && (
          <div className="absolute inset-0 left-11 flex items-center justify-center text-xs text-slate-400">
            No sales in this period yet.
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
        <summary className="cursor-pointer select-none">View as table</summary>
        <div className="mt-2 max-h-48 overflow-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-200">
                <th className="py-1">{bucket === 'hour' ? 'Hour' : bucket === 'month' ? 'Month' : 'Date'}</th>
                <th className="py-1 text-right">Transactions</th>
                <th className="py-1 text-right">Net Sales</th>
                {compareLabel && <th className="py-1 text-right">Comparison</th>}
              </tr>
            </thead>
            <tbody>
              {points
                .filter((p) => p.value > 0 || p.previous > 0)
                .map((p) => (
                  <tr key={p.key} className="border-b border-slate-50 text-slate-700">
                    <td className="py-1">{p.title}</td>
                    <td className="py-1 text-right">{p.trxCount}</td>
                    <td className="py-1 text-right">{formatCurrency(p.value)}</td>
                    {compareLabel && (
                      <td className="py-1 text-right">{formatCurrency(p.previous)}</td>
                    )}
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
}: {
  rows: RankRow[];
  total: number;
  detail: (row: RankRow) => string;
  empty: string;
  highlightId?: string;
}) {
  if (rows.length === 0) {
    return <p className="py-6 text-center text-xs text-slate-400">{empty}</p>;
  }
  const max = rows[0].value || 1;
  return (
    <ol className="space-y-2.5">
      {rows.map((row, i) => {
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
  );
}

function PaymentMix({ rows }: { rows: { method: PaymentMethod; amount: number }[] }) {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  if (total === 0) {
    return <p className="py-6 text-center text-xs text-slate-400">No payments yet.</p>;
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
    return <p className="py-6 text-center text-xs text-slate-400">No data for the last 4 weeks.</p>;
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
            <span className="text-slate-400">Hover / tap a cell for details</span>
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
        No receivables. All invoices are paid.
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
                {row.ageDays === 0 ? 'today' : `${row.ageDays} days`}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StockAlerts({ out, low }: { out: Product[]; low: Product[] }) {
  if (out.length === 0 && low.length === 0) {
    return (
      <div className="flex items-center gap-2 py-3 text-xs text-slate-500">
        <CircleCheck className="h-5 w-5 text-emerald-500" />
        All products are well stocked.
      </div>
    );
  }
  const rows = [
    ...out.map((p) => ({ p, status: 'out' as const })),
    ...low.map((p) => ({ p, status: 'low' as const })),
  ].slice(0, 12);
  return (
    <div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {rows.map(({ p, status }) => (
          <div
            key={p.id}
            className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs ${
              status === 'out' ? 'bg-rose-50' : 'bg-amber-50'
            }`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {status === 'out' ? (
                <OctagonAlert className="h-3.5 w-3.5 shrink-0 text-rose-600" aria-label="Out of stock" />
              ) : (
                <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Low stock" />
              )}
              <span className="truncate font-medium text-slate-800">{p.name}</span>
            </span>
            <span className="shrink-0 font-semibold text-slate-900">
              {status === 'out' ? 'Out of stock' : `${formatNumber(p.stock)} left`}
            </span>
          </div>
        ))}
      </div>
      {out.length + low.length > rows.length && (
        <p className="mt-2 text-[11px] text-slate-500">
          +{out.length + low.length - rows.length} more products
        </p>
      )}
    </div>
  );
}
