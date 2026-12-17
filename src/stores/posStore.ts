import { create } from 'zustand';
import {
  db,
  type CartItem,
  type FreeItemType,
  type ModifierOption,
  type OpenTicket,
  type PaymentEntry,
  type PriceUnit,
  type Product,
  type ProductVariant,
  type SalesChannel,
  type TransactionRecord,
} from '../db/schema';
import { lineGrossOf } from '../services/lineAmount';
import { FREE_ITEM_LABELS, freeLineId } from '../services/freeItem';
import { receiptCodeFor } from '../auth/session';
import { getCurrentSession } from './authStore';

interface CheckoutInput {
  payments: PaymentEntry[];
  taxRate?: number;
  note?: string;
  shiftId?: string;
  customerId?: string;
}

/** Satuan harga baris. priceUnit 'kg' wajib disertai weightKg (berat total). */
export interface LinePricing {
  priceUnit: PriceUnit;
  weightKg?: number;
}

interface CartSnapshot {
  items: CartItem[];
  orderDiscountAmount: number;
  orderNote: string;
  customerName: string;
  activeTicketId: string | null;
  activeTicketLabel: string;
}

const EMPTY_CART: CartSnapshot = {
  items: [],
  orderDiscountAmount: 0,
  orderNote: '',
  customerName: '',
  activeTicketId: null,
  activeTicketLabel: '',
};

interface PosState {
  /** Mode kasir yang sedang aktif: menentukan channel transaksi saat checkout. */
  channel: SalesChannel;
  /** Keranjang mode lain yang sedang disimpan sementara (superuser bisa pindah mode). */
  parkedCarts: Partial<Record<SalesChannel, CartSnapshot>>;
  items: CartItem[];
  orderDiscountAmount: number;
  orderNote: string;
  customerName: string;
  activeTicketId: string | null;
  activeTicketLabel: string;
  lastCompletedTransaction: TransactionRecord | null;

  addToCart: (
    product: Product,
    variant?: ProductVariant,
    modifier?: ModifierOption,
    customQty?: number,
    unitPrice?: number,
    pricing?: LinePricing
  ) => void;
  /** Tambah barang gratis (Rp 0) untuk berita acara: bonus, tester, atau gift. */
  addFreeItem: (product: Product, type: FreeItemType, qty?: number) => void;
  updateQty: (lineId: string, delta: number) => void;
  setItemQty: (lineId: string, qty: number) => void;
  /** Ubah berat total (kg) baris yang harganya per kg. */
  setItemWeight: (lineId: string, weightKg: number) => void;
  setItemDiscount: (lineId: string, discountAmount: number) => void;
  setItemNote: (lineId: string, note: string) => void;
  removeItem: (lineId: string) => void;
  setOrderDiscount: (amount: number) => void;
  setOrderNote: (note: string) => void;
  setCustomerName: (name: string) => void;
  setActiveTicketLabel: (label: string) => void;
  clearCart: () => void;
  /** Pindah mode kasir. Keranjang tiap mode disimpan terpisah, tidak tercampur. */
  setChannel: (channel: SalesChannel) => void;
  /** Kosongkan semua keranjang (dipakai saat login / logout). */
  resetPos: () => void;

  saveAsOpenTicket: (label?: string) => Promise<OpenTicket | null>;
  loadOpenTicket: (ticket: OpenTicket) => void;
  deleteOpenTicket: (ticketId: string) => Promise<void>;

  checkout: (input: CheckoutInput) => Promise<TransactionRecord>;
  clearLastTransaction: () => void;
}

function generateId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${randomPart}`;
}

function formatShortDatePrefix(
  date = new Date(),
  salesCode?: string,
  channel: SalesChannel = 'sales'
): string {
  const y = date.getFullYear().toString().slice(-2);
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const head = channel === 'bazaar' ? 'BZR' : 'TRX';
  return salesCode ? `${head}-${y}${m}${d}-${salesCode}-` : `${head}-${y}${m}${d}-`;
}

/**
 * Nomor struk harian. Jika salesCode diisi, nomor urut dihitung per sales
 * (mis. TRX-261215-BUDI-0001) supaya tidak bentrok antar perangkat sales.
 * Transaksi bazaar memakai awalan BZR (mis. BZR-261215-GENERAL-0001).
 */
export async function generateDailyReceiptNo(
  date = new Date(),
  salesCode?: string,
  channel: SalesChannel = 'sales'
): Promise<string> {
  const prefix = formatShortDatePrefix(date, salesCode, channel);
  const existingTransactions = await db.transactions.toArray();

  let maxSeq = 0;
  for (const trx of existingTransactions) {
    if (!trx.receiptNo || !trx.receiptNo.startsWith(prefix)) continue;
    const suffix = trx.receiptNo.slice(prefix.length);
    const match = suffix.match(/^(\d+)/);
    if (match) {
      const seqNum = Number(match[1]);
      if (!Number.isNaN(seqNum) && seqNum > maxSeq) {
        maxSeq = seqNum;
      }
    }
  }

  const nextSeq = String(maxSeq + 1).padStart(4, '0');
  return `${prefix}${nextSeq}`;
}

function roundToThreeDecimals(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/**
 * Ganti jumlah butir baris. Untuk baris per kg, berat ikut diskalakan
 * memakai rata-rata berat per butir (bisa dikoreksi lewat setItemWeight).
 */
function withScaledWeight(item: CartItem, nextQty: number): CartItem {
  if (item.priceUnit !== 'kg' || item.qty <= 0 || nextQty <= 0) {
    return { ...item, qty: nextQty };
  }
  const perPiece = (item.weightKg ?? 0) / item.qty;
  return {
    ...item,
    qty: nextQty,
    weightKg: roundToThreeDecimals(perPiece * nextQty),
  };
}

export function calculateCartTotals(
  items: CartItem[],
  orderDiscountAmount: number,
  taxRate = 0
) {
  const grossItemsTotal = items.reduce(
    (sum, item) => sum + lineGrossOf(item),
    0
  );
  const itemDiscountsTotal = items.reduce(
    (sum, item) => sum + Math.max(0, item.discountAmount),
    0
  );
  const subtotalAfterItemDiscount = Math.max(
    0,
    grossItemsTotal - itemDiscountsTotal
  );
  const clampedOrderDiscount = Math.min(
    Math.max(0, orderDiscountAmount),
    subtotalAfterItemDiscount
  );
  const taxableAmount = Math.max(
    0,
    subtotalAfterItemDiscount - clampedOrderDiscount
  );
  const taxAmount = Math.round(taxableAmount * taxRate);
  const total = taxableAmount + taxAmount;
  const totalCost = items.reduce(
    (sum, item) => sum + item.unitCost * item.qty,
    0
  );

  return {
    grossItemsTotal,
    itemDiscountsTotal,
    discountTotal: itemDiscountsTotal + clampedOrderDiscount,
    clampedOrderDiscount,
    subtotal: subtotalAfterItemDiscount,
    taxAmount,
    total,
    totalCost,
  };
}

export const usePosStore = create<PosState>((set, get) => ({
  channel: 'sales',
  parkedCarts: {},
  items: [],
  orderDiscountAmount: 0,
  orderNote: '',
  customerName: '',
  activeTicketId: null,
  activeTicketLabel: '',
  lastCompletedTransaction: null,

  addToCart: (product, variant, modifier, customQty, customUnitPrice, pricing) => {
    const unitPrice =
      customUnitPrice !== undefined && Number.isFinite(customUnitPrice)
        ? Math.max(0, customUnitPrice)
        : product.price + (variant?.priceDelta ?? 0) + (modifier?.price ?? 0);
    const isPerKg = pricing?.priceUnit === 'kg';
    const weightToAdd = isPerKg
      ? roundToThreeDecimals(Math.max(0, pricing?.weightKg ?? 0))
      : 0;
    // Harga & satuannya ikut jadi bagian lineId: item sama dengan harga /
    // satuan berbeda = baris terpisah. Harga per kg yang sama digabung,
    // jumlah butir & beratnya diakumulasi.
    const lineId = [
      product.id,
      variant?.id ?? 'base',
      modifier?.id ?? 'nomod',
      `p${unitPrice}`,
      ...(isPerKg ? ['kg'] : []),
    ].join('__');
    const isWeight = !isPerKg && (product.soldBy ?? 'each') === 'weight';
    const rawQty = customQty !== undefined && customQty > 0 ? customQty : 1;
    const qtyToAdd = isWeight ? roundToThreeDecimals(rawQty) : Math.max(1, Math.round(rawQty));

    set((state) => {
      const existing = state.items.find((i) => i.lineId === lineId);
      if (existing) {
        const nextQty =
          existing.soldBy === 'weight'
            ? roundToThreeDecimals(existing.qty + qtyToAdd)
            : Math.round(existing.qty + qtyToAdd);
        return {
          items: state.items.map((i) =>
            i.lineId === lineId
              ? {
                  ...i,
                  qty: nextQty,
                  ...(isPerKg
                    ? { weightKg: roundToThreeDecimals((i.weightKg ?? 0) + weightToAdd) }
                    : {}),
                }
              : i
          ),
        };
      }

      const newItem: CartItem = {
        lineId,
        productId: product.id,
        productName: product.name,
        variantId: variant?.id,
        variantName: variant?.name,
        modifierId: modifier?.id,
        modifierName: modifier?.name,
        unitPrice,
        unitCost: product.cost,
        qty: qtyToAdd,
        // Baris per kg: qty = jumlah butir (bulat), berat di weightKg.
        soldBy: isPerKg ? 'each' : product.soldBy ?? 'each',
        ...(isPerKg ? { priceUnit: 'kg' as const, weightKg: weightToAdd } : {}),
        discountAmount: 0,
      };

      return { items: [...state.items, newItem] };
    });
  },

  addFreeItem: (product, type, qty = 1) => {
    const soldBy = product.soldBy ?? 'each';
    const rawQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
    const qtyToAdd =
      soldBy === 'weight' ? roundToThreeDecimals(rawQty) : Math.max(1, Math.round(rawQty));
    const lineId = freeLineId(product.id, type);
    const productName = `${product.name} (${FREE_ITEM_LABELS[type]})`;

    set((state) => {
      const existing = state.items.find((i) => i.lineId === lineId);
      if (existing) {
        const nextQty =
          existing.soldBy === 'weight'
            ? roundToThreeDecimals(existing.qty + qtyToAdd)
            : Math.round(existing.qty + qtyToAdd);
        return {
          items: state.items.map((i) =>
            i.lineId === lineId
              ? { ...i, qty: nextQty, unitPrice: 0, productName, isBonus: true, freeType: type }
              : i
          ),
        };
      }
      const newItem: CartItem = {
        lineId,
        productId: product.id,
        productName,
        unitPrice: 0,
        unitCost: product.cost,
        qty: qtyToAdd,
        soldBy,
        discountAmount: 0,
        isBonus: true,
        freeType: type,
      };
      return { items: [...state.items, newItem] };
    });
  },

  updateQty: (lineId, delta) => {
    set((state) => {
      const nextItems = state.items
        .map((item) => {
          if (item.lineId !== lineId) return item;
          const nextQty =
            item.soldBy === 'weight'
              ? roundToThreeDecimals(item.qty + delta)
              : Math.round(item.qty + delta);
          return withScaledWeight(item, nextQty);
        })
        .filter((item) => item.qty > 0);
      return { items: nextItems };
    });
  },

  setItemQty: (lineId, qty) => {
    set((state) => {
      const target = state.items.find((i) => i.lineId === lineId);
      const safeQty =
        target?.soldBy === 'weight'
          ? roundToThreeDecimals(qty)
          : Math.round(qty);
      if (safeQty <= 0) {
        return { items: state.items.filter((i) => i.lineId !== lineId) };
      }
      return {
        items: state.items.map((i) =>
          i.lineId === lineId ? withScaledWeight(i, safeQty) : i
        ),
      };
    });
  },

  setItemWeight: (lineId, weightKg) => {
    set((state) => ({
      items: state.items.map((i) =>
        i.lineId === lineId && i.priceUnit === 'kg'
          ? { ...i, weightKg: roundToThreeDecimals(Math.max(0, weightKg)) }
          : i
      ),
    }));
  },

  setItemDiscount: (lineId, discountAmount) => {
    set((state) => ({
      items: state.items.map((i) => {
        if (i.lineId !== lineId) return i;
        const maxDiscount = lineGrossOf(i);
        return {
          ...i,
          discountAmount: Math.min(Math.max(0, discountAmount), maxDiscount),
        };
      }),
    }));
  },

  setItemNote: (lineId, note) => {
    set((state) => ({
      items: state.items.map((i) =>
        i.lineId === lineId ? { ...i, note } : i
      ),
    }));
  },

  removeItem: (lineId) => {
    set((state) => ({
      items: state.items.filter((i) => i.lineId !== lineId),
    }));
  },

  setOrderDiscount: (amount) => {
    set({ orderDiscountAmount: Math.max(0, amount) });
  },

  setOrderNote: (note) => {
    set({ orderNote: note });
  },

  setCustomerName: (name) => {
    set({ customerName: name });
  },

  setActiveTicketLabel: (label) => {
    set({ activeTicketLabel: label });
  },

  clearCart: () => {
    set({
      items: [],
      orderDiscountAmount: 0,
      orderNote: '',
      customerName: '',
      activeTicketId: null,
      activeTicketLabel: '',
    });
  },

  setChannel: (channel) => {
    const state = get();
    if (state.channel === channel) return;
    const current: CartSnapshot = {
      items: state.items,
      orderDiscountAmount: state.orderDiscountAmount,
      orderNote: state.orderNote,
      customerName: state.customerName,
      activeTicketId: state.activeTicketId,
      activeTicketLabel: state.activeTicketLabel,
    };
    const restored = state.parkedCarts[channel] ?? EMPTY_CART;
    set({
      channel,
      parkedCarts: { ...state.parkedCarts, [state.channel]: current, [channel]: undefined },
      ...restored,
    });
  },

  resetPos: () => {
    set({ ...EMPTY_CART, channel: 'sales', parkedCarts: {} });
  },

  saveAsOpenTicket: async (customLabel) => {
    const {
      items,
      orderDiscountAmount,
      orderNote,
      customerName,
      activeTicketId,
      activeTicketLabel,
      channel,
    } = get();
    if (items.length === 0) return null;

    const now = new Date().toISOString();
    const ticketId = activeTicketId ?? generateId('tkt');
    const session = getCurrentSession();
    const label =
      customLabel?.trim() ||
      activeTicketLabel.trim() ||
      `Pesanan ${now.slice(11, 16)}`;

    const ticket: OpenTicket = {
      id: ticketId,
      label,
      salesId: session?.userId,
      salesName: session?.displayName,
      ...(channel === 'bazaar' ? { channel } : {}),
      customerName: customerName.trim() || undefined,
      items,
      discountAmount: orderDiscountAmount,
      note: orderNote || undefined,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'pending',
    };

    await db.transaction('rw', db.openTickets, db.syncQueue, async () => {
      await db.openTickets.put(ticket);
      await db.syncQueue.add({
        entity: 'openTickets',
        entityId: ticket.id,
        action: 'upsert',
        payload: ticket,
        status: 'pending',
        updatedAt: now,
        createdAt: now,
      });
    });

    get().clearCart();
    return ticket;
  },

  loadOpenTicket: (ticket) => {
    set({
      items: ticket.items,
      orderDiscountAmount: ticket.discountAmount,
      orderNote: ticket.note ?? '',
      customerName: ticket.customerName ?? '',
      activeTicketId: ticket.id,
      activeTicketLabel: ticket.label,
    });
  },

  deleteOpenTicket: async (ticketId) => {
    const now = new Date().toISOString();
    await db.transaction('rw', db.openTickets, db.syncQueue, async () => {
      await db.openTickets.delete(ticketId);
      await db.syncQueue.add({
        entity: 'openTickets',
        entityId: ticketId,
        action: 'delete',
        payload: { id: ticketId, isDeleted: true, updatedAt: now },
        status: 'pending',
        updatedAt: now,
        createdAt: now,
      });
    });

    if (get().activeTicketId === ticketId) {
      set({ activeTicketId: null, activeTicketLabel: '' });
    }
  },

  checkout: async ({ payments, taxRate = 0, note, shiftId, customerId }) => {
    const {
      items,
      orderDiscountAmount,
      orderNote,
      customerName,
      activeTicketId,
      channel: activeChannel,
    } = get();
    if (items.length === 0) {
      throw new Error('Keranjang kosong.');
    }

    const totals = calculateCartTotals(items, orderDiscountAmount, taxRate);
    const checkoutDate = new Date();
    const now = checkoutDate.toISOString();
    const transactionId = generateId('trx');
    const session = getCurrentSession();
    // Akun bazaar selalu mencatat transaksi bazaar, apa pun mode yang tersimpan.
    const channel: SalesChannel =
      session?.role === 'bazaar' ? 'bazaar' : activeChannel;
    if (channel === 'sales' && !customerName.trim()) {
      throw new Error('Nama pelanggan wajib diisi sebelum checkout.');
    }

    const qtyByProduct = new Map<string, number>();
    for (const item of items) {
      qtyByProduct.set(
        item.productId,
        (qtyByProduct.get(item.productId) ?? 0) + item.qty
      );
    }

    let transactionRecord!: TransactionRecord;

    await db.transaction(
      'rw',
      [db.transactions, db.products, db.openTickets, db.syncQueue],
      async () => {
        const receiptNo = await generateDailyReceiptNo(
          checkoutDate,
          session ? receiptCodeFor(session) : undefined,
          channel
        );

        transactionRecord = {
          id: transactionId,
          receiptNo,
          shiftId,
          customerId,
          salesId: session?.userId,
          salesName: session?.displayName,
          channel,
          customerName: customerName.trim() || undefined,
          items,
          subtotal: totals.subtotal,
          discountTotal: totals.discountTotal,
          taxAmount: totals.taxAmount,
          total: totals.total,
          totalCost: totals.totalCost,
          // payments kosong = "Penawaran": dokumen dibuat berstatus Not Paid.
          payments: payments.map((p) => ({
            ...p,
            paidAt: p.paidAt ?? now,
            ...(session?.displayName && !p.confirmedBy
              ? { confirmedBy: session.displayName }
              : {}),
          })),
          status: 'completed',
          refundedAmount: 0,
          note: (note ?? orderNote) || undefined,
          createdAt: now,
          updatedAt: now,
          syncStatus: 'pending',
        };

        await db.transactions.add(transactionRecord);

        await db.syncQueue.add({
          entity: 'transactions',
          entityId: transactionRecord.id,
          action: 'upsert',
          payload: transactionRecord,
          status: 'pending',
          updatedAt: now,
          createdAt: now,
        });

        for (const [productId, soldQty] of qtyByProduct.entries()) {
          const product = await db.products.get(productId);
          if (!product) continue;

          const updatedProduct: Product = {
            ...product,
            stock: product.trackStock
              ? Math.max(0, roundToThreeDecimals(product.stock - soldQty))
              : product.stock,
            updatedAt: now,
            syncStatus: 'pending',
          };

          await db.products.put(updatedProduct);

          await db.syncQueue.add({
            entity: 'products',
            entityId: updatedProduct.id,
            action: 'upsert',
            payload: updatedProduct,
            status: 'pending',
            updatedAt: now,
            createdAt: now,
          });
        }

        if (activeTicketId) {
          await db.openTickets.delete(activeTicketId);
          await db.syncQueue.add({
            entity: 'openTickets',
            entityId: activeTicketId,
            action: 'delete',
            payload: { id: activeTicketId, isDeleted: true, updatedAt: now },
            status: 'pending',
            updatedAt: now,
            createdAt: now,
          });
        }
      }
    );

    set({
      items: [],
      orderDiscountAmount: 0,
      orderNote: '',
      customerName: '',
      activeTicketId: null,
      activeTicketLabel: '',
      lastCompletedTransaction: transactionRecord,
    });

    return transactionRecord;
  },

  clearLastTransaction: () => set({ lastCompletedTransaction: null }),
}));