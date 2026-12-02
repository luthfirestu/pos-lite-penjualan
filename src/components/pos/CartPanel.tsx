import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Minus,
  Plus,
  Trash2,
  BookmarkPlus,
  CreditCard,
  ShoppingCart,
  Tag,
  StickyNote,
  FolderOpen,
} from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type DiscountPreset, type SoldBy } from '../../db/schema';
import { calculateCartTotals, usePosStore } from '../../stores/posStore';

interface CartPanelProps {
  discounts?: DiscountPreset[];
  onOpenCheckout: () => void;
  onOpenTicketsModal: () => void;
  taxRate?: number;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

function roundToThreeDecimals(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

function formatQtyDisplay(qty: number, soldBy: SoldBy): string {
  if (soldBy === 'weight') {
    return String(roundToThreeDecimals(qty));
  }
  return String(Math.max(1, Math.round(qty)));
}

function sanitizeQtyInput(raw: string, soldBy: SoldBy): string {
  if (raw === '') return '';

  if (soldBy === 'weight') {
    const normalized = raw.replace(',', '.').replace(/[^0-9.]/g, '');
    if (!normalized) return '';
    const [intPart, ...decParts] = normalized.split('.');
    const cleanInt = intPart.replace(/^0+(?=\d)/, '') || '0';
    if (decParts.length === 0) return cleanInt;
    const cleanDec = decParts.join('').slice(0, 3);
    return `${cleanInt}.${cleanDec}`;
  }

  const digitsOnly = raw.replace(/[^0-9]/g, '');
  if (!digitsOnly) return '';
  return digitsOnly.replace(/^0+(?=\d)/, '') || '0';
}

export function CartPanel({
  discounts: discountsProp,
  onOpenCheckout,
  onOpenTicketsModal,
  taxRate = 0,
}: CartPanelProps) {
  const {
    items,
    orderDiscountAmount,
    orderNote,
    activeTicketLabel,
    updateQty,
    removeItem,
    setOrderDiscount,
    setOrderNote,
    clearCart,
    saveAsOpenTicket,
  } = usePosStore();

  const [selectedDiscountId, setSelectedDiscountId] = useState<string>('');
  const [ticketLabelInput, setTicketLabelInput] = useState('');
  const [showTicketInput, setShowTicketInput] = useState(false);
  const [savingTicket, setSavingTicket] = useState(false);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const editingLineIdsRef = useRef<Set<string>>(new Set());

  const liveDiscounts =
    useLiveQuery(async () => {
      if (discountsProp) return discountsProp;
      const list = await db.discounts.toArray();
      return list.filter((d) => !d.isDeleted);
    }, [discountsProp]) ?? [];

  const products =
    useLiveQuery(async () => {
      return db.products.toArray();
    }, []) ?? [];

  const openTicketsCount =
    useLiveQuery(async () => {
      const tickets = await db.openTickets.toArray();
      return tickets.filter((ticket) => !ticket.isDeleted).length;
    }, []) ?? 0;

  const productSoldByMap = useMemo(() => {
    const map = new Map<string, SoldBy>();
    for (const p of products) {
      map.set(p.id, p.soldBy ?? 'each');
    }
    return map;
  }, [products]);

  useEffect(() => {
    setQtyDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const item of items) {
        if (editingLineIdsRef.current.has(item.lineId) && prev[item.lineId] !== undefined) {
          next[item.lineId] = prev[item.lineId];
        } else {
          const soldBy = productSoldByMap.get(item.productId) ?? 'each';
          next[item.lineId] = formatQtyDisplay(item.qty, soldBy);
        }
      }
      return next;
    });
  }, [items, productSoldByMap]);

  const applyDirectQty = (lineId: string, nextQty: number, soldBy: SoldBy) => {
    const clamped =
      soldBy === 'weight'
        ? Math.max(0.001, roundToThreeDecimals(nextQty))
        : Math.max(1, Math.round(nextQty));
    const latestItems = usePosStore.getState().items;
    const currentQty = latestItems.find((i) => i.lineId === lineId)?.qty ?? clamped;
    const delta =
      soldBy === 'weight'
        ? roundToThreeDecimals(clamped - currentQty)
        : Math.round(clamped - currentQty);
    if (delta !== 0) {
      updateQty(lineId, delta);
    }
    setQtyDrafts((prev) => ({
      ...prev,
      [lineId]: formatQtyDisplay(clamped, soldBy),
    }));
  };

  const handleStep = (lineId: string, direction: -1 | 1, soldBy: SoldBy) => {
    const step = soldBy === 'weight' ? 0.5 : 1;
    const latestItems = usePosStore.getState().items;
    const currentItem = latestItems.find((i) => i.lineId === lineId);
    if (!currentItem) return;
    if (direction < 0 && currentItem.qty <= step) {
      applyDirectQty(lineId, soldBy === 'weight' ? 0.001 : 1, soldBy);
      return;
    }
    const delta =
      soldBy === 'weight'
        ? roundToThreeDecimals(direction * step)
        : direction * step;
    updateQty(lineId, delta);
  };

  const handleQtyFocus = (lineId: string) => {
    editingLineIdsRef.current.add(lineId);
  };

  const handleQtyInputChange = (
    lineId: string,
    rawValue: string,
    soldBy: SoldBy
  ) => {
    editingLineIdsRef.current.add(lineId);
    const sanitized = sanitizeQtyInput(rawValue, soldBy);
    setQtyDrafts((prev) => ({
      ...prev,
      [lineId]: sanitized,
    }));
  };

  const handleQtyInputBlur = (lineId: string, soldBy: SoldBy) => {
    editingLineIdsRef.current.delete(lineId);
    const draft = qtyDrafts[lineId] ?? '';
    const parsed = Number(draft);
    if (!draft || Number.isNaN(parsed) || parsed <= 0) {
      applyDirectQty(lineId, soldBy === 'weight' ? 0.001 : 1, soldBy);
      return;
    }
    applyDirectQty(lineId, parsed, soldBy);
  };

  const subtotal = useMemo(
    () =>
      items.reduce(
        (sum, item) =>
          sum + Math.max(0, item.unitPrice * item.qty - item.discountAmount),
        0
      ),
    [items]
  );

  const activeDiscount = useMemo(
    () => liveDiscounts.find((d) => d.id === selectedDiscountId) ?? null,
    [liveDiscounts, selectedDiscountId]
  );

  const effectiveOrderDiscount = useMemo(() => {
    if (!activeDiscount) {
      return Math.min(subtotal, Math.max(0, orderDiscountAmount));
    }
    const computed =
      activeDiscount.valueType === 'percent'
        ? Math.round((subtotal * activeDiscount.value) / 100)
        : Math.max(0, activeDiscount.value);
    return Math.min(subtotal, computed);
  }, [activeDiscount, subtotal, orderDiscountAmount]);

  const handleDiscountChange = (discountId: string) => {
    setSelectedDiscountId(discountId);
    if (!discountId) {
      setOrderDiscount(0);
      return;
    }

    const found = liveDiscounts.find((d) => d.id === discountId);
    if (!found) {
      setOrderDiscount(0);
      return;
    }

    const computed =
      found.valueType === 'percent'
        ? Math.round((subtotal * found.value) / 100)
        : Math.max(0, found.value);

    setOrderDiscount(Math.min(subtotal, computed));
  };

  const totals = calculateCartTotals(items, effectiveOrderDiscount, taxRate);

  const handleSaveTicket = async () => {
    if (items.length === 0 || savingTicket) return;
    setSavingTicket(true);
    try {
      await saveAsOpenTicket(ticketLabelInput || activeTicketLabel || undefined);
      setTicketLabelInput('');
      setShowTicketInput(false);
    } finally {
      setSavingTicket(false);
    }
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-200 bg-white shadow-xs">
      {/* Cart & Open Tickets Header */}
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-4 w-4 text-emerald-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Cart {activeTicketLabel ? `• ${activeTicketLabel}` : ''}
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenTicketsModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <FolderOpen className="h-3.5 w-3.5 text-amber-600" />
            <span>Tickets</span>
            {openTicketsCount > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {openTicketsCount}
              </span>
            )}
          </button>

          {items.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedDiscountId('');
                setQtyDrafts({});
                clearCart();
              }}
              title="Clear cart"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Cart Items */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-12 text-center">
            <ShoppingCart className="h-9 w-9 text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-500">
              Cart is empty
            </p>
            <p className="mt-0.5 text-xs text-slate-400">
              Tap an item on the left to add it to the order.
            </p>
          </div>
        ) : (
          items.map((item) => {
            const soldBy: SoldBy = productSoldByMap.get(item.productId) ?? 'each';
            const lineSubtotal = Math.max(
              0,
              item.unitPrice * item.qty - item.discountAmount
            );
            const displayQty =
              qtyDrafts[item.lineId] ?? formatQtyDisplay(item.qty, soldBy);

            return (
              <div
                key={item.lineId}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 p-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {item.productName}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    {item.variantName && (
                      <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                        {item.variantName}
                      </span>
                    )}
                    <span>
                      @{formatCurrency(item.unitPrice)}
                      {soldBy === 'weight' ? ' / unit wt' : ''}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-emerald-700">
                    {formatCurrency(lineSubtotal)}
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleStep(item.lineId, -1, soldBy)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="text"
                    inputMode={soldBy === 'weight' ? 'decimal' : 'numeric'}
                    aria-label={`Quantity for ${item.productName}`}
                    value={displayQty}
                    onFocus={() => handleQtyFocus(item.lineId)}
                    onChange={(e) =>
                      handleQtyInputChange(item.lineId, e.target.value, soldBy)
                    }
                    onBlur={() => handleQtyInputBlur(item.lineId, soldBy)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      }
                    }}
                    className="h-7 w-16 rounded-lg border border-slate-200 bg-white px-1 text-center text-xs font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleStep(item.lineId, 1, soldBy)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(item.lineId)}
                    className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Discount, Note & Summary */}
      <div className="space-y-2.5 border-t border-slate-200 bg-slate-50/60 p-4">
        <div className="grid grid-cols-2 gap-2">
          <label className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
            <Tag className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <select
              value={selectedDiscountId}
              onChange={(e) => handleDiscountChange(e.target.value)}
              aria-label="Select discount"
              className="w-full min-w-0 truncate bg-transparent text-slate-900 focus:outline-none"
            >
              <option value="">No Discount</option>
              {liveDiscounts.map((disc) => (
                <option key={disc.id} value={disc.id}>
                  {disc.name} (
                  {disc.valueType === 'percent'
                    ? `${disc.value}%`
                    : formatCurrency(disc.value)}
                  )
                </option>
              ))}
            </select>
          </label>

          <label className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
            <StickyNote className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              type="text"
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              placeholder="Note..."
              className="w-full min-w-0 bg-transparent text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />
          </label>
        </div>

        <div className="space-y-1 text-xs text-slate-600">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{formatCurrency(totals.subtotal)}</span>
          </div>
          {totals.discountTotal > 0 && (
            <div className="flex justify-between text-rose-600">
              <span>Discount</span>
              <span>-{formatCurrency(totals.discountTotal)}</span>
            </div>
          )}
          {taxRate > 0 && (
            <div className="flex justify-between">
              <span>Tax ({Math.round(taxRate * 100)}%)</span>
              <span>{formatCurrency(totals.taxAmount)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
            <span>Total</span>
            <span className="text-emerald-700">
              {formatCurrency(totals.total)}
            </span>
          </div>
        </div>

        {showTicketInput && (
          <div className="flex gap-1.5">
            <input
              type="text"
              value={ticketLabelInput}
              onChange={(e) => setTicketLabelInput(e.target.value)}
              placeholder="Table / customer name (optional)"
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveTicket}
              disabled={savingTicket}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Save
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => {
              if (activeTicketLabel) {
                void handleSaveTicket();
              } else {
                setShowTicketInput((prev) => !prev);
              }
            }}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <BookmarkPlus className="h-4 w-4" />
            <span>Save Ticket</span>
          </button>

          <button
            type="button"
            disabled={items.length === 0}
            onClick={onOpenCheckout}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CreditCard className="h-4 w-4" />
            <span>Pay</span>
          </button>
        </div>
      </div>
    </div>
  );
}