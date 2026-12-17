import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Network } from '@capacitor/network';
import type { Table } from 'dexie';
import { db, type SyncEntity, type SyncStatus } from '../db/schema';
import { uploadPendingProofs } from '../services/paymentProof';

export interface SyncResult {
  pushed: number;
  pulled: number;
  failed: number;
  skipped?: boolean;
  message?: string;
}

interface SyncableRecord {
  id: string;
  updatedAt: string;
  isDeleted?: boolean;
  syncStatus?: SyncStatus;
  [key: string]: unknown;
}

const ENTITY_TO_TABLE: Record<SyncEntity, string> = {
  categories: 'categories',
  products: 'products',
  transactions: 'transactions',
  shifts: 'shifts',
  customers: 'customers',
  openTickets: 'open_tickets',
  modifiers: 'modifiers',
  discounts: 'discounts',
  users: 'pos_users',
};

const PULLED_ENTITIES: SyncEntity[] = [
  'users',
  'categories',
  'products',
  'transactions',
  'shifts',
  'customers',
  'openTickets',
  'modifiers',
  'discounts',
];

const REMOTE_PAGE_SIZE = 1000;

let supabaseInstance: SupabaseClient | null = null;
let isSyncing = false;
const missingRemoteTables = new Set<string>();

export function getSupabaseClient(): SupabaseClient | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

  if (!url || !anonKey) {
    return null;
  }

  if (!supabaseInstance) {
    supabaseInstance = createClient(url, anonKey, {
      auth: { persistSession: false },
    });
  }

  return supabaseInstance;
}

function getLocalTable(entity: SyncEntity): Table<SyncableRecord, string> {
  switch (entity) {
    case 'categories':
      return db.categories as unknown as Table<SyncableRecord, string>;
    case 'products':
      return db.products as unknown as Table<SyncableRecord, string>;
    case 'transactions':
      return db.transactions as unknown as Table<SyncableRecord, string>;
    case 'shifts':
      return db.shifts as unknown as Table<SyncableRecord, string>;
    case 'customers':
      return db.customers as unknown as Table<SyncableRecord, string>;
    case 'openTickets':
      return db.openTickets as unknown as Table<SyncableRecord, string>;
    case 'modifiers':
      return db.modifiers as unknown as Table<SyncableRecord, string>;
    case 'discounts':
      return db.discounts as unknown as Table<SyncableRecord, string>;
    case 'users':
      return db.users as unknown as Table<SyncableRecord, string>;
  }
}

function toPayloadObject(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === 'object') {
    return { ...(payload as Record<string, unknown>) };
  }
  return {};
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; status?: number; message?: string };
  return (
    e.code === 'PGRST205' ||
    e.status === 404 ||
    Boolean(e.message && e.message.toLowerCase().includes('not found'))
  );
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return fallback;
}

function buildRemoteRow(
  entity: SyncEntity,
  entityId: string,
  payloadObj: Record<string, unknown>,
  updatedAt: string,
  isDeleted: boolean
): Record<string, unknown> {
  const fullRecord = {
    ...payloadObj,
    id: entityId,
    updatedAt,
    isDeleted,
    syncStatus: 'synced' as const,
  };

  switch (entity) {
    case 'categories':
      return {
        id: entityId,
        name: String(payloadObj.name ?? ''),
        color: String(payloadObj.color ?? '#059669'),
        sort_order: Number(payloadObj.sortOrder ?? 0),
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
    case 'products':
      return {
        id: entityId,
        name: String(payloadObj.name ?? ''),
        sku: String(payloadObj.sku ?? ''),
        barcode: payloadObj.barcode ? String(payloadObj.barcode) : null,
        category_id: payloadObj.categoryId ? String(payloadObj.categoryId) : null,
        price: Number(payloadObj.price ?? 0),
        cost: Number(payloadObj.cost ?? 0),
        stock: Number(payloadObj.stock ?? 0),
        low_stock_threshold: Number(payloadObj.lowStockThreshold ?? 0),
        track_stock: Boolean(payloadObj.trackStock ?? true),
        sold_by: String(payloadObj.soldBy ?? 'each'),
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
    case 'transactions':
      return {
        id: entityId,
        receipt_no: String(payloadObj.receiptNo ?? ''),
        shift_id: payloadObj.shiftId ? String(payloadObj.shiftId) : null,
        customer_id: payloadObj.customerId ? String(payloadObj.customerId) : null,
        sales_id: payloadObj.salesId ? String(payloadObj.salesId) : null,
        sales_name: payloadObj.salesName ? String(payloadObj.salesName) : null,
        subtotal: Number(payloadObj.subtotal ?? 0),
        discount_total: Number(payloadObj.discountTotal ?? 0),
        tax_amount: Number(payloadObj.taxAmount ?? 0),
        total: Number(payloadObj.total ?? 0),
        total_cost: Number(payloadObj.totalCost ?? 0),
        status: String(payloadObj.status ?? 'completed'),
        refunded_amount: Number(payloadObj.refundedAmount ?? 0),
        note: payloadObj.note ? String(payloadObj.note) : null,
        created_at: String(payloadObj.createdAt ?? updatedAt),
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
    case 'shifts':
      return {
        id: entityId,
        cashier_name: String(payloadObj.cashierName ?? 'Cashier'),
        opened_at: String(payloadObj.openedAt ?? updatedAt),
        closed_at: payloadObj.closedAt ? String(payloadObj.closedAt) : null,
        opening_cash: Number(payloadObj.openingCash ?? 0),
        closing_cash:
          payloadObj.closingCash !== undefined
            ? Number(payloadObj.closingCash)
            : null,
        expected_cash:
          payloadObj.expectedCash !== undefined
            ? Number(payloadObj.expectedCash)
            : null,
        cash_difference:
          payloadObj.cashDifference !== undefined
            ? Number(payloadObj.cashDifference)
            : null,
        notes: payloadObj.notes ? String(payloadObj.notes) : null,
        status: String(payloadObj.status ?? 'open'),
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
    case 'customers':
      return {
        id: entityId,
        name: String(payloadObj.name ?? ''),
        phone: payloadObj.phone ? String(payloadObj.phone) : null,
        email: payloadObj.email ? String(payloadObj.email) : null,
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
    case 'openTickets':
      return {
        id: entityId,
        label: String(payloadObj.label ?? 'Tiket'),
        sales_id: payloadObj.salesId ? String(payloadObj.salesId) : null,
        discount_amount: Number(payloadObj.discountAmount ?? 0),
        note: payloadObj.note ? String(payloadObj.note) : null,
        created_at: String(payloadObj.createdAt ?? updatedAt),
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
    case 'modifiers':
      return {
        id: entityId,
        name: String(payloadObj.name ?? ''),
        options: Array.isArray(payloadObj.options) ? payloadObj.options : [],
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
    case 'discounts':
      return {
        id: entityId,
        name: String(payloadObj.name ?? ''),
        value_type: String(payloadObj.valueType ?? 'percent'),
        value: Number(payloadObj.value ?? 0),
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
    case 'users':
      return {
        id: entityId,
        username: String(payloadObj.username ?? ''),
        display_name: String(payloadObj.displayName ?? payloadObj.username ?? ''),
        role: String(payloadObj.role ?? 'sales'),
        is_active: Boolean(payloadObj.isActive ?? true) && !isDeleted,
        updated_at: updatedAt,
        is_deleted: isDeleted,
        payload: fullRecord,
      };
  }
}

export async function runSync(
  options: { retryFailed?: boolean } = {}
): Promise<SyncResult> {
  if (isSyncing) {
    return {
      pushed: 0,
      pulled: 0,
      failed: 0,
      skipped: true,
      message: 'Sinkronisasi sedang berjalan.',
    };
  }

  isSyncing = true;
  try {
    const networkStatus = await Network.getStatus();
    if (!networkStatus.connected) {
      return {
        pushed: 0,
        pulled: 0,
        failed: 0,
        skipped: true,
        message: 'Perangkat sedang offline.',
      };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        pushed: 0,
        pulled: 0,
        failed: 0,
        skipped: true,
        message:
          'Kredensial Supabase (VITE_SUPABASE_URL / ANON_KEY) belum diatur.',
      };
    }

    if (options.retryFailed) {
      missingRemoteTables.clear();
    }
    let pushed = 0;
    let pulled = 0;
    let failed = 0;
    let lastErrorMessage = '';

    // Foto bukti bayar diunggah dulu ke Storage; gagal tidak menghentikan sync data.
    const proofResult = await uploadPendingProofs(supabase);
    pushed += proofResult.uploaded;
    failed += proofResult.failed;
    if (proofResult.lastError) lastErrorMessage = proofResult.lastError;

    const pendingItems = await db.syncQueue
      .where('status')
      .equals('pending')
      .sortBy('createdAt');
    const failedItems = options.retryFailed
      ? await db.syncQueue
          .where('status')
          .equals('error')
          .sortBy('createdAt')
      : [];
    const itemsToPush = [...pendingItems, ...failedItems].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    );

    for (const item of itemsToPush) {
      const tableName = ENTITY_TO_TABLE[item.entity];
      if (missingRemoteTables.has(tableName)) {
        continue;
      }

      const basePayload = toPayloadObject(item.payload);
      const isDeleted =
        item.action === 'delete' || Boolean(basePayload.isDeleted);

      try {
        const rowToPush = buildRemoteRow(
          item.entity,
          item.entityId,
          basePayload,
          item.updatedAt,
          isDeleted
        );

        const { error } = await supabase.from(tableName).upsert(rowToPush);
        if (error) throw error;

        if (item.id !== undefined) {
          await db.syncQueue.delete(item.id);
        }

        const localTable = getLocalTable(item.entity);
        const existingLocal = await localTable.get(item.entityId);
        if (existingLocal && existingLocal.updatedAt <= item.updatedAt) {
          await localTable.put({
            ...existingLocal,
            syncStatus: 'synced',
          });
        }

        pushed += 1;
      } catch (err) {
        if (isMissingTableError(err)) {
          missingRemoteTables.add(tableName);
          failed += 1;
          lastErrorMessage = getErrorMessage(
            err,
            'Tabel Supabase tidak ditemukan.'
          );
          if (item.id !== undefined) {
            await db.syncQueue.update(item.id, {
              status: 'error',
              errorMessage: lastErrorMessage,
            });
          }
          continue;
        }
        failed += 1;
        lastErrorMessage = getErrorMessage(
          err,
          'Terjadi kesalahan sinkronisasi.'
        );
        if (item.id !== undefined) {
          await db.syncQueue.update(item.id, {
            status: 'error' as SyncStatus,
            errorMessage: lastErrorMessage,
          });
        }
      }
    }

    for (const entity of PULLED_ENTITIES) {
      const tableName = ENTITY_TO_TABLE[entity];
      if (missingRemoteTables.has(tableName)) {
        continue;
      }

      const localTable = getLocalTable(entity);
      const remoteRows: Record<string, unknown>[] = [];
      let offset = 0;
      let pullFailed = false;

      while (true) {
        const { data: page, error } = await supabase
          .from(tableName)
          .select('*')
          .range(offset, offset + REMOTE_PAGE_SIZE - 1);

        if (error) {
          if (isMissingTableError(error)) {
            missingRemoteTables.add(tableName);
          }
          failed += 1;
          lastErrorMessage = getErrorMessage(
            error,
            `Gagal mengambil data ${tableName} dari server.`
          );
          pullFailed = true;
          break;
        }

        if (!Array.isArray(page)) {
          failed += 1;
          lastErrorMessage = `Data ${tableName} dari server tidak valid.`;
          pullFailed = true;
          break;
        }

        remoteRows.push(
          ...page.filter(
            (row): row is Record<string, unknown> =>
              Boolean(row) && typeof row === 'object'
          )
        );

        if (page.length < REMOTE_PAGE_SIZE) {
          break;
        }
        offset += REMOTE_PAGE_SIZE;
      }

      if (pullFailed) {
        continue;
      }

      const remoteIds = new Set<string>();
      for (const rawRow of remoteRows) {
        const remoteId = String(rawRow.id ?? '');
        if (!remoteId) continue;
        remoteIds.add(remoteId);

        const remoteUpdatedAt = String(
          rawRow.updated_at ?? rawRow.updatedAt ?? new Date(0).toISOString()
        );
        const localRow = await localTable.get(remoteId);

        if (
          !localRow ||
          localRow.syncStatus === 'synced' ||
          localRow.updatedAt < remoteUpdatedAt
        ) {
          const embeddedPayload =
            rawRow.payload && typeof rawRow.payload === 'object'
              ? (rawRow.payload as Record<string, unknown>)
              : rawRow;

          const normalized: SyncableRecord = {
            ...embeddedPayload,
            id: remoteId,
            updatedAt: remoteUpdatedAt,
            isDeleted: Boolean(
              rawRow.is_deleted ?? rawRow.isDeleted ?? false
            ),
            syncStatus: 'synced',
          };

          await localTable.put(normalized);
          pulled += 1;
        }
      }

      const localRows = await localTable.toArray();
      const staleSyncedIds = localRows
        .filter(
          (row) => row.syncStatus === 'synced' && !remoteIds.has(row.id)
        )
        .map((row) => row.id);
      if (staleSyncedIds.length > 0) {
        await localTable.bulkDelete(staleSyncedIds);
      }
    }

    return {
      pushed,
      pulled,
      failed,
      message:
        failed > 0
          ? `Sinkronisasi gagal untuk ${failed} data. ${lastErrorMessage}`
          : undefined,
    };
  } finally {
    isSyncing = false;
  }
}

export function startAutoSync(intervalMs = 60000): () => void {
  const syncAndRetry = () => {
    void runSync({ retryFailed: true });
  };

  const networkListener = Network.addListener(
    'networkStatusChange',
    ({ connected }) => {
      if (connected) syncAndRetry();
    }
  );

  const timer = setInterval(() => {
    syncAndRetry();
  }, intervalMs);

  syncAndRetry();

  return () => {
    clearInterval(timer);
    void networkListener.then((listener) => listener.remove());
  };
}