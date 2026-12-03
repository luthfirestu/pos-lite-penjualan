import Dexie, { type Table } from 'dexie';

export type SyncStatus = 'pending' | 'synced' | 'error';

export type PaymentMethod = 'cash' | 'qris' | 'transfer' | 'card';

export type TransactionStatus = 'completed' | 'refunded' | 'partial_refund';

export type ShiftStatus = 'open' | 'closed';

export type CashMovementType = 'pay_in' | 'pay_out';

export type SoldBy = 'each' | 'weight';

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
  discountAmount: number;
  isBonus?: boolean;
  note?: string;
}

export interface OpenTicket {
  id: string;
  label: string;
  customerId?: string;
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
}

export interface TransactionRecord {
  id: string;
  receiptNo: string;
  shiftId?: string;
  customerId?: string;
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
  | 'discounts';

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
  syncQueue!: Table<SyncQueueItem, number>;

  constructor() {
    super('LoyverseStylePosDb');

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
  }
}

export const db = new PosDatabase();