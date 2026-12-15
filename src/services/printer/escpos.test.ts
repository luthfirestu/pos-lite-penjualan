import { describe, expect, it } from 'vitest';
import type { TransactionRecord } from '../../db/schema';
import { buildEscPosBytes, buildReceiptText } from './escpos';

const transaction: TransactionRecord = {
  id: 'trx-1',
  receiptNo: 'TRX-260101-1234',
  items: [
    {
      lineId: 'coffee__large__nomod',
      productId: 'coffee',
      productName: 'Coffee',
      variantName: 'Large',
      unitPrice: 15000,
      unitCost: 5000,
      qty: 2,
      discountAmount: 1000,
    },
  ],
  subtotal: 29000,
  discountTotal: 1000,
  taxAmount: 0,
  total: 29000,
  totalCost: 10000,
  payments: [
    { method: 'cash', amount: 29000, changeAmount: 1000 },
    { method: 'qris', amount: 0 },
  ],
  status: 'completed',
  refundedAmount: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  syncStatus: 'synced',
};

describe('receipt printer formatting', () => {
  it('formats variant, discounts, payments and change in the receipt', () => {
    const text = buildReceiptText(transaction, {
      storeName: 'Kedai Kopi',
      address: 'Jakarta',
      footerNote: 'Sampai jumpa',
      paperWidthChars: 32,
    });

    expect(text).toContain('KEDAI KOPI');
    expect(text).toContain('Coffee (Large)');
    expect(text).toContain('2 x Rp15.000');
    expect(text).toContain('Item discount');
    expect(text).toContain('Product discount');
    expect(text).toContain('Rp30.000');
    expect(text).toContain('Subtotal');
    expect(text).toContain('discount');
    expect(text).toContain('Paid (CASH)');
    expect(text).toContain('Change');
    expect(text).toContain('Sampai jumpa');
  });

  it('wraps receipt text with ESC/POS initialization and partial-cut bytes', () => {
    const text = 'Test receipt';
    const bytes = buildEscPosBytes(text);
    const encodedText = new TextEncoder().encode(text);

    expect(Array.from(bytes.slice(0, 2))).toEqual([0x1b, 0x40]);
    expect(Array.from(bytes.slice(2, 2 + encodedText.length))).toEqual(
      Array.from(encodedText)
    );
    expect(Array.from(bytes.slice(-4))).toEqual([0x1d, 0x56, 0x41, 0x10]);
  });
});
