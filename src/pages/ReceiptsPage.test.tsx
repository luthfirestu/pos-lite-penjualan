import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db, type Product, type TransactionRecord } from '../db/schema';
import { ReceiptsPage } from './ReceiptsPage';

const product: Product = {
  id: 'coffee',
  name: 'Coffee',
  sku: 'COF-001',
  categoryId: 'drinks',
  price: 10000,
  cost: 4000,
  stock: 3,
  lowStockThreshold: 1,
  trackStock: true,
  variants: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
  syncStatus: 'synced',
};

const transaction: TransactionRecord = {
  id: 'trx-1',
  receiptNo: 'TRX-260101-0001',
  items: [
    {
      lineId: 'coffee__base__nomod',
      productId: 'coffee',
      productName: 'Coffee',
      unitPrice: 10000,
      unitCost: 4000,
      qty: 2,
      discountAmount: 0,
    },
  ],
  subtotal: 20000,
  discountTotal: 0,
  taxAmount: 0,
  total: 20000,
  totalCost: 8000,
  payments: [{ method: 'cash', amount: 20000 }],
  status: 'completed',
  refundedAmount: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  syncStatus: 'synced',
};

describe('receipt management', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.products.add(product);
    await db.transactions.add(transaction);
  });

  it('searches by receipt and item name, then refunds and restores tracked stock', async () => {
    const user = userEvent.setup();
    render(<ReceiptsPage />);

    const search = screen.getByPlaceholderText('Search receipt no., customer or item...');
    await user.type(search, 'coffee');
    expect(await screen.findByText('TRX-260101-0001')).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'missing');
    expect(screen.getByText('No receipts recorded yet.')).toBeInTheDocument();
    await user.clear(search);

    await user.click(await screen.findByText('TRX-260101-0001'));
    await user.click(screen.getByRole('button', { name: 'Refund' }));

    await waitFor(async () => {
      expect(await db.transactions.get('trx-1')).toMatchObject({
        status: 'refunded',
        refundedAmount: 20000,
      });
      expect(await db.products.get('coffee')).toMatchObject({ stock: 5 });
      expect(await db.syncQueue.count()).toBe(2);
    });
    expect(await screen.findAllByText('Refunded')).toHaveLength(2);
  });

  it('shows original item prices and separates item and order discounts', async () => {
    await db.transactions.put({
      ...transaction,
      items: [
        {
          ...transaction.items[0],
          discountAmount: 1000,
        },
      ],
      subtotal: 19000,
      discountTotal: 1500,
      total: 18500,
    });

    render(<ReceiptsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByText('TRX-260101-0001'));

    expect(await screen.findByText(/Item discount:/)).toHaveTextContent(
      'Rp 1.000'
    );
    expect(
      screen.getByText((content) =>
        content.replace(/\u00a0/g, ' ').includes('2 x Rp 10.000')
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Product discount')).toBeInTheDocument();
    expect(screen.getByText('Discount')).toBeInTheDocument();
    expect(screen.getByText('Subtotal').parentElement).toHaveTextContent(
      'Rp 20.000'
    );
  });

  it('confirms payment for an unpaid invoice', async () => {
    await db.transactions.put({ ...transaction, payments: [] });
    const user = userEvent.setup();
    render(<ReceiptsPage />);

    await user.click(await screen.findByText('TRX-260101-0001'));
    expect(screen.getByText('QRIS Payment')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel Invoice' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Register Payment' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Payment' }));

    await waitFor(async () => {
      const saved = await db.transactions.get('trx-1');
      expect(saved?.payments).toMatchObject([{ method: 'qris', amount: 20000 }]);
    });
    expect(screen.queryByText('QRIS Payment')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Register Payment' })
    ).not.toBeInTheDocument();
  });
});
