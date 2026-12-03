import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Package,
  FolderOpen,
  SlidersHorizontal,
  Percent,
  Plus,
  Trash2,
  Camera,
  Image as ImageIcon,
  Check,
  X,
  Search,
  AlertTriangle,
} from 'lucide-react';
import {
  db,
  type Category,
  type DiscountPreset,
  type DiscountValueType,
  type ModifierGroup,
  type ModifierOption,
  type PosShape,
  type Product,
  type SoldBy,
} from '../db/schema';

type ItemsSubTab = 'list' | 'category' | 'modifiers' | 'discounts';

const SUB_TABS: readonly {
  id: ItemsSubTab;
  label: string;
  icon: typeof Package;
}[] = [
  { id: 'list', label: 'List Items', icon: Package },
  { id: 'category', label: 'Category', icon: FolderOpen },
  { id: 'modifiers', label: 'Modifiers', icon: SlidersHorizontal },
  { id: 'discounts', label: 'Discounts', icon: Percent },
];

const POS_COLORS = [
  '#059669',
  '#0284c7',
  '#4f46e5',
  '#9333ea',
  '#db2777',
  '#e11d48',
  '#d97706',
  '#475569',
];

const POS_SHAPES: { id: PosShape; label: string }[] = [
  { id: 'rounded', label: 'Rounded' },
  { id: 'square', label: 'Square' },
  { id: 'pill', label: 'Pill' },
  { id: 'circle', label: 'Circle' },
];

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 9);
  return `${prefix}-${Date.now()}-${rand}`;
}

function getSwatchClass(shape: PosShape | undefined): string {
  if (shape === 'circle' || shape === 'pill') {
    return 'h-7 w-7 shrink-0 rounded-full';
  }
  if (shape === 'square') {
    return 'h-7 w-7 shrink-0 rounded-none';
  }
  return 'h-7 w-7 shrink-0 rounded-lg';
}

export function ItemsPage() {
  const [activeSubTab, setActiveSubTab] = useState<ItemsSubTab>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [saving, setSaving] = useState(false);

  // --- LIST ITEMS STATE ---
  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemCategoryId, setItemCategoryId] = useState('');
  const [soldBy, setSoldBy] = useState<SoldBy>('each');
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');

  // Inventory
  const [trackStock, setTrackStock] = useState(true);
  const [inStock, setInStock] = useState('0');
  const [lowStock, setLowStock] = useState('5');

  // Representation on POS
  const [repMode, setRepMode] = useState<'color_shape' | 'image'>('color_shape');
  const [posColor, setPosColor] = useState('#059669');
  const [posShape, setPosShape] = useState<PosShape>('rounded');
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(undefined);

  // Quick Create Category Modal from Item Dropdown
  const [isQuickCatModalOpen, setIsQuickCatModalOpen] = useState(false);
  const [quickCatName, setQuickCatName] = useState('');
  const [quickCatColor, setQuickCatColor] = useState('#059669');

  // Camera Modal for Take Photo
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement | null>(null);

  // --- CATEGORY STATE ---
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState('#059669');
  const [assignModalCategory, setAssignModalCategory] = useState<Category | null>(
    null
  );
  const [selectedProductIdsForCat, setSelectedProductIdsForCat] = useState<
    Set<string>
  >(new Set());

  // --- MODIFIERS STATE ---
  const [isModifierModalOpen, setIsModifierModalOpen] = useState(false);
  const [editingModGroup, setEditingModGroup] = useState<ModifierGroup | null>(
    null
  );
  const [modGroupName, setModGroupName] = useState('');
  const [optionNameInput, setOptionNameInput] = useState('');
  const [optionPriceInput, setOptionPriceInput] = useState('');
  const [modOptions, setModOptions] = useState<ModifierOption[]>([]);

  // --- DISCOUNTS STATE ---
  const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState<DiscountPreset | null>(
    null
  );
  const [discountName, setDiscountName] = useState('');
  const [discountType, setDiscountType] = useState<DiscountValueType>('percent');
  const [discountValue, setDiscountValue] = useState('');

  // --- LIVE QUERIES ---
  const categories =
    useLiveQuery(async () => {
      const all = await db.categories.toArray();
      return all
        .filter((c) => !c.isDeleted)
        .sort((a, b) => a.sortOrder - b.sortOrder);
    }, []) ?? [];

  const products =
    useLiveQuery(async () => {
      const all = await db.products.toArray();
      return all.filter((p) => !p.isDeleted);
    }, []) ?? [];

  const modifiers =
    useLiveQuery(async () => {
      const all = await db.modifiers.toArray();
      return all.filter((m) => !m.isDeleted);
    }, []) ?? [];

  const discounts =
    useLiveQuery(async () => {
      const all = await db.discounts.toArray();
      return all.filter((d) => !d.isDeleted);
    }, []) ?? [];

  const effectiveCategoryId =
    itemCategoryId || categories[0]?.id || 'cat-general';

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    if (!normalizedQuery) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(normalizedQuery) ||
        p.sku.toLowerCase().includes(normalizedQuery) ||
        (p.barcode ?? '').toLowerCase().includes(normalizedQuery)
    );
  }, [products, normalizedQuery]);

  const filteredCategories = useMemo(() => {
    if (!normalizedQuery) return categories;
    return categories.filter((c) =>
      c.name.toLowerCase().includes(normalizedQuery)
    );
  }, [categories, normalizedQuery]);

  const filteredModifiers = useMemo(() => {
    if (!normalizedQuery) return modifiers;
    return modifiers.filter(
      (m) =>
        m.name.toLowerCase().includes(normalizedQuery) ||
        (m.options ?? []).some((opt) =>
          opt.name.toLowerCase().includes(normalizedQuery)
        )
    );
  }, [modifiers, normalizedQuery]);

  const filteredDiscounts = useMemo(() => {
    if (!normalizedQuery) return discounts;
    return discounts.filter((d) =>
      d.name.toLowerCase().includes(normalizedQuery)
    );
  }, [discounts, normalizedQuery]);

  const searchPlaceholder =
    activeSubTab === 'list'
      ? 'Search item, SKU, barcode...'
      : activeSubTab === 'category'
      ? 'Search category...'
      : activeSubTab === 'modifiers'
      ? 'Search modifier or option...'
      : 'Search discount...';

  // --- ITEM HELPERS ---
  const resetItemForm = () => {
    setEditingProduct(null);
    setItemName('');
    setItemCategoryId(categories[0]?.id ?? '');
    setSoldBy('each');
    setPrice('');
    setCost('');
    setSku('');
    setBarcode('');
    setTrackStock(true);
    setInStock('0');
    setLowStock('5');
    setRepMode('color_shape');
    setPosColor('#059669');
    setPosShape('rounded');
    setImageDataUrl(undefined);
  };

  const openAddItemModal = (presetCategoryId?: string) => {
    resetItemForm();
    if (presetCategoryId) {
      setItemCategoryId(presetCategoryId);
    }
    setIsItemModalOpen(true);
  };

  const closeItemModal = () => {
    setIsItemModalOpen(false);
    resetItemForm();
  };

  const handleEditItem = (product: Product) => {
    setActiveSubTab('list');
    setEditingProduct(product);
    setItemName(product.name);
    setItemCategoryId(product.categoryId);
    setSoldBy(product.soldBy ?? 'each');
    setPrice(String(product.price));
    setCost(String(product.cost));
    setSku(product.sku);
    setBarcode(product.barcode ?? '');
    setTrackStock(product.trackStock);
    setInStock(String(product.stock));
    setLowStock(String(product.lowStockThreshold));
    setRepMode(product.posRepresentation?.mode ?? 'color_shape');
    setPosColor(product.posRepresentation?.color ?? '#059669');
    setPosShape(product.posRepresentation?.shape ?? 'rounded');
    setImageDataUrl(product.posRepresentation?.imageDataUrl);
    setIsItemModalOpen(true);
  };

  const createCategoryRecord = async (
    nameValue: string,
    colorValue: string
  ): Promise<Category> => {
    const now = new Date().toISOString();
    const cat: Category = {
      id: makeId('cat'),
      name: nameValue.trim(),
      color: colorValue,
      sortOrder: categories.length + 1,
      updatedAt: now,
      syncStatus: 'pending',
    };

    await db.transaction('rw', db.categories, db.syncQueue, async () => {
      await db.categories.add(cat);
      await db.syncQueue.add({
        entity: 'categories',
        entityId: cat.id,
        action: 'upsert',
        payload: cat,
        status: 'pending',
        updatedAt: now,
        createdAt: now,
      });
    });

    return cat;
  };

  const handleCategorySelectChange = (value: string) => {
    if (value === '__create_new__') {
      setQuickCatName('');
      setQuickCatColor('#059669');
      setIsQuickCatModalOpen(true);
      return;
    }
    setItemCategoryId(value);
  };

  const handleSaveQuickCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickCatName.trim() || saving) return;
    setSaving(true);
    try {
      const created = await createCategoryRecord(quickCatName, quickCatColor);
      setItemCategoryId(created.id);
      setQuickCatName('');
      setIsQuickCatModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result);
        setRepMode('image');
      }
    };
    reader.readAsDataURL(file);
  };

  const stopCameraStream = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      setCameraStream(null);
    }
    setIsCameraOpen(false);
  };

  const handleOpenCamera = async () => {
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        setCameraStream(stream);
        setIsCameraOpen(true);
        setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play();
          }
        }, 50);
        return;
      } catch {
        // Fallback to native file camera input
      }
    }
    cameraCaptureInputRef.current?.click();
  };

  const handleCapturePhotoFrame = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 480;
    canvas.height = videoRef.current.videoHeight || 360;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      setImageDataUrl(canvas.toDataURL('image/jpeg', 0.8));
      setRepMode('image');
    }
    stopCameraStream();
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim() || saving) return;

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const parsedPrice = Math.max(0, Number(price) || 0);
      const parsedCost = Math.max(0, Number(cost) || 0);
      const parsedStock = trackStock ? Math.max(0, Number(inStock) || 0) : 0;
      const parsedLowStock = trackStock
        ? Math.max(0, Number(lowStock) || 0)
        : 0;

      const representation = {
        mode: repMode,
        color: posColor,
        shape: posShape,
        imageDataUrl: repMode === 'image' ? imageDataUrl : undefined,
      };

      const record: Product = editingProduct
        ? {
            ...editingProduct,
            name: itemName.trim(),
            categoryId: effectiveCategoryId,
            soldBy,
            price: parsedPrice,
            cost: parsedCost,
            sku: sku.trim() || editingProduct.sku,
            barcode: barcode.trim() || undefined,
            trackStock,
            stock: parsedStock,
            lowStockThreshold: parsedLowStock,
            posRepresentation: representation,
            updatedAt: now,
            syncStatus: 'pending',
          }
        : {
            id: makeId('prod'),
            name: itemName.trim(),
            categoryId: effectiveCategoryId,
            soldBy,
            price: parsedPrice,
            cost: parsedCost,
            sku: sku.trim() || `SKU-${Math.floor(100 + Math.random() * 900)}`,
            barcode: barcode.trim() || undefined,
            trackStock,
            stock: parsedStock,
            lowStockThreshold: parsedLowStock,
            variants: [],
            posRepresentation: representation,
            updatedAt: now,
            syncStatus: 'pending',
          };

      await db.transaction('rw', db.products, db.syncQueue, async () => {
        await db.products.put(record);
        await db.syncQueue.add({
          entity: 'products',
          entityId: record.id,
          action: 'upsert',
          payload: record,
          status: 'pending',
          updatedAt: now,
          createdAt: now,
        });
      });

      closeItemModal();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (product: Product) => {
    if (saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const deleted: Product = {
        ...product,
        isDeleted: true,
        updatedAt: now,
        syncStatus: 'pending',
      };

      await db.transaction('rw', db.products, db.syncQueue, async () => {
        await db.products.put(deleted);
        await db.syncQueue.add({
          entity: 'products',
          entityId: product.id,
          action: 'delete',
          payload: deleted,
          status: 'pending',
          updatedAt: now,
          createdAt: now,
        });
      });
    } finally {
      setSaving(false);
    }
  };

  // --- CATEGORY HANDLERS ---
  const openAddCategoryModal = () => {
    setEditingCategory(null);
    setCatName('');
    setCatColor('#059669');
    setIsCategoryModalOpen(true);
  };

  const openEditCategoryModal = (cat: Category) => {
    setEditingCategory(cat);
    setCatName(cat.name);
    setCatColor(cat.color || '#059669');
    setIsCategoryModalOpen(true);
  };

  const closeCategoryModal = () => {
    setIsCategoryModalOpen(false);
    setEditingCategory(null);
    setCatName('');
    setCatColor('#059669');
  };

  const handleSaveCategoryModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim() || saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      if (editingCategory) {
        const updated: Category = {
          ...editingCategory,
          name: catName.trim(),
          color: catColor,
          updatedAt: now,
          syncStatus: 'pending',
        };
        await db.transaction('rw', db.categories, db.syncQueue, async () => {
          await db.categories.put(updated);
          await db.syncQueue.add({
            entity: 'categories',
            entityId: updated.id,
            action: 'upsert',
            payload: updated,
            status: 'pending',
            updatedAt: now,
            createdAt: now,
          });
        });
      } else {
        await createCategoryRecord(catName, catColor);
      }
      closeCategoryModal();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    if (saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const deleted: Category = {
        ...cat,
        isDeleted: true,
        updatedAt: now,
        syncStatus: 'pending',
      };

      await db.transaction('rw', db.categories, db.syncQueue, async () => {
        await db.categories.put(deleted);
        await db.syncQueue.add({
          entity: 'categories',
          entityId: cat.id,
          action: 'delete',
          payload: deleted,
          status: 'pending',
          updatedAt: now,
          createdAt: now,
        });
      });

      if (editingCategory?.id === cat.id) {
        closeCategoryModal();
      }
    } finally {
      setSaving(false);
    }
  };

  const openAssignItemsModal = (cat: Category) => {
    setAssignModalCategory(cat);
    const currentIds = new Set(
      products.filter((p) => p.categoryId === cat.id).map((p) => p.id)
    );
    setSelectedProductIdsForCat(currentIds);
  };

  const toggleProductInCategoryModal = (productId: string) => {
    setSelectedProductIdsForCat((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };

  const handleSaveAssignedItems = async () => {
    if (!assignModalCategory || saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const targetCatId = assignModalCategory.id;

      await db.transaction('rw', db.products, db.syncQueue, async () => {
        for (const p of products) {
          const shouldBeInCat = selectedProductIdsForCat.has(p.id);
          if (shouldBeInCat && p.categoryId !== targetCatId) {
            const updated: Product = {
              ...p,
              categoryId: targetCatId,
              updatedAt: now,
              syncStatus: 'pending',
            };
            await db.products.put(updated);
            await db.syncQueue.add({
              entity: 'products',
              entityId: updated.id,
              action: 'upsert',
              payload: updated,
              status: 'pending',
              updatedAt: now,
              createdAt: now,
            });
          }
        }
      });

      setAssignModalCategory(null);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateItemFromCategory = (cat: Category) => {
    closeCategoryModal();
    setActiveSubTab('list');
    openAddItemModal(cat.id);
  };

  // --- MODIFIERS HANDLERS ---
  const openAddModifierModal = () => {
    setEditingModGroup(null);
    setModGroupName('');
    setModOptions([]);
    setOptionNameInput('');
    setOptionPriceInput('');
    setIsModifierModalOpen(true);
  };

  const openEditModifierModal = (group: ModifierGroup) => {
    setEditingModGroup(group);
    setModGroupName(group.name);
    setModOptions(group.options ?? []);
    setOptionNameInput('');
    setOptionPriceInput('');
    setIsModifierModalOpen(true);
  };

  const closeModifierModal = () => {
    setIsModifierModalOpen(false);
    setEditingModGroup(null);
    setModGroupName('');
    setModOptions([]);
    setOptionNameInput('');
    setOptionPriceInput('');
  };

  const handleAddModifierOption = () => {
    if (!optionNameInput.trim()) return;
    const newOpt: ModifierOption = {
      id: makeId('opt'),
      name: optionNameInput.trim(),
      price: Math.max(0, Number(optionPriceInput) || 0),
    };
    setModOptions((prev) => [...prev, newOpt]);
    setOptionNameInput('');
    setOptionPriceInput('');
  };

  const handleSaveModifierGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modGroupName.trim() || saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const record: ModifierGroup = editingModGroup
        ? {
            ...editingModGroup,
            name: modGroupName.trim(),
            options: modOptions,
            updatedAt: now,
            syncStatus: 'pending',
          }
        : {
            id: makeId('mod'),
            name: modGroupName.trim(),
            options: modOptions,
            updatedAt: now,
            syncStatus: 'pending',
          };

      await db.transaction('rw', db.modifiers, db.syncQueue, async () => {
        await db.modifiers.put(record);
        await db.syncQueue.add({
          entity: 'modifiers',
          entityId: record.id,
          action: 'upsert',
          payload: record,
          status: 'pending',
          updatedAt: now,
          createdAt: now,
        });
      });

      closeModifierModal();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteModifierGroup = async (group: ModifierGroup) => {
    if (saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const deleted: ModifierGroup = {
        ...group,
        isDeleted: true,
        updatedAt: now,
        syncStatus: 'pending',
      };

      await db.transaction('rw', db.modifiers, db.syncQueue, async () => {
        await db.modifiers.put(deleted);
        await db.syncQueue.add({
          entity: 'modifiers',
          entityId: group.id,
          action: 'delete',
          payload: deleted,
          status: 'pending',
          updatedAt: now,
          createdAt: now,
        });
      });
    } finally {
      setSaving(false);
    }
  };

  // --- DISCOUNTS HANDLERS ---
  const openAddDiscountModal = () => {
    setEditingDiscount(null);
    setDiscountName('');
    setDiscountType('percent');
    setDiscountValue('');
    setIsDiscountModalOpen(true);
  };

  const openEditDiscountModal = (disc: DiscountPreset) => {
    setEditingDiscount(disc);
    setDiscountName(disc.name);
    setDiscountType(disc.valueType);
    setDiscountValue(String(disc.value));
    setIsDiscountModalOpen(true);
  };

  const closeDiscountModal = () => {
    setIsDiscountModalOpen(false);
    setEditingDiscount(null);
    setDiscountName('');
    setDiscountType('percent');
    setDiscountValue('');
  };

  const handleSaveDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!discountName.trim() || saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const parsedVal = Math.max(0, Number(discountValue) || 0);
      const record: DiscountPreset = editingDiscount
        ? {
            ...editingDiscount,
            name: discountName.trim(),
            valueType: discountType,
            value: parsedVal,
            updatedAt: now,
            syncStatus: 'pending',
          }
        : {
            id: makeId('disc'),
            name: discountName.trim(),
            valueType: discountType,
            value: parsedVal,
            updatedAt: now,
            syncStatus: 'pending',
          };

      await db.transaction('rw', db.discounts, db.syncQueue, async () => {
        await db.discounts.put(record);
        await db.syncQueue.add({
          entity: 'discounts',
          entityId: record.id,
          action: 'upsert',
          payload: record,
          status: 'pending',
          updatedAt: now,
          createdAt: now,
        });
      });

      closeDiscountModal();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDiscount = async (disc: DiscountPreset) => {
    if (saving) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const deleted: DiscountPreset = {
        ...disc,
        isDeleted: true,
        updatedAt: now,
        syncStatus: 'pending',
      };

      await db.transaction('rw', db.discounts, db.syncQueue, async () => {
        await db.discounts.put(deleted);
        await db.syncQueue.add({
          entity: 'discounts',
          entityId: disc.id,
          action: 'delete',
          payload: deleted,
          status: 'pending',
          updatedAt: now,
          createdAt: now,
        });
      });
    } finally {
      setSaving(false);
    }
  };

  const handleFloatingAddClick = () => {
    if (activeSubTab === 'list') openAddItemModal();
    else if (activeSubTab === 'category') openAddCategoryModal();
    else if (activeSubTab === 'modifiers') openAddModifierModal();
    else if (activeSubTab === 'discounts') openAddDiscountModal();
  };

  const floatingAddLabel =
    activeSubTab === 'list'
      ? 'Add Item'
      : activeSubTab === 'category'
      ? 'Add Category'
      : activeSubTab === 'modifiers'
      ? 'Add Modifier'
      : 'Add Discount';

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-20">
      {/* Header + Search Bar (All Menus) + Non-Scrolling Chips Below Search Bar */}
      <div className="space-y-2.5">
        <div className="flex flex-col justify-between gap-2.5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Package className="h-5 w-5 text-emerald-600" />
            <h1 className="text-lg font-bold text-slate-900">Items</h1>
          </div>

          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-8 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Sub-Menu Chips Below Search Bar (Fits width without horizontal scroll) */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-2">
          {SUB_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id)}
                className={`flex min-w-0 items-center justify-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold transition sm:px-3.5 sm:text-xs ${
                  active
                    ? 'border-emerald-600 bg-emerald-600 text-white shadow-2xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Raised Circular "+" Floating Action Button Above Bottom Tabs */}
      <button
        type="button"
        onClick={handleFloatingAddClick}
        aria-label={floatingAddLabel}
        title={floatingAddLabel}
        className="fixed right-5 bottom-20 z-40 inline-flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg transition hover:scale-105 hover:bg-emerald-700 active:scale-95"
      >
        <Plus className="h-6 w-6" />
      </button>

      {/* ================= 1. LIST ITEMS ================= */}
      {activeSubTab === 'list' && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="px-4 py-3">Item</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Sold By</th>
                <th className="px-4 py-3">Price / Cost</th>
                <th className="px-4 py-3">Stock</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProducts.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-slate-400"
                  >
                    {normalizedQuery
                      ? 'No matching items found.'
                      : 'No items yet. Tap + to create a new item.'}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((product) => {
                  const cat = categoryMap.get(product.categoryId);
                  const isLow =
                    product.trackStock &&
                    product.stock <= product.lowStockThreshold;
                  return (
                    <tr
                      key={product.id}
                      onClick={() => handleEditItem(product)}
                      className="cursor-pointer transition hover:bg-emerald-50/40"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          {product.posRepresentation?.mode === 'image' &&
                          product.posRepresentation.imageDataUrl ? (
                            <img
                              src={product.posRepresentation.imageDataUrl}
                              alt={product.name}
                              className="h-8 w-8 shrink-0 rounded-lg object-cover"
                            />
                          ) : (
                            <span
                              className={getSwatchClass(
                                product.posRepresentation?.shape
                              )}
                              style={{
                                backgroundColor:
                                  product.posRepresentation?.color ?? '#059669',
                              }}
                            />
                          )}
                          <div>
                            <p className="font-semibold text-slate-900">
                              {product.name}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {product.sku}
                              {product.barcode ? ` • ${product.barcode}` : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {cat?.name ?? 'General'}
                      </td>
                      <td className="px-4 py-3 capitalize text-slate-600">
                        {product.soldBy ?? 'each'}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-emerald-700">
                          {formatCurrency(product.price)}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Cost: {formatCurrency(product.cost)}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        {product.trackStock ? (
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              isLow ? 'text-amber-600' : 'text-slate-800'
                            }`}
                          >
                            {isLow && (
                              <AlertTriangle className="h-3.5 w-3.5" />
                            )}
                            {product.stock}
                          </span>
                        ) : (
                          <span className="text-slate-400">Untracked</span>
                        )}
                      </td>
                      <td
                        className="px-4 py-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => void handleDeleteItem(product)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal Form Add / Edit Item */}
      {isItemModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveItem}
            className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-bold text-slate-900">
                {editingProduct
                  ? `Edit Item: ${editingProduct.name}`
                  : 'Add New Item'}
              </h2>
              <button
                type="button"
                onClick={closeItemModal}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Item Name */}
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Item Name *
                </label>
                <input
                  type="text"
                  required
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g. Iced Latte"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {/* Category with + New Category at bottom of select */}
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Category
                </label>
                <select
                  value={effectiveCategoryId}
                  onChange={(e) => handleCategorySelectChange(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  <option value="__create_new__">+ New Category</option>
                </select>
              </div>

              {/* Sold By: Bullet / Radio Single Choice */}
              <div>
                <span className="block text-xs font-medium text-slate-700">
                  Sold By
                </span>
                <div className="mt-2 flex items-center gap-5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
                    <input
                      type="radio"
                      name="soldBy"
                      value="each"
                      checked={soldBy === 'each'}
                      onChange={() => setSoldBy('each')}
                      className="h-4 w-4 border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>Each</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
                    <input
                      type="radio"
                      name="soldBy"
                      value="weight"
                      checked={soldBy === 'weight'}
                      onChange={() => setSoldBy('weight')}
                      className="h-4 w-4 border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>Weight</span>
                  </label>
                </div>
              </div>

              {/* Price */}
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Price *
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="18000"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {/* Cost */}
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Cost
                </label>
                <input
                  type="number"
                  min={0}
                  value={cost}
                  onChange={(e) => setCost(e.target.value)}
                  placeholder="7500"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {/* SKU & Barcode */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    SKU
                  </label>
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="SKU-001"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Barcode
                  </label>
                  <input
                    type="text"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="899..."
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Inventory */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold text-slate-800">Inventory</h3>
                  <p className="text-[11px] text-slate-500">
                    Track stock to monitor incoming inventory and low-stock
                    alerts.
                  </p>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={trackStock}
                    onChange={(e) => setTrackStock(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  <span>Track Stock ({trackStock ? 'ON' : 'OFF'})</span>
                </label>
              </div>

              {trackStock && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      In Stock
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={soldBy === 'weight' ? '0.01' : '1'}
                      value={inStock}
                      onChange={(e) => setInStock(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Low Stock
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={soldBy === 'weight' ? '0.01' : '1'}
                      value={lowStock}
                      onChange={(e) => setLowStock(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Representation on POS */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-800">
                    Representation on POS
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Choose color &amp; shape or upload a product photo for the
                    POS grid.
                  </p>
                </div>

                <div className="inline-flex rounded-xl bg-slate-200/70 p-1">
                  <button
                    type="button"
                    onClick={() => setRepMode('color_shape')}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                      repMode === 'color_shape'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Color &amp; Shape
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepMode('image')}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                      repMode === 'image'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Image
                  </button>
                </div>
              </div>

              {repMode === 'color_shape' ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600">
                      Color
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {POS_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setPosColor(hex)}
                          className={`h-7 w-7 rounded-full border-2 ${
                            posColor === hex
                              ? 'scale-110 border-slate-900'
                              : 'border-white'
                          }`}
                          style={{ backgroundColor: hex }}
                          aria-label={`Select color ${hex}`}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600">
                      Shape
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {POS_SHAPES.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setPosShape(s.id)}
                          className={`border px-2.5 py-1 text-xs font-medium ${
                            s.id === 'pill' ? 'rounded-full px-3.5' : 'rounded-lg'
                          } ${
                            posShape === s.id
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                              : 'border-slate-300 bg-white text-slate-700'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoFileChange}
                    className="hidden"
                  />
                  <input
                    ref={cameraCaptureInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoFileChange}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <ImageIcon className="h-4 w-4 text-sky-600" />
                    <span>Choose Photo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleOpenCamera()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Camera className="h-4 w-4 text-emerald-600" />
                    <span>Take Photo</span>
                  </button>

                  {imageDataUrl && (
                    <div className="flex items-center gap-2">
                      <img
                        src={imageDataUrl}
                        alt="Item preview"
                        className="h-12 w-12 rounded-xl border border-slate-300 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setImageDataUrl(undefined)}
                        className="text-xs font-medium text-rose-600 hover:underline"
                      >
                        Remove Photo
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={closeItemModal}
                className="flex-1 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                <span>Save</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= 2. CATEGORY ================= */}
      {activeSubTab === 'category' && (
        <div className="space-y-4">
          <p className="text-xs text-slate-500">
            Click a category card to edit, assign items, create items, or
            delete.
          </p>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {filteredCategories.length === 0 ? (
              <div className="col-span-full rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-400">
                {normalizedQuery
                  ? 'No matching categories found.'
                  : 'No categories yet. Tap + to create a category.'}
              </div>
            ) : (
              filteredCategories.map((cat) => {
                const itemCount = products.filter(
                  (p) => p.categoryId === cat.id
                ).length;

                return (
                  <div
                    key={cat.id}
                    onClick={() => openEditCategoryModal(cat)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openEditCategoryModal(cat);
                      }
                    }}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-emerald-400 hover:bg-slate-50/70"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-4 w-4 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.color || '#059669' }}
                      />
                      <h3 className="text-sm font-bold text-slate-900">
                        {cat.name}
                      </h3>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                        {itemCount} {itemCount === 1 ? 'item' : 'items'}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteCategory(cat);
                        }}
                        aria-label={`Delete category ${cat.name}`}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Modal Add / Edit Category */}
      {isCategoryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveCategoryModal}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {editingCategory
                  ? `Category: ${editingCategory.name}`
                  : 'New Category'}
              </h3>
              <button
                type="button"
                onClick={closeCategoryModal}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Category Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="e.g. Beverages, Snacks, Bundles..."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700">
                  Category Color
                </label>
                <input
                  type="color"
                  value={catColor}
                  onChange={(e) => setCatColor(e.target.value)}
                  className="h-8 w-12 cursor-pointer rounded-lg border border-slate-300 bg-white p-0.5"
                />
              </div>
            </div>

            {editingCategory && (
              <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    const target = editingCategory;
                    closeCategoryModal();
                    openAssignItemsModal(target);
                  }}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Assign Items
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateItemFromCategory(editingCategory)}
                  className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  Create Items
                </button>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              {editingCategory && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleDeleteCategory(editingCategory)}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              )}
              <button
                type="button"
                onClick={closeCategoryModal}
                className="flex-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= 3. MODIFIERS ================= */}
      {activeSubTab === 'modifiers' && (
        <div className="space-y-4">
          <p className="text-xs text-slate-500">
            Manage modifier groups and add-on option prices.
          </p>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredModifiers.length === 0 ? (
              <div className="col-span-full rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-400">
                {normalizedQuery
                  ? 'No matching modifiers found.'
                  : 'No modifiers yet. Tap + to create a modifier group.'}
              </div>
            ) : (
              filteredModifiers.map((group) => (
                <div
                  key={group.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      {group.name}
                    </h3>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModifierModal(group)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteModifierGroup(group)}
                        aria-label={`Delete modifier ${group.name}`}
                        className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {(group.options ?? []).map((opt) => (
                      <span
                        key={opt.id}
                        className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs text-slate-700"
                      >
                        {opt.name} (+{formatCurrency(opt.price)})
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Modal Add / Edit Modifier */}
      {isModifierModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveModifierGroup}
            className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-bold text-slate-900">
                {editingModGroup
                  ? `Edit Modifier: ${editingModGroup.name}`
                  : 'Add Modifier'}
              </h2>
              <button
                type="button"
                onClick={closeModifierModal}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Modifier Name *
              </label>
              <input
                type="text"
                required
                autoFocus
                value={modGroupName}
                onChange={(e) => setModGroupName(e.target.value)}
                placeholder="e.g. Cup SizeN"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <p className="text-xs font-semibold text-slate-700">Options</p>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  type="text"
                  value={optionNameInput}
                  onChange={(e) => setOptionNameInput(e.target.value)}
                  placeholder="Option name (e.g. Extra Bag)"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none sm:col-span-6"
                />
                <input
                  type="number"
                  min={0}
                  value={optionPriceInput}
                  onChange={(e) => setOptionPriceInput(e.target.value)}
                  placeholder="Price"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none sm:col-span-3"
                />
                <button
                  type="button"
                  onClick={handleAddModifierOption}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-600 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 sm:col-span-3"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add</span>
                </button>
              </div>

              {modOptions.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {modOptions.map((opt, idx) => (
                    <div
                      key={opt.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-800">
                        {opt.name}
                      </span>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-emerald-700">
                          +{formatCurrency(opt.price)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setModOptions((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={closeModifierModal}
                className="flex-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= 4. DISCOUNTS ================= */}
      {activeSubTab === 'discounts' && (
        <div className="space-y-4">
          <p className="text-xs text-slate-500">
            Create preset percentage (%) or fixed amount (Σ) discounts.
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filteredDiscounts.length === 0 ? (
              <div className="col-span-full rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-400">
                {normalizedQuery
                  ? 'No matching discounts found.'
                  : 'No discounts yet. Tap + to create a discount preset.'}
              </div>
            ) : (
              filteredDiscounts.map((disc) => (
                <div
                  key={disc.id}
                  className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
                >
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {disc.name}
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-emerald-700">
                      {disc.valueType === 'percent'
                        ? `${disc.value}%`
                        : `Σ ${formatCurrency(disc.value)}`}
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditDiscountModal(disc)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteDiscount(disc)}
                      aria-label={`Delete discount ${disc.name}`}
                      className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Modal Add / Edit Discount */}
      {isDiscountModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveDiscount}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-sm font-bold text-slate-900">
                {editingDiscount ? 'Edit Discount' : 'New Discount'}
              </h2>
              <button
                type="button"
                onClick={closeDiscountModal}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={discountName}
                  onChange={(e) => setDiscountName(e.target.value)}
                  placeholder="e.g. Member Promo / Fixed 5k"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Value Type
                </label>
                <div className="mt-1 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setDiscountType('percent')}
                    className={`rounded-lg py-1.5 text-xs font-semibold ${
                      discountType === 'percent'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    %
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscountType('fixed')}
                    className={`rounded-lg py-1.5 text-xs font-semibold ${
                      discountType === 'fixed'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Σ (Fixed)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Value ({discountType === 'percent' ? '%' : 'Σ'}) *
                </label>
                <input
                  type="number"
                  min={0}
                  step={discountType === 'percent' ? '0.1' : '1'}
                  required
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  placeholder={discountType === 'percent' ? '10' : '5000'}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={closeDiscountModal}
                className="flex-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Create Category Modal from Item Dropdown */}
      {isQuickCatModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handleSaveQuickCategory(e)}
            className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">New Category</h3>
              <button
                type="button"
                onClick={() => setIsQuickCatModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Category Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={quickCatName}
                  onChange={(e) => setQuickCatName(e.target.value)}
                  placeholder="e.g. Beverages, Snacks..."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700">
                  Category Color
                </label>
                <input
                  type="color"
                  value={quickCatColor}
                  onChange={(e) => setQuickCatColor(e.target.value)}
                  className="h-8 w-12 cursor-pointer rounded-lg border border-slate-300 bg-white p-0.5"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsQuickCatModalOpen(false)}
                className="flex-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Assign Items Modal for Category */}
      {assignModalCategory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Assign Items
                </h3>
                <p className="text-xs text-slate-500">
                  Category: {assignModalCategory.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalCategory(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto">
              {products.map((p) => {
                const checked = selectedProductIdsForCat.has(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleProductInCategoryModal(p.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs ${
                      checked
                        ? 'border-emerald-500 bg-emerald-50/60 font-semibold text-emerald-900'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>{p.name}</span>
                    {checked && <Check className="h-4 w-4 text-emerald-600" />}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setAssignModalCategory(null)}
                className="flex-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSaveAssignedItems()}
                className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Camera Modal for Take Photo */}
      {isCameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Take Photo</h3>
              <button
                type="button"
                onClick={stopCameraStream}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <video
              ref={videoRef}
              autoPlay
              playsInline
              className="aspect-video w-full rounded-xl bg-slate-900 object-cover"
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={stopCameraStream}
                className="flex-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCapturePhotoFrame}
                className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Capture Photo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}