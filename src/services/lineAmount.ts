import type { CartItem } from '../db/schema';

/** Harga kotor satu baris (sebelum diskon item), mengikuti satuan harganya. */
export function lineGrossOf(
  item: Pick<CartItem, 'unitPrice' | 'qty' | 'priceUnit' | 'weightKg'>
): number {
  if (item.priceUnit === 'kg') {
    return Math.round(item.unitPrice * (item.weightKg ?? 0));
  }
  return item.unitPrice * item.qty;
}

/** Format berat kg ala Indonesia, mis. 3,4 kg. */
export function formatKg(value: number): string {
  return `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(value)} kg`;
}

/** Teks qty satu baris, mis. "2 pcs • 3,4 kg" (per kg) atau "2" (per pcs). */
export function lineQtyLabel(
  item: Pick<CartItem, 'qty' | 'priceUnit' | 'weightKg'>,
  separator = ' • '
): string {
  if (item.priceUnit === 'kg') {
    return `${item.qty} pcs${separator}${formatKg(item.weightKg ?? 0)}`;
  }
  return String(item.qty);
}
