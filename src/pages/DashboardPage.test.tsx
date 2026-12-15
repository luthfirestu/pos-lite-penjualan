import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db, type TransactionRecord } from '../db/schema';
import { useAuthStore } from '../stores/authStore';
import { DashboardPage } from './DashboardPage';

function makeTransaction(overrides: Partial<TransactionRecord>): TransactionRecord {
  const now = new Date().toISOString();
  return {
    id: 'trx-1',
    receiptNo: 'TRX-1',
    salesId: 'usr-budi',
    salesName: 'Budi',
    items: [
      {
        lineId: 'coffee__base',
        productId: 'coffee',
        productName: 'Kopi Susu',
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
    createdAt: now,
    updatedAt: now,
    syncStatus: 'synced',
    ...overrides,
  };
}

describe('superuser dashboard', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    useAuthStore.setState({
      session: { userId: 'admin', username: 'admin', displayName: 'Admin', role: 'superuser' },
    });
  });

  it('summarises today, ranks sales and flags stock & receivables', async () => {
    const oldDate = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    await db.transactions.bulkAdd([
      makeTransaction({}),
      makeTransaction({ id: 'trx-2', receiptNo: 'TRX-2', salesId: 'usr-ani', salesName: 'Ani', total: 60000, subtotal: 60000 }),
      makeTransaction({
        id: 'trx-old',
        receiptNo: 'TRX-OLD',
        customerName: 'Toko Maju',
        payments: [],
        createdAt: oldDate,
        updatedAt: oldDate,
      }),
    ]);
    await db.products.add({
      id: 'gula',
      name: 'Gula Aren',
      sku: 'G',
      categoryId: 'c',
      price: 10000,
      cost: 4000,
      stock: 0,
      lowStockThreshold: 2,
      trackStock: true,
      variants: [],
      updatedAt: oldDate,
      syncStatus: 'synced',
    });

    const onNavigate = vi.fn();
    render(<DashboardPage onNavigate={onNavigate} />);

    await waitFor(() =>
      expect(screen.getByText('Net Sales', { selector: 'p' }).closest('div')).toHaveTextContent('160.000')
    );
    expect(screen.getByText('Transaksi', { selector: 'p' }).closest('div')).toHaveTextContent('2');
    expect(screen.getByText('Piutang (semua)').closest('button')).toHaveTextContent('100.000');

    const ranking = screen.getByText('Peringkat Sales').closest('section')!;
    expect(ranking).toHaveTextContent(/1\.\s*Budi/);
    expect(ranking).toHaveTextContent(/2\.\s*Ani/);

    expect(screen.getByText('1 produk stok habis')).toBeInTheDocument();
    expect(screen.getByText(/Piutang lewat 7 hari/)).toBeInTheDocument();
    expect(screen.getAllByText('Toko Maju').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByText('Piutang (semua)'));
    expect(onNavigate).toHaveBeenCalledWith('transactions');
  });

  it('shows the detailed report for the selected period', async () => {
    const lastMonth = new Date();
    lastMonth.setDate(1);
    lastMonth.setMonth(lastMonth.getMonth() - 1);
    await db.transactions.bulkAdd([
      makeTransaction({}),
      makeTransaction({
        id: 'trx-last-month',
        receiptNo: 'TRX-LM',
        total: 70000,
        createdAt: lastMonth.toISOString(),
      }),
    ]);

    render(<DashboardPage />);
    await userEvent.click(screen.getByRole('button', { name: /Laporan Detail/ }));
    await waitFor(() =>
      expect(screen.getAllByText('Net Sales')[0].parentElement).toHaveTextContent('100.000')
    );

    await userEvent.click(screen.getByRole('tab', { name: 'Bulan lalu' }));
    await waitFor(() =>
      expect(screen.getAllByText('Net Sales')[0].parentElement).toHaveTextContent('70.000')
    );
  });
});
