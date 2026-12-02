import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { db, type TransactionRecord } from '../db/schema';
import { ReportsPage } from './ReportsPage';

function makeTransaction(
  overrides: Partial<TransactionRecord>
): TransactionRecord {
  return {
    id: 'trx-complete',
    receiptNo: 'TRX-260101-0001',
    items: [
      {
        lineId: 'coffee__base__nomod',
        productId: 'coffee',
        productName: 'Coffee',
        unitPrice: 100000,
        unitCost: 40000,
        qty: 2,
        discountAmount: 20000,
      },
    ],
    subtotal: 180000,
    discountTotal: 20000,
    taxAmount: 0,
    total: 180000,
    totalCost: 80000,
    payments: [{ method: 'cash', amount: 180000 }],
    status: 'completed',
    refundedAmount: 0,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    syncStatus: 'synced',
    ...overrides,
  };
}

describe('sales report aggregation', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });

  it('counts completed sales and excludes refunded sales from net and product totals', async () => {
    await db.transactions.bulkAdd([
      makeTransaction({}),
      makeTransaction({
        id: 'trx-refunded',
        receiptNo: 'TRX-260101-0002',
        items: [
          {
            lineId: 'tea__base__nomod',
            productId: 'tea',
            productName: 'Tea',
            unitPrice: 50000,
            unitCost: 20000,
            qty: 2,
            discountAmount: 0,
          },
        ],
        subtotal: 100000,
        total: 100000,
        totalCost: 40000,
        payments: [{ method: 'qris', amount: 100000 }],
        status: 'refunded',
        refundedAmount: 100000,
      }),
      makeTransaction({ id: 'trx-deleted', isDeleted: true }),
    ]);
    render(<ReportsPage />);

    await waitFor(() =>
      expect(screen.getByText('Gross Sales').parentElement).toHaveTextContent(
        '180.000'
      )
    );
    expect(screen.getByText('Discounts').parentElement).toHaveTextContent(
      '20.000'
    );
    expect(screen.getByText('Refunds').parentElement).toHaveTextContent(
      '100.000'
    );
    expect(screen.getByText('Net Sales').parentElement).toHaveTextContent(
      '180.000'
    );
    expect(
      screen.getByText('Gross Profit (Est.)').parentElement
    ).toHaveTextContent('100.000');

    expect(screen.getByText('By Payment Method').parentElement).toHaveTextContent(
      /cash/i
    );
    expect(screen.queryByText(/qris/i)).not.toBeInTheDocument();
    expect(screen.getAllByText('Coffee')).toHaveLength(2);
    expect(screen.queryByText('Tea')).not.toBeInTheDocument();
  });
});
