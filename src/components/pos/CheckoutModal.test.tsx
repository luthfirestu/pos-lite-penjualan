import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db, type Product } from '../../db/schema';
import { usePosStore } from '../../stores/posStore';
import { CheckoutModal } from './CheckoutModal';

const product: Product = {
  id: 'tea',
  name: 'Tea',
  sku: 'TEA-001',
  categoryId: 'drinks',
  price: 10000,
  cost: 3000,
  stock: 10,
  lowStockThreshold: 1,
  trackStock: true,
  variants: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
  syncStatus: 'synced',
};

function resetStore() {
  usePosStore.setState({
    items: [],
    orderDiscountAmount: 0,
    orderNote: '',
    customerName: '',
    activeTicketId: null,
    activeTicketLabel: '',
    lastCompletedTransaction: null,
  });
}

describe('checkout payment flows', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    resetStore();
    await db.products.add(product);
    usePosStore.getState().addToCart(product);
  });

  it('rejects underpaid cash and records change after a valid payment', async () => {
    const user = userEvent.setup();
    render(<CheckoutModal isOpen onClose={vi.fn()} />);

    const cashInput = screen.getByRole('spinbutton');
    await user.clear(cashInput);
    await user.type(cashInput, '9999');
    await user.click(screen.getByRole('button', { name: 'Confirm Payment' }));

    expect(
      await screen.findByText('Cash tendered is less than total amount.')
    ).toBeInTheDocument();
    expect(await db.transactions.count()).toBe(0);

    await user.clear(cashInput);
    await user.type(cashInput, '12000');
    await user.click(screen.getByRole('button', { name: 'Confirm Payment' }));

    await screen.findByText('Payment Completed');
    const transaction = await db.transactions.toCollection().first();
    expect(transaction?.payments).toEqual([
      {
        method: 'cash',
        amount: 10000,
        tenderedAmount: 12000,
        changeAmount: 2000,
        paidAt: transaction?.createdAt,
      },
    ]);
    expect(usePosStore.getState().items).toHaveLength(0);
  });

  it('validates split payments and checks out with cash and QRIS portions', async () => {
    const user = userEvent.setup();
    render(<CheckoutModal isOpen onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Split Payment' }));

    const amounts = screen.getAllByRole('spinbutton');
    await user.clear(amounts[0]);
    await user.type(amounts[0], '4000');
    await user.clear(amounts[1]);
    await user.type(amounts[1], '5000');
    await user.click(screen.getByRole('button', { name: 'Confirm Payment' }));
    expect(
      await screen.findByText('Split payment total is less than total amount.')
    ).toBeInTheDocument();
    expect(await db.transactions.count()).toBe(0);

    await user.clear(amounts[1]);
    await user.type(amounts[1], '6000');
    await user.click(screen.getByRole('button', { name: 'Confirm Payment' }));
    await screen.findByText('Payment Completed');

    const transaction = await waitFor(() => db.transactions.toCollection().first());
    expect(transaction?.payments).toMatchObject([
      { method: 'cash', amount: 4000 },
      { method: 'qris', amount: 6000 },
    ]);
  });

  it('creates an unpaid invoice with Pay Later', async () => {
    const user = userEvent.setup();
    render(<CheckoutModal isOpen onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Pay Later' }));
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }));

    await screen.findByText('Invoice Created (Not Paid)');
    const transaction = await waitFor(() => db.transactions.toCollection().first());
    expect(transaction?.payments).toEqual([]);
    expect(screen.getByText('QRIS Payment')).toBeInTheDocument();
    expect(screen.getAllByText('Not Paid').length).toBeGreaterThan(0);
  });
});
