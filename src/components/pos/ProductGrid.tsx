import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Search,
  Barcode,
  Layers,
  X,
  Minus,
  Plus,
  Package,
  Gift,
  Tag,
} from 'lucide-react';
import {
  db,
  type PosShape,
  type PriceUnit,
  type FreeItemType,
  type Product,
  type ProductVariant,
  type SalesChannel,
  type SoldBy,
} from '../../db/schema';
import { usePosStore } from '../../stores/posStore';
import { formatKg } from '../../services/lineAmount';
import { FREE_ITEM_LABELS, FREE_ITEM_TYPES } from '../../services/freeItem';

interface ProductGridProps {
  selectedCategoryId?: string;
  /** bazaar: harga patokan dari master Items, tanpa modal input harga. */
  mode?: SalesChannel;
}

/** Harga patokan bazaar = harga master Items (+ selisih varian). */
function fixedPriceOf(product: Product, variant?: ProductVariant): number {
  return product.price + (variant?.priceDelta ?? 0);
}

function getShapeBoxStyle(shape?: PosShape): {
  width: string;
  height: string;
  borderRadius: string;
} {
  switch (shape) {
    case 'circle':
      return { width: '44px', height: '44px', borderRadius: '9999px' };
    case 'pill':
      return { width: '56px', height: '44px', borderRadius: '9999px' };
    case 'square':
      return { width: '44px', height: '44px', borderRadius: '4px' };
    case 'rounded':
    default:
      return { width: '44px', height: '44px', borderRadius: '12px' };
  }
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
  return String(Math.max(0, Math.round(qty)));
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

export function ProductGrid({
  selectedCategoryId = 'all',
  mode = 'sales',
}: ProductGridProps) {
  const isBazaar = mode === 'bazaar';
  const addToCart = usePosStore((state) => state.addToCart);
  const addFreeItem = usePosStore((state) => state.addFreeItem);
  const updateQty = usePosStore((state) => state.updateQty);
  const removeItem = usePosStore((state) => state.removeItem);
  const cartItems = usePosStore((state) => state.items);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [variantModalProduct, setVariantModalProduct] = useState<Product | null>(
    null
  );
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [priceRequest, setPriceRequest] = useState<{
    product: Product;
    variant?: ProductVariant;
  } | null>(null);
  const [priceDraft, setPriceDraft] = useState('');
  const [priceUnit, setPriceUnit] = useState<PriceUnit>('pcs');
  const [pcsDraft, setPcsDraft] = useState('1');
  const [weightDraft, setWeightDraft] = useState('');
  const [priceError, setPriceError] = useState('');
  /** paid = dijual dengan harga; free = keluar gratis (bonus/tester/gift) untuk berita acara. */
  const [entryKind, setEntryKind] = useState<'paid' | 'free'>('paid');
  const [freeEntryType, setFreeEntryType] = useState<FreeItemType>('bonus');
  const editingIdsRef = useRef<Set<string>>(new Set());

  const categories = useLiveQuery(async () => {
    const all = await db.categories.toArray();
    return all
      .filter((c) => !c.isDeleted)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, []);

  const products = useLiveQuery(async () => {
    const all = await db.products.toArray();
    return all.filter((p) => !p.isDeleted);
  }, []);

  const categoryMap = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const cat of categories ?? []) {
      map.set(cat.id, { name: cat.name, color: cat.color });
    }
    return map;
  }, [categories]);

  const cartQtyByProduct = useMemo(() => {
    const map = new Map<string, { qty: number; lineIds: string[] }>();
    for (const item of cartItems) {
      const existing = map.get(item.productId);
      if (existing) {
        existing.qty += item.qty;
        existing.lineIds.push(item.lineId);
      } else {
        map.set(item.productId, { qty: item.qty, lineIds: [item.lineId] });
      }
    }
    return map;
  }, [cartItems]);

  const lastPriceByProduct = useMemo(() => {
    const map = new Map<string, { price: number; unit: PriceUnit }>();
    for (const item of cartItems) {
      if (!item.isBonus) {
        map.set(item.productId, {
          price: item.unitPrice,
          unit: item.priceUnit ?? 'pcs',
        });
      }
    }
    return map;
  }, [cartItems]);

  /** Akumulasi berat (kg) baris harga-per-kg per produk di keranjang. */
  const cartKgByProduct = useMemo(() => {
    const map = new Map<string, { pcs: number; kg: number }>();
    for (const item of cartItems) {
      if (item.priceUnit !== 'kg') continue;
      const prev = map.get(item.productId) ?? { pcs: 0, kg: 0 };
      map.set(item.productId, {
        pcs: prev.pcs + item.qty,
        kg: roundToThreeDecimals(prev.kg + (item.weightKg ?? 0)),
      });
    }
    return map;
  }, [cartItems]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (products ?? []).filter((product) => {
      const matchesCategory =
        selectedCategoryId === 'all' || product.categoryId === selectedCategoryId;

      if (!matchesCategory) return false;
      if (!q) return true;

      const matchesName = product.name.toLowerCase().includes(q);
      const matchesSku = product.sku.toLowerCase().includes(q);
      const matchesBarcode = (product.barcode ?? '').toLowerCase().includes(q);

      return matchesName || matchesSku || matchesBarcode;
    });
  }, [products, selectedCategoryId, searchQuery]);

  useEffect(() => {
    setQtyDrafts((prev) => {
      const next: Record<string, string> = { ...prev };
      for (const product of filteredProducts) {
        if (editingIdsRef.current.has(product.id)) continue;
        const soldBy: SoldBy = product.soldBy ?? 'each';
        const qty = cartQtyByProduct.get(product.id)?.qty ?? 0;
        next[product.id] = formatQtyDisplay(qty, soldBy);
      }
      return next;
    });
  }, [filteredProducts, cartQtyByProduct]);

  // Harga ditentukan sales saat jualan: setiap item baru masuk keranjang
  // lewat input harga ini, bukan dari harga di master Items.
  // Mode bazaar: harga langsung diambil dari master Items (harga patokan).
  const requestAddWithPrice = (product: Product, variant?: ProductVariant) => {
    if (isBazaar) {
      const fixedPrice = fixedPriceOf(product, variant);
      if (fixedPrice <= 0) {
        window.alert(
          `${product.name} belum punya harga. Isi harganya di Items sebelum dijual di bazar.`
        );
        return;
      }
      addToCart(product, variant, undefined, undefined, fixedPrice);
      return;
    }
    const latestCart = usePosStore.getState().items;
    const lastLine = [...latestCart]
      .reverse()
      .find(
        (i) =>
          i.productId === product.id &&
          !i.isBonus &&
          (i.variantId ?? '') === (variant?.id ?? '')
      );
    setPriceDraft(lastLine ? String(lastLine.unitPrice) : '');
    setPriceUnit(
      (product.soldBy ?? 'each') === 'each' && lastLine?.priceUnit === 'kg'
        ? 'kg'
        : 'pcs'
    );
    setPcsDraft('1');
    setWeightDraft('');
    setPriceError('');
    setEntryKind('paid');
    setPriceRequest({ product, variant });
  };

  const closePriceModal = () => {
    setPriceRequest(null);
    setPriceDraft('');
    setPcsDraft('1');
    setWeightDraft('');
    setPriceError('');
  };

  const handleConfirmPrice = () => {
    if (!priceRequest) return;
    if (entryKind === 'free') {
      const qty = Number(pcsDraft);
      if (!pcsDraft || Number.isNaN(qty) || qty <= 0) {
        setPriceError('Jumlah harus lebih dari 0.');
        return;
      }
      addFreeItem(priceRequest.product, freeEntryType, qty);
      closePriceModal();
      return;
    }
    const price = Number(priceDraft);
    if (!priceDraft || Number.isNaN(price) || price <= 0) {
      setPriceError('Harga wajib diisi dan harus lebih dari 0.');
      return;
    }
    if (priceUnit === 'kg') {
      const pcs = Number(pcsDraft);
      const weight = Number(weightDraft);
      if (!pcsDraft || Number.isNaN(pcs) || pcs < 1) {
        setPriceError('Jumlah (pcs) minimal 1.');
        return;
      }
      if (!weightDraft || Number.isNaN(weight) || weight <= 0) {
        setPriceError('Berat total (kg) wajib diisi dan harus lebih dari 0.');
        return;
      }
      addToCart(
        priceRequest.product,
        priceRequest.variant,
        undefined,
        pcs,
        price,
        { priceUnit: 'kg', weightKg: weight }
      );
      closePriceModal();
      return;
    }
    addToCart(
      priceRequest.product,
      priceRequest.variant,
      undefined,
      undefined,
      price
    );
    closePriceModal();
  };

  const handleProductClick = (product: Product) => {
    if (product.variants && product.variants.length > 0) {
      setVariantModalProduct(product);
      return;
    }

    requestAddWithPrice(product);
  };

  const applyDirectQty = (product: Product, rawTarget: number) => {
    const soldBy: SoldBy = product.soldBy ?? 'each';
    const targetQty =
      soldBy === 'weight'
        ? Math.max(0, roundToThreeDecimals(rawTarget))
        : Math.max(0, Math.round(rawTarget));

    const latestCart = usePosStore.getState().items;
    const matchingLines = latestCart.filter((i) => i.productId === product.id);
    const currentQty = matchingLines.reduce((sum, l) => sum + l.qty, 0);

    if (targetQty <= 0) {
      for (const line of matchingLines) {
        removeItem(line.lineId);
      }
      setQtyDrafts((prev) => ({ ...prev, [product.id]: '0' }));
      return;
    }

    if (matchingLines.length === 0) {
      setQtyDrafts((prev) => ({ ...prev, [product.id]: '0' }));
      handleProductClick(product);
      return;
    } else {
      const targetLine = matchingLines[matchingLines.length - 1];
      const delta =
        soldBy === 'weight'
          ? roundToThreeDecimals(targetQty - currentQty)
          : Math.round(targetQty - currentQty);
      if (delta !== 0) {
        updateQty(targetLine.lineId, delta);
      }
    }

    setQtyDrafts((prev) => ({
      ...prev,
      [product.id]: formatQtyDisplay(targetQty, soldBy),
    }));
  };

  const handleDecrement = (
    e: React.MouseEvent<HTMLButtonElement>,
    product: Product
  ) => {
    e.stopPropagation();
    const soldBy: SoldBy = product.soldBy ?? 'each';
    const step = soldBy === 'weight' ? 0.5 : 1;
    const latestCart = usePosStore.getState().items;
    const matchingLines = latestCart.filter((i) => i.productId === product.id);
    if (matchingLines.length === 0) return;

    const targetLine = matchingLines[matchingLines.length - 1];
    const nextLineQty =
      soldBy === 'weight'
        ? roundToThreeDecimals(targetLine.qty - step)
        : Math.round(targetLine.qty - step);

    if (nextLineQty > 0) {
      updateQty(targetLine.lineId, -step);
    } else {
      removeItem(targetLine.lineId);
    }
  };

  const handleIncrement = (
    e: React.MouseEvent<HTMLButtonElement>,
    product: Product
  ) => {
    e.stopPropagation();

    if (product.variants && product.variants.length > 0) {
      setVariantModalProduct(product);
      return;
    }

    const soldBy: SoldBy = product.soldBy ?? 'each';
    const step = soldBy === 'weight' ? 0.5 : 1;
    const latestCart = usePosStore.getState().items;
    const existingLine = [...latestCart]
      .reverse()
      .find((i) => i.productId === product.id && !i.isBonus);
    if (existingLine && existingLine.priceUnit !== 'kg') {
      updateQty(existingLine.lineId, step);
    } else {
      // Harga per kg: butir baru perlu ditimbang, jadi buka input harga lagi.
      requestAddWithPrice(product);
    }
  };

  const handleQtyFocus = (product: Product) => {
    editingIdsRef.current.add(product.id);
  };

  const handleQtyInputChange = (product: Product, rawValue: string) => {
    const soldBy: SoldBy = product.soldBy ?? 'each';
    editingIdsRef.current.add(product.id);
    const sanitized = sanitizeQtyInput(rawValue, soldBy);
    setQtyDrafts((prev) => ({
      ...prev,
      [product.id]: sanitized,
    }));
  };

  const handleQtyInputBlur = (product: Product) => {
    editingIdsRef.current.delete(product.id);
    const draft = qtyDrafts[product.id] ?? '';
    const parsed = Number(draft);
    if (!draft || Number.isNaN(parsed) || parsed <= 0) {
      applyDirectQty(product, 0);
      return;
    }
    applyDirectQty(product, parsed);
  };

  const handleSelectVariant = (product: Product, variant?: ProductVariant) => {
    setVariantModalProduct(null);
    requestAddWithPrice(product, variant);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      const exactBarcode = (products ?? []).find(
        (p) =>
          (p.barcode ?? '').toLowerCase() === searchQuery.trim().toLowerCase()
      );
      if (exactBarcode) {
        handleProductClick(exactBarcode);
        setSearchQuery('');
      }
    }
  };

  return (
    <div className="flex h-full flex-col gap-3">
      {/* Search & Barcode Bar */}
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={handleSearchKeyDown}
          placeholder="Cari nama item, SKU, atau scan barcode (tekan Enter)..."
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-10 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
        />
        <Barcode className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
      </div>

      {/* Aligned Compact Product Cards Grid */}
      <div className="grid flex-1 grid-cols-2 content-start gap-2.5 overflow-y-auto pr-0.5 sm:grid-cols-3 xl:grid-cols-4">
        {filteredProducts.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="text-sm font-medium text-slate-600">
              Item tidak ditemukan
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Coba kata kunci lain atau ganti kategori.
            </p>
          </div>
        ) : (
          filteredProducts.map((product) => {
            const soldBy: SoldBy = product.soldBy ?? 'each';
            const catInfo = categoryMap.get(product.categoryId);
            const rep = product.posRepresentation;
            const itemColor = rep?.color || '#059669';
            const shapeStyle = getShapeBoxStyle(rep?.shape);
            const showImage =
              rep?.mode === 'image' && Boolean(rep.imageDataUrl);

            const selectedInfo = cartQtyByProduct.get(product.id);
            const selectedQty = selectedInfo?.qty ?? 0;

            const displayQty =
              qtyDrafts[product.id] ?? formatQtyDisplay(selectedQty, soldBy);

            return (
              <div
                key={product.id}
                role="button"
                tabIndex={0}
                onClick={() => handleProductClick(product)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleProductClick(product);
                  }
                }}
                style={{
                  borderColor: selectedQty > 0 ? itemColor : `${itemColor}45`,
                  backgroundColor: `${itemColor}0a`,
                }}
                className={`group flex h-full flex-col justify-between rounded-2xl border p-2.5 text-left transition select-none cursor-pointer hover:shadow-sm active:scale-[0.99]`}
              >
                <div>
                  <div className="mb-2 flex items-center justify-between gap-1">
                    <span className="inline-flex max-w-full truncate rounded-md bg-white/85 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                      {catInfo?.name ?? 'Umum'}
                    </span>

                    {product.variants.length > 0 && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        <Layers className="h-2.5 w-2.5" />
                        {product.variants.length}
                      </span>
                    )}
                  </div>

                  {/* Fixed-Height Swatch Slot + Item Name/SKU */}
                  <div className="flex h-11 items-center gap-2.5">
                    <div className="flex h-11 w-14 shrink-0 items-center justify-center">
                      <div
                        style={{
                          width: shapeStyle.width,
                          height: shapeStyle.height,
                          borderRadius: shapeStyle.borderRadius,
                          backgroundColor: showImage ? '#f8fafc' : itemColor,
                        }}
                        className="flex shrink-0 items-center justify-center overflow-hidden text-white shadow-2xs"
                      >
                        {showImage ? (
                          <img
                            src={rep?.imageDataUrl}
                            alt={product.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Package className="h-5 w-5" />
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 flex-1">
                      <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-slate-900 group-hover:text-emerald-700">
                        {product.name}
                      </h3>
                      <p className="mt-0.5 truncate text-[10px] text-slate-500">
                        {product.sku}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-2.5 space-y-2 border-t border-slate-200/70 pt-2">
                  <div className="flex items-baseline justify-between gap-1.5">
                    <span className="text-xs font-bold text-emerald-700">
                      {isBazaar
                        ? product.price > 0
                          ? formatCurrency(product.price)
                          : <span className="font-medium text-rose-600">Belum ada harga</span>
                        : lastPriceByProduct.has(product.id)
                          ? `${formatCurrency(lastPriceByProduct.get(product.id)?.price ?? 0)}${
                              lastPriceByProduct.get(product.id)?.unit === 'kg' ? '/kg' : ''
                            }`
                          : <span className="font-medium text-slate-400">Tap untuk isi harga</span>}
                      {cartKgByProduct.has(product.id) && (
                        <span className="block text-[10px] font-medium text-slate-500">
                          {formatKg(cartKgByProduct.get(product.id)?.kg ?? 0)}
                        </span>
                      )}
                    </span>

                  </div>

                  {/* Stepper (- qty +) When Item Is Selected in Cart */}
                  {selectedQty > 0 && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-1 py-1 shadow-2xs"
                    >
                      <button
                        type="button"
                        onClick={(e) => handleDecrement(e, product)}
                        aria-label={`Decrease ${product.name} quantity`}
                        className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-100 text-slate-700 transition hover:bg-rose-50 hover:text-rose-600 active:scale-95"
                      >
                        <Minus className="h-3 w-3" />
                      </button>

                      <input
                        type="text"
                        inputMode={soldBy === 'weight' ? 'decimal' : 'numeric'}
                        aria-label={`Quantity for ${product.name}`}
                        value={displayQty}
                        onFocus={() => handleQtyFocus(product)}
                        onChange={(e) =>
                          handleQtyInputChange(product, e.target.value)
                        }
                        onBlur={() => handleQtyInputBlur(product)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            e.currentTarget.blur();
                          }
                        }}
                        className="h-6 w-16 rounded-md bg-transparent text-center text-xs font-extrabold text-slate-900 focus:bg-slate-50 focus:outline-none"
                      />

                      <button
                        type="button"
                        onClick={(e) => handleIncrement(e, product)}
                        aria-label={`Increase ${product.name} quantity`}
                        className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-600 text-white transition hover:bg-emerald-700 active:scale-95 disabled:opacity-40"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Variant Picker Modal */}
      {variantModalProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-base font-semibold text-slate-900">
                  Pilih Varian
                </h4>
                <p className="text-xs text-slate-500">
                  {variantModalProduct.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVariantModalProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => handleSelectVariant(variantModalProduct)}
                className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 text-left text-sm hover:border-emerald-500 hover:bg-emerald-50/50"
              >
                <span className="font-medium text-slate-800">Standar</span>
                {isBazaar && (
                  <span className="text-xs font-semibold text-emerald-700">
                    {formatCurrency(fixedPriceOf(variantModalProduct))}
                  </span>
                )}
              </button>

              {variantModalProduct.variants.map((variant) => {
                return (
                  <button
                    key={variant.id}
                    type="button"
                    onClick={() =>
                      handleSelectVariant(variantModalProduct, variant)
                    }
                    className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5 text-left text-sm hover:border-emerald-500 hover:bg-emerald-50/50"
                  >
                    <span className="font-medium text-slate-800">
                      {variant.name}
                    </span>
                    {isBazaar && (
                      <span className="text-xs font-semibold text-emerald-700">
                        {formatCurrency(
                          fixedPriceOf(variantModalProduct, variant)
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Price Entry Modal: harga ditentukan saat jualan */}
      {priceRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleConfirmPrice();
            }}
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-base font-semibold text-slate-900">
                  {entryKind === 'free' ? 'Barang Gratis' : 'Harga Jual'}
                </h4>
                <p className="text-xs text-slate-500">
                  {priceRequest.product.name}
                  {priceRequest.variant ? ` • ${priceRequest.variant.name}` : ''}
                  {(priceRequest.product.soldBy ?? 'each') === 'weight'
                    ? ' (per satuan berat)'
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={closePriceModal}
                aria-label="Batal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              role="radiogroup"
              aria-label="Item type"
              className="mt-4 grid grid-cols-2 gap-2"
            >
              {(
                [
                  { id: 'paid', label: 'Dijual', hint: 'Isi harga', icon: Tag },
                  { id: 'free', label: 'Gratis', hint: 'Bonus / tester / gift', icon: Gift },
                ] as const
              ).map((opt) => {
                const active = entryKind === opt.id;
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setEntryKind(opt.id);
                      setPriceError('');
                      if (opt.id === 'free' && !pcsDraft) setPcsDraft('1');
                    }}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? opt.id === 'free'
                          ? 'border-violet-500 bg-violet-50 text-violet-800'
                          : 'border-emerald-500 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{opt.label}</span>
                      <span className="block truncate text-[10px] opacity-75">{opt.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {entryKind === 'free' && (
              <div className="mt-4 space-y-3">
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
                      aria-checked={freeEntryType === type}
                      onClick={() => setFreeEntryType(type)}
                      className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
                        freeEntryType === type
                          ? 'border-violet-500 bg-violet-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {FREE_ITEM_LABELS[type]}
                    </button>
                  ))}
                </div>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">
                    Jumlah
                  </span>
                  <input
                    type="text"
                    inputMode={(priceRequest.product.soldBy ?? 'each') === 'weight' ? 'decimal' : 'numeric'}
                    aria-label="Free quantity"
                    autoFocus
                    value={pcsDraft}
                    onChange={(e) => {
                      setPcsDraft(
                        sanitizeQtyInput(e.target.value, priceRequest.product.soldBy ?? 'each')
                      );
                      setPriceError('');
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-lg font-bold text-slate-900 focus:border-violet-500 focus:outline-none"
                  />
                </label>
                <p className="rounded-xl bg-violet-50 px-3 py-2 text-[11px] text-violet-800">
                  Dicatat Rp 0 dan masuk berita acara sebagai{' '}
                  <b>{FREE_ITEM_LABELS[freeEntryType]}</b>.
                </p>
              </div>
            )}

            {entryKind === 'paid' && (priceRequest.product.soldBy ?? 'each') === 'each' && (
              <div
                role="radiogroup"
                aria-label="Price unit"
                className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1"
              >
                {(['pcs', 'kg'] as const).map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    role="radio"
                    aria-checked={priceUnit === unit}
                    onClick={() => {
                      setPriceUnit(unit);
                      setPriceError('');
                    }}
                    className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                      priceUnit === unit
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {unit === 'pcs' ? 'Per pcs' : 'Per kg'}
                  </button>
                ))}
              </div>
            )}

            {entryKind === 'paid' && (
            <label className="mt-4 block">
              <span className="mb-1.5 block text-xs font-medium text-slate-600">
                {priceUnit === 'kg' ? 'Harga per kg (Rp)' : 'Harga per item (Rp)'}
              </span>
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                aria-label="Selling price"
                value={
                  priceDraft ? Number(priceDraft).toLocaleString('id-ID') : ''
                }
                onChange={(e) => {
                  const digits = e.target.value
                    .replace(/[^0-9]/g, '')
                    .replace(/^0+(?=\d)/, '');
                  setPriceDraft(digits);
                  setPriceError('');
                }}
                placeholder="0"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-lg font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
            </label>
            )}
            {entryKind === 'paid' && priceUnit === 'kg' && (() => {
              const price = Number(priceDraft) || 0;
              const pcs = Number(pcsDraft) || 0;
              const weight = Number(weightDraft) || 0;
              const inCart = cartKgByProduct.get(priceRequest.product.id) ?? {
                pcs: 0,
                kg: 0,
              };
              return (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-medium text-slate-600">
                        Jumlah (pcs)
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label="Quantity in pieces"
                        value={pcsDraft}
                        onChange={(e) => {
                          setPcsDraft(sanitizeQtyInput(e.target.value, 'each'));
                          setPriceError('');
                        }}
                        placeholder="1"
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-medium text-slate-600">
                        Berat total (kg)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label="Total weight in kg"
                        value={weightDraft}
                        onChange={(e) => {
                          setWeightDraft(sanitizeQtyInput(e.target.value, 'weight'));
                          setPriceError('');
                        }}
                        placeholder="0.0"
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-base font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                  </div>

                  <div className="mt-3 space-y-1 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <div className="flex justify-between gap-2">
                      <span>
                        {pcs} pcs • {formatKg(weight)} x {formatCurrency(price)}/kg
                      </span>
                      <span className="font-semibold text-slate-900">
                        {formatCurrency(Math.round(price * weight))}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2 border-t border-slate-200 pt-1">
                      <span>Total {priceRequest.product.name} di keranjang</span>
                      <span className="font-semibold text-emerald-700">
                        {inCart.pcs + pcs} pcs •{' '}
                        {formatKg(roundToThreeDecimals(inCart.kg + weight))}
                      </span>
                    </div>
                  </div>
                </>
              );
            })()}

            {priceError && (
              <p role="alert" className="mt-1.5 text-xs font-medium text-rose-600">
                {priceError}
              </p>
            )}

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={closePriceModal}
                className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-white ${
                  entryKind === 'free'
                    ? 'bg-violet-600 hover:bg-violet-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {entryKind === 'free' ? `Tambah ${FREE_ITEM_LABELS[freeEntryType]}` : 'Tambah'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}