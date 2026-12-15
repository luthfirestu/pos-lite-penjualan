import type { PaymentMethod, TransactionRecord } from '../db/schema';
import {
  getAmountDue,
  getAmountPaid,
  getPaymentState,
  paymentStateLabel,
  type PaymentState,
} from './payment';

/** Identitas toko yang tampil di kepala invoice (layar & PDF). */
export const INVOICE_COMPANY = {
  name: 'POS Lite Penjualan',
  logoUrl: '/logo-ny.jpg',
  qrisImageUrl: '/qris-ny.jpg',
  qrisInstruction:
    'Scan the QRIS code with any e-wallet or mobile banking app to pay.',
  footerNote: 'Thank you for your purchase!',
};

export interface InvoiceLine {
  key: string;
  description: string;
  details: string[];
  qty: number;
  unitPrice: number;
  /** Harga kotor baris: qty x harga satuan (sebelum diskon item). */
  amount: number;
  discountAmount: number;
  isBonus: boolean;
}

export interface InvoicePayment {
  method: PaymentMethod;
  amount: number;
  tenderedAmount?: number;
  changeAmount?: number;
  referenceNo?: string;
  paidAt?: string;
  confirmedBy?: string;
}

export interface InvoiceData {
  number: string;
  date: Date;
  salesName: string;
  customerName?: string;
  status: PaymentState;
  statusLabel: string;
  lines: InvoiceLine[];
  /** Jumlah kotor semua baris (sebelum diskon apa pun). */
  subtotal: number;
  productDiscount: number;
  orderDiscount: number;
  taxAmount: number;
  total: number;
  payments: InvoicePayment[];
  totalChange: number;
  amountPaid: number;
  refundedAmount: number;
  amountDue: number;
  note?: string;
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatInvoiceDate(date: Date): string {
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function paymentMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'cash':
      return 'Cash';
    case 'qris':
      return 'QRIS';
    case 'transfer':
      return 'Bank Transfer';
    case 'card':
      return 'Card';
    default:
      return String(method).toUpperCase();
  }
}

export function buildInvoiceData(
  trx: TransactionRecord,
  salesName?: string
): InvoiceData {
  const lines: InvoiceLine[] = trx.items.map((item) => {
    const details: string[] = [];
    if (item.modifierName) details.push(item.modifierName);
    if (item.note) details.push(`Note: ${item.note}`);
    return {
      key: item.lineId,
      description: item.variantName
        ? `${item.productName} (${item.variantName})`
        : item.productName,
      details,
      qty: item.qty,
      unitPrice: item.unitPrice,
      amount: item.unitPrice * item.qty,
      discountAmount: Math.max(0, item.discountAmount),
      isBonus: Boolean(item.isBonus),
    };
  });

  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const productDiscount = lines.reduce(
    (sum, line) => sum + line.discountAmount,
    0
  );
  const orderDiscount = Math.max(0, trx.discountTotal - productDiscount);
  const totalChange = trx.payments.reduce(
    (sum, p) => sum + (p.changeAmount ?? 0),
    0
  );
  const status = getPaymentState(trx);

  return {
    number: trx.receiptNo,
    date: new Date(trx.createdAt),
    salesName: salesName ?? trx.salesName ?? '-',
    customerName: trx.customerName?.trim() || undefined,
    status,
    statusLabel: paymentStateLabel(status),
    lines,
    subtotal,
    productDiscount,
    orderDiscount,
    taxAmount: trx.taxAmount,
    total: trx.total,
    payments: trx.payments.map((p) => ({ ...p })),
    totalChange,
    refundedAmount: trx.refundedAmount ?? 0,
    amountPaid: getAmountPaid(trx),
    amountDue: getAmountDue(trx),
    note: trx.note?.trim() || undefined,
  };
}

/** Kotak pembayaran QRIS hanya tampil selama invoice masih ada sisa tagihan. */
export function showsQrisPayment(invoice: InvoiceData): boolean {
  return invoice.amountDue > 0;
}

export function formatPaidDate(iso: string | undefined, fallback: Date): string {
  const date = iso ? new Date(iso) : fallback;
  return date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function invoiceFileName(invoice: InvoiceData): string {
  const safeNumber = invoice.number.replace(/[^a-zA-Z0-9_-]+/g, '-');
  return `Invoice-${safeNumber}.pdf`;
}
