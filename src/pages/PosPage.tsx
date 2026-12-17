import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  FolderOpen,
  Trash2,
  X,
  ShoppingBag,
  ShoppingCart,
  Percent,
  Store,
  Tag,
  ChevronRight,
  Gift,
} from 'lucide-react';
import {
  channelOf,
  db,
  type Category,
  type OpenTicket,
  type SalesChannel,
} from '../db/schema';
import { lineGrossOf } from '../services/lineAmount';
import { calculateCartTotals, usePosStore } from '../stores/posStore';
import { freeTypeOf } from '../services/freeItem';
import { useAuthStore } from '../stores/authStore';
import { ProductGrid } from '../components/pos/ProductGrid';
import { CartPanel } from '../components/pos/CartPanel';
import { CheckoutModal } from '../components/pos/CheckoutModal';

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

interface PosPageProps {
  /**
   * sales: harga diisi sales tiap item.
   * bazaar: harga patokan dari master Items tanpa input harga (diskon & bonus tetap ada).
   */
  mode?: SalesChannel;
}

export function PosPage({ mode = 'sales' }: PosPageProps) {
  const {
    items: cartItems,
    orderDiscountAmount,
    activeTicketLabel,
    loadOpenTicket,
    deleteOpenTicket,
  } = usePosStore();
  const activeChannel = usePosStore((state) => state.channel);
  const setChannel = usePosStore((state) => state.setChannel);

  // Keranjang tiap mode terpisah: pindah tab Sales <-> Bazaar tidak mencampur isi.
  useEffect(() => {
    setChannel(mode);
  }, [mode, setChannel]);
  const isBazaar = mode === 'bazaar';

  const currentUserId = useAuthStore((state) => state.session?.userId);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isTicketsModalOpen, setIsTicketsModalOpen] = useState(false);

  const categories =
    useLiveQuery(async () => {
      const list = await db.categories.toArray();
      return list
        .filter((c) => !c.isDeleted)
        .sort((a, b) => a.sortOrder - b.sortOrder);
    }, []) ?? [];

  const discounts =
    useLiveQuery(async () => {
      const list = await db.discounts.toArray();
      return list.filter((d) => !d.isDeleted);
    }, []) ?? [];

  const products =
    useLiveQuery(async () => {
      const list = await db.products.toArray();
      return list.filter((p) => !p.isDeleted);
    }, []) ?? [];

  const openTickets =
    useLiveQuery(async () => {
      const list = await db.openTickets.orderBy('createdAt').reverse().toArray();
      // Tiket open bersifat pribadi: tiap akun hanya melihat tiketnya sendiri.
      return list.filter(
        (ticket) =>
          !ticket.isDeleted &&
          channelOf(ticket) === mode &&
          (ticket.salesId ?? 'admin') === (currentUserId ?? 'admin')
      );
    }, [currentUserId, mode]) ?? [];

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const productMetaMap = useMemo(() => {
    const map = new Map<string, { name: string; categoryName: string }>();
    for (const p of products) {
      map.set(p.id, {
        name: p.name,
        categoryName: categoryMap.get(p.categoryId)?.name ?? 'Umum',
      });
    }
    return map;
  }, [products, categoryMap]);

  const totalItemCount = useMemo(
    () => cartItems.reduce((sum, item) => sum + item.qty, 0),
    [cartItems]
  );
  const freeItemCount = useMemo(
    () =>
      cartItems.reduce((sum, item) => sum + (freeTypeOf(item) ? item.qty : 0), 0),
    [cartItems]
  );
  const cartTotal = useMemo(
    () => calculateCartTotals(cartItems, orderDiscountAmount, 0).total,
    [cartItems, orderDiscountAmount]
  );

  const handleLoadTicket = (ticket: OpenTicket) => {
    loadOpenTicket(ticket);
    setIsTicketsModalOpen(false);
    setIsCartOpen(true);
  };

  // Tunggu sampai store pindah ke mode halaman ini sebelum menampilkan keranjang.
  if (activeChannel !== mode) return null;

  return (
    <div className="relative flex h-full flex-col gap-3">
      {/* Mode banner: jelaskan cara kerja kasir ini dalam satu kalimat. */}
      {isBazaar ? (
        <div className="flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <Store className="h-4 w-4 shrink-0" />
          <span>
            <b>Kasir bazar</b> — harga tetap dari Items. Tap item untuk
            menambahkan, lalu <b>Bayar</b>. Barang gratis: <b>+ Bonus</b> di keranjang.
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <Tag className="h-4 w-4 shrink-0" />
          <span>
            <b>Penjualan harian</b> — harga ditentukan sendiri. Tap item, pilih{' '}
            <b>Dijual</b> (isi harga) atau <b>Gratis</b> (bonus / tester / gift).
          </span>
        </div>
      )}

      {/* Category chips */}
      <div
        role="tablist"
        aria-label="Filter kategori"
        className="flex shrink-0 gap-1.5 overflow-x-auto pb-0.5"
      >
        {[{ id: 'all', name: 'Semua' }, ...categories].map((cat) => {
          const active = selectedCategoryId === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedCategoryId(cat.id)}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition ${
                active
                  ? isBazaar
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {cat.name}
            </button>
          );
        })}
      </div>

      {/* Full-Width Product Grid */}
      <div className="min-h-0 flex-1">
        <ProductGrid selectedCategoryId={selectedCategoryId} mode={mode} />
      </div>

      {/* Checkout bar: total selalu terlihat, satu tap ke keranjang & bayar. */}
      <button
        type="button"
        onClick={() => setIsCartOpen(true)}
        aria-label="Buka keranjang"
        className={`flex shrink-0 items-center gap-3 rounded-2xl px-4 py-3 text-left text-white shadow-lg transition active:scale-[0.99] ${
          cartItems.length === 0
            ? 'bg-slate-400'
            : isBazaar
              ? 'bg-amber-600 hover:bg-amber-700'
              : 'bg-emerald-600 hover:bg-emerald-700'
        }`}
      >
        <span className="relative">
          <ShoppingCart className="h-6 w-6" />
          <span className="absolute -top-2 -right-2.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-rose-600 px-1 text-[10px] font-extrabold">
            {totalItemCount}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-medium opacity-90">
            {cartItems.length === 0
              ? 'Keranjang kosong — tap item untuk mulai'
              : `${totalItemCount} item${
                  activeTicketLabel ? ` · ${activeTicketLabel}` : ''
                }`}
            {freeItemCount > 0 && (
              <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-white/20 px-1 text-[10px]">
                <Gift className="h-2.5 w-2.5" />
                {freeItemCount} gratis
              </span>
            )}
          </span>
          <span className="block text-lg leading-tight font-extrabold">
            {formatCurrency(cartTotal)}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-white/20 px-3 py-2 text-sm font-bold">
          Cek &amp; Bayar
          <ChevronRight className="h-4 w-4" />
        </span>
      </button>

      {/* Cart Drawer / Modal When Opened */}
      {isCartOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/45 backdrop-blur-[1px]">
          <div
            onClick={() => setIsCartOpen(false)}
            className="flex-1"
            aria-hidden="true"
          />

          <div className="relative z-10 flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
              <span className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                {isBazaar ? 'Keranjang Bazar' : 'Keranjang Pesanan'}
              </span>
              <button
                type="button"
                onClick={() => setIsCartOpen(false)}
                aria-label="Tutup keranjang"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 p-3">
              <CartPanel
                mode={mode}
                discounts={discounts}
                onOpenCheckout={() => {
                  setIsCartOpen(false);
                  setIsCheckoutOpen(true);
                }}
                onOpenTicketsModal={() => {
                  setIsCartOpen(false);
                  setIsTicketsModalOpen(true);
                }}
                taxRate={0}
              />
            </div>
          </div>
        </div>
      )}

      {/* Checkout Modal (Cash & QRIS) */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        taxRate={0}
      />

      {/* Saved Open Tickets Modal */}
      {isTicketsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-amber-600" />
                <h3 className="text-base font-bold text-slate-900">
                  Tiket Tersimpan
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsTicketsModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
              {openTickets.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Belum ada tiket tersimpan.
                </div>
              ) : (
                openTickets.map((ticket) => {
                  const ticketSubtotal = ticket.items.reduce(
                    (sum, i) =>
                      sum + Math.max(0, lineGrossOf(i) - i.discountAmount),
                    0
                  );
                  const ticketTotal = Math.max(
                    0,
                    ticketSubtotal - ticket.discountAmount
                  );

                  return (
                    <div
                      key={ticket.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 hover:border-emerald-400"
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadTicket(ticket)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {ticket.label}
                        </p>

                        <div className="mt-1 flex flex-wrap gap-1">
                          {ticket.items.map((item, idx) => {
                            const meta = productMetaMap.get(item.productId);
                            return (
                              <span
                                key={`${ticket.id}-${item.productId}-${idx}`}
                                className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600"
                              >
                                {item.qty}x {meta?.name ?? item.productId} •{' '}
                                {meta?.categoryName ?? 'Umum'}
                              </span>
                            );
                          })}
                        </div>

                        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-500">
                          <ShoppingBag className="h-3.5 w-3.5" />
                          <span>{ticket.items.length} item types</span>
                          {ticket.discountAmount > 0 && (
                            <>
                              <span>•</span>
                              <span className="inline-flex items-center gap-0.5 font-medium text-amber-700">
                                <Percent className="h-3 w-3" />-
                                {formatCurrency(ticket.discountAmount)}
                              </span>
                            </>
                          )}
                          <span>•</span>
                          <span className="font-semibold text-emerald-700">
                            {formatCurrency(ticketTotal)}
                          </span>
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => void deleteOpenTicket(ticket.id)}
                        title="Hapus tiket"
                        className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}