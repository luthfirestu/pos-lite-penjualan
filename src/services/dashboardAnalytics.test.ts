import { describe, expect, it } from 'vitest';
import type { Product, TransactionRecord } from '../db/schema';
import {
  buildInsights,
  buildTrend,
  computeMetrics,
  getPeriod,
  inRange,
  percentChange,
  rankProducts,
  receivables,
  stockAlerts,
} from './dashboardAnalytics';

function trx(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: 'trx',
    receiptNo: 'R-1',
    items: [
      {
        lineId: 'coffee__base',
        productId: 'coffee',
        productName: 'Coffee',
        unitPrice: 50000,
        unitCost: 20000,
        qty: 2,
        discountAmount: 0,
      },
    ],
    subtotal: 100000,
    discountTotal: 0,
    taxAmount: 0,
    total: 100000,
    totalCost: 40000,
    payments: [{ method: 'cash', amount: 100000 }],
    status: 'completed',
    refundedAmount: 0,
    createdAt: new Date(2026, 11, 15, 10).toISOString(),
    updatedAt: new Date(2026, 11, 15, 10).toISOString(),
    syncStatus: 'synced',
    ...overrides,
  };
}

function product(overrides: Partial<Product>): Product {
  return {
    id: 'p',
    name: 'P',
    sku: 'P',
    categoryId: 'c',
    price: 10000,
    cost: 5000,
    stock: 10,
    lowStockThreshold: 3,
    trackStock: true,
    variants: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    syncStatus: 'synced',
    ...overrides,
  };
}

const NOW = new Date(2026, 11, 15, 14, 30);

describe('getPeriod', () => {
  it('compares today with yesterday up to the same time of day', () => {
    const p = getPeriod('today', NOW);
    expect(p.current.from).toEqual(new Date(2026, 11, 15));
    expect(p.previous.from).toEqual(new Date(2026, 11, 14));
    expect(p.previous.to).toEqual(new Date(2026, 11, 14, 14, 30));
    expect(p.bucket).toBe('hour');
  });

  it('compares month-to-date with the same number of days last month', () => {
    const p = getPeriod('month', NOW);
    expect(p.current.from).toEqual(new Date(2026, 11, 1));
    expect(p.previous.from).toEqual(new Date(2026, 10, 1));
    expect(p.previous.to).toEqual(new Date(2026, 10, 16));
  });

  it('builds 7-day windows ending today', () => {
    const p = getPeriod('7d', NOW);
    expect(p.current.from).toEqual(new Date(2026, 11, 9));
    expect(p.current.to).toEqual(new Date(2026, 11, 16));
    expect(p.previous.from).toEqual(new Date(2026, 11, 2));
    expect(inRange(new Date(2026, 11, 8, 23).toISOString(), p.current)).toBe(false);
    expect(inRange(new Date(2026, 11, 8, 23).toISOString(), p.previous)).toBe(true);
  });
  it('uses a free date range and compares with the same length before it', () => {
    const p = getPeriod('custom', NOW, {
      custom: { from: new Date(2025, 0, 10), to: new Date(2025, 0, 19) },
    });
    expect(p.current.from).toEqual(new Date(2025, 0, 10));
    expect(p.current.to).toEqual(new Date(2025, 0, 20));
    expect(p.previous.from).toEqual(new Date(2024, 11, 31));
    expect(p.previous.to).toEqual(new Date(2025, 0, 10));
    expect(p.bucket).toBe('day');
  });

  it('treats a single custom date as one day per hour', () => {
    const d = new Date(2024, 5, 3);
    const p = getPeriod('custom', NOW, { custom: { from: d, to: d } });
    expect(p.current.to).toEqual(new Date(2024, 5, 4));
    expect(p.bucket).toBe('hour');
  });

  it('covers a whole year per month', () => {
    const p = getPeriod('year', NOW, { year: 2024 });
    expect(p.current.from).toEqual(new Date(2024, 0, 1));
    expect(p.current.to).toEqual(new Date(2025, 0, 1));
    expect(p.previous.from).toEqual(new Date(2023, 0, 1));
    expect(p.bucket).toBe('month');
  });

  it('covers all time from the oldest transaction without comparison', () => {
    const p = getPeriod('all', NOW, { earliest: new Date(2023, 3, 18) });
    expect(p.current.from).toEqual(new Date(2023, 3, 1));
    expect(p.current.to).toEqual(new Date(2026, 11, 16));
    expect(p.hasComparison).toBe(false);
    const trend = buildTrend([], [], p, NOW);
    expect(trend).toHaveLength(45);
    expect(trend[0].title).toBe('April 2023');
  });
});

describe('metrics', () => {
  it('excludes refunded sales and ignores bonus lines in items sold', () => {
    const m = computeMetrics([
      trx({
        items: [
          ...trx({}).items,
          {
            lineId: 'coffee__bonus',
            productId: 'coffee',
            productName: 'Coffee (Bonus)',
            unitPrice: 0,
            unitCost: 20000,
            qty: 1,
            discountAmount: 0,
          },
        ],
      }),
      trx({ id: 'r', status: 'refunded', total: 30000 }),
      trx({ id: 'unpaid', payments: [] }),
    ]);
    expect(m.netSales).toBe(200000);
    expect(m.trxCount).toBe(2);
    expect(m.avgTicket).toBe(100000);
    expect(m.itemsSold).toBe(4);
    expect(m.refundTotal).toBe(30000);
    expect(m.collected).toBe(100000);
    expect(m.margin).toBeCloseTo(0.6);
  });

  it('reports null change when the previous period was empty', () => {
    expect(percentChange(100, 0)).toBeNull();
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(150, 100)).toBeCloseTo(0.5);
  });
});

describe('trend', () => {
  it('buckets today by hour and yesterday as the comparison', () => {
    const period = getPeriod('today', NOW);
    const points = buildTrend(
      [trx({ createdAt: new Date(2026, 11, 15, 10, 5).toISOString() })],
      [trx({ createdAt: new Date(2026, 11, 14, 10, 50).toISOString(), total: 40000 })],
      period,
      NOW
    );
    expect(points).toHaveLength(24);
    expect(points[10].value).toBe(100000);
    expect(points[10].previous).toBe(40000);
    expect(points[16].future).toBe(true);
  });
});

describe('receivables & stock', () => {
  it('ages unpaid invoices and flags those older than a week', () => {
    const r = receivables(
      [
        trx({ id: 'old', payments: [], createdAt: new Date(2026, 10, 1).toISOString() }),
        trx({ id: 'new', payments: [{ method: 'cash', amount: 40000 }] }),
        trx({ id: 'paid' }),
      ],
      NOW
    );
    expect(r.rows.map((row) => row.trx.id)).toEqual(['old', 'new']);
    expect(r.total).toBe(160000);
    expect(r.overdueCount).toBe(1);
    expect(r.aging[2]).toMatchObject({ count: 1, total: 100000 });
  });

  it('separates out-of-stock from low-stock products', () => {
    const s = stockAlerts([
      product({ id: 'a', name: 'A', stock: 0 }),
      product({ id: 'b', name: 'B', stock: 2 }),
      product({ id: 'c', name: 'C', stock: 9 }),
      product({ id: 'd', name: 'D', stock: 0, trackStock: false }),
    ]);
    expect(s.out.map((p) => p.id)).toEqual(['a']);
    expect(s.low.map((p) => p.id)).toEqual(['b']);
  });
});

describe('insights', () => {
  it('puts critical alerts first and explains a sales drop', () => {
    const period = getPeriod('7d', NOW);
    const current = computeMetrics([trx({ total: 50000, totalCost: 20000 })]);
    const previous = computeMetrics([trx({}), trx({ id: 'b' })]);
    const insights = buildInsights({
      period,
      current,
      previous,
      topProduct: rankProducts([trx({})], new Map())[0],
      salesRanking: [],
      receivable: receivables([], NOW),
      stock: { out: [product({ name: 'Gula', stock: 0 })], low: [] },
      slow: [],
      unprofitable: [],
      idleSales: [],
      staleTickets: [],
      syncErrors: 0,
      syncPending: 0,
      formatCurrency: (v) => String(v),
    });
    expect(insights[0].id).toBe('stock-out');
    const drop = insights.find((i) => i.id === 'sales-trend');
    expect(drop?.title).toContain('down 75%');
    expect(drop?.detail).toContain('Fewer transactions');
  });
});
