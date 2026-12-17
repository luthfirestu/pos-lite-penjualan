import type { CartItem, FreeItemType } from '../db/schema';

export const FREE_ITEM_TYPES: FreeItemType[] = ['tester', 'gift', 'bonus'];

export const FREE_ITEM_LABELS: Record<FreeItemType, string> = {
  tester: 'Tester',
  gift: 'Gift',
  bonus: 'Bonus',
};

/** Jenis barang gratis sebuah baris, atau null bila baris berbayar biasa. */
export function freeTypeOf(
  item: Pick<CartItem, 'isBonus' | 'freeType' | 'lineId'>
): FreeItemType | null {
  if (item.freeType) return item.freeType;
  const isFree = item.isBonus ?? item.lineId.endsWith('__bonus');
  return isFree ? 'bonus' : null;
}

/** lineId baris gratis. Bonus memakai format lama supaya transaksi lama tetap cocok. */
export function freeLineId(productId: string, type: FreeItemType): string {
  return type === 'bonus' ? `${productId}__bonus` : `${productId}__${type}__bonus`;
}

/** Nama produk tanpa akhiran " (Bonus)" / " (Tester)" / " (Gift)". */
export function stripFreeSuffix(name: string): string {
  return name.replace(/ \((Bonus|Tester|Gift)\)$/, '');
}
