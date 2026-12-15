import { beforeEach, describe, expect, it } from 'vitest';
import { db, type TransactionRecord } from '../db/schema';
import {
  getAmountDue,
  getPaymentState,
  registerPayment,
} from './payment';

const unpaid: TransactionRecord = {
  id: 'trx-unpaid',
  receiptNo: 'TRX-261215-0001',
  items: [
    {
      lineId: 'coffee',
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
  payments: [],
  status: 'completed',
  refundedAmount: 0,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
  syncStatus: 'synced',
};

describe('payment status', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.transactions.add(unpaid);
  });

  it('derives states from recorded payments', () => {
    expect(getPaymentState(unpaid)).toBe('unpaid');
    expect(
      getPaymentState({ ...unpaid, payments: [{ method: 'cash', amount: 5000 }] })
    ).toBe('partial');
    expect(
      getPaymentState({ ...unpaid, payments: [{ method: 'qris', amount: 20000 }] })
    ).toBe('paid');
    expect(getPaymentState({ ...unpaid, status: 'refunded' })).toBe('cancelled');
    expect(getAmountDue({ ...unpaid, status: 'refunded' })).toBe(0);
  });

  it('registers partial then full payment and queues sync', async () => {
    const partial = await registerPayment(unpaid.id, {
      method: 'cash',
      amount: 5000,
      confirmedBy: 'Budi',
    });
    expect(getPaymentState(partial)).toBe('partial');
    expect(getAmountDue(partial)).toBe(15000);
    expect(partial.payments[0]).toMatchObject({
      method: 'cash',
      amount: 5000,
      confirmedBy: 'Budi',
    });
    expect(partial.payments[0].paidAt).toBeTruthy();

    await expect(
      registerPayment(unpaid.id, { method: 'qris', amount: 20000 })
    ).rejects.toThrow('exceeds the amount due');

    const paid = await registerPayment(unpaid.id, {
      method: 'qris',
      amount: 15000,
      referenceNo: ' QR-1 ',
    });
    expect(getPaymentState(paid)).toBe('paid');
    expect(paid.payments[1].referenceNo).toBe('QR-1');
    expect(await db.syncQueue.count()).toBe(2);
    await expect(
      registerPayment(unpaid.id, { method: 'cash', amount: 1 })
    ).rejects.toThrow('already fully paid');
  });
});
