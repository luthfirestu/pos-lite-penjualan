import Dexie, { type Table } from 'dexie';
import { LOCAL_DB_NAME } from '../config/appEnv';

export type SyncStatus = 'pending' | 'synced' | 'error';

export type PaymentMethod = 'cash' | 'qris' | 'transfer' | 'card';

export type TransactionStatus = 'completed' | 'refunded' | 'partial_refund';

export type ShiftStatus = 'open' | 'closed';

export type CashMovementType = 'pay_in' | 'pay_out';

export type SoldBy = 'each' | 'weight';

/**
 * Satuan harga baris keranjang (dipilih sales saat input harga).
 * - pcs: harga per butir/pcs, total = harga x qty.
 * - kg: harga per kg, total = harga x berat total (weightKg); qty = jumlah butir.
 */
export type PriceUnit = 'pcs' | 'kg';

/**
 * Jenis barang yang keluar gratis (harga Rp 0) dan dicatat di berita acara.
 * - bonus: bonus pembelian.
 * - tester: sampel/tester untuk dicoba pelanggan.
 * - gift: hadiah/gift.
 */
export type FreeItemType = 'bonus' | 'tester' | 'gift';

/**
 * - superuser: kelola semua data, bisa jualan harian & bazaar.
 * - sales: jualan harian, harga diisi per transaksi.
 * - bazaar: akun kasir bazaar (mis. "general"), harga patokan dari master Items.
 */
export type UserRole = 'superuser' | 'sales' | 'bazaar';

/**
 * Jenis transaksi. Disimpan di tiap transaksi supaya laporan tidak bergantung
 * pada role akun (role bisa berubah, transaksi lama tetap di kelompoknya).
 * Kosong = transaksi lama = 'sales'.
 */
export type SalesChannel = 'sales' | 'bazaar';

export interface UserAccount {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  passwordSalt: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export type PosShape = 'square' | 'rounded' | 'circle' | 'pill';

export interface PosRepresentation {
  mode: 'color_shape' | 'image';
  color: string;
  shape: PosShape;
  imageDataUrl?: string;
}

export interface ModifierOption {
  id: string;
  name: string;
  price: number;
}

export interface ModifierGroup {
  id: string;
  name: string;
  options: ModifierOption[];
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export type DiscountValueType = 'percent' | 'fixed';

export interface DiscountPreset {
  id: string;
  name: string;
  valueType: DiscountValueType;
  value: number;
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export interface ProductVariant {
  id: string;
  name: string;
  priceDelta: number;
  skuSuffix?: string;
}

export interface Category {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode?: string;
  categoryId: string;
  price: number;
  cost: number;
  stock: number;
  lowStockThreshold: number;
  trackStock: boolean;
  variants: ProductVariant[];
  soldBy?: SoldBy;
  posRepresentation?: PosRepresentation;
  modifierIds?: string[];
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  points: number;
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export interface CashMovement {
  id: string;
  type: CashMovementType;
  amount: number;
  note: string;
  createdAt: string;
}

export interface Shift {
  id: string;
  cashierName: string;
  openedAt: string;
  closedAt?: string;
  openingCash: number;
  closingCash?: number;
  expectedCash?: number;
  cashDifference?: number;
  movements: CashMovement[];
  notes?: string;
  status: ShiftStatus;
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export interface CartItem {
  lineId: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantName?: string;
  modifierId?: string;
  modifierName?: string;
  unitPrice: number;
  unitCost: number;
  qty: number;
  soldBy?: SoldBy;
  /** Kosong = 'pcs' (transaksi lama). */
  priceUnit?: PriceUnit;
  /** Berat total baris dalam kg, dipakai jika priceUnit = 'kg'. */
  weightKg?: number;
  discountAmount: number;
  /** true untuk semua barang gratis (Rp 0): bonus, tester, maupun gift. */
  isBonus?: boolean;
  /** Jenis barang gratis untuk berita acara. Kosong + isBonus = 'bonus' (transaksi lama). */
  freeType?: FreeItemType;
  note?: string;
}

export interface OpenTicket {
  id: string;
  label: string;
  customerId?: string;
  salesId?: string;
  salesName?: string;
  /** Mode kasir tempat tiket dibuat. Kosong = 'sales'. */
  channel?: SalesChannel;
  /** Nama pelanggan yang diketik kasir (opsional, tanpa harus terdaftar). */
  customerName?: string;
  items: CartItem[];
  discountAmount: number;
  note?: string;
  createdAt: string;
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export interface PaymentEntry {
  method: PaymentMethod;
  amount: number;
  tenderedAmount?: number;
  changeAmount?: number;
  referenceNo?: string;
  /** Waktu pembayaran dicatat (checkout atau "Register Payment"). */
  paidAt?: string;
  /** Nama sales yang mengonfirmasi pembayaran. */
  confirmedBy?: string;
  /** Path foto bukti bayar di Supabase Storage (bucket payment-proofs). */
  proofPath?: string;
}

/**
 * Foto bukti bayar yang sudah dikompres. Disimpan lokal dulu (offline-first),
 * lalu diunggah ke Supabase Storage saat sync. Setelah terunggah, blob lokal
 * dihapus supaya penyimpanan perangkat tidak penuh.
 */
export interface PaymentProof {
  /** Sama dengan path di Storage, mis. "trx-123/proof-456.jpg". */
  path: string;
  transactionId: string;
  blob?: Blob;
  mimeType: string;
  sizeBytes: number;
  uploadStatus: 'pending' | 'uploaded' | 'error';
  errorMessage?: string;
  createdAt: string;
}

export interface TransactionRecord {
  id: string;
  receiptNo: string;
  shiftId?: string;
  customerId?: string;
  /** Id akun sales yang membuat transaksi. Kosong = transaksi lama (sebelum ada role). */
  salesId?: string;
  salesName?: string;
  /** Transaksi harian sales atau bazaar. Kosong = transaksi lama = 'sales'. */
  channel?: SalesChannel;
  /** Nama pelanggan yang diketik kasir (opsional, tanpa harus terdaftar). */
  customerName?: string;
  items: CartItem[];
  subtotal: number;
  discountTotal: number;
  taxAmount: number;
  total: number;
  totalCost: number;
  payments: PaymentEntry[];
  status: TransactionStatus;
  refundedAmount: number;
  note?: string;
  createdAt: string;
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus: SyncStatus;
}

export type SyncEntity =
  | 'categories'
  | 'products'
  | 'customers'
  | 'shifts'
  | 'openTickets'
  | 'transactions'
  | 'modifiers'
  | 'discounts'
  | 'users';

export type SyncAction = 'upsert' | 'delete';

export interface SyncQueueItem {
  id?: number;
  entity: SyncEntity;
  entityId: string;
  action: SyncAction;
  payload: unknown;
  status: SyncStatus;
  errorMessage?: string;
  updatedAt: string;
  createdAt: string;
}

export class PosDatabase extends Dexie {
  categories!: Table<Category, string>;
  products!: Table<Product, string>;
  customers!: Table<Customer, string>;
  shifts!: Table<Shift, string>;
  openTickets!: Table<OpenTicket, string>;
  transactions!: Table<TransactionRecord, string>;
  modifiers!: Table<ModifierGroup, string>;
  discounts!: Table<DiscountPreset, string>;
  users!: Table<UserAccount, string>;
  paymentProofs!: Table<PaymentProof, string>;
  syncQueue!: Table<SyncQueueItem, number>;

  constructor() {
    super(LOCAL_DB_NAME);

    this.version(1).stores({
      categories: 'id, name, sortOrder, updatedAt, syncStatus',
      products: 'id, name, sku, barcode, categoryId, updatedAt, syncStatus',
      customers: 'id, name, phone, updatedAt, syncStatus',
      shifts: 'id, status, openedAt, updatedAt, syncStatus',
      openTickets: 'id, label, createdAt, updatedAt, syncStatus',
      transactions:
        'id, receiptNo, shiftId, customerId, status, createdAt, updatedAt, syncStatus',
      syncQueue: '++id, entity, entityId, status, updatedAt',
    });

    this.version(2).stores({
      categories: 'id, name, sortOrder, updatedAt, syncStatus',
      products: 'id, categoryId, sku, barcode, name, updatedAt, syncStatus',
      transactions:
        'id, receiptNo, shiftId, customerId, status, createdAt, updatedAt, syncStatus',
      shifts: 'id, cashierName, status, openedAt, updatedAt, syncStatus',
      customers: 'id, name, phone, updatedAt, syncStatus',
      openTickets: 'id, label, createdAt, updatedAt, syncStatus',
      modifiers: 'id, name, updatedAt, syncStatus',
      discounts: 'id, name, updatedAt, syncStatus',
      syncQueue: '++id, entity, entityId, action, status, createdAt, updatedAt',
    });

    this.version(3).stores({
      transactions:
        'id, receiptNo, shiftId, customerId, salesId, status, createdAt, updatedAt, syncStatus',
      openTickets: 'id, label, salesId, createdAt, updatedAt, syncStatus',
      users: 'id, username, role, updatedAt, syncStatus',
    });

    this.version(4).stores({
      paymentProofs: 'path, transactionId, uploadStatus, createdAt',
    });
  }
}

export const db = new PosDatabase();

export function channelOf(record: { channel?: SalesChannel }): SalesChannel {
  return record.channel ?? 'sales';
}

