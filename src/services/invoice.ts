import type { PaymentMethod, PriceUnit, TransactionRecord } from '../db/schema';
import { lineGrossOf, lineQtyLabel } from './lineAmount';
import { FREE_ITEM_LABELS, freeTypeOf } from './freeItem';

function freeLabelOf(item: TransactionRecord['items'][number]): string | undefined {
  const type = freeTypeOf(item);
  return type ? `Item ${FREE_ITEM_LABELS[type]}` : undefined;
}
import {
  getAmountDue,
  getAmountPaid,
  getPaymentState,
  paymentStateLabel,
  type PaymentState,
} from './payment';

/** Identitas toko yang tampil di kepala invoice (layar & PDF). */
export const INVOICE_COMPANY = {
  name: 'PT Nyalindung',
  logoUrl: '/logo-ny.jpg',
  /** Poster QRIS lengkap (dipakai di layar checkout). */
  qrisImageUrl: '/qris-ny.jpg',
  /** Hanya kode QR-nya (tanpa ornamen poster), untuk invoice/quotation. */
  qrisCodeImageUrl: '/qris-code.jpg',
  qrisMerchantName: 'NYALINDUNG',
  qrisNmid: 'ID1024328530927',
  qrisInstruction:
    'Scan kode QRIS dengan e-wallet atau mobile banking untuk membayar.',
  footerNote: 'Terima kasih atas pembelian Anda!',
};

export interface InvoiceLine {
  key: string;
  description: string;
  details: string[];
  qty: number;
  /** Teks qty untuk ditampilkan, mis. "2" atau "2 pcs • 3,4 kg". */
  qtyLabel: string;
  priceUnit: PriceUnit;
  unitPrice: number;
  /** Harga kotor baris: qty (atau berat untuk harga per kg) x harga satuan, sebelum diskon item. */
  amount: number;
  discountAmount: number;
  isBonus: boolean;
  /** Label barang gratis, mis. "Tester item". Kosong untuk baris berbayar. */
  freeLabel?: string;
}

export interface InvoicePayment {
  method: PaymentMethod;
  amount: number;
  tenderedAmount?: number;
  changeAmount?: number;
  referenceNo?: string;
  paidAt?: string;
  confirmedBy?: string;
  proofPath?: string;
}

export type DocumentKind = 'invoice' | 'quotation';

export interface InvoiceData {
  /** Quotation = belum ada pembayaran sama sekali; jadi invoice setelah dibayar. */
  kind: DocumentKind;
  /** "Invoice" / "Penawaran" untuk judul dokumen. */
  kindLabel: string;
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
      return 'Tunai';
    case 'qris':
      return 'QRIS';
    case 'transfer':
      return 'Transfer Bank';
    case 'card':
      return 'Kartu';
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
    if (item.note) details.push(`Catatan: ${item.note}`);
    return {
      key: item.lineId,
      description: item.variantName
        ? `${item.productName} (${item.variantName})`
        : item.productName,
      details,
      qty: item.qty,
      qtyLabel: lineQtyLabel(item),
      priceUnit: item.priceUnit ?? 'pcs',
      unitPrice: item.unitPrice,
      amount: lineGrossOf(item),
      discountAmount: Math.max(0, item.discountAmount),
      isBonus: Boolean(item.isBonus),
      freeLabel: freeLabelOf(item),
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
  const kind: DocumentKind = status === 'unpaid' ? 'quotation' : 'invoice';

  return {
    kind,
    kindLabel: kind === 'quotation' ? 'Penawaran' : 'Invoice',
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
  return `${invoice.kindLabel}-${safeNumber}.pdf`;
}
