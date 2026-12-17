import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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

  it('summarises this month, ranks sales and flags receivables (no stock alerts)', async () => {
    // 40 hari lalu selalu jatuh di luar "Bulan ini".
    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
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
      expect(screen.getByText('Penjualan Bersih', { selector: 'p' }).closest('div')).toHaveTextContent('160.000')
    );
    expect(screen.getByText('Transaksi', { selector: 'p' }).closest('div')).toHaveTextContent('2');
    expect(screen.getByText('Piutang (semua)').closest('button')).toHaveTextContent('100.000');

    const ranking = screen.getByText('Peringkat Sales').closest('section')!;
    expect(ranking).toHaveTextContent(/1\.\s*Budi/);
    expect(ranking).toHaveTextContent(/2\.\s*Ani/);

    expect(screen.queryByText(/out of stock/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Piutang lebih dari 7 hari/)).toBeInTheDocument();
    expect(screen.getAllByText('Toko Maju').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByText('Piutang (semua)'));
    expect(onNavigate).toHaveBeenCalledWith('transactions');
  });

  it('shows report details on the same page and follows the selected period', async () => {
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
    expect(screen.queryByRole('button', { name: /Detailed Report/ })).not.toBeInTheDocument();
    const netSales = () => screen.getByText('Penjualan Bersih', { selector: 'p' }).closest('div');
    await waitFor(() => expect(netSales()).toHaveTextContent('100.000'));
    expect(screen.getByText('Penjualan per Produk').closest('section')).toHaveTextContent('Kopi Susu');
    expect(screen.getByText('Barang Gratis').closest('section')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Semua waktu' }));
    await waitFor(() => expect(netSales()).toHaveTextContent('170.000'));

    // Custom membuka pop-up; periode baru berlaku setelah Apply.
    await userEvent.click(screen.getByRole('tab', { name: 'Pilih tanggal' }));
    const dialog = screen.getByRole('dialog', { name: 'Rentang tanggal' });
    expect(netSales()).toHaveTextContent('170.000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Terapkan' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(netSales()).toHaveTextContent('100.000'));
  });

  it('opens the PDF export with every product ticked', async () => {
    const base = {
      sku: '',
      categoryId: 'c',
      price: 10000,
      cost: 4000,
      stock: 10,
      lowStockThreshold: 2,
      trackStock: true,
      variants: [],
      updatedAt: new Date().toISOString(),
      syncStatus: 'synced' as const,
    };
    await db.products.bulkAdd([
      { ...base, id: 'kopi', name: 'Kopi' },
      { ...base, id: 'teh', name: 'Teh' },
    ]);

    render(<DashboardPage />);
    await userEvent.click(await screen.findByRole('button', { name: /PDF/ }));
    const dialog = screen.getByRole('dialog');
    const allBox = within(dialog).getByRole('checkbox', { name: 'Semua produk' });
    await waitFor(() => expect(within(dialog).getByRole('checkbox', { name: 'Teh' })).toBeChecked());
    expect(allBox).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Kopi' })).toBeChecked();
    expect(dialog).toHaveTextContent('Semua 2 produk');

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Teh' }));
    expect(allBox).not.toBeChecked();
    expect(dialog).toHaveTextContent('1 dari 2 dipilih');

    await userEvent.click(allBox);
    expect(within(dialog).getByRole('checkbox', { name: 'Teh' })).toBeChecked();

    await userEvent.click(allBox);
    expect(within(dialog).getByRole('checkbox', { name: 'Kopi' })).not.toBeChecked();
    expect(within(dialog).getByRole('button', { name: /Unduh PDF/ })).toBeDisabled();
  });

  it('opens the bonus card to list every free item given this period', async () => {
    await db.transactions.add(
      makeTransaction({
        customerName: 'Toko Maju',
        items: [
          ...makeTransaction({}).items,
          {
            lineId: 'coffee__bonus',
            productId: 'coffee',
            productName: 'Kopi Susu (Bonus)',
            unitPrice: 0,
            unitCost: 20000,
            qty: 2,
            discountAmount: 0,
            isBonus: true,
            freeType: 'bonus',
          },
          {
            lineId: 'coffee__tester__bonus',
            productId: 'coffee',
            productName: 'Kopi Susu (Tester)',
            unitPrice: 0,
            unitCost: 20000,
            qty: 1,
            discountAmount: 0,
            isBonus: true,
            freeType: 'tester',
          },
        ],
      })
    );

    render(<DashboardPage />);
    const card = await screen.findByRole('button', { name: /Bonus & Barang Gratis/ });
    await waitFor(() => expect(card).toHaveTextContent('3 item'));
    expect(card).toHaveTextContent('Bonus 2');
    expect(card).toHaveTextContent('Tester 1');

    await userEvent.click(card);
    const dialog = screen.getByRole('dialog', { name: 'Detail bonus dan barang gratis' });
    expect(dialog).toHaveTextContent('TRX-1');
    expect(dialog).toHaveTextContent('Budi → Toko Maju');
    expect(dialog).not.toHaveTextContent('HPP');
    expect(within(dialog).queryByRole('button', { name: /Berita Acara/ })).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: /^Tester/ }));
    expect(dialog).toHaveTextContent('Ditampilkan 1 item');
  });

  it('has no separate Excel or Berita Acara buttons in the header', async () => {
    render(<DashboardPage />);
    expect(await screen.findByRole('button', { name: /PDF/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Excel/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Berita Acara/ })).not.toBeInTheDocument();
  });
});
