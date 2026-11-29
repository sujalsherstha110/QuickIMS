import React, { useState, useMemo, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import { 
  X, Plus, Edit2, Trash2, ArrowLeft, Upload, Check, 
  ChefHat, Layers, Sparkles, AlertTriangle, 
  Search, SlidersHorizontal, Package, Tag, 
  FolderTree, Flame, ChevronRight, CheckCircle2, RotateCcw,
  RefreshCw, Boxes, Wine, Download, FileSpreadsheet, FileUp, Loader2, ShieldCheck
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Product, RecipeIngredient } from '../../types';
import { formatNPR } from '../../utils/nepalFormatters';
import { generateUniqueSKU, generateUniqueBarcode } from '../../utils/codeGenerator';
import { Button } from '../common/Button';
import { BulkDataSyncModal } from '../common/BulkDataSyncModal';
import {
  buildMenuExportRows as buildSharedMenuExportRows,
  downloadFullCatalogWorkbook,
  inferMenuDepartment
} from '../../utils/bulkDataSync';
import {
  computeRecipeUnitCostFromStock,
  normalizeUnitSymbol
} from '../../utils/recipeUnitConversion';

// Preset Palette Colors for Menu Tiles
export const TILE_COLORS = [
  { id: 'blue', name: 'Royal Indigo', hex: '#2563eb' },
  { id: 'amber', name: 'Warm Amber', hex: '#d97706' },
  { id: 'emerald', name: 'Fresh Green', hex: '#059669' },
  { id: 'rose', name: 'Chilly Red', hex: '#e11d48' },
  { id: 'sky', name: 'Cool Cyan', hex: '#0284c7' },
  { id: 'purple', name: 'Plum Violet', hex: '#7c3aed' },
  { id: 'brown', name: 'Coffee Brown', hex: '#78350f' },
  { id: 'slate', name: 'Charcoal Slate', hex: '#334155' }
];

import {
  HierarchyConfig,
  DEFAULT_HIERARCHY,
  FRESH_BEANS_DEFAULT_HIERARCHY,
  FRESH_BEANS_PRESET_CATEGORIES,
  getInitialHierarchyForTenant,
  sanitizeMenuHierarchyForTenant,
  HIERARCHY_STORAGE_KEY
} from '../../utils/menuHierarchyUtils';

export type { HierarchyConfig };
export {
  DEFAULT_HIERARCHY,
  FRESH_BEANS_DEFAULT_HIERARCHY,
  FRESH_BEANS_PRESET_CATEGORIES,
  getInitialHierarchyForTenant,
  sanitizeMenuHierarchyForTenant,
  HIERARCHY_STORAGE_KEY
};

export interface MenuArchitectureManagerProps {
  onClose?: () => void;
  isModal?: boolean;
  initialTab?: 'browse' | 'master' | 'bulk';
  initialItemId?: string;
}

export const MenuArchitectureManager: React.FC<MenuArchitectureManagerProps> = ({ 
  onClose,
  isModal = false,
  initialTab,
  initialItemId
}) => {
  const { 
    products, 
    stockItems,
    addProduct, 
    addProductsBatch, 
    updateProduct, 
    updateProductsBatch,
    deleteProduct, 
    deleteProductsBatch,
    adaptMenuToTaxInclusive,
    menuHierarchy, 
    updateMenuHierarchy,
    restaurantId,
    canStaffDo
  } = useApp();

  const canCreateMenu = canStaffDo('menuCatalog', 'write');
  const canUpdateMenu = canStaffDo('menuCatalog', 'update');
  const canDeleteMenu = canStaffDo('menuCatalog', 'delete');

  // Active view: 'browse' (3-Pane catalog & recipe editor) or 'master' (Manage all 4 levels) or 'bulk' (Upload spreadsheet/CSV)
  const [activeTab, setActiveTab] = useState<'browse' | 'master' | 'bulk'>(initialTab || 'browse');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  // Load and persist hierarchy configuration
  const [hierarchy, setHierarchy] = useState<HierarchyConfig>(() => {
    try {
      // Clear legacy storage keys from previous iterations
      localStorage.removeItem('quickims_menu_hierarchy_v2');
      localStorage.removeItem('quickims_menu_hierarchy_v3');
      localStorage.removeItem('quickims_menu_hierarchy_v4');
      const cached = localStorage.getItem(HIERARCHY_STORAGE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.departments && parsed.categories && parsed.subCategories && parsed.prepStyles) {
          const base = {
            departments: Array.isArray(parsed.departments) && parsed.departments.length > 0 ? parsed.departments : DEFAULT_HIERARCHY.departments,
            categories: parsed.categories || { Food: [], Drink: [] },
            subCategories: parsed.subCategories || {},
            prepStyles: parsed.prepStyles || {},
            categoryColors: parsed.categoryColors || {}
          };
          const { cleaned } = sanitizeMenuHierarchyForTenant(base, products || [], restaurantId);
          return cleaned || base;
        }
      }
    } catch (e) {
      console.error('Failed to load menu hierarchy', e);
    }
    return getInitialHierarchyForTenant(restaurantId);
  });

  const lastSyncedHierarchyJsonRef = useRef<string>('');
  const prevRestaurantIdRef = useRef<string>(restaurantId);

  const persistHierarchy = (newHierarchyOrUpdater: HierarchyConfig | ((prev: HierarchyConfig) => HierarchyConfig)) => {
    setHierarchy(prev => {
      const rawNext = typeof newHierarchyOrUpdater === 'function' ? newHierarchyOrUpdater(prev) : newHierarchyOrUpdater;
      const next: HierarchyConfig =
        restaurantId !== 'restro_freshbeans110_gmail_com' && restaurantId !== 'restro_demo_preview'
          ? { ...rawNext, _sanitizedOnce: true }
          : rawNext;
      try {
        localStorage.setItem(HIERARCHY_STORAGE_KEY, JSON.stringify(next));
      } catch (e) {}
      if (updateMenuHierarchy) {
        lastSyncedHierarchyJsonRef.current = JSON.stringify(next);
        updateMenuHierarchy(next).catch(() => null);
      }
      return next;
    });
  };

  // Synchronize with cloud menu hierarchy when received from AppContext & reset cleanly when tenant changes
  useEffect(() => {
    const tenantChanged = prevRestaurantIdRef.current !== restaurantId;
    if (tenantChanged) {
      prevRestaurantIdRef.current = restaurantId;
      lastSyncedHierarchyJsonRef.current = '';
      setSelectedProductId(null);
      setSelectedCat('');
    }

    if (menuHierarchy && menuHierarchy.departments && Array.isArray(menuHierarchy.departments) && menuHierarchy.departments.length > 0) {
      const { cleaned, wasPolluted } = sanitizeMenuHierarchyForTenant(menuHierarchy, products || [], restaurantId);
      const effectiveSource = cleaned || menuHierarchy;
      const remoteJson = JSON.stringify(effectiveSource);
      if (!tenantChanged && !wasPolluted && remoteJson === lastSyncedHierarchyJsonRef.current) return;

      const remoteCats = effectiveSource.categories || {};
      const nextCategories: Record<string, string[]> = {};
      (effectiveSource.departments || []).forEach((dept: string) => {
        nextCategories[dept] = Array.isArray(remoteCats[dept]) ? Array.from(new Set(remoteCats[dept].filter(Boolean))) : [];
      });
      Object.keys(remoteCats).forEach(dept => {
        if (!nextCategories[dept] && Array.isArray(remoteCats[dept])) {
          nextCategories[dept] = Array.from(new Set(remoteCats[dept].filter(Boolean)));
        }
      });

      const nextObj: HierarchyConfig = {
        departments: effectiveSource.departments,
        categories: nextCategories,
        subCategories: { ...(effectiveSource.subCategories || {}) },
        prepStyles: { ...(effectiveSource.prepStyles || {}) },
        categoryColors: { ...(effectiveSource.categoryColors || {}) }
      };

      lastSyncedHierarchyJsonRef.current = JSON.stringify(nextObj);
      setHierarchy(nextObj);
      try {
        localStorage.setItem(HIERARCHY_STORAGE_KEY, JSON.stringify(nextObj));
      } catch {}
      if (wasPolluted && updateMenuHierarchy) {
        updateMenuHierarchy(nextObj).catch(() => null);
      }
    } else if (tenantChanged || menuHierarchy === null) {
      lastSyncedHierarchyJsonRef.current = '';
      setHierarchy(getInitialHierarchyForTenant(restaurantId));
    }
  }, [restaurantId, menuHierarchy, products]);

  // Selected State in Browser
  const [selectedDept, setSelectedDept] = useState<string>('Food');
  const [selectedCat, setSelectedCat] = useState<string>('');
  const [selectedSubCatFilter, setSelectedSubCatFilter] = useState<string>('ALL');
  const [selectedPrepStyleFilter, setSelectedPrepStyleFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);

  // Modal states for managing levels
  const [manageModal, setManageModal] = useState<{
    open: boolean;
    type: 'dept' | 'cat' | 'subCat' | 'prepStyle';
    mode: 'create' | 'edit';
    targetName?: string;
    parentCategory?: string;
    parentDept?: string;
    initialValue?: string;
    initialColor?: string;
  }>({
    open: false,
    type: 'dept',
    mode: 'create'
  });

  const [modalInputValue, setModalInputValue] = useState('');
  const [modalColorValue, setModalColorValue] = useState(TILE_COLORS[0].hex);

  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void> | void;
  }>({
    open: false,
    title: '',
    message: '',
    confirmLabel: 'Confirm',
    onConfirm: () => {}
  });
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);
  const isConfirmBusyRef = useRef(false);

  // Bulk Upload State (defaults to non-destructive 'upsert' so existing manual & bulk items are preserved)
  const [bulkCsvText, setBulkCsvText] = useState('');
  const [bulkImportMode, setBulkImportMode] = useState<'upsert' | 'append' | 'replace'>('upsert');
  const [showFullSyncModal, setShowFullSyncModal] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedFileSize, setUploadedFileSize] = useState<string | null>(null);
  const [csvFeedback, setCsvFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isProcessingBulk, setIsProcessingBulk] = useState(false);
  const isProcessingBulkRef = useRef(false);
  const lastBulkImportAtRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Checkbox toggle for manual SKU and Barcode editing
  const [allowEditSkuBarcode, setAllowEditSkuBarcode] = useState(false);

  // Editing Item state (Right Inspector)
  const [editingItem, setEditingItem] = useState<{
    id?: string;
    sku?: string;
    barcode?: string;
    hsCode?: string;
    name: string;
    price: number;
    taxRatePercent?: number;
    isTaxInclusive?: boolean;
    department: string;
    category: string;
    subCategory: string;
    prepStyle: string;
    tileColor: string;
    customAddons: { name: string; price: number }[];
    recipeIngredients: RecipeIngredient[];
    orderRoutingStation?: 'kitchen' | 'bar';
    trackStock: boolean;
    currentStock: number;
    reorderLevel: number;
  }>({
    sku: '',
    barcode: '',
    hsCode: '',
    name: '',
    price: 0,
    taxRatePercent: 13,
    isTaxInclusive: true,
    department: 'Food',
    category: '',
    subCategory: '',
    prepStyle: '',
    tileColor: '#2563eb',
    orderRoutingStation: 'kitchen',
    customAddons: [],
    recipeIngredients: [],
    trackStock: false,
    currentStock: 0,
    reorderLevel: 0
  });

  const [tempAddonName, setTempAddonName] = useState('');
  const [tempAddonPrice, setTempAddonPrice] = useState<number>(30);

  // Form feedback & loading states
  const itemNameInputRef = useRef<HTMLInputElement>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [isSavingItem, setIsSavingItem] = useState(false);

  // Active products (excluding discontinued)
  const activeProducts = useMemo(() => {
    return (products || []).filter(p => p && p.status !== 'discontinued' && p.name);
  }, [products]);

  // Ensure selectedDept is valid
  useEffect(() => {
    if (!hierarchy.departments.includes(selectedDept)) {
      setSelectedDept(hierarchy.departments[0] || 'Food');
    }
  }, [hierarchy.departments, selectedDept]);

  // Categories in selected Department: derives ONLY from this restaurant's configured hierarchy and active products
  const categoriesInDept = useMemo(() => {
    if (!selectedDept) return [];
    const set = new Set<string>();
    const sDept = String(selectedDept).trim().toLowerCase();
    // 1. Categories from this restaurant's hierarchy
    const hierDepts = Object.keys(hierarchy.categories || {});
    const matchHierKey = hierDepts.find(d => d.toLowerCase() === sDept);
    if (matchHierKey) {
      (hierarchy.categories[matchHierKey] || []).forEach(c => { if (c) set.add(c); });
    }
    // 2. Categories from loaded products belonging to this restaurant
    activeProducts.forEach(p => {
      const pDept = String(p.department || (p.category === 'Alcohol' || p.category === 'Cold' || p.category === 'Hot' || p.category === 'Brewed Coffee' ? 'Drink' : 'Food')).trim().toLowerCase();
      if (pDept === sDept && p.category) {
        set.add(p.category.trim());
      }
    });
    return Array.from(set);
  }, [hierarchy.categories, selectedDept, activeProducts]);

  const categoriesInDeptKey = useMemo(() => categoriesInDept.join('|||'), [categoriesInDept]);

  // Ensure selectedCat is valid
  useEffect(() => {
    if (categoriesInDept.length > 0) {
      if (!selectedCat || !categoriesInDept.includes(selectedCat)) {
        setSelectedCat(categoriesInDept[0]);
      }
    } else if (selectedCat !== '') {
      setSelectedCat('');
    }
  }, [categoriesInDeptKey, selectedCat]);

  // SubCategories in selected Category
  const subCategoriesInCat = useMemo(() => {
    if (!selectedCat) return [];
    const set = new Set<string>(hierarchy.subCategories?.[selectedCat] || []);
    activeProducts.forEach(p => {
      if (p.category === selectedCat) {
        const sub = p.subCategory || p.subcategory;
        if (sub) set.add(sub);
      }
    });
    return Array.from(set);
  }, [hierarchy.subCategories, selectedCat, activeProducts]);

  // PrepStyles in selected Category
  const prepStylesInCat = useMemo(() => {
    if (!selectedCat) return [];
    const set = new Set<string>(hierarchy.prepStyles?.[selectedCat] || []);
    activeProducts.forEach(p => {
      if (p.category === selectedCat && p.prepStyle) {
        set.add(p.prepStyle);
      }
    });
    return Array.from(set);
  }, [hierarchy.prepStyles, selectedCat, activeProducts]);

  // Actual raw ingredients from inventory for BOM mapping
  const rawIngredients = useMemo(() => {
    return (products || []).filter(p => p && (p.itemType === 'raw_ingredient' || (!p.itemType && String(p.category || '').toLowerCase().includes('raw'))));
  }, [products]);

  // Group raw pantry ingredients by category for basis-of-category selection
  const rawIngredientCategories = useMemo(() => {
    const set = new Set<string>();
    rawIngredients.forEach(r => {
      if (r.category) set.add(r.category);
    });
    return Array.from(set);
  }, [rawIngredients]);

  // Reset sub-filters on department or category change
  useEffect(() => {
    setSelectedSubCatFilter('ALL');
    setSelectedPrepStyleFilter('ALL');
  }, [selectedDept, selectedCat]);

  // Items matching current Department & Category & Search
  const filteredItems = useMemo(() => {
    const sDept = String(selectedDept || '').trim().toLowerCase();
    const sCat = String(selectedCat || '').trim().toLowerCase();

    return activeProducts.filter(p => {
      const pDept = String(p.department || (p.category === 'Alcohol' || p.category === 'Cold' || p.category === 'Hot' || p.category === 'Brewed Coffee' ? 'Drink' : 'Food')).trim().toLowerCase();
      const pCat = String(p.category || '').trim().toLowerCase();

      if (sDept && pDept !== sDept) return false;
      if (sCat && pCat !== sCat) return false;

      if (selectedSubCatFilter && selectedSubCatFilter !== 'ALL') {
        const itemSub = String(p.subCategory || p.subcategory || '').trim().toLowerCase();
        if (itemSub !== selectedSubCatFilter.toLowerCase()) return false;
      }

      if (selectedPrepStyleFilter && selectedPrepStyleFilter !== 'ALL') {
        const itemPrep = String(p.prepStyle || '').trim().toLowerCase();
        if (itemPrep !== selectedPrepStyleFilter.toLowerCase()) return false;
      }

      if (searchQuery.trim()) {
        const query = String(searchQuery || '').toLowerCase();
        const matchName = String(p.name || '').toLowerCase().includes(query);
        const matchSku = String(p.sku || '').toLowerCase().includes(query);
        const matchSub = String(p.subCategory || '').toLowerCase().includes(query);
        const matchPrep = String(p.prepStyle || '').toLowerCase().includes(query);
        if (!matchName && !matchSku && !matchSub && !matchPrep) return false;
      }

      return true;
    });
  }, [activeProducts, selectedDept, selectedCat, searchQuery, selectedSubCatFilter, selectedPrepStyleFilter]);

  // Select item into inspector
  const handleSelectItem = (prod: Product) => {
    setFormError(null);
    setFormSuccess(null);
    setAllowEditSkuBarcode(false);
    setSelectedProductId(prod.id);
    setEditingItem({
      id: prod.id,
      sku: prod.sku || generateUniqueSKU(prod.category || 'MENU', prod.brand || 'In-House Kitchen', activeProducts, prod.id),
      barcode: prod.barcode || generateUniqueBarcode(activeProducts, prod.id),
      hsCode: prod.hsCode || '',
      name: prod.name,
      price: prod.retailPrice ?? 0,
      taxRatePercent: prod.taxRatePercent !== undefined ? prod.taxRatePercent : 13,
      isTaxInclusive: prod.isTaxInclusive !== undefined ? prod.isTaxInclusive : true,
      department: prod.department || selectedDept,
      category: prod.category || selectedCat,
      subCategory: prod.subCategory || (subCategoriesInCat[0] || 'General'),
      prepStyle: prod.prepStyle || (prepStylesInCat[0] || 'Standard'),
      tileColor: prod.tileColor || hierarchy.categoryColors[prod.category] || '#2563eb',
      customAddons: prod.customAddons ? [...prod.customAddons] : [],
      recipeIngredients: prod.recipeIngredients ? [...prod.recipeIngredients] : [],
      orderRoutingStation: prod.orderRoutingStation || ((prod.department === 'Drink' || prod.itemType === 'beverage') ? 'bar' : 'kitchen'),
      trackStock: prod.itemType === 'raw_ingredient' ? prod.trackStock !== false : prod.trackStock === true,
      currentStock: prod.currentStock ?? 0,
      reorderLevel: prod.reorderLevel ?? 0
    });
  };

  // Start new item in current Category
  const handleStartNewItem = () => {
    setFormError(null);
    setFormSuccess(null);
    setAllowEditSkuBarcode(false);
    setSelectedProductId('new');
    const targetDept = selectedDept || (hierarchy.departments[0] || 'Food');
    const targetCat = selectedCat || (categoriesInDept[0] || '');
    const autoSku = generateUniqueSKU(targetCat || 'MENU', 'In-House Kitchen', activeProducts);
    const autoBarcode = generateUniqueBarcode(activeProducts);

    setEditingItem({
      sku: autoSku,
      barcode: autoBarcode,
      hsCode: '',
      name: '',
      price: 0,
      taxRatePercent: 13,
      isTaxInclusive: true,
      department: targetDept,
      category: targetCat,
      subCategory: subCategoriesInCat[0] || '',
      prepStyle: prepStylesInCat[0] || '',
      tileColor: (targetCat && hierarchy.categoryColors[targetCat]) || '#2563eb',
      orderRoutingStation: (targetDept === 'Drink' ? 'bar' : 'kitchen'),
      customAddons: [],
      recipeIngredients: [],
      trackStock: false,
      currentStock: 0,
      reorderLevel: 0
    });
    setTimeout(() => {
      itemNameInputRef.current?.focus();
    }, 50);
  };

  // Auto-select first item when branch changes (safe against loops)
  const prevBranchRef = useRef<string>('');
  useEffect(() => {
    const branchKey = `${selectedDept}:::${selectedCat}`;
    const branchChanged = prevBranchRef.current !== branchKey;
    prevBranchRef.current = branchKey;

    if (filteredItems.length > 0) {
      const isCurrentInFiltered = selectedProductId && filteredItems.some(p => p.id === selectedProductId);
      if (branchChanged || (!isCurrentInFiltered && selectedProductId !== 'new')) {
        handleSelectItem(filteredItems[0]);
      }
    } else if (selectedProductId !== 'new') {
      handleStartNewItem();
    }
  }, [selectedDept, selectedCat, filteredItems.length]);

  // Deep-link auto-select when initialItemId is provided
  useEffect(() => {
    if (initialItemId && activeProducts.length > 0) {
      const target = activeProducts.find(p => p.id === initialItemId);
      if (target) {
        if (target.department && target.department !== selectedDept) {
          setSelectedDept(target.department);
        }
        if (target.category && target.category !== selectedCat) {
          setSelectedCat(target.category);
        }
        handleSelectItem(target);
        setActiveTab('browse');
      }
    }
  }, [initialItemId, activeProducts]);

  // ===================== CRUD FOR HIERARCHY LEVELS =====================
  const openCreateModal = (type: 'dept' | 'cat' | 'subCat' | 'prepStyle', parentCategoryOverride?: string, parentDeptOverride?: string) => {
    const parentDept = parentDeptOverride || editingItem.department || selectedDept || 'Food';
    const parentCategory = parentCategoryOverride || editingItem.category || selectedCat || (categoriesInDept[0] || 'General');
    setManageModal({
      open: true,
      type,
      mode: 'create',
      parentDept,
      parentCategory
    });
    setModalInputValue('');
    setModalColorValue(TILE_COLORS[0].hex);
  };

  const openEditModal = (type: 'dept' | 'cat' | 'subCat' | 'prepStyle', targetName: string, parentCategoryOverride?: string, parentDeptOverride?: string) => {
    const parentDept = parentDeptOverride || editingItem.department || selectedDept || 'Food';
    const parentCategory = parentCategoryOverride || editingItem.category || selectedCat || (categoriesInDept[0] || 'General');
    setManageModal({
      open: true,
      type,
      mode: 'edit',
      targetName,
      parentDept,
      parentCategory,
      initialValue: targetName,
      initialColor: type === 'cat' ? hierarchy.categoryColors[targetName] || '#2563eb' : undefined
    });
    setModalInputValue(targetName);
    if (type === 'cat') {
      setModalColorValue(hierarchy.categoryColors[targetName] || '#2563eb');
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = modalInputValue.trim();
    if (!cleanName) return;

    const { type, mode, targetName, parentDept = selectedDept, parentCategory = selectedCat } = manageModal;

    if (type === 'dept') {
      if (mode === 'create') {
        if (!hierarchy.departments.includes(cleanName)) {
          persistHierarchy(prev => ({
            ...prev,
            departments: [...prev.departments, cleanName],
            categories: { ...prev.categories, [cleanName]: prev.categories[cleanName] || [] }
          }));
          setSelectedDept(cleanName);
          setEditingItem(prev => ({ ...prev, department: cleanName }));
        }
      } else if (mode === 'edit' && targetName) {
        // Rename department across hierarchy and products
        persistHierarchy(prev => {
          const updatedDepts = prev.departments.map(d => d === targetName ? cleanName : d);
          const updatedCats = { ...prev.categories };
          if (updatedCats[targetName]) {
            updatedCats[cleanName] = updatedCats[targetName];
            delete updatedCats[targetName];
          }
          return { ...prev, departments: updatedDepts, categories: updatedCats };
        });

        // Update matching products
        const toUpdate = activeProducts.filter(p => p.department === targetName);
        for (const p of toUpdate) {
          await updateProduct(p.id, { department: cleanName });
        }

        if (selectedDept === targetName) setSelectedDept(cleanName);
      }
    } else if (type === 'cat') {
      if (mode === 'create') {
        persistHierarchy(prev => {
          const currentList = prev.categories[parentDept] || [];
          return {
            ...prev,
            categories: {
              ...prev.categories,
              [parentDept]: currentList.includes(cleanName) ? currentList : [...currentList, cleanName]
            },
            subCategories: { ...prev.subCategories, [cleanName]: prev.subCategories[cleanName] || ['General'] },
            prepStyles: { ...prev.prepStyles, [cleanName]: prev.prepStyles[cleanName] || ['Standard'] },
            categoryColors: { ...prev.categoryColors, [cleanName]: modalColorValue }
          };
        });
        setSelectedCat(cleanName);
        setEditingItem(prev => ({ ...prev, department: parentDept, category: cleanName }));
      } else if (mode === 'edit' && targetName) {
        // Rename category
        persistHierarchy(prev => {
          const currentList = prev.categories[parentDept] || [];
          const updatedList = currentList.map(c => c === targetName ? cleanName : c);
          const updatedSubs = { ...prev.subCategories };
          const updatedPreps = { ...prev.prepStyles };
          const updatedColors = { ...prev.categoryColors };

          if (updatedSubs[targetName]) {
            updatedSubs[cleanName] = updatedSubs[targetName];
            delete updatedSubs[targetName];
          }
          if (updatedPreps[targetName]) {
            updatedPreps[cleanName] = updatedPreps[targetName];
            delete updatedPreps[targetName];
          }
          updatedColors[cleanName] = modalColorValue;
          if (targetName !== cleanName) delete updatedColors[targetName];

          return {
            ...prev,
            categories: { ...prev.categories, [parentDept]: updatedList },
            subCategories: updatedSubs,
            prepStyles: updatedPreps,
            categoryColors: updatedColors
          };
        });

        // Update matching products
        const toUpdate = activeProducts.filter(p => p.category === targetName);
        for (const p of toUpdate) {
          await updateProduct(p.id, { category: cleanName, tileColor: modalColorValue });
        }

        if (selectedCat === targetName) setSelectedCat(cleanName);
      }
    } else if (type === 'subCat') {
      if (mode === 'create') {
        persistHierarchy(prev => {
          const currentList = prev.subCategories[parentCategory] || [];
          return {
            ...prev,
            subCategories: {
              ...prev.subCategories,
              [parentCategory]: currentList.includes(cleanName) ? currentList : [...currentList, cleanName]
            }
          };
        });
        setEditingItem(prev => ({ ...prev, subCategory: cleanName }));
        setSelectedSubCatFilter(cleanName);
      } else if (mode === 'edit' && targetName) {
        // Rename subcategory
        persistHierarchy(prev => {
          const currentList = prev.subCategories[parentCategory] || [];
          return {
            ...prev,
            subCategories: {
              ...prev.subCategories,
              [parentCategory]: currentList.map(s => s === targetName ? cleanName : s)
            }
          };
        });

        const toUpdate = activeProducts.filter(p => p.category === parentCategory && p.subCategory === targetName);
        for (const p of toUpdate) {
          await updateProduct(p.id, { subCategory: cleanName });
        }

        if (selectedSubCatFilter === targetName) setSelectedSubCatFilter(cleanName);
        if (editingItem.subCategory === targetName) setEditingItem(prev => ({ ...prev, subCategory: cleanName }));
      }
    } else if (type === 'prepStyle') {
      if (mode === 'create') {
        persistHierarchy(prev => {
          const currentList = prev.prepStyles[parentCategory] || [];
          return {
            ...prev,
            prepStyles: {
              ...prev.prepStyles,
              [parentCategory]: currentList.includes(cleanName) ? currentList : [...currentList, cleanName]
            }
          };
        });
        setEditingItem(prev => ({ ...prev, prepStyle: cleanName }));
        setSelectedPrepStyleFilter(cleanName);
      } else if (mode === 'edit' && targetName) {
        // Rename prep style
        persistHierarchy(prev => {
          const currentList = prev.prepStyles[parentCategory] || [];
          return {
            ...prev,
            prepStyles: {
              ...prev.prepStyles,
              [parentCategory]: currentList.map(s => s === targetName ? cleanName : s)
            }
          };
        });

        const toUpdate = activeProducts.filter(p => p.category === parentCategory && p.prepStyle === targetName);
        for (const p of toUpdate) {
          await updateProduct(p.id, { prepStyle: cleanName });
        }

        if (selectedPrepStyleFilter === targetName) setSelectedPrepStyleFilter(cleanName);
        if (editingItem.prepStyle === targetName) setEditingItem(prev => ({ ...prev, prepStyle: cleanName }));
      }
    }

    setManageModal({ open: false, type: 'dept', mode: 'create' });
  };

  const handleDeleteLevel = async (type: 'dept' | 'cat' | 'subCat' | 'prepStyle', targetName: string) => {
    if (type === 'dept') {
      if (hierarchy.departments.length <= 1) {
        setFormError('You must retain at least one root department.');
        return;
      }
      const itemsInDept = activeProducts.filter(p => String(p.department || 'Food').trim().toLowerCase() === String(targetName).trim().toLowerCase());
      setConfirmDialog({
        open: true,
        title: `Delete Department "${targetName}"?`,
        message: itemsInDept.length > 0
          ? `This department contains ${itemsInDept.length} item(s). Deleting it will also permanently remove those items from your menu.`
          : `Remove department "${targetName}" and all its categories?`,
        confirmLabel: itemsInDept.length > 0 ? `Delete Dept & ${itemsInDept.length} Item(s)` : 'Delete Department',
        onConfirm: async () => {
          for (const p of itemsInDept) {
            await deleteProduct(p.id, true);
          }
          persistHierarchy(prev => {
            const nextCats = { ...prev.categories };
            delete nextCats[targetName];
            return {
              ...prev,
              departments: prev.departments.filter(d => d !== targetName),
              categories: nextCats
            };
          });
          if (selectedDept === targetName) {
            setSelectedDept(hierarchy.departments.find(d => d !== targetName) || 'Food');
          }
        }
      });
    } else if (type === 'cat') {
      const itemsInCat = activeProducts.filter(p => String(p.category || '').trim().toLowerCase() === String(targetName).trim().toLowerCase());
      setConfirmDialog({
        open: true,
        title: `Delete Category "${targetName}"?`,
        message: itemsInCat.length > 0
          ? `This category currently has ${itemsInCat.length} item(s). Deleting this category will also permanently delete its ${itemsInCat.length} item(s).`
          : `Remove category "${targetName}" from ${selectedDept}?`,
        confirmLabel: itemsInCat.length > 0 ? `Delete Category & ${itemsInCat.length} Item(s)` : 'Delete Category',
        onConfirm: async () => {
          for (const p of itemsInCat) {
            await deleteProduct(p.id, true);
          }
          persistHierarchy(prev => {
            const nextSubCategories = { ...(prev.subCategories || {}) };
            const nextPrepStyles = { ...(prev.prepStyles || {}) };
            const nextCategoryColors = { ...(prev.categoryColors || {}) };
            delete nextSubCategories[targetName];
            delete nextPrepStyles[targetName];
            delete nextCategoryColors[targetName];
            return {
              ...prev,
              categories: {
                ...prev.categories,
                [selectedDept]: (prev.categories[selectedDept] || []).filter(c => c !== targetName)
              },
              subCategories: nextSubCategories,
              prepStyles: nextPrepStyles,
              categoryColors: nextCategoryColors
            };
          });
          if (selectedCat === targetName) {
            const remaining = (hierarchy.categories[selectedDept] || []).filter(c => c !== targetName);
            setSelectedCat(remaining[0] || '');
          }
          setSelectedProductId(null);
        }
      });
    } else if (type === 'subCat') {
      setConfirmDialog({
        open: true,
        title: `Delete Sub-Category "${targetName}"?`,
        message: `Remove sub-category "${targetName}" from ${selectedCat}?`,
        confirmLabel: 'Delete Sub-Category',
        onConfirm: () => {
          persistHierarchy(prev => ({
            ...prev,
            subCategories: {
              ...prev.subCategories,
              [selectedCat]: (prev.subCategories[selectedCat] || []).filter(s => s !== targetName)
            }
          }));
          if (selectedSubCatFilter === targetName) setSelectedSubCatFilter('ALL');
        }
      });
    } else if (type === 'prepStyle') {
      setConfirmDialog({
        open: true,
        title: `Delete Prep Style "${targetName}"?`,
        message: `Remove prep style "${targetName}" from ${selectedCat}?`,
        confirmLabel: 'Delete Prep Style',
        onConfirm: () => {
          persistHierarchy(prev => ({
            ...prev,
            prepStyles: {
              ...prev.prepStyles,
              [selectedCat]: (prev.prepStyles[selectedCat] || []).filter(p => p !== targetName)
            }
          }));
          if (selectedPrepStyleFilter === targetName) setSelectedPrepStyleFilter('ALL');
        }
      });
    }
  };

  // ===================== RECIPE INGREDIENT HANDLERS =====================
  // Fix: Button always works! Appends a fresh row with default values.
  const handleAddRecipeIngredient = () => {
    const newIng: RecipeIngredient = {
      ingredientId: '',
      ingredientName: '',
      quantityRequired: 0,
      unit: 'kg',
      costPerUnit: 0,
      totalCost: 0
    };

    setEditingItem(prev => ({
      ...prev,
      recipeIngredients: [...prev.recipeIngredients, newIng]
    }));
  };

  const handleUpdateRecipeIngredient = (index: number, updates: Partial<RecipeIngredient>) => {
    setEditingItem(prev => {
      const updated = [...prev.recipeIngredients];
      const current = updated[index];
      const merged: RecipeIngredient = { ...current, ...updates };

      if (updates.unit && updates.costPerUnit === undefined) {
        const matchedRaw = (stockItems || []).find(
          r => r.id === merged.ingredientId || (merged.ingredientName && r.name === merged.ingredientName)
        );
        if (matchedRaw) {
          merged.stockUnit = normalizeUnitSymbol(matchedRaw.unit) || matchedRaw.unit;
          merged.costPerUnit = computeRecipeUnitCostFromStock(
            Number(matchedRaw.costPrice || 0),
            matchedRaw.unit,
            updates.unit
          );
        } else {
          merged.costPerUnit = computeRecipeUnitCostFromStock(
            Number(current.costPerUnit || 0),
            current.unit,
            updates.unit
          );
        }
        merged.unit = normalizeUnitSymbol(updates.unit) || updates.unit;
      }

      // Recalculate total cost for line (2-decimal accuracy for small g/ml unit costs)
      const qty = typeof merged.quantityRequired === 'number' ? merged.quantityRequired : 0;
      const unitCost = typeof merged.costPerUnit === 'number' ? merged.costPerUnit : 0;
      merged.totalCost = Math.round(qty * unitCost * 100) / 100;

      updated[index] = merged;
      return { ...prev, recipeIngredients: updated };
    });
  };

  const handleRemoveRecipeIngredient = (index: number) => {
    setEditingItem(prev => ({
      ...prev,
      recipeIngredients: prev.recipeIngredients.filter((_, i) => i !== index)
    }));
  };

  // Total BOM Cost & Food Cost %
  const totalBOMCost = useMemo(() => {
    return editingItem.recipeIngredients.reduce((sum, ing) => sum + (ing.totalCost || 0), 0);
  }, [editingItem.recipeIngredients]);

  const foodCostPercent = useMemo(() => {
    return (editingItem.price > 0 && totalBOMCost > 0) ? Math.round((totalBOMCost / editingItem.price) * 100) : 0;
  }, [totalBOMCost, editingItem.price]);

  // ===================== CUSTOM ADDONS HANDLERS =====================
  const handleAddAddon = () => {
    if (!tempAddonName.trim()) return;
    setEditingItem(prev => ({
      ...prev,
      customAddons: [...prev.customAddons, { name: tempAddonName.trim(), price: tempAddonPrice }]
    }));
    setTempAddonName('');
    setTempAddonPrice(30);
  };

  const handleRemoveAddon = (index: number) => {
    setEditingItem(prev => ({
      ...prev,
      customAddons: prev.customAddons.filter((_, i) => i !== index)
    }));
  };

  // ===================== PRODUCT ITEM CRUD =====================
  const handleSaveItem = async () => {
    setFormError(null);
    setFormSuccess(null);

    const trimmedName = editingItem.name.trim();
    if (!trimmedName) {
      setFormError('Please enter an item display name before saving.');
      itemNameInputRef.current?.focus();
      return;
    }

    if (editingItem.price < 0 || isNaN(editingItem.price)) {
      setFormError('Selling price must be a valid positive number.');
      return;
    }

    setIsSavingItem(true);

    try {
      if (editingItem.id) {
        if (!canUpdateMenu) {
          setFormError('Access restricted: You do not have permission to update menu items.');
          setIsSavingItem(false);
          return;
        }
        // Update existing item (preserve previousPrice when price changes)
        const existingProd = activeProducts.find(p => p.id === editingItem.id);
        const priceChanged = existingProd && Number(existingProd.retailPrice ?? 0) !== Number(editingItem.price ?? 0);
        await updateProduct(editingItem.id, {
          name: trimmedName,
          sku: editingItem.sku,
          barcode: editingItem.barcode,
          hsCode: editingItem.hsCode || '',
          retailPrice: editingItem.price,
          ...(priceChanged ? { previousPrice: Number(existingProd.retailPrice ?? 0) } : {}),
          wholesalePrice: editingItem.price,
          isTaxInclusive: editingItem.isTaxInclusive !== false,
          taxRatePercent: editingItem.taxRatePercent !== undefined ? editingItem.taxRatePercent : 13,
          costPrice: totalBOMCost > 0 ? totalBOMCost : 0,
          department: editingItem.department,
          category: editingItem.category,
          subCategory: editingItem.subCategory,
          prepStyle: editingItem.prepStyle,
          tileColor: editingItem.tileColor,
          orderRoutingStation: editingItem.orderRoutingStation || (editingItem.department === 'Drink' ? 'bar' : 'kitchen'),
          customAddons: editingItem.customAddons,
          recipeIngredients: editingItem.recipeIngredients,
          currentStock: editingItem.currentStock,
          reorderLevel: editingItem.reorderLevel,
          trackStock: editingItem.trackStock
        });
        setFormSuccess(`✓ Changes to "${trimmedName}" saved successfully!`);
      } else {
        if (!canCreateMenu) {
          setFormError('Access restricted: You do not have permission to create menu items.');
          setIsSavingItem(false);
          return;
        }
        // Create new item
        const targetDept = editingItem.department || selectedDept || (hierarchy.departments[0] || 'Food');
        const targetCat = editingItem.category || selectedCat || (hierarchy.categories[targetDept]?.[0] || '');
        if (!targetCat) {
          setFormError('Please create and select a Category first to organize this item.');
          setIsSavingItem(false);
          return;
        }
        const routing = editingItem.orderRoutingStation || (targetDept === 'Drink' ? 'bar' : 'kitchen');
        const finalSku = editingItem.sku?.trim() || generateUniqueSKU(targetCat || 'MENU', 'In-House Kitchen', activeProducts);
        const finalBarcode = editingItem.barcode?.trim() || generateUniqueBarcode(activeProducts);
        const created = await addProduct({
          sku: finalSku,
          barcode: finalBarcode,
          hsCode: editingItem.hsCode || '',
          name: trimmedName,
          retailPrice: editingItem.price,
          costPrice: totalBOMCost > 0 ? totalBOMCost : 0,
          wholesalePrice: editingItem.price,
          department: targetDept,
          category: targetCat,
          subCategory: editingItem.subCategory || 'General',
          prepStyle: editingItem.prepStyle || 'Standard',
          tileColor: editingItem.tileColor || hierarchy.categoryColors[targetCat] || '#2563eb',
          orderRoutingStation: routing,
          customAddons: editingItem.customAddons || [],
          recipeIngredients: editingItem.recipeIngredients || [],
          brand: 'In-House Kitchen',
          baseUnit: targetDept === 'Drink' ? 'Bottle/Glass' : 'Portion',
          baseUnitSymbol: targetDept === 'Drink' ? 'btl' : 'portion',
          alternativeUnits: [],
          taxRatePercent: editingItem.taxRatePercent !== undefined ? editingItem.taxRatePercent : 13,
          isTaxInclusive: editingItem.isTaxInclusive !== false,
          trackStock: editingItem.trackStock,
          currentStock: editingItem.currentStock,
          reorderLevel: editingItem.reorderLevel,
          warehouseId: 'wh-main',
          warehouseName: 'Main Kitchen Prep',
          hasVariants: false,
          itemType: targetDept === 'Drink' ? 'beverage' : 'menu_item',
          status: 'active'
        });

        // Set the newly created product as selected and sync inspector state with its new ID!
        setSelectedProductId(created.id);
        setEditingItem({
          id: created.id,
          sku: created.sku,
          barcode: created.barcode,
          hsCode: created.hsCode || '',
          name: created.name,
          price: created.retailPrice,
          taxRatePercent: created.taxRatePercent !== undefined ? created.taxRatePercent : 13,
          isTaxInclusive: created.isTaxInclusive !== false,
          department: created.department || targetDept,
          category: created.category || targetCat,
          subCategory: created.subCategory || 'General',
          prepStyle: created.prepStyle || 'Standard',
          tileColor: created.tileColor || '#2563eb',
          orderRoutingStation: created.orderRoutingStation || routing,
          customAddons: created.customAddons || [],
          recipeIngredients: created.recipeIngredients || [],
          trackStock: created.trackStock === true,
          currentStock: created.currentStock ?? 0,
          reorderLevel: created.reorderLevel ?? 0
        });

        // Ensure newly created item is in active view filters
        setSelectedDept(created.department || targetDept);
        setSelectedCat(created.category || targetCat);
        setSelectedSubCatFilter('ALL');
        setSelectedPrepStyleFilter('ALL');
        setSearchQuery('');
        setFormSuccess(`✓ Menu item "${created.name}" created successfully and added to POS!`);
      }
    } catch (err: any) {
      setFormError(`Failed to save item: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsSavingItem(false);
    }
  };

  const handleDeleteItem = async (prodId: string) => {
    if (!canDeleteMenu) {
      setFormError('Access restricted: You do not have permission to delete menu items.');
      return;
    }
    const targetItem = activeProducts.find(p => p.id === prodId);
    setConfirmDialog({
      open: true,
      title: 'Delete Menu Item?',
      message: `Are you sure you want to permanently delete "${targetItem?.name || 'this menu item'}" from your menu?`,
      confirmLabel: 'Delete Item',
      onConfirm: async () => {
        await deleteProduct(prodId, true); // permanent delete
        setSelectedProductId(null);
      }
    });
  };

  // Detect delimiter across the entire document
  const detectCsvDelimiter = (text: string): string => {
    const firstLines = text.split(/\r?\n/).slice(0, 5).join('\n');
    const tabCount = (firstLines.match(/\t/g) || []).length;
    const semicolonCount = (firstLines.match(/;/g) || []).length;
    const pipeCount = (firstLines.match(/\|/g) || []).length;
    const commaCount = (firstLines.match(/,/g) || []).length;

    if (tabCount > commaCount && tabCount > semicolonCount) return '\t';
    if (semicolonCount > commaCount) return ';';
    if (pipeCount > commaCount && pipeCount > semicolonCount) return '|';
    return ',';
  };

  // Robust RFC 4180 CSV line parser
  // ONLY double quotes (") are treated as quotation delimiters so dish names like "Chef's Special" are never broken by apostrophes!
  const parseCsvLine = (line: string, delimiter: string = ','): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++; // skip escaped quote
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === delimiter && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  };

  // Parsed spreadsheet / CSV rows for preview and structured import
  const parsedCsvRows = useMemo(() => {
    const cleanText = bulkCsvText.replace(/^\uFEFF/, '').trim();
    if (!cleanText) return [];

    const delimiter = detectCsvDelimiter(cleanText);
    const rawLines = cleanText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (rawLines.length === 0) return [];

    // Parse the first line to check if it's a header
    const firstLineCols = parseCsvLine(rawLines[0], delimiter).map(c => String(c || '').toLowerCase().trim().replace(/^["']|["']$/g, ''));
    
    // Check if line 0 is a header row
    const isHeaderRow = firstLineCols.some(c => 
      c.includes('name') || c.includes('item') || c.includes('dish') || 
      c.includes('title') || c.includes('product') || c.includes('particular') ||
      c.includes('price') || c.includes('rate') || c.includes('cost') || c.includes('mrp') || c.includes('amount') ||
      c.includes('cat') || c.includes('dept') || c.includes('station') ||
      c === 'id' || c === 'sku'
    );

    const colIndices = {
      id: -1,
      sku: -1,
      dept: -1,
      cat: -1,
      name: -1,
      price: -1,
      subCat: -1,
      prep: -1,
      color: -1,
      routing: -1,
      taxRate: -1,
      taxIncl: -1
    };

    if (isHeaderRow) {
      firstLineCols.forEach((col, idx) => {
        const norm = col.replace(/[^a-z0-9]/g, '');
        if (norm === 'id' || norm === 'productid' || norm === 'dishid' || norm === 'itemid') {
          colIndices.id = idx;
        } else if (norm === 'sku' || norm === 'itemcode' || norm === 'code') {
          colIndices.sku = idx;
        } else if (norm === 'taxratepercent' || norm === 'vat' || norm === 'vatpercent' || norm === 'taxpercent') {
          colIndices.taxRate = idx;
        } else if (norm === 'istaxinclusive' || norm === 'taxinclusive' || norm === 'vatinclusive') {
          colIndices.taxIncl = idx;
        } else if (col.includes('subcat') || col.includes('sub-cat') || col.includes('sub cat') || col.includes('subtype')) {
          colIndices.subCat = idx;
        } else if (col.includes('dept') || col.includes('department') || col.includes('division') || col.includes('section')) {
          colIndices.dept = idx;
        } else if (col.includes('cat') || col.includes('category') || col.includes('group') || col.includes('menu group')) {
          colIndices.cat = idx;
        } else if (col.includes('name') || col.includes('dish') || col.includes('item') || col.includes('title') || col.includes('product') || col.includes('particular') || col.includes('description')) {
          colIndices.name = idx;
        } else if (col.includes('price') || col.includes('rate') || col.includes('cost') || col.includes('mrp') || col.includes('selling') || col.includes('amount') || col.includes('rs') || col.includes('npr') || col.includes('retail')) {
          colIndices.price = idx;
        } else if (col.includes('prep') || col.includes('style') || col.includes('cooking') || col.includes('preparation')) {
          colIndices.prep = idx;
        } else if (col.includes('color') || col.includes('hex') || col.includes('tile')) {
          colIndices.color = idx;
        } else if (col.includes('station') || col.includes('routing') || col.includes('dispatch') || col.includes('kds') || col.includes('bot') || col.includes('printer') || col.includes('kitchen') || col.includes('bar')) {
          colIndices.routing = idx;
        }
      });
    }

    const dataLines = isHeaderRow ? rawLines.slice(1) : rawLines;
    const rows: {
      id: number;
      existingId?: string;
      sku?: string;
      department: string;
      category: string;
      name: string;
      price: number;
      subCategory: string;
      prepStyle: string;
      tileColor: string;
      orderRoutingStation: 'kitchen' | 'bar';
      taxRatePercent?: number;
      isTaxInclusive?: boolean;
      isValid: boolean;
    }[] = [];

    dataLines.forEach((line, idx) => {
      const clean = line.trim();
      if (!clean || clean.startsWith('#')) return;

      const cols = parseCsvLine(clean, delimiter).map(c => c.replace(/^["']|["']$/g, '').trim());
      if (cols.length === 0 || cols.every(c => !c)) return;

      let existingId = '';
      let sku = '';
      let dept = '';
      let cat = '';
      let name = '';
      let priceStr = '';
      let subCat = '';
      let prep = '';
      let color = '';
      let routing = '';
      let taxRateStr = '';
      let taxInclStr = '';

      if (isHeaderRow) {
        existingId = colIndices.id >= 0 ? cols[colIndices.id] || '' : '';
        sku = colIndices.sku >= 0 ? cols[colIndices.sku] || '' : '';
        dept = colIndices.dept >= 0 ? cols[colIndices.dept] || '' : '';
        cat = colIndices.cat >= 0 ? cols[colIndices.cat] || '' : '';
        name = colIndices.name >= 0 ? cols[colIndices.name] || '' : '';
        priceStr = colIndices.price >= 0 ? cols[colIndices.price] || '' : '';
        subCat = colIndices.subCat >= 0 ? cols[colIndices.subCat] || '' : '';
        prep = colIndices.prep >= 0 ? cols[colIndices.prep] || '' : '';
        color = colIndices.color >= 0 ? cols[colIndices.color] || '' : '';
        routing = colIndices.routing >= 0 ? cols[colIndices.routing] || '' : '';
        taxRateStr = colIndices.taxRate >= 0 ? cols[colIndices.taxRate] || '' : '';
        taxInclStr = colIndices.taxIncl >= 0 ? cols[colIndices.taxIncl] || '' : '';

        // If name wasn't detected by header, find the first non-numeric text column
        if (!name) {
          const fallbackCol = cols.find((c, i) => i !== colIndices.price && i !== colIndices.id && i !== colIndices.sku && isNaN(Number(c.replace(/[^0-9.]/g, ''))) && c.length > 0);
          if (fallbackCol) name = fallbackCol;
        }
      } else {
        // Smart positional detection: identify which column has a positive price number
        const numIdx = cols.findIndex(c => {
          const cleaned = c.replace(/[^0-9.]/g, '');
          return cleaned.length > 0 && !isNaN(Number(cleaned)) && Number(cleaned) > 0;
        });

        if (cols.length >= 4) {
          if (numIdx === 3) {
            [dept, cat, name, priceStr, subCat, prep, color, routing] = cols;
          } else if (numIdx === 1) {
            [name, priceStr, cat, dept, subCat, prep, color, routing] = cols;
          } else {
            [dept, cat, name, priceStr, subCat, prep, color, routing] = cols;
          }
        } else if (cols.length === 3) {
          if (numIdx === 2) {
            [cat, name, priceStr] = cols;
            dept = 'Food';
          } else if (numIdx === 1) {
            [name, priceStr, cat] = cols;
            dept = 'Food';
          } else {
            [cat, name, priceStr] = cols;
            dept = 'Food';
          }
        } else if (cols.length === 2) {
          if (numIdx === 1) {
            [name, priceStr] = cols;
          } else if (numIdx === 0) {
            [priceStr, name] = cols;
          } else {
            [name, priceStr] = cols;
          }
          cat = 'General';
          dept = 'Food';
        } else if (cols.length === 1) {
          name = cols[0];
          priceStr = '250';
          cat = 'General';
          dept = 'Food';
        }
      }

      // Clean values
      name = (name || '').trim();
      if (!name) return; // skip rows without a dish name

      dept = (dept || '').trim();
      cat = (cat || '').trim() || 'General';
      subCat = (subCat || '').trim() || 'Standard';
      prep = (prep || '').trim() || 'Normal';
      color = (color || '').trim();

      const cleanPriceNumber = parseFloat((priceStr || '').replace(/[^0-9.]/g, ''));
      const price = !isNaN(cleanPriceNumber) && cleanPriceNumber > 0 ? cleanPriceNumber : 250;

      const parsedTaxRate = taxRateStr ? parseFloat(taxRateStr.replace(/[^0-9.]/g, '')) : undefined;
      const taxRatePercent = parsedTaxRate !== undefined && Number.isFinite(parsedTaxRate) ? parsedTaxRate : undefined;

      let isTaxInclusive: boolean | undefined = undefined;
      if (taxInclStr) {
        const tl = taxInclStr.trim().toLowerCase();
        if (['yes', 'true', '1', 'y'].includes(tl)) isTaxInclusive = true;
        else if (['no', 'false', '0', 'n'].includes(tl)) isTaxInclusive = false;
      }

      // Smart routing station detection
      const routingLower = String(routing || '').toLowerCase();
      const deptLower = String(dept || '').toLowerCase();
      const catLower = String(cat || '').toLowerCase();
      const nameLower = String(name || '').toLowerCase();

      const isDrink = routingLower === 'bar' || 
        deptLower.includes('drink') || deptLower.includes('bar') || deptLower.includes('beverage') ||
        catLower.includes('bar') || catLower.includes('beer') || catLower.includes('wine') || 
        catLower.includes('cocktail') || catLower.includes('drink') || catLower.includes('beverage') ||
        nameLower.includes('beer') || nameLower.includes('cocktail') || nameLower.includes('whiskey') || 
        nameLower.includes('vodka') || nameLower.includes('wine') || nameLower.includes('juice') ||
        nameLower.includes('tea') || nameLower.includes('coffee') || nameLower.includes('shake');

      if (!dept) {
        dept = isDrink ? 'Drink' : 'Food';
      }

      const station: 'kitchen' | 'bar' = isDrink ? 'bar' : 'kitchen';
      const tileColor = color && color.startsWith('#') ? color : (isDrink ? '#2563eb' : '#d97706');

      rows.push({
        id: idx + 1,
        existingId: existingId.trim() || undefined,
        sku: sku.trim() || undefined,
        department: dept,
        category: cat,
        name,
        price,
        subCategory: subCat,
        prepStyle: prep,
        tileColor,
        orderRoutingStation: station,
        taxRatePercent,
        isTaxInclusive,
        isValid: Boolean(name && price > 0)
      });
    });

    return rows;
  }, [bulkCsvText]);

  // Dry-run diff plan for non-destructive 'upsert' mode (matches manual AND bulk-uploaded items safely)
  const menuDiffPreview = useMemo(() => {
    const existingMenu = activeProducts.filter(
      p => p.itemType !== 'raw_ingredient' && !String(p.category || '').toLowerCase().includes('raw')
    );

    const norm = (v?: string | null) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');

    const byId = new Map<string, Product>();
    const bySku = new Map<string, Product>();
    const byNameCat = new Map<string, Product>();
    const nameBuckets = new Map<string, Product[]>();

    existingMenu.forEach(p => {
      byId.set(p.id, p);
      if (p.sku) bySku.set(norm(p.sku), p);
      byNameCat.set(`${norm(p.name)}::${norm(p.category)}`, p);
      const nk = norm(p.name);
      const arr = nameBuckets.get(nk) || [];
      arr.push(p);
      nameBuckets.set(nk, arr);
    });

    const items = parsedCsvRows.map(row => {
      let matched: Product | undefined;
      if (row.existingId) matched = byId.get(row.existingId);
      if (!matched && row.sku) matched = bySku.get(norm(row.sku));
      if (!matched) matched = byNameCat.get(`${norm(row.name)}::${norm(row.category)}`);
      if (!matched) {
        const bucket = nameBuckets.get(norm(row.name));
        if (bucket && bucket.length === 1) matched = bucket[0];
      }

      if (!matched) {
        return {
          row,
          action: 'create' as const,
          existingProduct: undefined,
          changedFields: ['New item'],
          updatePatch: undefined
        };
      }

      const changedFields: string[] = [];
      const updatePatch: Partial<Product> = {};

      if (matched.name !== row.name) {
        changedFields.push(`Name: "${matched.name}" → "${row.name}"`);
        updatePatch.name = row.name;
      }
      if (Number(matched.retailPrice ?? 0) !== Number(row.price)) {
        changedFields.push(`Price: ${matched.retailPrice ?? 0} → ${row.price}`);
        updatePatch.retailPrice = row.price;
        updatePatch.wholesalePrice = row.price;
      }
      if (inferMenuDepartment(matched) !== row.department) {
        changedFields.push(`Dept: ${inferMenuDepartment(matched)} → ${row.department}`);
        updatePatch.department = row.department;
      }
      if ((matched.category || 'General') !== row.category) {
        changedFields.push(`Cat: ${matched.category} → ${row.category}`);
        updatePatch.category = row.category;
      }
      const curSub = matched.subCategory || matched.subcategory || 'Standard';
      if (row.subCategory && curSub !== row.subCategory) {
        changedFields.push(`SubCat: ${curSub} → ${row.subCategory}`);
        updatePatch.subCategory = row.subCategory;
        updatePatch.subcategory = row.subCategory;
      }
      const curPrep = matched.prepStyle || 'Normal';
      if (row.prepStyle && curPrep !== row.prepStyle) {
        changedFields.push(`Prep: ${curPrep} → ${row.prepStyle}`);
        updatePatch.prepStyle = row.prepStyle;
      }
      if (row.tileColor && matched.tileColor !== row.tileColor) {
        changedFields.push('Tile color');
        updatePatch.tileColor = row.tileColor;
      }
      const curStation = matched.orderRoutingStation || (inferMenuDepartment(matched) === 'Drink' ? 'bar' : 'kitchen');
      if (curStation !== row.orderRoutingStation) {
        changedFields.push(`Station: ${curStation} → ${row.orderRoutingStation}`);
        updatePatch.orderRoutingStation = row.orderRoutingStation;
      }
      if (row.taxRatePercent !== undefined && matched.taxRatePercent !== row.taxRatePercent) {
        changedFields.push(`VAT: ${matched.taxRatePercent}% → ${row.taxRatePercent}%`);
        updatePatch.taxRatePercent = row.taxRatePercent;
      }
      if (row.isTaxInclusive !== undefined && matched.isTaxInclusive !== row.isTaxInclusive) {
        changedFields.push(`Tax Incl: ${row.isTaxInclusive ? 'Yes' : 'No'}`);
        updatePatch.isTaxInclusive = row.isTaxInclusive;
      }

      return {
        row,
        action: (changedFields.length > 0 ? 'update' : 'unchanged') as 'update' | 'unchanged',
        existingProduct: matched,
        changedFields,
        updatePatch: changedFields.length > 0 ? updatePatch : undefined
      };
    });

    return {
      items,
      createCount: items.filter(i => i.action === 'create').length,
      updateCount: items.filter(i => i.action === 'update').length,
      unchangedCount: items.filter(i => i.action === 'unchanged').length
    };
  }, [parsedCsvRows, activeProducts]);

  // Handle Reading Uploaded File (.csv, .xlsx, .xls, .tsv, .txt)
  const handleFileRead = (file: File) => {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
    const isCsvOrText = lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt');

    if (!isExcel && !isCsvOrText) {
      setCsvFeedback({ 
        type: 'error', 
        message: 'Unsupported file type. Please upload a .csv, .xlsx, .xls, or .txt spreadsheet file.' 
      });
      return;
    }

    if (isExcel) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const buffer = e.target?.result as ArrayBuffer;
          const workbook = XLSX.read(buffer, { type: 'array' });
          const targetSheetName =
            workbook.SheetNames.find(n => n.toLowerCase().includes('menu')) ||
            workbook.SheetNames[0];
          if (!targetSheetName) {
            setCsvFeedback({ type: 'error', message: 'The Excel workbook has no worksheets.' });
            return;
          }
          const worksheet = workbook.Sheets[targetSheetName];
          const csvText = XLSX.utils.sheet_to_csv(worksheet);
          setBulkCsvText(csvText);
          setUploadedFileName(file.name);
          const kb = (file.size / 1024).toFixed(1);
          setUploadedFileSize(`${kb} KB`);
          setCsvFeedback({ 
            type: 'success', 
            message: `Excel sheet "${targetSheetName}" from "${file.name}" loaded! Review Safe Sync preview below.` 
          });
        } catch (err) {
          console.error('Failed to parse Excel file:', err);
          setCsvFeedback({ 
            type: 'error', 
            message: 'Failed to read Excel spreadsheet. Please ensure it is a valid .xlsx or .xls file.' 
          });
        }
      };
      reader.onerror = () => {
        setCsvFeedback({ type: 'error', message: 'Failed to read file from storage. Please check permissions.' });
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        let text = e.target?.result as string;
        if (text) {
          text = text.replace(/^\uFEFF/, ''); // strip BOM
          setBulkCsvText(text);
          setUploadedFileName(file.name);
          const kb = (file.size / 1024).toFixed(1);
          setUploadedFileSize(`${kb} KB`);
          setCsvFeedback({ 
            type: 'success', 
            message: `File "${file.name}" loaded successfully! Review items preview below.` 
          });
        }
      };
      reader.onerror = () => {
        setCsvFeedback({ type: 'error', message: 'Failed to read the file. Please check file permissions.' });
      };
      reader.readAsText(file);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFileRead(file);
    }
    e.target.value = '';
  };

  const handleDropFile = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleFileRead(file);
    }
  };

  // Download Sample CSV Template
  const handleDownloadTemplate = () => {
    const templateContent = [
      'Department,Category,Name,Price,SubCategory,PrepStyle,TileColorHex,OrderRoutingStation',
      'Food,Starters & Appetizers,Crispy Vegetable Spring Rolls,280,Veg,Crispy Fried,#d97706,kitchen',
      'Food,Main Courses,Chef Special Cottage Cheese Curry,420,Veg Mains,Slow Cooked Gravy,#059669,kitchen',
      'Food,Soups & Salads,Fresh Garden Herb Salad,240,Fresh Garden Salads,Tossed Dressing,#0284c7,kitchen',
      'Food,Desserts,Warm Himalayan Chocolate Brownie,300,Warm Desserts,Freshly Baked,#e11d48,kitchen',
      'Drink,Bar & Cocktails,Craft Draught Beer 500ml,450,Craft Beers,Draft Pour,#2563eb,bar',
      'Drink,Beverages,Fresh Mint Lime Cooler,220,Mocktails,Iced Cold,#06b6d4,bar',
      'Drink,Hot Drinks,Himalayan Spiced Masala Tea,120,Himalayan Teas,Claypot Spiced,#78350f,bar'
    ].join('\n');

    const blob = new Blob([templateContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'menu_hierarchy_import_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Download Sample Excel (.xlsx) Template
  const handleDownloadExcelTemplate = () => {
    try {
      const templateData = [
        {
          Department: 'Food',
          Category: 'Starters & Appetizers',
          Name: 'Crispy Vegetable Spring Rolls',
          Price: 280,
          SubCategory: 'Veg',
          PrepStyle: 'Crispy Fried',
          TileColorHex: '#d97706',
          OrderRoutingStation: 'kitchen'
        },
        {
          Department: 'Food',
          Category: 'Main Courses',
          Name: 'Chef Special Cottage Cheese Curry',
          Price: 420,
          SubCategory: 'Veg Mains',
          PrepStyle: 'Slow Cooked Gravy',
          TileColorHex: '#059669',
          OrderRoutingStation: 'kitchen'
        },
        {
          Department: 'Food',
          Category: 'Momos & Dumplings',
          Name: 'Steamed Chicken Momo (10 pcs)',
          Price: 320,
          SubCategory: 'Non-Veg',
          PrepStyle: 'Steamed with Spicy Achar',
          TileColorHex: '#ea580c',
          OrderRoutingStation: 'kitchen'
        },
        {
          Department: 'Drink',
          Category: 'Bar & Cocktails',
          Name: 'Craft Draught Beer 500ml',
          Price: 450,
          SubCategory: 'Craft Beers',
          PrepStyle: 'Draft Pour',
          TileColorHex: '#2563eb',
          OrderRoutingStation: 'bar'
        },
        {
          Department: 'Drink',
          Category: 'Beverages',
          Name: 'Fresh Mint Lime Cooler',
          Price: 220,
          SubCategory: 'Mocktails',
          PrepStyle: 'Iced Cold',
          TileColorHex: '#06b6d4',
          OrderRoutingStation: 'bar'
        }
      ];

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(templateData);
      XLSX.utils.book_append_sheet(wb, ws, 'Menu Template');
      XLSX.writeFile(wb, 'menu_hierarchy_import_template.xlsx');
    } catch (e) {
      console.warn('Excel template fallback to CSV:', e);
      handleDownloadTemplate();
    }
  };

  // Current restaurant menu items available for export (uploaded, created in Menu Studio, or edited)
  const exportableMenuItems = useMemo(() => {
    const items = activeProducts.filter(
      p => p.itemType !== 'raw_ingredient' && !String(p.category || '').toLowerCase().includes('raw')
    );

    return [...items].sort((a, b) => {
      const deptA = String(a.department || 'Food').toLowerCase();
      const deptB = String(b.department || 'Food').toLowerCase();
      if (deptA !== deptB) return deptA.localeCompare(deptB);

      const catA = String(a.category || '').toLowerCase();
      const catB = String(b.category || '').toLowerCase();
      if (catA !== catB) return catA.localeCompare(catB);

      return String(a.name || '').toLowerCase().localeCompare(String(b.name || '').toLowerCase());
    });
  }, [activeProducts]);

  const buildMenuExportRows = () => {
    return buildSharedMenuExportRows(activeProducts, hierarchy.categoryColors || {});
  };

  const handleExportMenuCsv = () => {
    const rows = buildMenuExportRows();
    if (rows.length === 0) {
      setCsvFeedback({ type: 'error', message: 'No menu items found to download yet.' });
      return;
    }

    const escapeCsvCell = (val: string | number) => {
      const str = String(val ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const headers = Object.keys(rows[0]);
    const csvLines = [
      headers.join(','),
      ...rows.map(row => headers.map(h => escapeCsvCell(row[h as keyof typeof row])).join(','))
    ];

    const dateTag = new Date().toISOString().slice(0, 10);
    const filename = `menu_catalog_export_${dateTag}.csv`;
    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setCsvFeedback({
      type: 'success',
      message: `Downloaded ${rows.length} menu item${rows.length === 1 ? '' : 's'} (with ID & SKU keys for safe re-import) as ${filename}.`
    });
  };

  const handleExportMenuExcel = () => {
    const rows = buildMenuExportRows();
    if (rows.length === 0) {
      setCsvFeedback({ type: 'error', message: 'No menu items found to download yet.' });
      return;
    }

    try {
      const dateTag = new Date().toISOString().slice(0, 10);
      const filename = `menu_catalog_export_${dateTag}.xlsx`;
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, 'Menu_Items');
      XLSX.writeFile(wb, filename);

      setCsvFeedback({
        type: 'success',
        message: `Downloaded ${rows.length} menu item${rows.length === 1 ? '' : 's'} (with ID & SKU keys) as ${filename}.`
      });
    } catch (e) {
      console.warn('Excel export fallback to CSV:', e);
      handleExportMenuCsv();
    }
  };

  const handleExportFullWorkbook = () => {
    downloadFullCatalogWorkbook(products || [], stockItems || [], hierarchy.categoryColors || {});
    setCsvFeedback({
      type: 'success',
      message: `Exported complete 3-tab Excel workbook (Menu_Items, Stock_Ingredients, Recipes_BOM) with ID/SKU keys.`
    });
  };

  // Bulk Spreadsheet & CSV Processor with Safe Upsert, Append, or Replace Mode + Hierarchy Sync
  const executeBulkImport = async (mode: 'upsert' | 'append' | 'replace') => {
    if (isProcessingBulkRef.current || Date.now() - lastBulkImportAtRef.current < 2000) {
      return;
    }

    const validRows = parsedCsvRows.filter(r => r.name && r.name.trim().length > 0 && r.price > 0);
    if (validRows.length === 0) {
      setCsvFeedback({ 
        type: 'error', 
        message: 'No valid dishes detected to import. Please ensure each item has a name and positive price.' 
      });
      return;
    }

    isProcessingBulkRef.current = true;
    setIsProcessingBulk(true);

    try {
      let updatedCount = 0;
      let createdCount = 0;
      let unchangedCount = 0;

      if (mode === 'upsert') {
        const diffItems = menuDiffPreview.items.filter(i => i.row.name && i.row.price > 0);
        const toUpdate = diffItems
          .filter(i => i.action === 'update' && i.existingProduct && i.updatePatch)
          .map(i => ({ id: i.existingProduct!.id, updates: i.updatePatch! }));
        const toCreateRows = diffItems
          .filter(i => i.action === 'create')
          .map(i => i.row);
        unchangedCount = diffItems.filter(i => i.action === 'unchanged').length;

        const usedSkus = new Set(activeProducts.map(p => p.sku).filter(Boolean));
        const usedBarcodes = new Set(activeProducts.map(p => p.barcode).filter(Boolean));

        const itemsToCreate = toCreateRows.map((row, idx) => {
          const prefix = (row.category || 'DISH').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'DSH';
          let candidateSku = row.sku && !usedSkus.has(row.sku) ? row.sku : '';
          if (!candidateSku) {
            let counter = 100 + idx;
            candidateSku = `${prefix}-${counter}`;
            while (usedSkus.has(candidateSku)) {
              counter++;
              candidateSku = `${prefix}-${counter}`;
            }
          }
          usedSkus.add(candidateSku);

          let candidateBarcode = `890${Math.floor(1000000000 + Math.random() * 9000000000)}`;
          while (usedBarcodes.has(candidateBarcode)) {
            candidateBarcode = `890${Math.floor(1000000000 + Math.random() * 9000000000)}`;
          }
          usedBarcodes.add(candidateBarcode);

          const cleanDept = row.department || 'Food';
          const cleanCat = row.category || 'General';
          const cleanSubCat = row.subCategory || 'Standard';
          const cleanPrep = row.prepStyle || 'Normal';

          return {
            sku: candidateSku,
            barcode: candidateBarcode,
            name: row.name.trim(),
            retailPrice: row.price,
            costPrice: Math.round(row.price * 0.35),
            wholesalePrice: row.price,
            department: cleanDept,
            category: cleanCat,
            subCategory: cleanSubCat,
            subcategory: cleanSubCat,
            prepStyle: cleanPrep,
            tileColor: row.tileColor,
            orderRoutingStation: row.orderRoutingStation,
            brand: 'In-House Kitchen',
            baseUnit: 'Portion',
            baseUnitSymbol: 'portion',
            unit: 'portion',
            alternativeUnits: [],
            taxRatePercent: row.taxRatePercent ?? 13,
            isTaxInclusive: row.isTaxInclusive ?? true,
            trackStock: false,
            currentStock: 0,
            soldCount: 0,
            reorderLevel: 0,
            warehouseId: 'wh-main',
            warehouseName: 'Main Kitchen Store',
            hasVariants: false,
            itemType: (cleanDept === 'Drink' || row.orderRoutingStation === 'bar') ? ('beverage' as const) : ('menu_item' as const),
            status: 'active' as const
          };
        });

        if (toUpdate.length > 0) {
          await updateProductsBatch(toUpdate);
          updatedCount = toUpdate.length;
        }
        if (itemsToCreate.length > 0) {
          await addProductsBatch(itemsToCreate);
          createdCount = itemsToCreate.length;
        }
      } else {
        const existingMenuProductsToReplace = (products || []).filter(
          p => p && p.itemType !== 'raw_ingredient' && !String(p.category || '').toLowerCase().includes('raw')
        );
        const replaceIds = mode === 'replace' ? existingMenuProductsToReplace.map(p => p.id) : [];
        const replaceIdSet = new Set(replaceIds);

        const remainingProducts = mode === 'replace'
          ? (products || []).filter(p => p && !replaceIdSet.has(p.id))
          : activeProducts;

        const usedSkus = new Set(remainingProducts.map(p => p.sku).filter(Boolean));
        const usedBarcodes = new Set(remainingProducts.map(p => p.barcode).filter(Boolean));

        const itemsToCreate = validRows.map((row, idx) => {
          const prefix = (row.category || 'DISH').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'DSH';
          let candidateSku = row.sku && !usedSkus.has(row.sku) ? row.sku : '';
          if (!candidateSku) {
            let counter = 100 + idx;
            candidateSku = `${prefix}-${counter}`;
            while (usedSkus.has(candidateSku)) {
              counter++;
              candidateSku = `${prefix}-${counter}`;
            }
          }
          usedSkus.add(candidateSku);

          let candidateBarcode = `890${Math.floor(1000000000 + Math.random() * 9000000000)}`;
          while (usedBarcodes.has(candidateBarcode)) {
            candidateBarcode = `890${Math.floor(1000000000 + Math.random() * 9000000000)}`;
          }
          usedBarcodes.add(candidateBarcode);

          const cleanDept = row.department || 'Food';
          const cleanCat = row.category || 'General';
          const cleanSubCat = row.subCategory || 'Standard';
          const cleanPrep = row.prepStyle || 'Normal';

          return {
            sku: candidateSku,
            barcode: candidateBarcode,
            name: row.name.trim(),
            retailPrice: row.price,
            costPrice: Math.round(row.price * 0.35),
            wholesalePrice: row.price,
            department: cleanDept,
            category: cleanCat,
            subCategory: cleanSubCat,
            subcategory: cleanSubCat,
            prepStyle: cleanPrep,
            tileColor: row.tileColor,
            orderRoutingStation: row.orderRoutingStation,
            brand: 'In-House Kitchen',
            baseUnit: 'Portion',
            baseUnitSymbol: 'portion',
            unit: 'portion',
            alternativeUnits: [],
            taxRatePercent: row.taxRatePercent ?? 13,
            isTaxInclusive: row.isTaxInclusive ?? true,
            trackStock: false,
            currentStock: 0,
            soldCount: 0,
            reorderLevel: 0,
            warehouseId: 'wh-main',
            warehouseName: 'Main Kitchen Store',
            hasVariants: false,
            itemType: (cleanDept === 'Drink' || row.orderRoutingStation === 'bar') ? ('beverage' as const) : ('menu_item' as const),
            status: 'active' as const
          };
        });

        if (mode === 'replace' && replaceIds.length > 0) {
          await deleteProductsBatch(replaceIds);
        }

        await addProductsBatch(itemsToCreate);
        createdCount = itemsToCreate.length;
      }

      // Synchronize Departments, Categories, Subcategories & Colors into Hierarchy State
      const updatedDepartments: string[] = mode === 'replace'
        ? []
        : Array.from(new Set([...(hierarchy?.departments || ['Food', 'Drink', 'Combos'])]));

      const updatedCategories: Record<string, string[]> = {};
      const updatedSubCategories: Record<string, string[]> = {};
      const updatedPrepStyles: Record<string, string[]> = {};
      const updatedColors: Record<string, string> = mode === 'replace'
        ? {}
        : { ...(hierarchy?.categoryColors || {}) };

      if (mode !== 'replace') {
        Object.keys(hierarchy?.categories || {}).forEach(dept => {
          updatedCategories[dept] = [...(hierarchy?.categories?.[dept] || [])];
        });
        Object.keys(hierarchy?.subCategories || {}).forEach(cat => {
          updatedSubCategories[cat] = [...(hierarchy?.subCategories?.[cat] || [])];
        });
        Object.keys(hierarchy?.prepStyles || {}).forEach(cat => {
          updatedPrepStyles[cat] = [...(hierarchy?.prepStyles?.[cat] || [])];
        });
      }

      const palette = ['#2563eb', '#d97706', '#059669', '#e11d48', '#0284c7', '#7c3aed', '#78350f', '#06b6d4'];
      const uniqueCategoriesDiscovered = new Set<string>();

      validRows.forEach((row, i) => {
        const dept = row.department || 'Food';
        const cat = row.category || 'General';
        uniqueCategoriesDiscovered.add(cat);

        if (!updatedDepartments.includes(dept)) {
          updatedDepartments.push(dept);
        }
        if (!updatedCategories[dept]) {
          updatedCategories[dept] = [];
        }
        if (!updatedCategories[dept].includes(cat)) {
          updatedCategories[dept].push(cat);
        }

        if (row.subCategory && row.subCategory !== 'Standard') {
          if (!updatedSubCategories[cat]) updatedSubCategories[cat] = [];
          if (!updatedSubCategories[cat].includes(row.subCategory)) {
            updatedSubCategories[cat].push(row.subCategory);
          }
        }

        if (row.prepStyle && row.prepStyle !== 'Normal') {
          if (!updatedPrepStyles[cat]) updatedPrepStyles[cat] = [];
          if (!updatedPrepStyles[cat].includes(row.prepStyle)) {
            updatedPrepStyles[cat].push(row.prepStyle);
          }
        }

        if (!updatedColors[cat]) {
          updatedColors[cat] = row.tileColor || palette[i % palette.length];
        }
      });

      const nextHierarchy: HierarchyConfig = {
        departments: updatedDepartments.length > 0 ? updatedDepartments : ['Food', 'Drink'],
        categories: updatedCategories,
        subCategories: updatedSubCategories,
        prepStyles: updatedPrepStyles,
        categoryColors: updatedColors
      };

      persistHierarchy(nextHierarchy);

      if (validRows[0]) {
        setSelectedDept(validRows[0].department);
        setSelectedCat(validRows[0].category);
      }

      lastBulkImportAtRef.current = Date.now();
      isProcessingBulkRef.current = false;
      setIsProcessingBulk(false);
      setCsvFeedback({ 
        type: 'success', 
        message: mode === 'replace'
          ? `Replaced previous menu with ${createdCount} dishes across ${uniqueCategoriesDiscovered.size} categories.`
          : mode === 'upsert'
          ? `Safe merge complete: Updated ${updatedCount} existing menu item${updatedCount === 1 ? '' : 's'}, added ${createdCount} new dish${createdCount === 1 ? '' : 'es'}, and preserved ${unchangedCount} unchanged (recipes, add-ons & sales counts untouched).`
          : `Successfully added ${createdCount} dishes across ${uniqueCategoriesDiscovered.size} categories into your menu catalog!`
      });
      setBulkCsvText('');
      setUploadedFileName(null);
      setUploadedFileSize(null);
      setBulkImportMode('upsert');

      setTimeout(() => {
        setActiveTab('browse');
      }, 1500);
    } catch (err: any) {
      console.error('Bulk import processing error:', err);
      isProcessingBulkRef.current = false;
      setIsProcessingBulk(false);
      setCsvFeedback({ 
        type: 'error', 
        message: `An error occurred during bulk import: ${err?.message || 'Please check file format and try again.'}` 
      });
    }
  };

  const handleProcessBulkCsv = async () => {
    if (isProcessingBulkRef.current || isProcessingBulk || Date.now() - lastBulkImportAtRef.current < 2000) {
      return;
    }

    const validRows = parsedCsvRows.filter(r => r.name && r.name.trim().length > 0 && r.price > 0);
    if (validRows.length === 0) {
      setCsvFeedback({ 
        type: 'error', 
        message: 'No valid dishes detected to import. Please ensure each item has a name and positive price.' 
      });
      return;
    }

    if (bulkImportMode === 'replace') {
      const existingMenuCount = (products || []).filter(
        p => p && p.itemType !== 'raw_ingredient' && !String(p.category || '').toLowerCase().includes('raw')
      ).length;

      if (existingMenuCount > 0) {
        setConfirmDialog({
          open: true,
          title: 'Replace Entire Menu?',
          message: `This will permanently remove your existing ${existingMenuCount} menu item${existingMenuCount === 1 ? '' : 's'} and old categories, and replace them with the ${validRows.length} item${validRows.length === 1 ? '' : 's'} in this file. Raw kitchen ingredients and past invoices will NOT be deleted.`,
          confirmLabel: `Replace with ${validRows.length} Items`,
          onConfirm: () => executeBulkImport('replace')
        });
        return;
      }
    }

    await executeBulkImport(bulkImportMode);
  };

  return (
    <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden flex flex-col ${
      isModal ? 'max-w-7xl w-full max-h-[92vh] animate-in fade-in zoom-in-95' : 'w-full'
    }`}>
      {/* HEADER SECTION - QuickIMS Native Design */}
      <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-r from-blue-600 via-blue-600 to-blue-700 text-white flex items-center justify-center shadow-md shadow-blue-500/25">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <span>Menu Studio</span>
            </h2>
          </div>
        </div>

        {/* View Mode Switcher */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-2xl p-1 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setActiveTab('browse')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'browse'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 font-bold border border-slate-200/80 dark:border-slate-700 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>Browse & Edit Menu</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('master')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'master'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 font-bold border border-slate-200/80 dark:border-slate-700 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
              <span>Manage Hierarchy Levels</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('bulk')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'bulk'
                  ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 font-bold border border-slate-200/80 dark:border-slate-700 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Upload className="w-3.5 h-3.5 text-blue-600" />
              <span>Bulk Upload</span>
            </button>
          </div>



          {isModal && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>


      {/* ===================== VIEW 1: BROWSE & EDIT MENU ===================== */}
      {activeTab === 'browse' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[640px] divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          
          {/* LEFT COLUMN: Department & Category Explorer (col-span-3) */}
          <div className="lg:col-span-3 p-4 flex flex-col justify-between bg-slate-50/40 dark:bg-slate-950/20 space-y-4">
            <div className="space-y-4">
              
              {/* 1. Root Departments */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-3xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    1. Root Department
                  </span>
                  <button
                    type="button"
                    onClick={() => openCreateModal('dept')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 hover:bg-blue-100 text-3xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {hierarchy.departments.map(dept => {
                    const isSelected = selectedDept === dept;
                    const count = activeProducts.filter(p => (p.department || 'Food') === dept).length;
                    return (
                      <div
                        key={dept}
                        onClick={() => setSelectedDept(dept)}
                        className={`group relative p-2.5 rounded-xl border text-center cursor-pointer transition-all ${
                          isSelected
                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                            : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <span className="block text-xs font-bold truncate">{dept}</span>
                        <span className={`block text-3xs font-mono mt-0.5 ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                          {count} items
                        </span>

                        {/* Quick edit/delete on hover */}
                        <div className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditModal('dept', dept);
                            }}
                            className={`p-0.5 rounded hover:bg-black/20 ${isSelected ? 'text-white' : 'text-slate-500'}`}
                            title="Rename"
                          >
                            <Edit2 className="w-2.5 h-2.5" />
                          </button>
                          {hierarchy.departments.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteLevel('dept', dept);
                              }}
                              className="p-0.5 rounded hover:bg-rose-500 text-rose-300"
                              title="Delete"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 2. Categories under Department */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-3xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    2. Categories in {selectedDept}
                  </span>
                  <button
                    type="button"
                    onClick={() => openCreateModal('cat')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 hover:bg-blue-100 text-3xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add</span>
                  </button>
                </div>

                <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-1">
                  {categoriesInDept.length === 0 ? (
                    <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
                      <Tag className="w-5 h-5 text-slate-400 mx-auto" />
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        No categories in {selectedDept}
                      </p>
                      <p className="text-3xs text-slate-400">
                        Create your own category to organize your menu
                      </p>
                      <button
                        type="button"
                        onClick={() => openCreateModal('cat')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shadow-xs"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Category</span>
                      </button>
                    </div>
                  ) : (
                    categoriesInDept.map(cat => {
                    const isSelected = selectedCat === cat;
                    const catColor = hierarchy.categoryColors[cat] || '#2563eb';
                    const itemsInThisCat = activeProducts.filter(p => p.category === cat).length;
                    const subCount = (hierarchy.subCategories[cat] || []).length;

                    return (
                      <div
                        key={cat}
                        onClick={() => setSelectedCat(cat)}
                        className={`group p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                          isSelected
                            ? 'bg-slate-900 text-white dark:bg-blue-950/70 border-slate-900 dark:border-blue-800 shadow-xs'
                            : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span 
                            className="w-3 h-3 rounded-full shrink-0 border border-white/30"
                            style={{ backgroundColor: catColor }}
                          />
                          <div className="truncate">
                            <span className="text-xs font-bold block truncate">{cat}</span>
                            <span className={`text-3xs ${isSelected ? 'text-slate-300 dark:text-blue-200' : 'text-slate-400'}`}>
                              {subCount} sub-types • {itemsInThisCat} items
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditModal('cat', cat);
                            }}
                            className={`p-1 rounded opacity-70 hover:opacity-100 ${isSelected ? 'hover:bg-slate-800 text-slate-200' : 'hover:bg-slate-100 text-slate-400'}`}
                            title="Edit Category"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteLevel('cat', cat);
                            }}
                            className="p-1 rounded text-rose-400 hover:bg-rose-500/20"
                            title="Delete Category"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  }))}
                </div>
              </div>
            </div>

            {/* Quick helper tip */}
            <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/60 text-3xs text-blue-700 dark:text-blue-300">
              <span className="font-bold block mb-0.5">Kitchen POS Flow:</span>
              <span>Items inherit tile color & route automatically to KDS Kitchen or BOT Bar based on Department.</span>
            </div>
          </div>

          {/* MIDDLE COLUMN: Menu Items List & Sub/Prep Filter (col-span-4) */}
          <div className="lg:col-span-4 p-4 flex flex-col justify-between bg-white dark:bg-slate-900 space-y-3">
            <div className="space-y-3">
              {/* Header with item count & + Create Item action button */}
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <span>{selectedCat ? `Items in ${selectedCat}` : `Items in ${selectedDept}`}</span>
                    <span className="px-1.5 py-0.2 rounded-full bg-slate-100 dark:bg-slate-800 text-3xs font-mono font-bold text-slate-600 dark:text-slate-400">
                      {filteredItems.length}
                    </span>
                  </h3>
                </div>

                {canCreateMenu && (
                  <button
                    type="button"
                    onClick={handleStartNewItem}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Item</span>
                  </button>
                )}
              </div>

              {/* Search Bar */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search items by name, style, or SKU..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                />
              </div>

              {/* Items Card List */}
              <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
                {filteredItems.length === 0 ? (
                  <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-2xl space-y-2">
                    <Package className="w-6 h-6 text-slate-400 mx-auto" />
                    <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      {categoriesInDept.length === 0
                        ? `No categories in ${selectedDept} yet`
                        : (selectedCat ? `No items in ${selectedCat}` : 'Select or create a category to view items')}
                    </p>
                    {categoriesInDept.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => openCreateModal('cat')}
                        className="px-3 py-1.5 text-xs font-bold rounded-lg bg-blue-600 text-white cursor-pointer"
                      >
                        + Create Category
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStartNewItem}
                        className="px-3 py-1.5 text-xs font-bold rounded-lg bg-blue-600 text-white cursor-pointer"
                      >
                        + Create Item
                      </button>
                    )}
                  </div>
                ) : (
                  filteredItems.map(item => {
                    const isSelected = selectedProductId === item.id;

                    return (
                      <div
                        key={item.id}
                        onClick={() => handleSelectItem(item)}
                        className={`group p-3 rounded-xl border cursor-pointer transition-all flex items-start justify-between gap-3 ${
                          isSelected
                            ? 'bg-blue-50/70 dark:bg-blue-950/40 border-blue-400 dark:border-blue-700 shadow-xs ring-1 ring-blue-400'
                            : 'bg-white dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="min-w-0">
                            <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </h4>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              {item.subCategory && (
                                <span className="text-3xs px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-medium">
                                  {item.subCategory}
                                </span>
                              )}
                              {item.prepStyle && (
                                <span className="text-3xs px-1.5 py-0.2 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-medium">
                                  {item.prepStyle}
                                </span>
                              )}
                              {item.recipeIngredients && item.recipeIngredients.length > 0 && (
                                <span className="text-3xs px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-medium">
                                  {item.recipeIngredients.length} ingredients
                                </span>
                              )}
                              {item.itemType !== 'raw_ingredient' && item.trackStock !== true ? (
                                <span className="text-3xs px-1.5 py-0.2 rounded bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 font-semibold font-mono">
                                  ∞ Unlimited{(item.soldCount || 0) > 0 ? ` · Served: ${item.soldCount}` : ''}
                                </span>
                              ) : (
                                <span className={`text-3xs px-1.5 py-0.2 rounded font-semibold font-mono ${
                                  (item.currentStock ?? 0) <= (item.reorderLevel ?? 0)
                                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}>
                                  Stock: {item.currentStock ?? 0}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="flex flex-col items-end">
                            <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                              {formatNPR(item.retailPrice)}
                            </span>
                            <span className="text-[9px] font-bold text-emerald-600 dark:text-emerald-400">
                              {item.taxRatePercent === 0 ? 'Exempt' : '13% VAT Inc.'}
                            </span>
                          </div>

                          {canDeleteMenu && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteItem(item.id);
                              }}
                              className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              title="Delete Item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-3xs text-slate-400">
              <span>Showing {filteredItems.length} of {activeProducts.length} menu products</span>
              <span>Prices in NPR (रु)</span>
            </div>
          </div>

          {/* RIGHT COLUMN: Item Inspector & Recipe BOM Studio (col-span-5) */}
          <div className="lg:col-span-5 p-5 overflow-y-auto max-h-[750px] space-y-4 bg-slate-50/30 dark:bg-slate-900/60">
            {/* Header */}
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                  <span>{editingItem.id ? `Edit: ${editingItem.name || 'Unnamed Item'}` : 'New Menu Item'}</span>
                  <span className="text-xs font-normal text-slate-400 dark:text-slate-500">
                    &gt; {editingItem.department || 'Food'} &gt; {editingItem.category || 'General'}{editingItem.subCategory ? ` > ${editingItem.subCategory}` : ''}
                  </span>
                </h3>
              </div>

              {editingItem.id && (
                <button
                  type="button"
                  onClick={() => handleDeleteItem(editingItem.id!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 border border-slate-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-800 text-xs font-bold transition-colors cursor-pointer shadow-2xs shrink-0"
                  title="Delete this menu item"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              )}
            </div>

            {/* Inline Feedback Alerts */}
            {formError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}
            {formSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{formSuccess}</span>
              </div>
            )}

            {/* 1. Basic Item Info: Name & Price */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-3xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Item Display Name <span className="text-rose-500">*</span>
                </label>
                <input
                  ref={itemNameInputRef}
                  type="text"
                  value={editingItem.name}
                  onChange={(e) => {
                    setFormError(null);
                    setEditingItem({ ...editingItem, name: e.target.value });
                  }}
                  placeholder="Enter item name..."
                  className="w-full px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-3xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Selling Price (NPR) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-2xs font-bold text-slate-400">रु</span>
                  <input
                    type="number"
                    min="0"
                    value={editingItem.price}
                    onChange={(e) => setEditingItem({ ...editingItem, price: parseFloat(e.target.value) || 0 })}
                    className="w-full pl-6 pr-2 py-1.5 text-xs font-mono font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            {/* 2. SKU & Barcode (Auto assign with toggle checkbox) */}
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-1.5 text-3xs font-bold text-slate-500 uppercase tracking-wider">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Auto-assigned</span>
                </div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allowEditSkuBarcode}
                    onChange={(e) => setAllowEditSkuBarcode(e.target.checked)}
                    className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-blue-500 border-slate-300 cursor-pointer"
                  />
                  <span>Edit SKU &amp; Barcode</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-3xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                    SKU / Item Code
                  </label>
                  <input
                    type="text"
                    readOnly={!allowEditSkuBarcode}
                    value={editingItem.sku || ''}
                    onChange={(e) => setEditingItem({ ...editingItem, sku: e.target.value })}
                    placeholder="e.g. ALL-100"
                    className={`w-full px-3 py-1.5 text-xs font-mono font-bold rounded-xl border ${
                      allowEditSkuBarcode
                        ? 'bg-white dark:bg-slate-800 border-blue-400 dark:border-blue-500 text-slate-900 dark:text-slate-100 focus:ring-1 focus:ring-blue-500'
                        : 'bg-slate-100/80 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 cursor-default select-all'
                    }`}
                  />
                </div>

                <div>
                  <label className="block text-3xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                    Barcode (EAN-13)
                  </label>
                  <input
                    type="text"
                    readOnly={!allowEditSkuBarcode}
                    value={editingItem.barcode || ''}
                    onChange={(e) => setEditingItem({ ...editingItem, barcode: e.target.value })}
                    placeholder="e.g. 8907901919219"
                    className={`w-full px-3 py-1.5 text-xs font-mono rounded-xl border ${
                      allowEditSkuBarcode
                        ? 'bg-white dark:bg-slate-800 border-blue-400 dark:border-blue-500 text-slate-900 dark:text-slate-100 focus:ring-1 focus:ring-blue-500'
                        : 'bg-slate-100/80 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 cursor-default select-all'
                    }`}
                  />
                </div>
              </div>
            </div>

            {/* 3. HS Code & Tax Rate Section */}
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider block">
                HS Code &amp; Tax Rate
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-3xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                    HS Code (Harmonized System)
                  </label>
                  <input
                    type="text"
                    value={editingItem.hsCode || ''}
                    onChange={(e) => setEditingItem({ ...editingItem, hsCode: e.target.value })}
                    placeholder="e.g. 2106.90"
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-3xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                    Tax Rate
                  </label>
                  <select
                    value={editingItem.taxRatePercent !== undefined ? editingItem.taxRatePercent : 13}
                    onChange={(e) => setEditingItem({ ...editingItem, taxRatePercent: parseFloat(e.target.value) || 0 })}
                    className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:ring-1 focus:ring-blue-500"
                  >
                    <option value={13}>13% (Standard Nepal VAT)</option>
                    <option value={0}>0% (Tax Exempt / Non-Taxable)</option>
                  </select>

                  <div className="mt-2">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={editingItem.isTaxInclusive !== false}
                        onChange={(e) => setEditingItem({ ...editingItem, isTaxInclusive: e.target.checked })}
                        className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-blue-500 border-slate-300 cursor-pointer"
                      />
                      <span>Price includes 13% VAT</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* 4. Hierarchy Mapping (4 Levels) */}
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-3">
              <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider block">
                Hierarchy Mapping (4 Levels)
              </span>

              {/* Department & Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-3xs font-bold text-slate-500 uppercase tracking-wider">
                      1. Department
                    </label>
                    <button
                      type="button"
                      onClick={() => openCreateModal('dept')}
                      className="text-3xs text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer flex items-center gap-0.5"
                    >
                      <Plus className="w-2.5 h-2.5" />
                      <span>Add</span>
                    </button>
                  </div>
                  <select
                    value={editingItem.department}
                    onChange={(e) => {
                      const newDept = e.target.value;
                      const cats = hierarchy.categories[newDept] || [];
                      const newCat = cats[0] || '';
                      const subs = hierarchy.subCategories[newCat] || ['General'];
                      const preps = hierarchy.prepStyles[newCat] || ['Standard'];
                      setEditingItem({
                        ...editingItem,
                        department: newDept,
                        category: newCat,
                        subCategory: subs[0] || 'General',
                        prepStyle: preps[0] || 'Standard',
                        orderRoutingStation: newDept === 'Drink' ? 'bar' : 'kitchen'
                      });
                      setSelectedDept(newDept);
                      if (newCat) setSelectedCat(newCat);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-medium"
                  >
                    {hierarchy.departments.map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-3xs font-bold text-slate-500 uppercase tracking-wider">
                      2. Category
                    </label>
                    <button
                      type="button"
                      onClick={() => openCreateModal('cat', editingItem.category, editingItem.department)}
                      className="text-3xs text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer flex items-center gap-0.5"
                    >
                      <Plus className="w-2.5 h-2.5" />
                      <span>Add</span>
                    </button>
                  </div>
                  <select
                    value={editingItem.category}
                    onChange={(e) => {
                      const newCat = e.target.value;
                      const subs = hierarchy.subCategories[newCat] || [];
                      const preps = hierarchy.prepStyles[newCat] || [];
                      const catColor = hierarchy.categoryColors[newCat] || editingItem.tileColor;
                      setEditingItem({
                        ...editingItem,
                        category: newCat,
                        subCategory: subs[0] || '',
                        prepStyle: preps[0] || '',
                        tileColor: catColor
                      });
                      if (newCat) setSelectedCat(newCat);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-medium"
                  >
                    {(hierarchy.categories[editingItem.department] || []).length === 0 ? (
                      <option value="">No categories (Add category first)</option>
                    ) : (
                      <>
                        <option value="">-- Select Category --</option>
                        {(hierarchy.categories[editingItem.department] || []).map(c => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </>
                    )}
                  </select>
                </div>
              </div>

              {/* Sub-Category & Prep Style */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="space-y-1">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-3xs font-bold text-slate-500 uppercase tracking-wider">
                      3. Sub-Category
                    </label>
                    <button
                      type="button"
                      onClick={() => openCreateModal('subCat', editingItem.category)}
                      className="text-3xs text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer flex items-center gap-0.5"
                    >
                      <Plus className="w-2.5 h-2.5" />
                      <span>Add</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 min-h-[42px] items-center">
                    {((hierarchy.subCategories[editingItem.category] && hierarchy.subCategories[editingItem.category].length > 0)
                      ? hierarchy.subCategories[editingItem.category]
                      : ['General']
                    ).map(s => {
                      const isSelected = (editingItem.subCategory || 'General') === s;
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setEditingItem(prev => ({ ...prev, subCategory: s }))}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                            isSelected
                              ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                          }`}
                        >
                          {s}
                        </button>
                      );
                    })}
                    {editingItem.subCategory && !(hierarchy.subCategories[editingItem.category] || ['General']).includes(editingItem.subCategory) && (
                      <button
                        type="button"
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-600 text-white border border-blue-600 shadow-2xs"
                      >
                        {editingItem.subCategory}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openCreateModal('subCat', editingItem.category)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-dashed border-blue-300 dark:border-blue-700 text-blue-600 dark:text-blue-400 text-xs font-semibold hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-3xs font-bold text-slate-500 uppercase tracking-wider">
                      4. Prep Style
                    </label>
                    <button
                      type="button"
                      onClick={() => openCreateModal('prepStyle', editingItem.category)}
                      className="text-3xs text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer flex items-center gap-0.5"
                    >
                      <Plus className="w-2.5 h-2.5" />
                      <span>Add</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 min-h-[42px] items-center">
                    {((hierarchy.prepStyles[editingItem.category] && hierarchy.prepStyles[editingItem.category].length > 0)
                      ? hierarchy.prepStyles[editingItem.category]
                      : ['Standard']
                    ).map(p => {
                      const isSelected = (editingItem.prepStyle || 'Standard') === p;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setEditingItem(prev => ({ ...prev, prepStyle: p }))}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                            isSelected
                              ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                    {editingItem.prepStyle && !(hierarchy.prepStyles[editingItem.category] || ['Standard']).includes(editingItem.prepStyle) && (
                      <button
                        type="button"
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-600 text-white border border-amber-600 shadow-2xs"
                      >
                        {editingItem.prepStyle}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openCreateModal('prepStyle', editingItem.category)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-dashed border-amber-300 dark:border-amber-700 text-amber-600 dark:text-amber-400 text-xs font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* 5. Order Dispatch Station (KOT vs BOT) */}
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2">
              <span className="text-3xs font-bold text-slate-500 uppercase tracking-wider block">
                Order Dispatch Station (KOT vs BOT)
              </span>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingItem({ ...editingItem, orderRoutingStation: 'kitchen' })}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                    editingItem.orderRoutingStation !== 'bar'
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <ChefHat className="w-3.5 h-3.5" />
                  <span>Kitchen (KDS)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingItem({ ...editingItem, orderRoutingStation: 'bar' })}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                    editingItem.orderRoutingStation === 'bar'
                      ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Wine className="w-3.5 h-3.5" />
                  <span>Bar (BOT)</span>
                </button>
              </div>
            </div>

            {/* 6. Availability & Stock Mode (Unlimited Default vs Optional Stock Limit) */}
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-3xs font-bold text-slate-500 uppercase tracking-wider">
                  Availability &amp; Stock Mode
                </span>
                {editingItem.id && !editingItem.trackStock && (
                  <span className="text-3xs font-mono font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 px-2 py-0.5 rounded-md border border-teal-200 dark:border-teal-800">
                    Served Count: {products.find(p => p.id === editingItem.id)?.soldCount || 0}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEditingItem({ ...editingItem, trackStock: false })}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                    !editingItem.trackStock
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span>∞ Unlimited (Default)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingItem({ ...editingItem, trackStock: true })}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                    editingItem.trackStock
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Boxes className="w-3.5 h-3.5" />
                  <span>Track Stock Limit</span>
                </button>
              </div>

              {!editingItem.trackStock ? (
                <p className="text-3xs text-slate-500 dark:text-slate-400 leading-snug">
                  Always available to order in POS with no stock cap. Served count automatically increments upward on every sale.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-3xs font-semibold text-slate-500 mb-1">
                      Current Stock Qty
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={editingItem.currentStock}
                      onChange={(e) => setEditingItem({ ...editingItem, currentStock: parseFloat(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-3xs font-semibold text-slate-500 mb-1">
                      Low Stock Alert At
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={editingItem.reorderLevel}
                      onChange={(e) => setEditingItem({ ...editingItem, reorderLevel: parseFloat(e.target.value) || 0 })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                </div>
              )}
            </div>



            {/* Custom Addons Section */}
            <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-3xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                  <span>Custom Addons &amp; Modifiers (NPR)</span>
                </span>
                <span className="text-3xs text-slate-400">{editingItem.customAddons.length} added</span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={tempAddonName}
                  onChange={(e) => setTempAddonName(e.target.value)}
                  placeholder="e.g. Extra Golbheda Achar, Cheese Slice"
                  className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <div className="relative w-24">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-2xs text-slate-400">रु</span>
                  <input
                    type="number"
                    min="0"
                    value={tempAddonPrice}
                    onChange={(e) => setTempAddonPrice(parseFloat(e.target.value) || 0)}
                    className="w-full pl-6 pr-2 py-1.5 text-xs font-mono font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddAddon}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold cursor-pointer shadow-2xs"
                >
                  + Add
                </button>
              </div>

              {editingItem.customAddons.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {editingItem.customAddons.map((addon, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950 text-blue-800 dark:text-blue-300 text-2xs font-semibold border border-blue-200 dark:border-blue-900"
                    >
                      <span>{addon.name}</span>
                      <span className="font-mono text-3xs font-bold text-blue-600 dark:text-blue-400">+{formatNPR(addon.price)}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveAddon(idx)}
                        className="text-blue-400 hover:text-rose-500 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* RECIPE BOM & INGREDIENT STOCK DEDUCTION */}
            <div className="p-3.5 rounded-2xl bg-blue-50/50 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-900 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-3xs font-bold text-blue-900 dark:text-blue-300 uppercase tracking-wider flex items-center gap-1.5">
                    <ChefHat className="w-4 h-4 text-blue-600" />
                    <span>Kitchen Recipe BOM &amp; Food Costing</span>
                  </span>
                </div>

                {/* Add Ingredient button */}
                <button
                  type="button"
                  onClick={handleAddRecipeIngredient}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-3xs font-bold cursor-pointer shadow-xs active:scale-95 flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>

              {editingItem.recipeIngredients.length === 0 ? (
                <div className="p-4 text-center border border-dashed border-blue-200 dark:border-blue-800/80 rounded-xl text-3xs text-blue-700 dark:text-blue-400 space-y-1.5">
                  <p>No ingredients linked to this recipe yet.</p>
                  <button
                    type="button"
                    onClick={handleAddRecipeIngredient}
                    className="text-blue-600 dark:text-blue-300 underline font-bold cursor-pointer"
                  >
                    Click "+ Add" to start portion costing
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {editingItem.recipeIngredients.map((ing, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-800 space-y-2.5 text-2xs">
                      {/* Row 1: Basis of Category & Ingredient Name + Remove */}
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        {/* Basis of Category */}
                        <div className="w-full sm:w-1/3">
                          <label className="block text-3xs font-bold text-slate-400 uppercase tracking-wider mb-0.5">
                            Category
                          </label>
                          <select
                            value={ing.category || ''}
                            onChange={(e) => {
                              const newCat = e.target.value;
                              const firstInCat = rawIngredients.find(r => !newCat || r.category === newCat);
                              if (firstInCat && newCat && newCat !== 'Custom') {
                                handleUpdateRecipeIngredient(idx, {
                                  category: newCat,
                                  ingredientId: firstInCat.id,
                                  ingredientName: firstInCat.name,
                                  unit: firstInCat.unit || 'kg',
                                  costPerUnit: firstInCat.costPrice || 0,
                                  currentStock: firstInCat.currentStock || 0
                                });
                              } else {
                                handleUpdateRecipeIngredient(idx, { category: newCat });
                              }
                            }}
                            className="w-full p-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-medium"
                          >
                            <option value="">All Categories</option>
                            {rawIngredientCategories.map(cat => (
                              <option key={cat} value={cat}>{cat}</option>
                            ))}
                            <option value="Custom">Custom / Other</option>
                          </select>
                        </div>

                        {/* Ingredient Name */}
                        <div className="flex-1">
                          <label className="block text-3xs font-bold text-slate-400 uppercase tracking-wider mb-0.5">
                            Ingredient Name
                          </label>
                          {rawIngredients.length > 0 && ing.category !== 'Custom' ? (
                            <select
                              value={ing.ingredientId || ing.ingredientName}
                              onChange={(e) => {
                                const val = e.target.value;
                                const found = rawIngredients.find(r => r.id === val || r.name === val);
                                if (found) {
                                  handleUpdateRecipeIngredient(idx, {
                                    ingredientId: found.id,
                                    ingredientName: found.name,
                                    category: found.category || ing.category,
                                    unit: found.unit || 'kg',
                                    costPerUnit: found.costPrice || 0,
                                    currentStock: found.currentStock || 0
                                  });
                                } else {
                                  handleUpdateRecipeIngredient(idx, {
                                    ingredientId: '',
                                    ingredientName: val,
                                    costPerUnit: 0
                                  });
                                }
                              }}
                              className="w-full p-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-medium"
                            >
                              <option value="">-- Select Ingredient --</option>
                              {rawIngredients
                                .filter(r => !ing.category || r.category === ing.category)
                                .map(r => (
                                  <option key={r.id} value={r.id}>
                                    {r.name} ({r.unit || 'unit'}) - रु {r.costPrice || 0}/{r.unit || 'unit'} [Stock: {r.currentStock ?? 0}]
                                  </option>
                                ))}
                              {ing.ingredientName && !rawIngredients.some(r => r.id === ing.ingredientId || r.name === ing.ingredientName) && (
                                <option value={ing.ingredientName}>Custom: {ing.ingredientName}</option>
                              )}
                            </select>
                          ) : (
                            <input
                              type="text"
                              placeholder="Enter ingredient name (e.g. Flour, Timmur)..."
                              value={ing.ingredientName}
                              onChange={(e) => handleUpdateRecipeIngredient(idx, { ingredientName: e.target.value })}
                              className="w-full p-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-medium"
                            />
                          )}
                        </div>

                        <div className="pt-2 sm:pt-3">
                          <button
                            type="button"
                            onClick={() => handleRemoveRecipeIngredient(idx)}
                            className="p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer transition-colors"
                            title="Remove ingredient"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Row 2: Quantity, Unit, Cost per Unit, Line Total */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center bg-slate-50/70 dark:bg-slate-800/40 p-2 rounded-lg border border-slate-100 dark:border-slate-800">
                        <div>
                          <label className="block text-3xs font-semibold text-slate-400 mb-0.5">Portion Qty</label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder="0"
                            value={ing.quantityRequired || ''}
                            onChange={(e) => handleUpdateRecipeIngredient(idx, { quantityRequired: parseFloat(e.target.value) || 0 })}
                            className="w-full p-1 text-xs text-right font-mono font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                          />
                        </div>

                        <div>
                          <label className="block text-3xs font-semibold text-slate-400 mb-0.5">Unit</label>
                          <select
                            value={normalizeUnitSymbol(ing.unit) || 'kg'}
                            onChange={(e) => handleUpdateRecipeIngredient(idx, { unit: e.target.value })}
                            className="w-full p-1 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                          >
                            <option value="kg">kg</option>
                            <option value="g">g</option>
                            <option value="L">L</option>
                            <option value="ml">ml</option>
                            <option value="pcs">pcs</option>
                            <option value="portion">portion</option>
                            <option value="pack">pack</option>
                            <option value="btl">btl</option>
                            <option value="can">can</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-3xs font-semibold text-slate-400 mb-0.5">Cost / Unit</label>
                          <div className="relative">
                            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-3xs text-slate-400">रु</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={ing.costPerUnit || ''}
                              placeholder="0"
                              onChange={(e) => handleUpdateRecipeIngredient(idx, { costPerUnit: parseFloat(e.target.value) || 0 })}
                              className="w-full pl-6 pr-1 py-1 text-xs text-right font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                            />
                          </div>
                        </div>

                        <div className="text-right">
                          <label className="block text-3xs font-semibold text-slate-400 mb-0.5">Line Total</label>
                          <span className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100">
                            {formatNPR(ing.totalCost)}
                          </span>
                        </div>
                      </div>

                      {/* Row 3: Stock tracking info and Auto-Depletion */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 pt-1 text-3xs border-t border-slate-100 dark:border-slate-800 text-slate-500">
                        <div className="flex items-center gap-2">
                          {(() => {
                            const raw = rawIngredients.find(r => r.id === ing.ingredientId || r.name === ing.ingredientName);
                            if (raw) {
                              const stock = raw.currentStock ?? 0;
                              return (
                                <span className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full ${
                                  stock > 10 
                                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300' 
                                    : stock > 0 
                                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300' 
                                      : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                                }`}>
                                  <Boxes className="w-3 h-3" />
                                  <span>Pantry Stock: {stock} {raw.unit || ing.unit}</span>
                                </span>
                              );
                            }
                            return (
                              <span className="text-slate-400 italic">Custom unlinked pantry item</span>
                            );
                          })()}
                        </div>

                        <label className="flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300 hover:text-blue-600 font-medium">
                          <input
                            type="checkbox"
                            checked={ing.trackStock !== false}
                            onChange={(e) => handleUpdateRecipeIngredient(idx, { trackStock: e.target.checked })}
                            className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-blue-500"
                          />
                          <span>Deplete pantry stock on POS sales</span>
                        </label>
                      </div>
                    </div>
                  ))}

                  {/* Food Control & Recipe Intelligence Summary */}
                  <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-900 space-y-2 text-2xs">
                    <div className="flex items-center justify-between font-bold text-blue-950 dark:text-blue-200">
                      <div>
                        <span>Total Recipe BOM: </span>
                        <span className="font-mono text-xs">{formatNPR(totalBOMCost)}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {totalBOMCost > 0 ? (
                          <span className={`px-2 py-0.5 rounded-full text-3xs font-bold ${
                            foodCostPercent > 35 
                              ? 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300' 
                              : foodCostPercent <= 30
                                ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
                                : 'bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300'
                          }`}>
                            Food Cost: {foodCostPercent}% {foodCostPercent > 35 ? '⚠️ High Cost' : foodCostPercent <= 30 ? '✓ Optimal (<30%)' : '✓ Target'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-3xs font-semibold bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            Pending Ingredients
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Food Control Margins Breakdown */}
                    {editingItem.price > 0 && (
                      <div className="pt-2 border-t border-blue-200/60 dark:border-blue-900/60 flex items-center justify-between text-3xs text-slate-600 dark:text-slate-300">
                        <span>Selling Price: <strong className="font-mono text-slate-900 dark:text-slate-100">{formatNPR(editingItem.price)}</strong></span>
                        <span>Contribution Margin: <strong className="font-mono text-emerald-600 dark:text-emerald-400">+{formatNPR(Math.max(0, editingItem.price - totalBOMCost))}</strong> ({editingItem.price > 0 ? Math.round(((editingItem.price - totalBOMCost) / editingItem.price) * 100) : 0}%)</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Save Action */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              {((editingItem.id && canUpdateMenu) || (!editingItem.id && canCreateMenu)) && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleSaveItem}
                  icon={<Check className="w-4 h-4" />}
                >
                  {editingItem.id ? 'Save Item Changes' : 'Create Item'}
                </Button>
              )}
            </div>
          </div>

        </div>
      )}

      {/* ===================== VIEW 2: HIERARCHY MASTER SETUP (ALL 4 LEVELS) ===================== */}
      {activeTab === 'master' && (
        <div className="p-5 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Menu Architecture Master Configuration
              </h3>
              <p className="text-xs text-slate-500">
                Manage all 4 levels: Create, rename, or delete Root Departments, Categories, Sub-Categories, and Prep Styles.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setConfirmDialog({
                  open: true,
                  title: 'Reset Menu Hierarchy?',
                  message: 'Reset your menu hierarchy structure back to a clean default layout?',
                  confirmLabel: 'Reset Hierarchy',
                  onConfirm: () => {
                    persistHierarchy(getInitialHierarchyForTenant(restaurantId));
                  }
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Defaults</span>
            </button>
          </div>

          {/* 4 Dedicated Management Columns */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            
            {/* Level 1: Root Departments */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-blue-600" />
                    <span>1. Departments</span>
                  </h4>
                  <p className="text-3xs text-slate-400">Top-level POS tabs</p>
                </div>

                <button
                  type="button"
                  onClick={() => openCreateModal('dept')}
                  className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-3xs font-bold cursor-pointer"
                >
                  + Add
                </button>
              </div>

              <div className="space-y-1.5">
                {hierarchy.departments.map(dept => {
                  const itemsCount = activeProducts.filter(p => (p.department || 'Food') === dept).length;
                  return (
                    <div key={dept} className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <div>
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">{dept}</span>
                        <span className="text-3xs text-slate-400">{itemsCount} products</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal('dept', dept)}
                          className="p-1 rounded text-slate-400 hover:text-blue-600 cursor-pointer"
                          title="Rename"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                        {hierarchy.departments.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteLevel('dept', dept)}
                            className="p-1 rounded text-slate-400 hover:text-rose-500 cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Level 2: Categories (Under Selected Dept) */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500" />
                    <span>2. Categories</span>
                  </h4>
                  <p className="text-3xs text-slate-400">In {selectedDept}</p>
                </div>

                <button
                  type="button"
                  onClick={() => openCreateModal('cat')}
                  className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-3xs font-bold cursor-pointer"
                >
                  + Add
                </button>
              </div>

              <div className="space-y-1.5">
                {categoriesInDept.map(cat => {
                  const color = hierarchy.categoryColors[cat] || '#2563eb';
                  const isSelected = selectedCat === cat;

                  return (
                    <div 
                      key={cat} 
                      onClick={() => setSelectedCat(cat)}
                      className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                        isSelected 
                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-800 shadow-2xs' 
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">{cat}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditModal('cat', cat);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-blue-600 cursor-pointer"
                          title="Rename / Color"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteLevel('cat', cat);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-rose-500 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Level 3: Sub-Categories (Under Selected Category) */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    <span>3. Sub-Categories</span>
                  </h4>
                  <p className="text-3xs text-slate-400">In {selectedCat} (e.g. Chick, Veg, Buff)</p>
                </div>

                <button
                  type="button"
                  onClick={() => openCreateModal('subCat')}
                  className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-3xs font-bold cursor-pointer"
                >
                  + Add
                </button>
              </div>

              <div className="space-y-1.5">
                {subCategoriesInCat.map(sub => (
                  <div key={sub} className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">{sub}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal('subCat', sub)}
                        className="p-1 rounded text-slate-400 hover:text-blue-600 cursor-pointer"
                        title="Rename"
                      >
                        <Edit2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLevel('subCat', sub)}
                        className="p-1 rounded text-slate-400 hover:text-rose-500 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Level 4: Prep Styles (Under Selected Category) */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    <span>4. Prep Styles</span>
                  </h4>
                  <p className="text-3xs text-slate-400">In {selectedCat} (e.g. Steam, Fry, Jhol)</p>
                </div>

                <button
                  type="button"
                  onClick={() => openCreateModal('prepStyle')}
                  className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-3xs font-bold cursor-pointer"
                >
                  + Add
                </button>
              </div>

              <div className="space-y-1.5">
                {prepStylesInCat.map(prep => (
                  <div key={prep} className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">{prep}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal('prepStyle', prep)}
                        className="p-1 rounded text-slate-400 hover:text-blue-600 cursor-pointer"
                        title="Rename"
                      >
                        <Edit2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLevel('prepStyle', prep)}
                        className="p-1 rounded text-slate-400 hover:text-rose-500 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ===================== VIEW 3: BULK CSV IMPORT ===================== */}
      {activeTab === 'bulk' && (
        <div className="p-5 max-w-4xl mx-auto space-y-5">
          {/* Header & Template Download */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-blue-600" />
                <span>Bulk CSV Menu Hierarchy Import</span>
              </h3>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-bold border border-blue-200 dark:border-blue-800 transition-colors cursor-pointer"
                title="Download CSV template"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Sample CSV</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadExcelTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 rounded-xl text-xs font-bold border border-emerald-200 dark:border-emerald-800 transition-colors cursor-pointer"
                title="Download Excel (.xlsx) template"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Sample Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={() => setShowFullSyncModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-900 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                title="Open unified Menu + Stocks + Recipes bulk manager"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Recipes &amp; Stocks Sync</span>
              </button>
            </div>
          </div>

          {/* Download Existing Menu Catalog */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-900/80 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs">
            <div>
              <h4 className="text-xs font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Download className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>Download Your Current Menu</span>
                <span className="px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-3xs font-mono font-bold text-slate-700 dark:text-slate-300">
                  {exportableMenuItems.length} items
                </span>
              </h4>
              <p className="text-3xs text-slate-500 dark:text-slate-400 mt-0.5">
                Includes stable ID &amp; SKU keys so you can edit prices or categories in Excel/CSV and re-upload safely without duplicating existing items.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={handleExportMenuCsv}
                disabled={exportableMenuItems.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                title="Download current menu items as CSV"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Menu (.csv)</span>
              </button>
              <button
                type="button"
                onClick={handleExportMenuExcel}
                disabled={exportableMenuItems.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-xs transition-colors cursor-pointer"
                title="Download current menu items as Excel (.xlsx)"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Menu (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={handleExportFullWorkbook}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors cursor-pointer"
                title="Download 3-tab Excel workbook with Menu_Items, Stock_Ingredients & Recipes_BOM"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Full 3-Tab Workbook (.xlsx)</span>
              </button>
            </div>
          </div>

          {/* Feedback Banner */}
          {csvFeedback && (
            <div className={`p-3 rounded-2xl flex items-center justify-between gap-2 text-xs font-bold border animate-in fade-in ${
              csvFeedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            }`}>
              <div className="flex items-center gap-2">
                {csvFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{csvFeedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setCsvFeedback(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* UPLOAD FILE AREA */}
          <div className="space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls,.tsv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              onChange={handleFileUpload}
              className="hidden"
            />

            {uploadedFileName ? (
              /* Selected File Card */
              <div className="p-4 rounded-2xl bg-blue-50/60 dark:bg-blue-950/40 border-2 border-blue-200 dark:border-blue-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <span>{uploadedFileName}</span>
                      {uploadedFileSize && (
                        <span className="text-3xs font-mono px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                          {uploadedFileSize}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {parsedCsvRows.length} valid items parsed and ready for import
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer transition-colors"
                  >
                    Change File
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkCsvText('');
                      setUploadedFileName(null);
                      setUploadedFileSize(null);
                    }}
                    className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-600 text-xs font-bold rounded-xl border border-rose-200 dark:border-rose-800 cursor-pointer transition-colors"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              /* Drag & Drop Zone */
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={handleDropFile}
                onClick={() => fileInputRef.current?.click()}
                className={`p-8 border-2 border-dashed rounded-3xl text-center flex flex-col items-center justify-center gap-3 cursor-pointer transition-all ${
                  isDraggingFile
                    ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 ring-4 ring-blue-200 dark:ring-blue-900/40 scale-[1.01]'
                    : 'border-slate-300 dark:border-slate-700 hover:border-blue-400 bg-slate-50/50 hover:bg-slate-50 dark:bg-slate-800/20 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shadow-xs">
                  <FileUp className="w-6 h-6" />
                </div>
                <p className="text-xs text-slate-400 max-w-md">
                  Upload Excel spreadsheets (.xlsx, .xls) or .csv / .txt files with columns for Department, Category, Item Name, Price, and optional Order Routing Station.
                </p>
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-3xs font-mono text-slate-500 shadow-2xs">
                  <span>Supports Excel (.xlsx / .xls), Google Sheets, and CSV exports</span>
                </div>
              </div>
            )}
          </div>

          {/* PARSED ITEMS PREVIEW TABLE */}
          {parsedCsvRows.length > 0 && (
            <div className="space-y-2.5 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Items Detected for Import ({parsedCsvRows.length})</span>
                </h4>
                {bulkImportMode === 'upsert' ? (
                  <div className="flex items-center gap-2 text-3xs font-bold">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      +{menuDiffPreview.createCount} New
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                      {menuDiffPreview.updateCount} Update Existing
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                      {menuDiffPreview.unchangedCount} Unchanged
                    </span>
                  </div>
                ) : (
                  <span className="text-3xs text-slate-400 font-mono">
                    Food items route to KDS • Drinks route to Bar BOT
                  </span>
                )}
              </div>

              <div className="border border-slate-200 dark:border-slate-700/80 rounded-2xl overflow-hidden shadow-2xs bg-white dark:bg-slate-900">
                <div className="max-h-60 overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800/90 text-2xs uppercase font-extrabold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="p-2.5 pl-3">#</th>
                        {bulkImportMode === 'upsert' && <th className="p-2.5">Sync Action</th>}
                        <th className="p-2.5">Item Name</th>
                        <th className="p-2.5">Hierarchy (Dept &gt; Cat)</th>
                        <th className="p-2.5">SubCategory / Prep</th>
                        <th className="p-2.5 text-right">Price</th>
                        <th className="p-2.5 text-center pr-3">Dispatch Station</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-sans">
                      {menuDiffPreview.items.slice(0, 15).map((diff, idx) => {
                        const row = diff.row;
                        return (
                          <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="p-2.5 pl-3 font-mono text-3xs text-slate-400">
                              {idx + 1}
                            </td>
                            {bulkImportMode === 'upsert' && (
                              <td className="p-2.5">
                                {diff.action === 'create' ? (
                                  <span className="inline-flex px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-3xs font-black uppercase">
                                    New
                                  </span>
                                ) : diff.action === 'update' ? (
                                  <div>
                                    <span className="inline-flex px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-3xs font-black uppercase">
                                      Update
                                    </span>
                                    <p className="text-3xs text-slate-500 mt-0.5 max-w-[180px] truncate" title={diff.changedFields.join(', ')}>
                                      {diff.changedFields.join(', ')}
                                    </p>
                                  </div>
                                ) : (
                                  <span className="inline-flex px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 text-3xs font-bold uppercase">
                                    Same
                                  </span>
                                )}
                              </td>
                            )}
                            <td className="p-2.5 font-bold text-slate-900 dark:text-slate-100">
                              <span>{row.name}</span>
                              {row.sku && <span className="ml-1.5 text-3xs font-mono text-slate-400">{row.sku}</span>}
                            </td>
                            <td className="p-2.5 text-2xs text-slate-600 dark:text-slate-300">
                              <span className="font-bold text-slate-800 dark:text-slate-200">{row.department}</span>
                              <span className="text-slate-400 mx-1">›</span>
                              <span>{row.category}</span>
                            </td>
                            <td className="p-2.5 text-2xs text-slate-500">
                              {row.subCategory} • {row.prepStyle}
                            </td>
                            <td className="p-2.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                              {formatNPR(row.price)}
                            </td>
                            <td className="p-2.5 text-center pr-3">
                              {row.orderRoutingStation === 'bar' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-3xs font-black uppercase">
                                  <Wine className="w-2.5 h-2.5" />
                                  <span>Bar (BOT)</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-3xs font-black uppercase">
                                  <ChefHat className="w-2.5 h-2.5" />
                                  <span>Kitchen (KDS)</span>
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {parsedCsvRows.length > 15 && (
                  <div className="p-2 bg-slate-50 dark:bg-slate-800/50 text-center text-3xs text-slate-500 border-t border-slate-100 dark:border-slate-800">
                    + {parsedCsvRows.length - 15} more items parsed from file
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Import Mode Selector: Safe Upsert (Default) vs Append vs Replace */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5 shadow-2xs">
            <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider block">
              Import Behavior
            </span>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setBulkImportMode('upsert')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  bulkImportMode === 'upsert'
                    ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-500 ring-1 ring-emerald-500'
                    : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-bold ${bulkImportMode === 'upsert' ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-800 dark:text-slate-200'}`}>
                    Safe Update &amp; Add New
                  </span>
                  <span className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center ${
                    bulkImportMode === 'upsert' ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300 dark:border-slate-600'
                  }`}>
                    {bulkImportMode === 'upsert' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </span>
                </div>
                <p className="text-3xs text-slate-500 dark:text-slate-400 mt-1">
                  Recommended: Matches existing manual &amp; bulk items by ID/SKU/Name, updates changes, adds new dishes, and preserves recipes, add-ons &amp; sales history.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setBulkImportMode('append')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  bulkImportMode === 'append'
                    ? 'bg-blue-50/80 dark:bg-blue-950/40 border-blue-500 ring-1 ring-blue-500'
                    : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-bold ${bulkImportMode === 'append' ? 'text-blue-700 dark:text-blue-300' : 'text-slate-800 dark:text-slate-200'}`}>
                    Always Add New Copy
                  </span>
                  <span className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center ${
                    bulkImportMode === 'append' ? 'border-blue-600 bg-blue-600' : 'border-slate-300 dark:border-slate-600'
                  }`}>
                    {bulkImportMode === 'append' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </span>
                </div>
                <p className="text-3xs text-slate-500 dark:text-slate-400 mt-1">
                  Creates fresh duplicate entries for all rows alongside your current {exportableMenuItems.length} menu items.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setBulkImportMode('replace')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  bulkImportMode === 'replace'
                    ? 'bg-rose-50/80 dark:bg-rose-950/40 border-rose-500 ring-1 ring-rose-500'
                    : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-bold ${bulkImportMode === 'replace' ? 'text-rose-700 dark:text-rose-300' : 'text-slate-800 dark:text-slate-200'}`}>
                    Replace Entire Menu
                  </span>
                  <span className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center ${
                    bulkImportMode === 'replace' ? 'border-rose-600 bg-rose-600' : 'border-slate-300 dark:border-slate-600'
                  }`}>
                    {bulkImportMode === 'replace' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </span>
                </div>
                <p className="text-3xs text-slate-500 dark:text-slate-400 mt-1">
                  Clears old menu items &amp; categories and replaces them with this sheet. Keeps raw ingredients safe.
                </p>
              </button>
            </div>
          </div>

          {/* Action Button */}
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-slate-500 font-medium">
              {parsedCsvRows.length > 0 
                ? (bulkImportMode === 'replace'
                    ? `Will replace ${exportableMenuItems.length} existing menu items with ${parsedCsvRows.length} items`
                    : bulkImportMode === 'upsert'
                    ? `Will update ${menuDiffPreview.updateCount}, add ${menuDiffPreview.createCount} new, preserve ${menuDiffPreview.unchangedCount} unchanged`
                    : `${parsedCsvRows.length} item${parsedCsvRows.length > 1 ? 's' : ''} ready to add into menu catalog`)
                : 'Upload an Excel or CSV file above to proceed'}
            </span>

            <button
              type="button"
              disabled={parsedCsvRows.length === 0 || isProcessingBulk}
              onClick={handleProcessBulkCsv}
              className={`px-5 py-2.5 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black rounded-xl cursor-pointer transition-all shadow-md flex items-center gap-2 ${
                bulkImportMode === 'replace'
                  ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                  : bulkImportMode === 'upsert'
                  ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                  : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
              }`}
            >
              {isProcessingBulk ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{bulkImportMode === 'replace' ? 'Replacing Menu...' : bulkImportMode === 'upsert' ? 'Applying Safe Sync...' : 'Importing Items...'}</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    {bulkImportMode === 'replace'
                      ? `Replace Menu (${parsedCsvRows.length} Items)`
                      : bulkImportMode === 'upsert'
                      ? `Apply Safe Sync (${menuDiffPreview.updateCount} Update, ${menuDiffPreview.createCount} New)`
                      : `Add ${parsedCsvRows.length} Menu Items`}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ===================== HIERARCHY LEVEL CREATE/EDIT MODAL ===================== */}
      {manageModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full p-5 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {manageModal.mode === 'create' 
                  ? `Add New ${manageModal.type === 'dept' ? 'Department' : manageModal.type === 'cat' ? 'Category' : manageModal.type === 'subCat' ? 'Sub-Category' : 'Prep Style'}` 
                  : `Edit ${manageModal.type === 'dept' ? 'Department' : manageModal.type === 'cat' ? 'Category' : manageModal.type === 'subCat' ? 'Sub-Category' : 'Prep Style'}`}
              </h3>
              <p className="text-3xs text-slate-500">
                {manageModal.type === 'dept' && 'Top level root tab (e.g. Food, Drink, Combos, Bakery)'}
                {manageModal.type === 'cat' && `Category under ${manageModal.parentDept || selectedDept}`}
                {manageModal.type === 'subCat' && `Sub-Category under ${manageModal.parentCategory || selectedCat || 'Category'}`}
                {manageModal.type === 'prepStyle' && `Preparation Style under ${manageModal.parentCategory || selectedCat || 'Category'}`}
              </p>
            </div>

            <form onSubmit={handleSaveModal} className="space-y-3">
              <div>
                <label className="block text-3xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Name
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={modalInputValue}
                  onChange={(e) => setModalInputValue(e.target.value)}
                  placeholder={`Enter ${manageModal.type === 'dept' ? 'department' : manageModal.type === 'cat' ? 'category' : manageModal.type === 'subCat' ? 'sub-category' : 'prep style'} name...`}
                  className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>



              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setManageModal({ open: false, type: 'dept', mode: 'create' })}
                  className="px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl cursor-pointer"
                >
                  {manageModal.mode === 'create' ? 'Create' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================== IN-APP CONFIRMATION MODAL ===================== */}
      {confirmDialog.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full p-5 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {confirmDialog.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {confirmDialog.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isConfirmBusy}
                onClick={() => setConfirmDialog(prev => ({ ...prev, open: false }))}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isConfirmBusy}
                onClick={async () => {
                  if (isConfirmBusyRef.current) return;
                  isConfirmBusyRef.current = true;
                  setIsConfirmBusy(true);
                  try {
                    await confirmDialog.onConfirm();
                    setConfirmDialog(prev => ({ ...prev, open: false }));
                  } finally {
                    isConfirmBusyRef.current = false;
                    setIsConfirmBusy(false);
                  }
                }}
                className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl cursor-pointer"
              >
                {isConfirmBusy ? 'Processing...' : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      <BulkDataSyncModal
        isOpen={showFullSyncModal}
        onClose={() => setShowFullSyncModal(false)}
        initialFocus="full"
      />

    </div>
  );
};
