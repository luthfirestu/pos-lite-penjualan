import {
  db,
  type PaymentEntry,
  type TransactionRecord,
} from '../db/schema';

/**
 * Status pembayaran invoice, diturunkan dari pembayaran yang tercatat
 * (mirip Odoo). Transaksi lama selalu lunas karena dibayar saat checkout.
 */
export type PaymentState =
  | 'paid'
  | 'partial'
  | 'unpaid'
  | 'refunded'
  | 'cancelled';

export function getAmountPaid(trx: TransactionRecord): number {
  return trx.payments.reduce((sum, p) => sum + Math.max(0, p.amount), 0);
}

export function getAmountDue(trx: TransactionRecord): number {
  if (trx.status === 'refunded') return 0;
  return Math.max(0, trx.total - getAmountPaid(trx));
}

export function getPaymentState(trx: TransactionRecord): PaymentState {
  const paid = getAmountPaid(trx);
  if (trx.status === 'refunded') return paid > 0 ? 'refunded' : 'cancelled';
  if (paid >= trx.total) return 'paid';
  return paid > 0 ? 'partial' : 'unpaid';
}

export function paymentStateLabel(state: PaymentState): string {
  switch (state) {
    case 'paid':
      return 'Lunas';
    case 'partial':
      return 'Dibayar Sebagian';
    case 'unpaid':
      return 'Belum Dibayar';
    case 'refunded':
      return 'Refund';
    case 'cancelled':
      return 'Dibatalkan';
  }
}

/** Kelas warna badge status (Tailwind). */
export function paymentStateBadgeClass(state: PaymentState): string {
  switch (state) {
    case 'paid':
      return 'bg-emerald-100 text-emerald-800';
    case 'partial':
      return 'bg-sky-100 text-sky-800';
    case 'unpaid':
      return 'bg-amber-100 text-amber-800';
    case 'refunded':
      return 'bg-rose-100 text-rose-700';
    case 'cancelled':
      return 'bg-slate-200 text-slate-700';
  }
}

export interface RegisterPaymentInput {
  method: PaymentEntry['method'];
  amount: number;
  referenceNo?: string;
  confirmedBy?: string;
  /** Path foto bukti bayar (dari saveProofLocally). Wajib. */
  proofPath: string;
}

/**
 * Sales mengonfirmasi pembayaran untuk invoice yang belum lunas.
 * Nominal dibatasi sebesar sisa tagihan; perubahan masuk antrean sync.
 */
export async function registerPayment(
  trxId: string,
  input: RegisterPaymentInput
): Promise<TransactionRecord> {
  const amount = Math.round(Number(input.amount) || 0);
  if (amount <= 0) {
    throw new Error('Jumlah pembayaran harus lebih dari nol.');
  }
  const proofPath = input.proofPath?.trim();
  if (!proofPath) {
    throw new Error('Bukti bayar wajib diunggah.');
  }

  let updated!: TransactionRecord;
  await db.transaction('rw', db.transactions, db.syncQueue, async () => {
    const trx = await db.transactions.get(trxId);
    if (!trx || trx.isDeleted) throw new Error('Invoice tidak ditemukan.');
    if (trx.status === 'refunded') {
      throw new Error('Invoice sudah di-refund atau dibatalkan.');
    }
    const due = getAmountDue(trx);
    if (due <= 0) throw new Error('Invoice sudah lunas.');
    if (amount > due) {
      throw new Error('Jumlah pembayaran melebihi sisa tagihan.');
    }

    const now = new Date().toISOString();
    const entry: PaymentEntry = {
      method: input.method,
      amount,
      paidAt: now,
    };
    const ref = input.referenceNo?.trim();
    if (ref) entry.referenceNo = ref;
    if (input.confirmedBy) entry.confirmedBy = input.confirmedBy;
    entry.proofPath = proofPath;

    updated = {
      ...trx,
      payments: [...trx.payments, entry],
      updatedAt: now,
      syncStatus: 'pending',
    };

    await db.transactions.put(updated);
    await db.syncQueue.add({
      entity: 'transactions',
      entityId: updated.id,
      action: 'upsert',
      payload: updated,
      status: 'pending',
      updatedAt: now,
      createdAt: now,
    });
  });

  return updated;
}
