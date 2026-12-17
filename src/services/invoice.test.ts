import { describe, expect, it, vi } from 'vitest';
import type { TransactionRecord } from '../db/schema';
import { buildInvoiceData, invoiceFileName } from './invoice';
import { buildInvoicePdf } from './invoicePdf';

const trx: TransactionRecord = {
  id: 'trx-1',
  receiptNo: 'TRX-260101-0001',
  salesName: 'Budi',
  items: [
    {
      lineId: 'coffee',
      productId: 'coffee',
      productName: 'Coffee',
      variantName: 'Large',
      unitPrice: 10000,
      unitCost: 4000,
      qty: 2,
      discountAmount: 1000,
    },
  ],
  // subtotal tersimpan = setelah diskon item; discountTotal = item + order
  subtotal: 19000,
  discountTotal: 1500,
  taxAmount: 0,
  total: 18500,
  totalCost: 8000,
  payments: [
    { method: 'cash', amount: 18500, tenderedAmount: 20000, changeAmount: 1500 },
  ],
  status: 'completed',
  refundedAmount: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  syncStatus: 'synced',
};

describe('invoice data', () => {
  it('splits product and order discounts without double counting', () => {
    const invoice = buildInvoiceData(trx);
    expect(invoice.subtotal).toBe(20000);
    expect(invoice.productDiscount).toBe(1000);
    expect(invoice.orderDiscount).toBe(500);
    expect(invoice.subtotal - invoice.productDiscount - invoice.orderDiscount).toBe(
      invoice.total
    );
    expect(invoice.totalChange).toBe(1500);
    expect(invoice.amountDue).toBe(0);
    expect(invoice.salesName).toBe('Budi');
    expect(invoice.lines[0].description).toBe('Coffee (Large)');
    expect(invoiceFileName(invoice)).toBe('Invoice-TRX-260101-0001.pdf');
    expect(invoice.customerName).toBeUndefined();
    expect(buildInvoiceData({ ...trx, customerName: '  Siti  ' }).customerName).toBe(
      'Siti'
    );
  });

  it('builds a PDF document', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const doc = await buildInvoicePdf(
      buildInvoiceData({
        ...trx,
        customerName: 'Siti Aminah',
        status: 'refunded',
        refundedAmount: 18500,
      })
    );
    const output = doc.output();
    expect(output.startsWith('%PDF')).toBe(true);
    expect(output).toContain('TRX-260101-0001');
    expect(output).toContain('Siti Aminah');
    expect(output).toContain('REFUND');
    expect(output).not.toContain('Pembayaran QRIS');

    const unpaidPdf = (
      await buildInvoicePdf(buildInvoiceData({ ...trx, payments: [] }))
    ).output();
    expect(unpaidPdf).toContain('BELUM DIBAYAR');
    expect(unpaidPdf).toContain('Pembayaran QRIS');
    vi.unstubAllGlobals();
  });
});
