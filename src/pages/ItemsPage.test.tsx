import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { db, type Product } from '../db/schema';
import { ItemsPage } from './ItemsPage';

const existingProduct: Product = {
  id: 'coffee',
  name: 'Coffee',
  sku: 'COF-001',
  categoryId: 'drinks',
  price: 10000,
  cost: 4000,
  stock: 8,
  lowStockThreshold: 2,
  trackStock: true,
  variants: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
  syncStatus: 'synced',
};

describe('Items management flows', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });

  it('creates a category from the item form and saves an item with unlimited stock', async () => {
    const user = userEvent.setup();
    render(<ItemsPage />);

    await user.click(screen.getByRole('button', { name: 'Tambah Item' }));
    const itemForm = within(
      screen.getByRole('heading', { name: 'Tambah Item Baru' }).closest('form')!
    );
    await user.type(itemForm.getByPlaceholderText('mis. Es Kopi Susu'), 'Iced Coffee');
    await user.type(itemForm.getByPlaceholderText('18000'), '18000');
    expect(itemForm.queryByText(/Track Stock/)).not.toBeInTheDocument();
    await user.selectOptions(itemForm.getByRole('combobox'), '__create_new__');

    const categoryForm = within(
      screen.getByRole('heading', { name: 'Kategori Baru' }).closest('form')!
    );
    await user.type(
      categoryForm.getByPlaceholderText('mis. Minuman, Camilan...'),
      'Drinks'
    );
    await user.click(categoryForm.getByRole('button', { name: 'Simpan' }));

    await user.click(itemForm.getByRole('button', { name: 'Simpan' }));

    const savedProduct = await waitFor(async () => {
      const products = await db.products.toArray();
      expect(products).toHaveLength(1);
      return products[0];
    });
    const savedCategory = await db.categories.get(savedProduct.categoryId);

    expect(savedProduct).toMatchObject({
      name: 'Iced Coffee',
      price: 18000,
      cost: 0,
      stock: 0,
      trackStock: false,
      syncStatus: 'pending',
    });
    expect(savedCategory?.name).toBe('Drinks');
    expect(await db.syncQueue.count()).toBe(2);
    expect(await screen.findByText('Iced Coffee')).toBeInTheDocument();
  });

  it('creates modifier options and fixed discount presets', async () => {
    const user = userEvent.setup();
    render(<ItemsPage />);

    await user.click(screen.getByRole('button', { name: 'Modifier' }));
    await user.click(screen.getByRole('button', { name: 'Tambah Modifier' }));
    const modifierForm = within(
      screen.getByRole('heading', { name: 'Tambah Modifier' }).closest('form')!
    );
    await user.type(modifierForm.getByPlaceholderText('mis. Ukuran Gelas'), 'Milk');
    await user.type(
      modifierForm.getByPlaceholderText('Nama opsi (mis. Tas Tambahan)'),
      'Oat'
    );
    await user.type(modifierForm.getByPlaceholderText('Harga'), '5000');
    await user.click(modifierForm.getByRole('button', { name: 'Tambah' }));
    await user.click(modifierForm.getByRole('button', { name: 'Simpan' }));

    await waitFor(async () => {
      expect(await db.modifiers.toArray()).toMatchObject([
        { name: 'Milk', options: [{ name: 'Oat', price: 5000 }] },
      ]);
    });

    await user.click(screen.getByRole('button', { name: 'Diskon' }));
    await user.click(screen.getByRole('button', { name: 'Tambah Diskon' }));
    const discountForm = within(
      screen.getByRole('heading', { name: 'Diskon Baru' }).closest('form')!
    );
    await user.type(
      discountForm.getByPlaceholderText('mis. Promo Member / Potongan 5rb'),
      'Member deal'
    );
    await user.click(discountForm.getByRole('button', { name: 'Σ (Nominal)' }));
    await user.type(discountForm.getByPlaceholderText('5000'), '5000');
    await user.click(discountForm.getByRole('button', { name: 'Simpan' }));

    await waitFor(async () => {
      expect(await db.discounts.toArray()).toMatchObject([
        { name: 'Member deal', valueType: 'fixed', value: 5000 },
      ]);
    });
    expect(await db.syncQueue.count()).toBe(2);
  });

  it('edits and soft-deletes an item while recording sync operations', async () => {
    const user = userEvent.setup();
    await db.products.add(existingProduct);
    render(<ItemsPage />);

    await user.click(await screen.findByText('Coffee'));
    const editForm = within(
      screen.getByRole('heading', { name: 'Ubah Item: Coffee' }).closest('form')!
    );
    await user.clear(editForm.getByPlaceholderText('18000'));
    await user.type(editForm.getByPlaceholderText('18000'), '12000');
    await user.click(editForm.getByRole('button', { name: 'Simpan' }));

    await waitFor(async () => {
      expect(await db.products.get('coffee')).toMatchObject({
        price: 12000,
        syncStatus: 'pending',
      });
    });

    const productRow = (await screen.findByText('Coffee')).closest('tr')!;
    await user.click(within(productRow).getByRole('button', { name: 'Hapus' }));

    await waitFor(async () => {
      expect(await db.products.get('coffee')).toMatchObject({
        isDeleted: true,
        syncStatus: 'pending',
      });
      expect(await db.syncQueue.where('action').equals('delete').count()).toBe(1);
    });
    expect(screen.queryByText('Coffee')).not.toBeInTheDocument();
  });
});
