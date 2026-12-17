import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { db, type TransactionRecord } from '../db/schema';
import { ReportsPage } from './ReportsPage';
import { useAuthStore } from '../stores/authStore';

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
    useAuthStore.setState({ session: null });
  });

  it('shows sales only their own sales and gives superusers a per-sales breakdown', async () => {
    await db.transactions.bulkAdd([
      makeTransaction({ id: 'trx-budi', salesId: 'usr-budi', salesName: 'Budi', total: 180000 }),
      makeTransaction({
        id: 'trx-ani',
        receiptNo: 'TRX-260101-ANI-0001',
        salesId: 'usr-ani',
        salesName: 'Ani',
        total: 50000,
      }),
    ]);

    useAuthStore.setState({
      session: { userId: 'usr-budi', username: 'budi', displayName: 'Budi', role: 'sales' },
    });
    const { unmount } = render(<ReportsPage />);
    await waitFor(() =>
      expect(screen.getByText('Penjualan Bersih').parentElement).toHaveTextContent('180.000')
    );
    expect(screen.queryByText('Penjualan per Sales')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Filter sales')).not.toBeInTheDocument();
    unmount();

    useAuthStore.setState({
      session: { userId: 'admin', username: 'admin', displayName: 'Admin', role: 'superuser' },
    });
    render(<ReportsPage />);
    await waitFor(() =>
      expect(screen.getAllByText('Penjualan Bersih')[0].parentElement).toHaveTextContent('230.000')
    );
    const breakdown = screen.getByText('Penjualan per Sales').closest('div')!.parentElement!;
    expect(breakdown).toHaveTextContent('Budi');
    expect(breakdown).toHaveTextContent('Ani');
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
      expect(screen.getByText('Penjualan Kotor').parentElement).toHaveTextContent(
        '180.000'
      )
    );
    expect(screen.getByText('Diskon').parentElement).toHaveTextContent(
      '20.000'
    );
    expect(screen.getByText('Refunds').parentElement).toHaveTextContent(
      '100.000'
    );
    expect(screen.getByText('Penjualan Bersih').parentElement).toHaveTextContent(
      '180.000'
    );
    expect(screen.queryByText(/Laba Kotor/)).not.toBeInTheDocument();

    expect(screen.getByText('Per Metode Pembayaran').parentElement).toHaveTextContent(
      /cash/i
    );
    expect(screen.queryByText(/qris/i)).not.toBeInTheDocument();
    expect(screen.getAllByText('Coffee')).toHaveLength(2);
    expect(screen.queryByText('Tea')).not.toBeInTheDocument();
  });

  it('uses current product names and reports bonus quantities separately', async () => {
    const product = {
      id: 'coffee',
      name: 'Coffee',
      sku: 'COF-001',
      categoryId: 'drinks',
      price: 100000,
      cost: 40000,
      stock: 5,
      lowStockThreshold: 1,
      trackStock: true,
      variants: [],
      updatedAt: '2026-01-01T00:00:00.000Z',
      syncStatus: 'synced' as const,
    };
    await db.products.add(product);
    await db.transactions.add(
      makeTransaction({
        items: [
          {
            lineId: 'coffee__base__nomod',
            productId: 'coffee',
            productName: 'Coffee',
            unitPrice: 100000,
            unitCost: 40000,
            qty: 2,
            discountAmount: 0,
          },
          {
            lineId: 'coffee__bonus',
            productId: 'coffee',
            productName: 'Coffee (Bonus)',
            unitPrice: 0,
            unitCost: 40000,
            qty: 1,
            discountAmount: 0,
          },
          {
            lineId: 'coffee__bonus-explicit',
            productId: 'coffee',
            productName: 'Coffee (Bonus)',
            unitPrice: 0,
            unitCost: 40000,
            qty: 2,
            discountAmount: 0,
            isBonus: true,
          },
        ],
      })
    );
    render(<ReportsPage />);

    await waitFor(() =>
      expect(screen.getAllByText('Coffee').length).toBeGreaterThan(0)
    );
    await db.products.put({ ...product, name: 'Renamed Coffee' });

    await waitFor(() =>
      expect(screen.getAllByText('Renamed Coffee').length).toBeGreaterThan(0)
    );
    expect(screen.queryByText('Coffee', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByText('Barang Gratis').parentElement).toHaveTextContent('3');
    expect(screen.getByText('Barang Gratis (Tester / Gift / Bonus)').parentElement).toHaveTextContent(
      'Renamed Coffee'
    );
    expect(screen.getByText('Barang Gratis (Tester / Gift / Bonus)').parentElement).toHaveTextContent(
      '3 item'
    );
    expect(screen.getByText('Terjual: 2 item')).toBeInTheDocument();
  });
});
