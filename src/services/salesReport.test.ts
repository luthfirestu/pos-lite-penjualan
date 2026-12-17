import { describe, expect, it } from 'vitest';
import type { CartItem, TransactionRecord } from '../db/schema';
import { buildSalesReportData, type SalesReportFilter } from './salesReport';

function line(overrides: Partial<CartItem>): CartItem {
  return {
    lineId: 'coffee__base',
    productId: 'coffee',
    productName: 'Coffee',
    unitPrice: 10000,
    unitCost: 4000,
    qty: 1,
    discountAmount: 0,
    ...overrides,
  };
}

function trx(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: 'trx-1',
    receiptNo: 'TRX-1',
    salesId: 'usr-budi',
    salesName: 'Budi',
    items: [],
    subtotal: 0,
    discountTotal: 0,
    taxAmount: 0,
    total: 0,
    totalCost: 0,
    payments: [],
    status: 'completed',
    refundedAmount: 0,
    createdAt: '2026-12-05T03:00:00.000Z',
    updatedAt: '2026-12-05T03:00:00.000Z',
    syncStatus: 'synced',
    ...overrides,
  };
}

const ALL_FREE: SalesReportFilter['freeTypes'] = ['tester', 'gift', 'bonus'];
const nameOf = (t: TransactionRecord) => t.salesName ?? '-';

const transactions: TransactionRecord[] = [
  trx({
    id: 'a',
    receiptNo: 'TRX-A',
    customerName: 'Sari',
    items: [
      line({ qty: 2 }),
      line({ lineId: 'tea__base', productId: 'tea', productName: 'Tea', unitPrice: 5000, qty: 1 }),
      line({ lineId: 'coffee__tester__bonus', productName: 'Coffee (Tester)', unitPrice: 0, qty: 1, isBonus: true, freeType: 'tester' }),
      line({ lineId: 'tea__bonus', productId: 'tea', productName: 'Tea (Bonus)', unitPrice: 0, qty: 3 }),
    ],
    subtotal: 25000,
    total: 25000,
    payments: [{ method: 'cash', amount: 25000 }],
  }),
  trx({
    id: 'b',
    receiptNo: 'TRX-B',
    items: [
      line({ lineId: 'coffee__gift__bonus', productName: 'Coffee (Gift)', unitPrice: 0, qty: 2, isBonus: true, freeType: 'gift' }),
    ],
  }),
  trx({
    id: 'old',
    createdAt: '2026-11-20T03:00:00.000Z',
    items: [line({ qty: 9 })],
    subtotal: 90000,
    total: 90000,
  }),
  trx({ id: 'refund', status: 'refunded', total: 7000, items: [line({})] }),
];

const december = {
  from: new Date('2026-12-01T00:00:00'),
  to: new Date('2027-01-01T00:00:00'),
};

describe('buildSalesReportData', () => {
  it('summarises sales and free goods for the period', () => {
    const data = buildSalesReportData(
      transactions,
      [],
      { range: december, productIds: [], freeTypes: ALL_FREE },
      nameOf
    );

    expect(data.summary.trxCount).toBe(1);
    expect(data.summary.netSales).toBe(25000);
    expect(data.summary.qtySold).toBe(3);
    expect(data.summary.refunds).toBe(7000);
    expect(data.summary.unpaid).toBe(0);
    expect(data.transactionRows.map((r) => r.receiptNo)).toEqual(['TRX-A']);
    expect(data.productRows.map((r) => [r.name, r.qty, r.revenue])).toEqual([
      ['Coffee', 2, 20000],
      ['Tea', 1, 5000],
    ]);
    expect(data.freeTotals).toMatchObject({ tester: 1, gift: 2, bonus: 3, all: 6 });
    const coffee = data.freeSummaryRows.find((r) => r.productId === 'coffee');
    expect(coffee?.qtyByType).toEqual({ tester: 1, gift: 2, bonus: 0 });
    expect(data.freeDetailRows[0]).toMatchObject({
      receiptNo: 'TRX-A',
      customerName: 'Sari',
      productName: 'Coffee',
      type: 'tester',
    });
  });

  it('filters by product and free type', () => {
    const data = buildSalesReportData(
      transactions,
      [],
      { range: december, productIds: ['coffee'], freeTypes: ['gift'] },
      nameOf
    );

    expect(data.allProducts).toBe(false);
    expect(data.productRows.map((r) => r.productId)).toEqual(['coffee']);
    expect(data.transactionRows[0]).toMatchObject({
      amount: 20000,
      itemsText: 'Coffee x2',
    });
    expect(data.freeDetailRows.map((r) => [r.productId, r.type, r.qty])).toEqual([
      ['coffee', 'gift', 2],
    ]);
    expect(data.summary.refunds).toBe(0);
  });

  it('includes everything when no period is set', () => {
    const data = buildSalesReportData(
      transactions,
      [],
      { range: null, productIds: [], freeTypes: ALL_FREE },
      nameOf
    );
    expect(data.summary.trxCount).toBe(2);
    expect(data.summary.qtySold).toBe(12);
  });
});
