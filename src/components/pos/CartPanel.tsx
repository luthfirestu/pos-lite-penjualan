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
  User,
  FolderOpen,
  Gift,
  Search,
  X,
} from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  channelOf,
  db,
  type DiscountPreset,
  type FreeItemType,
  type Product,
  type SalesChannel,
  type SoldBy,
} from '../../db/schema';
import { calculateCartTotals, usePosStore } from '../../stores/posStore';
import { useAuthStore } from '../../stores/authStore';
import { formatKg, lineGrossOf } from '../../services/lineAmount';
import {
  FREE_ITEM_LABELS,
  FREE_ITEM_TYPES,
  freeTypeOf,
} from '../../services/freeItem';

interface CartPanelProps {
  /** Mode kasir: dipakai untuk memisahkan tiket open sales & bazaar. */
  mode?: SalesChannel;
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

function computeItemDiscountAmount(
  preset: DiscountPreset | undefined,
  lineGross: number
): number {
  if (!preset || lineGross <= 0) return 0;
  const raw =
    preset.valueType === 'percent'
      ? Math.round((lineGross * preset.value) / 100)
      : Math.max(0, preset.value);
  return Math.min(lineGross, raw);
}

export function CartPanel({
  mode = 'sales',
  discounts: discountsProp,
  onOpenCheckout,
  onOpenTicketsModal,
  taxRate = 0,
}: CartPanelProps) {
  const {
    items,
    orderDiscountAmount,
    orderNote,
    customerName,
    activeTicketLabel,
    updateQty,
    setItemWeight,
    setItemDiscount,
    removeItem,
    setOrderDiscount,
    setOrderNote,
    setCustomerName,
    clearCart,
    saveAsOpenTicket,
    addFreeItem,
  } = usePosStore();

  const currentUserId = useAuthStore((state) => state.session?.userId);
  // Mode sales: nama pelanggan wajib sebelum checkout.
  const requireCustomerName = mode === 'sales';
  const customerNameMissing = requireCustomerName && !customerName.trim();
  const [selectedDiscountId, setSelectedDiscountId] = useState<string>('');
  const [itemDiscountIds, setItemDiscountIds] = useState<Record<string, string>>(
    {}
  );
  const [ticketLabelInput, setTicketLabelInput] = useState('');
  const [showTicketInput, setShowTicketInput] = useState(false);
  const [savingTicket, setSavingTicket] = useState(false);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  /** Draft input berat (kg) baris harga-per-kg yang sedang diketik. */
  const [weightDrafts, setWeightDrafts] = useState<Record<string, string>>({});
  const editingLineIdsRef = useRef<Set<string>>(new Set());

  // Bonus modal state
  const [showBonusModal, setShowBonusModal] = useState(false);
  const [bonusSearch, setBonusSearch] = useState('');
  const [bonusQty, setBonusQty] = useState('1');
  const [freeType, setFreeType] = useState<FreeItemType>('tester');

  const liveDiscounts =
    useLiveQuery(async () => {
      if (discountsProp) return discountsProp;
      const list = await db.discounts.toArray();
      return list.filter((d) => !d.isDeleted);
    }, [discountsProp]) ?? [];

  const products =
    useLiveQuery(async () => {
      const list = await db.products.toArray();
      return list.filter((p) => !p.isDeleted);
    }, []) ?? [];

  const openTicketsCount =
    useLiveQuery(async () => {
      const tickets = await db.openTickets.toArray();
      return tickets.filter(
        (ticket) =>
          !ticket.isDeleted &&
          channelOf(ticket) === mode &&
          (ticket.salesId ?? 'admin') === (currentUserId ?? 'admin')
      ).length;
    }, [currentUserId, mode]) ?? 0;

  const productSoldByMap = useMemo(() => {
    const map = new Map<string, SoldBy>();
    for (const p of products) {
      map.set(p.id, p.soldBy ?? 'each');
    }
    return map;
  }, [products]);

  const filteredBonusProducts = useMemo(() => {
    const q = bonusSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
    );
  }, [products, bonusSearch]);

  const handleAddBonusProduct = (product: Product) => {
    const parsedQty = Number(bonusQty);
    addFreeItem(product, freeType, !Number.isNaN(parsedQty) && parsedQty > 0 ? parsedQty : 1);
    setShowBonusModal(false);
    setBonusSearch('');
    setBonusQty('1');
  };

  useEffect(() => {
    setQtyDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const item of items) {
        if (editingLineIdsRef.current.has(item.lineId) && prev[item.lineId] !== undefined) {
          next[item.lineId] = prev[item.lineId];
        } else {
          const soldBy =
            item.priceUnit === 'kg'
              ? 'each'
              : productSoldByMap.get(item.productId) ?? 'each';
          next[item.lineId] = formatQtyDisplay(item.qty, soldBy);
        }
      }
      return next;
    });
  }, [items, productSoldByMap]);

  useEffect(() => {
    for (const item of items) {
      const presetId = itemDiscountIds[item.lineId];
      const lineGross = lineGrossOf(item);

      if (presetId) {
        const preset = liveDiscounts.find((d) => d.id === presetId);
        const nextDisc = computeItemDiscountAmount(preset, lineGross);
        if (item.discountAmount !== nextDisc) {
          setItemDiscount(item.lineId, nextDisc);
        }
      } else if (item.discountAmount > lineGross) {
        setItemDiscount(item.lineId, lineGross);
      }
    }
  }, [items, itemDiscountIds, liveDiscounts, setItemDiscount]);

  const handleItemDiscountChange = (lineId: string, discountId: string) => {
    setItemDiscountIds((prev) => {
      const next = { ...prev };
      if (!discountId) {
        delete next[lineId];
      } else {
        next[lineId] = discountId;
      }
      return next;
    });

    const targetItem = items.find((i) => i.lineId === lineId);
    if (!targetItem) return;

    if (!discountId) {
      setItemDiscount(lineId, 0);
      return;
    }

    const preset = liveDiscounts.find((d) => d.id === discountId);
    const lineGross = lineGrossOf(targetItem);
    setItemDiscount(lineId, computeItemDiscountAmount(preset, lineGross));
  };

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

  const commitWeightDraft = (lineId: string) => {
    const draft = weightDrafts[lineId];
    setWeightDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    if (draft === undefined) return;
    const parsed = Number(draft);
    if (!draft || Number.isNaN(parsed) || parsed <= 0) return; // abaikan, pakai berat lama
    setItemWeight(lineId, parsed);
  };

  /** Akumulasi pcs & kg per item (baris harga per kg) untuk ringkasan berat. */
  const kgSummary = useMemo(() => {
    const map = new Map<string, { name: string; pcs: number; kg: number; lines: number }>();
    for (const item of items) {
      if (item.priceUnit !== 'kg') continue;
      const key = `${item.productId}__${item.variantId ?? ''}`;
      const prev = map.get(key);
      const name = item.variantName
        ? `${item.productName} (${item.variantName})`
        : item.productName;
      map.set(key, {
        name,
        pcs: (prev?.pcs ?? 0) + item.qty,
        kg: roundToThreeDecimals((prev?.kg ?? 0) + (item.weightKg ?? 0)),
        lines: (prev?.lines ?? 0) + 1,
      });
    }
    return [...map.values()];
  }, [items]);

  const subtotal = useMemo(
    () =>
      items.reduce(
        (sum, item) =>
          sum + Math.max(0, lineGrossOf(item) - item.discountAmount),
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
    <div className="relative flex h-full flex-col rounded-2xl border border-slate-200 bg-white shadow-xs">
      {/* Cart & Open Tickets Header */}
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-4 w-4 text-emerald-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Keranjang {activeTicketLabel ? `• ${activeTicketLabel}` : ''}
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowBonusModal(true)}
            title="Tambah barang gratis (bonus / tester / gift) untuk berita acara"
            className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-100"
          >
            <Gift className="h-3.5 w-3.5" />
            <span>+ Bonus</span>
          </button>

          <button
            type="button"
            onClick={onOpenTicketsModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <FolderOpen className="h-3.5 w-3.5 text-amber-600" />
            <span>Tiket</span>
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
                setItemDiscountIds({});
                setQtyDrafts({});
                clearCart();
              }}
              title="Kosongkan keranjang"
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
              Keranjang kosong
            </p>
            <p className="mt-0.5 text-xs text-slate-400">
              Tap item untuk menambahkannya ke pesanan.
            </p>
          </div>
        ) : (
          items.map((item) => {
            const isPerKg = item.priceUnit === 'kg';
            const soldBy: SoldBy = isPerKg
              ? 'each'
              : productSoldByMap.get(item.productId) ?? 'each';
            const lineFreeType = freeTypeOf(item);
            const isBonusLine = lineFreeType !== null;
            const lineGross = lineGrossOf(item);
            const lineSubtotal = Math.max(0, lineGross - item.discountAmount);
            const displayQty =
              qtyDrafts[item.lineId] ?? formatQtyDisplay(item.qty, soldBy);

            return (
              <div
                key={item.lineId}
                className={`space-y-2 rounded-xl border p-2.5 ${
                  isBonusLine
                    ? 'border-violet-200 bg-violet-50/60'
                    : 'border-slate-100 bg-slate-50/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">
                      {item.productName}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      {lineFreeType && (
                        <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
                          FREE / {FREE_ITEM_LABELS[lineFreeType].toUpperCase()}
                        </span>
                      )}
                      {item.variantName && (
                        <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                          {item.variantName}
                        </span>
                      )}
                      <span>
                        @{formatCurrency(item.unitPrice)}
                        {isPerKg ? '/kg' : soldBy === 'weight' ? ' / satuan berat' : ''}
                      </span>
                      {isPerKg && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          {item.qty} pcs • {formatKg(item.weightKg ?? 0)}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs">
                      <span className="font-semibold text-emerald-700">
                        {formatCurrency(lineSubtotal)}
                      </span>
                      {item.discountAmount > 0 && (
                        <span className="text-[11px] text-rose-600">
                          (-{formatCurrency(item.discountAmount)})
                        </span>
                      )}
                    </div>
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
                      onClick={() => {
                        setItemDiscountIds((prev) => {
                          const next = { ...prev };
                          delete next[item.lineId];
                          return next;
                        });
                        removeItem(item.lineId);
                      }}
                      className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isPerKg && (
                  <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-2 py-1 text-[11px] text-slate-600">
                    <span>Berat total</span>
                    <span className="flex items-center gap-1">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Total weight for ${item.productName}`}
                        value={
                          weightDrafts[item.lineId] ??
                          String(roundToThreeDecimals(item.weightKg ?? 0))
                        }
                        onChange={(e) =>
                          setWeightDrafts((prev) => ({
                            ...prev,
                            [item.lineId]: sanitizeQtyInput(e.target.value, 'weight'),
                          }))
                        }
                        onBlur={() => commitWeightDraft(item.lineId)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                        className="h-6 w-16 rounded-md border border-slate-200 px-1 text-center text-xs font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none"
                      />
                      <span>kg</span>
                    </span>
                  </label>
                )}

                {/* Per-Item Discount Selector */}
                {!isBonusLine && liveDiscounts.length > 0 && (
                  <label className="flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white px-2 py-1 text-[11px]">
                    <Tag className="h-3 w-3 shrink-0 text-emerald-600" />
                    <select
                      value={itemDiscountIds[item.lineId] ?? ''}
                      onChange={(e) =>
                        handleItemDiscountChange(item.lineId, e.target.value)
                      }
                      aria-label={`Discount for ${item.productName}`}
                      className="w-full min-w-0 truncate bg-transparent text-slate-700 focus:outline-none"
                    >
                      <option value="">Diskon Item (Tidak ada)</option>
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
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Akumulasi berat item yang dijual per kg */}
      {kgSummary.length > 0 && (
        <div className="border-t border-slate-200 bg-amber-50/60 px-4 py-2 text-xs">
          <p className="mb-1 font-semibold text-amber-900">Berat total per item</p>
          {kgSummary.map((row) => (
            <div key={row.name} className="flex justify-between gap-2 text-slate-700">
              <span className="truncate">{row.name}</span>
              <span className="shrink-0 font-semibold">
                {row.pcs} pcs • {formatKg(row.kg)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Discount, Note & Summary */}
      <div className="space-y-2.5 border-t border-slate-200 bg-slate-50/60 p-4">
        <label
          className={`flex min-w-0 items-center gap-1.5 rounded-lg border bg-white px-2.5 py-1.5 text-xs ${
            customerNameMissing && items.length > 0
              ? 'border-rose-300'
              : 'border-slate-200'
          }`}
        >
          <User className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <input
            type="text"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder={requireCustomerName ? 'Nama pelanggan (wajib)...' : 'Nama pelanggan...'}
            aria-label="Nama pelanggan"
            aria-required={requireCustomerName}
            required={requireCustomerName}
            maxLength={80}
            className="w-full min-w-0 bg-transparent text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
            <Tag className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <select
              value={selectedDiscountId}
              onChange={(e) => handleDiscountChange(e.target.value)}
              aria-label="Pilih diskon pesanan"
              className="w-full min-w-0 truncate bg-transparent text-slate-900 focus:outline-none"
            >
              <option value="">Diskon Pesanan</option>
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
              placeholder="Catatan..."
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
              <span>Diskon</span>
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
              placeholder="Nama meja / pelanggan (opsional)"
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveTicket}
              disabled={savingTicket}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Simpan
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
            <span>Simpan Tiket</span>
          </button>

          <button
            type="button"
            disabled={items.length === 0 || customerNameMissing}
            title={customerNameMissing ? 'Isi nama pelanggan dulu' : undefined}
            onClick={onOpenCheckout}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CreditCard className="h-4 w-4" />
            <span>Bayar</span>
          </button>
        </div>
      </div>

      {/* Bonus Product Modal */}
      {showBonusModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="flex items-center gap-2">
                <Gift className="h-4 w-4 text-emerald-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Tambah Barang Gratis (Rp 0)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowBonusModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 border-b border-slate-100 p-3">
              <div
                role="radiogroup"
                aria-label="Jenis barang gratis"
                className="grid grid-cols-3 gap-1.5"
              >
                {FREE_ITEM_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={freeType === type}
                    onClick={() => setFreeType(type)}
                    className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
                      freeType === type
                        ? 'border-emerald-500 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {FREE_ITEM_LABELS[type]}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <label className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={bonusSearch}
                    onChange={(e) => setBonusSearch(e.target.value)}
                    placeholder="Cari produk atau SKU..."
                    autoFocus
                    className="w-full rounded-lg border border-slate-200 py-1.5 pr-3 pl-8 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                </label>

                <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                  <span className="text-slate-500">Qty</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={bonusQty}
                    onChange={(e) =>
                      setBonusQty(e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.'))
                    }
                    className="w-14 bg-transparent text-right font-semibold text-slate-900 focus:outline-none"
                  />
                </label>
              </div>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
              {filteredBonusProducts.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">
                  Produk tidak ditemukan.
                </p>
              ) : (
                filteredBonusProducts.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => handleAddBonusProduct(product)}
                    className="flex w-full items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-left transition hover:border-emerald-300 hover:bg-emerald-50/60"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {product.name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        SKU: {product.sku || '-'}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                      Rp 0
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}