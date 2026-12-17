import { beforeEach, describe, expect, it } from 'vitest';
import { db, type Product } from '../db/schema';
import { calculateCartTotals, usePosStore } from './posStore';
import { useAuthStore } from './authStore';

const product: Product = {
  id: 'coffee',
  name: 'Coffee',
  sku: 'COF-001',
  categoryId: 'drinks',
  price: 100,
  cost: 40,
  stock: 5,
  lowStockThreshold: 1,
  trackStock: true,
  variants: [{ id: 'large', name: 'Large', priceDelta: 20 }],
  updatedAt: '2026-01-01T00:00:00.000Z',
  syncStatus: 'synced',
};

function resetStore() {
  usePosStore.setState({
    channel: 'sales',
    parkedCarts: {},
    items: [],
    orderDiscountAmount: 0,
    orderNote: '',
    customerName: '',
    activeTicketId: null,
    activeTicketLabel: '',
    lastCompletedTransaction: null,
  });
}

describe('POS cart and checkout logic', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    resetStore();
    useAuthStore.setState({ session: null });
  });

  it('adds free items at Rp 0 per type and merges repeated taps', () => {
    const { addFreeItem } = usePosStore.getState();
    addFreeItem(product, 'bonus', 2);
    addFreeItem(product, 'bonus');
    addFreeItem(product, 'tester', 1);

    const items = usePosStore.getState().items;
    expect(items).toHaveLength(2);
    const bonus = items.find((i) => i.freeType === 'bonus')!;
    expect(bonus).toMatchObject({
      lineId: 'coffee__bonus',
      productName: 'Coffee (Bonus)',
      unitPrice: 0,
      unitCost: 40,
      qty: 3,
      isBonus: true,
    });
    expect(items.find((i) => i.freeType === 'tester')?.lineId).toBe('coffee__tester__bonus');
    expect(calculateCartTotals(items, 0).total).toBe(0);
  });

  it('uses the price entered at sale time and splits lines by price', () => {
    const add = usePosStore.getState().addToCart;
    add(product, undefined, undefined, undefined, 15000);
    add(product, undefined, undefined, undefined, 15000);
    add(product, undefined, undefined, undefined, 12000);

    const items = usePosStore.getState().items;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ unitPrice: 15000, qty: 2 });
    expect(items[1]).toMatchObject({ unitPrice: 12000, qty: 1 });
  });

  it('prices per kg: total follows weight and same-price lines accumulate pcs & kg', async () => {
    await db.products.add(product);
    const add = usePosStore.getState().addToCart;
    // 2 butir melon, total 3,4 kg @ 25.000/kg
    add(product, undefined, undefined, 2, 25000, { priceUnit: 'kg', weightKg: 3.4 });
    add(product, undefined, undefined, 1, 25000, { priceUnit: 'kg', weightKg: 1.6 });
    add(product, undefined, undefined, undefined, 15000); // per pcs, baris terpisah

    let items = usePosStore.getState().items;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ priceUnit: 'kg', qty: 3, weightKg: 5, unitPrice: 25000 });
    expect(calculateCartTotals(items, 0).grossItemsTotal).toBe(25000 * 5 + 15000);

    // Kurangi 1 butir: berat ikut turun sesuai rata-rata per butir.
    usePosStore.getState().updateQty(items[0].lineId, -1);
    usePosStore.getState().setItemWeight(items[0].lineId, 3.25);
    items = usePosStore.getState().items;
    expect(items[0]).toMatchObject({ qty: 2, weightKg: 3.25 });

    usePosStore.getState().setCustomerName('Budi');
    const trx = await usePosStore.getState().checkout({ payments: [] });
    expect(trx.total).toBe(Math.round(25000 * 3.25) + 15000);
    // Stok berkurang per butir.
    expect((await db.products.get('coffee'))?.stock).toBe(5 - 3);
  });

  it('stamps the logged-in sales on transactions and numbers receipts per sales', async () => {
    useAuthStore.setState({
      session: {
        userId: 'usr-budi',
        username: 'budi',
        displayName: 'Budi',
        role: 'sales',
      },
    });
    usePosStore.getState().addToCart(product, undefined, undefined, 1, 5000);
    usePosStore.getState().setCustomerName('  Siti  ');
    const trx = await usePosStore
      .getState()
      .checkout({ payments: [{ method: 'cash', amount: 5000 }] });

    expect(trx).toMatchObject({
      salesId: 'usr-budi',
      salesName: 'Budi',
      customerName: 'Siti',
      total: 5000,
    });
    expect(usePosStore.getState().customerName).toBe('');
    expect(trx.receiptNo).toMatch(/^TRX-\d{6}-BUDI-0001$/);
  });

  it('adds product variants and modifiers as distinct cart lines', () => {
    const add = usePosStore.getState().addToCart;
    add(product, product.variants[0], { id: 'oat', name: 'Oat milk', price: 5 });
    add(product, product.variants[0], { id: 'oat', name: 'Oat milk', price: 5 });
    add(product);

    const items = usePosStore.getState().items;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      productId: 'coffee',
      variantName: 'Large',
      modifierName: 'Oat milk',
      unitPrice: 125,
      qty: 2,
    });
    expect(items[1]).toMatchObject({ unitPrice: 100, qty: 1 });
  });

  it('rounds each quantities to integers and weight quantities to three decimals', () => {
    const add = usePosStore.getState().addToCart;
    add(product, undefined, undefined, 2.7);
    const eachLine = usePosStore.getState().items[0];
    expect(eachLine.qty).toBe(3);

    usePosStore.getState().setItemQty(eachLine.lineId, 0);
    const weightProduct = { ...product, id: 'rice', soldBy: 'weight' as const };
    add(weightProduct, undefined, undefined, 0.12356);
    expect(usePosStore.getState().items[0].qty).toBe(0.124);
  });

  it('clamps line and order discounts and rounds tax on the discounted amount', () => {
    usePosStore.getState().addToCart(product, undefined, undefined, 2);
    const lineId = usePosStore.getState().items[0].lineId;
    usePosStore.getState().setItemDiscount(lineId, 500);
    usePosStore.getState().setOrderDiscount(500);

    expect(usePosStore.getState().items[0].discountAmount).toBe(200);
    expect(
      calculateCartTotals(usePosStore.getState().items, 500, 0.1)
    ).toMatchObject({
      grossItemsTotal: 200,
      itemDiscountsTotal: 200,
      subtotal: 0,
      clampedOrderDiscount: 0,
      discountTotal: 200,
      taxAmount: 0,
      total: 0,
      totalCost: 80,
    });

    const discountedTotals = calculateCartTotals(
      [{ ...usePosStore.getState().items[0], discountAmount: 20 }],
      30,
      0.1
    );
    expect(discountedTotals).toMatchObject({
      subtotal: 180,
      discountTotal: 50,
      taxAmount: 15,
      total: 165,
    });
  });

  it('updates, removes and clears cart state safely', () => {
    usePosStore.getState().addToCart(product);
    const lineId = usePosStore.getState().items[0].lineId;
    usePosStore.getState().updateQty(lineId, -1);
    expect(usePosStore.getState().items).toHaveLength(0);

    usePosStore.getState().addToCart(product);
    usePosStore.getState().setOrderDiscount(25);
    usePosStore.getState().setOrderNote('Takeaway');
    usePosStore.getState().clearCart();
    expect(usePosStore.getState()).toMatchObject({
      items: [],
      orderDiscountAmount: 0,
      orderNote: '',
      activeTicketId: null,
      activeTicketLabel: '',
    });
  });

  it('saves, reloads and deletes open tickets with sync queue entries', async () => {
    usePosStore.getState().addToCart(product);
    usePosStore.getState().setOrderNote('No sugar');
    const ticket = await usePosStore.getState().saveAsOpenTicket('  Table 4  ');

    expect(ticket?.label).toBe('Table 4');
    expect(usePosStore.getState().items).toHaveLength(0);
    expect(await db.openTickets.get(ticket!.id)).toMatchObject({
      label: 'Table 4',
      note: 'No sugar',
    });
    expect(await db.syncQueue.count()).toBe(1);

    usePosStore.getState().loadOpenTicket(ticket!);
    expect(usePosStore.getState()).toMatchObject({
      activeTicketId: ticket!.id,
      activeTicketLabel: 'Table 4',
      orderNote: 'No sugar',
    });

    await usePosStore.getState().deleteOpenTicket(ticket!.id);
    expect(await db.openTickets.get(ticket!.id)).toBeUndefined();
    expect(usePosStore.getState().activeTicketId).toBeNull();
    expect(await db.syncQueue.where('action').equals('delete').count()).toBe(1);
  });

  it('does not save an empty cart as an open ticket', async () => {
    await expect(usePosStore.getState().saveAsOpenTicket()).resolves.toBeNull();
    expect(await db.openTickets.count()).toBe(0);
    expect(await db.syncQueue.count()).toBe(0);
  });

  it('rejects empty checkout without writing a transaction', async () => {
    await expect(
      usePosStore.getState().checkout({ payments: [] })
    ).rejects.toThrow('Keranjang kosong.');
    expect(await db.transactions.count()).toBe(0);
  });

  it('rejects sales checkout without a customer name', async () => {
    usePosStore.getState().addToCart(product, undefined, undefined, 1, 5000);
    usePosStore.getState().setCustomerName('   ');
    await expect(
      usePosStore
        .getState()
        .checkout({ payments: [{ method: 'cash', amount: 5000 }] })
    ).rejects.toThrow('Nama pelanggan wajib diisi sebelum checkout.');
    expect(await db.transactions.count()).toBe(0);
    expect(await db.syncQueue.count()).toBe(0);
  });

  it('checks out with tax, updates tracked stock and queues transaction changes', async () => {
    await db.products.add(product);
    usePosStore.getState().setCustomerName('Budi');
    usePosStore.getState().addToCart(product, undefined, undefined, 2);
    usePosStore.getState().setItemDiscount(
      usePosStore.getState().items[0].lineId,
      10
    );
    const transaction = await usePosStore.getState().checkout({
      payments: [{ method: 'cash', amount: 209, tenderedAmount: 220, changeAmount: 11 }],
      taxRate: 0.1,
      note: 'Paid at counter',
    });

    expect(transaction).toMatchObject({
      subtotal: 190,
      discountTotal: 10,
      taxAmount: 19,
      total: 209,
      totalCost: 80,
      note: 'Paid at counter',
      status: 'completed',
    });
    expect(transaction.receiptNo).toMatch(/^TRX-\d{6}-\d{4}$/);
    expect(await db.products.get('coffee')).toMatchObject({
      stock: 3,
      syncStatus: 'pending',
    });
    expect(await db.transactions.get(transaction.id)).toEqual(transaction);
    expect(await db.syncQueue.count()).toBe(2);
    expect(usePosStore.getState()).toMatchObject({
      items: [],
      orderDiscountAmount: 0,
      lastCompletedTransaction: transaction,
    });
  });
});

describe('Bazaar mode', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    resetStore();
    useAuthStore.setState({ session: null });
  });

  it('records bazaar checkouts as bazaar transactions with a BZR receipt number', async () => {
    useAuthStore.setState({
      session: {
        userId: 'usr-general',
        username: 'general',
        displayName: 'Umum',
        role: 'bazaar',
      },
    });
    usePosStore.getState().setChannel('bazaar');
    usePosStore.getState().addToCart(product, undefined, undefined, 2, product.price);
    const trx = await usePosStore
      .getState()
      .checkout({ payments: [{ method: 'cash', amount: 200 }] });

    expect(trx).toMatchObject({ channel: 'bazaar', total: 200 });
    expect(trx.items[0]).toMatchObject({ unitPrice: 100, qty: 2 });
    expect(trx.receiptNo).toMatch(/^BZR-\d{6}-GENERAL-0001$/);
  });

  it('always records bazaar accounts as bazaar, even if the cart mode is sales', async () => {
    useAuthStore.setState({
      session: {
        userId: 'usr-general',
        username: 'general',
        displayName: 'Umum',
        role: 'bazaar',
      },
    });
    usePosStore.getState().addToCart(product, undefined, undefined, 1, 100);
    const trx = await usePosStore
      .getState()
      .checkout({ payments: [{ method: 'cash', amount: 100 }] });
    expect(trx.channel).toBe('bazaar');
  });

  it('keeps daily sales transactions marked as sales', async () => {
    usePosStore.getState().addToCart(product, undefined, undefined, 1, 5000);
    usePosStore.getState().setCustomerName('Budi');
    const trx = await usePosStore
      .getState()
      .checkout({ payments: [{ method: 'cash', amount: 5000 }] });
    expect(trx.channel).toBe('sales');
    expect(trx.receiptNo).toMatch(/^TRX-/);
  });

  it('keeps a separate cart per mode when switching between Sales and Bazaar', () => {
    const store = usePosStore.getState;
    store().addToCart(product, undefined, undefined, 1, 15000);
    store().setCustomerName('Siti');

    store().setChannel('bazaar');
    expect(store().items).toHaveLength(0);
    expect(store().customerName).toBe('');
    store().addToCart(product, undefined, undefined, 3, 100);

    store().setChannel('sales');
    expect(store().items).toHaveLength(1);
    expect(store().items[0]).toMatchObject({ unitPrice: 15000, qty: 1 });
    expect(store().customerName).toBe('Siti');

    store().setChannel('bazaar');
    expect(store().items[0]).toMatchObject({ unitPrice: 100, qty: 3 });

    store().resetPos();
    expect(store()).toMatchObject({ channel: 'sales', items: [], parkedCarts: {} });
  });

  it('tags open tickets saved in bazaar mode', async () => {
    usePosStore.getState().setChannel('bazaar');
    usePosStore.getState().addToCart(product, undefined, undefined, 1, 100);
    const ticket = await usePosStore.getState().saveAsOpenTicket('Meja 1');
    expect(ticket?.channel).toBe('bazaar');
  });
});
