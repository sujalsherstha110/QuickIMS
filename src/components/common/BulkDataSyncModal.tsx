import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  X, Download, Upload, FileSpreadsheet, CheckCircle2, AlertTriangle,
  Boxes, BookOpen, UtensilsCrossed, ShieldCheck, Loader2, RefreshCw, Sparkles
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Button } from './Button';
import { formatNPR } from '../../utils/nepalFormatters';
import {
  BulkSyncPlan,
  ParsedBulkWorkbook,
  RecipeSyncMode,
  StockQtyPolicy,
  UnpricedCardMode,
  buildBulkSyncPlan,
  downloadFullCatalogWorkbook,
  downloadRecipesFile,
  downloadRecipesSampleFile,
  downloadStockSampleFile,
  downloadStocksFile,
  parseUploadedWorkbookFile
} from '../../utils/bulkDataSync';

interface BulkDataSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialFocus?: 'recipes' | 'stocks' | 'full';
  mode?: 'sync' | 'import_only';
}

export const BulkDataSyncModal: React.FC<BulkDataSyncModalProps> = ({
  isOpen,
  onClose,
  initialFocus = 'recipes',
  mode = 'sync'
}) => {
  const {
    products,
    stockItems,
    masterRecipes,
    addProductsBatch,
    updateProductsBatch,
    addStockItemsBatch,
    updateStockItemsBatch,
    addMasterRecipesBatch,
    updateMasterRecipesBatch,
    menuHierarchy,
    updateMenuHierarchy
  } = useApp();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsedWorkbook, setParsedWorkbook] = useState<ParsedBulkWorkbook | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Safety Policies (Non-Destructive Defaults)
  const [stockQtyPolicy, setStockQtyPolicy] = useState<StockQtyPolicy>('keep');
  const [recipeSyncMode, setRecipeSyncMode] = useState<RecipeSyncMode>('replace_listed_dishes');
  const [autoCreateMissingIngredients, setAutoCreateMissingIngredients] = useState(true);
  const [includeMenuUpdates, setIncludeMenuUpdates] = useState(true);
  const [unpricedCardModes, setUnpricedCardModes] = useState<Record<string, UnpricedCardMode>>({});
  const [previewSection, setPreviewSection] = useState<'recipes' | 'stocks' | 'menu'>(
    initialFocus === 'stocks' ? 'stocks' : 'recipes'
  );

  const [selectedRecipeKeys, setSelectedRecipeKeys] = useState<Set<string>>(new Set());
  const [selectedSubRecipeKeys, setSelectedSubRecipeKeys] = useState<Set<string>>(new Set());
  const [selectedStockKeys, setSelectedStockKeys] = useState<Set<string>>(new Set());
  const [selectedMenuKeys, setSelectedMenuKeys] = useState<Set<string>>(new Set());

  const fallbackKind: 'menu' | 'stock' | 'recipe' =
    initialFocus === 'stocks' ? 'stock' : initialFocus === 'recipes' ? 'recipe' : 'menu';

  const plan: BulkSyncPlan | null = useMemo(() => {
    if (!parsedWorkbook) return null;
    return buildBulkSyncPlan({
      parsed: parsedWorkbook,
      existingProducts: products || [],
      existingStocks: stockItems || [],
      existingMasterRecipes: masterRecipes || [],
      unpricedCardModes,
      stockQtyPolicy,
      recipeSyncMode,
      autoCreateMissingIngredients,
      includeMenuUpdates
    });
  }, [
    parsedWorkbook,
    products,
    stockItems,
    masterRecipes,
    unpricedCardModes,
    stockQtyPolicy,
    recipeSyncMode,
    autoCreateMissingIngredients,
    includeMenuUpdates
  ]);

  // Reset selections to all actionable rows whenever a new plan is generated
  useEffect(() => {
    if (!plan) {
      setSelectedRecipeKeys(new Set());
      setSelectedSubRecipeKeys(new Set());
      setSelectedStockKeys(new Set());
      setSelectedMenuKeys(new Set());
      return;
    }

    const rKeys = new Set<string>();
    plan.recipeActions.forEach(r => {
      if (r.action === 'update' && r.nextIngredients.length > 0) {
        rKeys.add(r.dishId);
      }
    });

    const subKeys = new Set<string>();
    plan.subRecipeActions.forEach(sr => {
      if (sr.action === 'create' || sr.action === 'update') {
        subKeys.add(sr.recipeId);
      }
    });

    const sKeys = new Set<string>();
    plan.stockActions.forEach((s, idx) => {
      if (s.action === 'create' || s.action === 'update') {
        sKeys.add(`stock-${idx}`);
      }
    });
    plan.autoCreatedStocks.forEach((_, idx) => {
      sKeys.add(`auto-${idx}`);
    });

    const mKeys = new Set<string>();
    plan.menuActions.forEach((m, idx) => {
      if (m.action === 'create' || m.action === 'update') {
        mKeys.add(`menu-${idx}`);
      }
    });

    setSelectedRecipeKeys(rKeys);
    setSelectedSubRecipeKeys(subKeys);
    setSelectedStockKeys(sKeys);
    setSelectedMenuKeys(mKeys);
  }, [plan]);

  // Helper selections & cross-link consistency (new dishes checked in Recipes stay synced with new Menu items)
  const menuKeyByNewDishId = useMemo(() => {
    const map = new Map<string, string>();
    plan?.menuActions.forEach((m, idx) => {
      const pid = (m.payload as any)?.id;
      if (m.action === 'create' && pid) {
        map.set(pid, `menu-${idx}`);
      }
    });
    return map;
  }, [plan]);

  const toggleRecipeSelection = (dishId: string, isNewDish?: boolean) => {
    setSelectedRecipeKeys(prev => {
      const next = new Set(prev);
      const willSelect = !next.has(dishId);
      if (willSelect) next.add(dishId);
      else next.delete(dishId);

      if (willSelect && isNewDish) {
        const linkedMenuKey = menuKeyByNewDishId.get(dishId);
        if (linkedMenuKey) {
          setSelectedMenuKeys(mPrev => new Set(mPrev).add(linkedMenuKey));
        }
      }
      return next;
    });
  };

  const toggleMenuSelection = (menuKey: string, action: 'create' | 'update' | 'unchanged', newPayloadId?: string) => {
    setSelectedMenuKeys(prev => {
      const next = new Set(prev);
      const willSelect = !next.has(menuKey);
      if (willSelect) next.add(menuKey);
      else next.delete(menuKey);

      if (!willSelect && action === 'create' && newPayloadId) {
        setSelectedRecipeKeys(rPrev => {
          if (!rPrev.has(newPayloadId)) return rPrev;
          const rNext = new Set(rPrev);
          rNext.delete(newPayloadId);
          return rNext;
        });
      }
      return next;
    });
  };

  const toggleSubRecipeSelection = (recipeId: string) => {
    setSelectedSubRecipeKeys(prev => {
      const next = new Set(prev);
      if (next.has(recipeId)) next.delete(recipeId);
      else next.add(recipeId);
      return next;
    });
  };

  const toggleStockSelection = (key: string) => {
    setSelectedStockKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectionStats = useMemo(() => {
    if (!plan) {
      return {
        selectedMenuCreate: 0,
        selectedMenuUpdate: 0,
        actionableMenuCount: 0,
        selectedStockCreate: 0,
        selectedStockUpdate: 0,
        selectedAutoCreate: 0,
        actionableStockCount: 0,
        selectedRecipeUpdate: 0,
        actionableRecipeCount: 0,
        selectedSubRecipeCreate: 0,
        selectedSubRecipeUpdate: 0,
        actionableSubRecipeCount: 0,
        totalSelected: 0
      };
    }

    let selectedMenuCreate = 0;
    let selectedMenuUpdate = 0;
    let actionableMenuCount = 0;
    plan.menuActions.forEach((m, idx) => {
      if (m.action === 'create' || m.action === 'update') {
        actionableMenuCount++;
        if (selectedMenuKeys.has(`menu-${idx}`)) {
          if (m.action === 'create') selectedMenuCreate++;
          else selectedMenuUpdate++;
        }
      }
    });

    let selectedStockCreate = 0;
    let selectedStockUpdate = 0;
    let actionableStockCount = 0;
    plan.stockActions.forEach((s, idx) => {
      if (s.action === 'create' || s.action === 'update') {
        actionableStockCount++;
        if (selectedStockKeys.has(`stock-${idx}`)) {
          if (s.action === 'create') selectedStockCreate++;
          else selectedStockUpdate++;
        }
      }
    });

    let selectedAutoCreate = 0;
    plan.autoCreatedStocks.forEach((_, idx) => {
      actionableStockCount++;
      if (selectedStockKeys.has(`auto-${idx}`)) selectedAutoCreate++;
    });

    let selectedRecipeUpdate = 0;
    let actionableRecipeCount = 0;
    plan.recipeActions.forEach(r => {
      if (r.action === 'update' && r.nextIngredients.length > 0) {
        actionableRecipeCount++;
        if (selectedRecipeKeys.has(r.dishId)) selectedRecipeUpdate++;
      }
    });

    let selectedSubRecipeCreate = 0;
    let selectedSubRecipeUpdate = 0;
    let actionableSubRecipeCount = 0;
    plan.subRecipeActions.forEach(sr => {
      if (sr.action === 'create' || sr.action === 'update') {
        actionableSubRecipeCount++;
        if (selectedSubRecipeKeys.has(sr.recipeId)) {
          if (sr.action === 'create') selectedSubRecipeCreate++;
          else selectedSubRecipeUpdate++;
        }
      }
    });

    const totalSelected =
      selectedMenuCreate +
      selectedMenuUpdate +
      selectedStockCreate +
      selectedStockUpdate +
      selectedAutoCreate +
      selectedRecipeUpdate +
      selectedSubRecipeCreate +
      selectedSubRecipeUpdate;

    return {
      selectedMenuCreate,
      selectedMenuUpdate,
      actionableMenuCount,
      selectedStockCreate,
      selectedStockUpdate,
      selectedAutoCreate,
      actionableStockCount,
      selectedRecipeUpdate,
      actionableRecipeCount,
      selectedSubRecipeCreate,
      selectedSubRecipeUpdate,
      actionableSubRecipeCount,
      totalSelected
    };
  }, [plan, selectedMenuKeys, selectedStockKeys, selectedRecipeKeys, selectedSubRecipeKeys]);

  if (!isOpen) return null;

  const handleFileSelected = async (file: File) => {
    setFeedback(null);
    setUnpricedCardModes({});
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls') && !lower.endsWith('.csv') && !lower.endsWith('.txt')) {
      setFeedback({ type: 'error', message: 'Please upload an Excel (.xlsx / .xls) or CSV (.csv) file.' });
      return;
    }

    try {
      const parsed = await parseUploadedWorkbookFile(file, fallbackKind);
      setParsedWorkbook(parsed);

      if (parsed.recipeRows.length > 0) setPreviewSection('recipes');
      else if (parsed.stockRows.length > 0) setPreviewSection('stocks');
      else if (parsed.menuRows.length > 0) setPreviewSection('menu');

      const totalParsed = parsed.menuRows.length + parsed.stockRows.length + parsed.recipeRows.length;
      if (totalParsed === 0) {
        setFeedback({
          type: 'error',
          message: 'No valid Menu, Stock, or Recipe rows were detected in that file. Try downloading the sample or live workbook first.'
        });
      } else {
        setFeedback({
          type: 'info',
          message: `Loaded "${file.name}" (${parsed.detectedSheets.join(', ')}). Review the dry-run preview below before saving.`
        });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to read spreadsheet file.' });
    }
  };

  const handleApplySync = async () => {
    if (!plan || isApplying) return;
    setIsApplying(true);
    setFeedback(null);

    try {
      // 1. Apply Selected Menu Upserts (new + non-destructive merge updates)
      const selectedMenuActs = plan.menuActions.filter(
        (a, idx) => (a.action === 'create' || a.action === 'update') && selectedMenuKeys.has(`menu-${idx}`)
      );
      const menuCreates = selectedMenuActs
        .filter(a => a.action === 'create' && a.payload)
        .map(a => a.payload!);
      const menuUpdates = selectedMenuActs
        .filter(a => a.action === 'update' && a.existingProduct && a.updatePatch)
        .map(a => ({ id: a.existingProduct!.id, updates: a.updatePatch! }));

      const selectedNewMenuIds = new Set(
        menuCreates.map(p => (p as any).id).filter(Boolean) as string[]
      );

      if (menuCreates.length > 0) {
        await addProductsBatch(menuCreates);
      }
      if (menuUpdates.length > 0) {
        await updateProductsBatch(menuUpdates);
      }

      // Sync hierarchy ONLY for selected menu departments/categories
      if (selectedMenuActs.length > 0 && menuHierarchy && updateMenuHierarchy) {
        const nextDepts = [...(menuHierarchy.departments || ['Food', 'Drink'])];
        const nextCats: Record<string, string[]> = { ...(menuHierarchy.categories || {}) };
        const nextSubs: Record<string, string[]> = { ...(menuHierarchy.subCategories || {}) };
        const nextPreps: Record<string, string[]> = { ...(menuHierarchy.prepStyles || {}) };
        const nextColors: Record<string, string> = { ...(menuHierarchy.categoryColors || {}) };
        let hierarchyChanged = false;

        selectedMenuActs.forEach(act => {
          const r = act.row;
          if (!nextDepts.includes(r.department)) {
            nextDepts.push(r.department);
            hierarchyChanged = true;
          }
          const catList = nextCats[r.department] ? [...nextCats[r.department]] : [];
          if (!catList.includes(r.category)) {
            catList.push(r.category);
            nextCats[r.department] = catList;
            hierarchyChanged = true;
          }
          if (r.subCategory && r.subCategory !== 'Standard') {
            const subList = nextSubs[r.category] ? [...nextSubs[r.category]] : [];
            if (!subList.includes(r.subCategory)) {
              subList.push(r.subCategory);
              nextSubs[r.category] = subList;
              hierarchyChanged = true;
            }
          }
          if (r.prepStyle && r.prepStyle !== 'Normal') {
            const prepList = nextPreps[r.category] ? [...nextPreps[r.category]] : [];
            if (!prepList.includes(r.prepStyle)) {
              prepList.push(r.prepStyle);
              nextPreps[r.category] = prepList;
              hierarchyChanged = true;
            }
          }
          if (!nextColors[r.category] && r.tileColor) {
            nextColors[r.category] = r.tileColor;
            hierarchyChanged = true;
          }
        });

        if (hierarchyChanged) {
          await updateMenuHierarchy({
            departments: nextDepts,
            categories: nextCats,
            subCategories: nextSubs,
            prepStyles: nextPreps,
            categoryColors: nextColors
          });
        }
      }

      // 2. Apply Selected Stock / Ingredient Upserts + Selected Auto-Created Ingredients
      const stockCreates = [
        ...plan.stockActions
          .filter((a, idx) => a.action === 'create' && a.payload && selectedStockKeys.has(`stock-${idx}`))
          .map(a => a.payload!),
        ...plan.autoCreatedStocks.filter((_, idx) => selectedStockKeys.has(`auto-${idx}`))
      ];
      const stockUpdates = plan.stockActions
        .filter((a, idx) => a.action === 'update' && a.existingStock && a.updatePatch && selectedStockKeys.has(`stock-${idx}`))
        .map(a => ({
          id: a.existingStock!.id,
          updates: a.updatePatch!,
          stockAdjustmentNote: `Bulk import (${stockQtyPolicy === 'add' ? 'added qty' : 'balance sync'})`
        }));

      if (stockCreates.length > 0) {
        await addStockItemsBatch(stockCreates);
      }
      if (stockUpdates.length > 0) {
        await updateStockItemsBatch(stockUpdates);
      }

      // 3. Apply Selected Prep / Sub-Recipes (stored in master_recipes, hidden from POS menu)
      const subCreates = plan.subRecipeActions
        .filter(s => s.action === 'create' && s.payload && selectedSubRecipeKeys.has(s.recipeId))
        .map(s => s.payload!);
      const subUpdates = plan.subRecipeActions
        .filter(s => s.action === 'update' && s.updatePatch && selectedSubRecipeKeys.has(s.recipeId))
        .map(s => ({ id: s.recipeId, updates: s.updatePatch! }));

      if (subCreates.length > 0) {
        await addMasterRecipesBatch(subCreates);
      }
      if (subUpdates.length > 0) {
        await updateMasterRecipesBatch(subUpdates);
      }

      // 4. Apply Selected Recipe BOM Updates on Listed Dishes ONLY
      const recipeUpdates = plan.recipeActions
        .filter(
          r =>
            r.action === 'update' &&
            r.nextIngredients.length > 0 &&
            selectedRecipeKeys.has(r.dishId) &&
            (!r.isNewDishFromFile || selectedNewMenuIds.has(r.dishId))
        )
        .map(r => ({
          id: r.dishId,
          updates: {
            recipeIngredients: r.nextIngredients,
            ...(r.nextTotalCost > 0 ? { costPrice: r.nextTotalCost } : {})
          }
        }));

      if (recipeUpdates.length > 0) {
        await updateProductsBatch(recipeUpdates);
      }

      const parts: string[] = [];
      if (menuCreates.length + menuUpdates.length > 0) {
        parts.push(`Menu (${menuCreates.length} added, ${menuUpdates.length} updated)`);
      }
      if (stockCreates.length + stockUpdates.length > 0) {
        parts.push(`Stocks (${stockCreates.length} added, ${stockUpdates.length} updated)`);
      }
      if (subCreates.length + subUpdates.length > 0) {
        parts.push(`Prep / Sub-Recipes (${subCreates.length} added, ${subUpdates.length} updated)`);
      }
      if (recipeUpdates.length > 0) {
        parts.push(`Dish Recipes (${recipeUpdates.length} updated)`);
      }

      setFeedback({
        type: 'success',
        message: parts.length > 0
          ? `Safe sync completed: ${parts.join(' • ')}. All unselected & existing untouched items were preserved.`
          : 'No selected changes were applied.'
      });
      setParsedWorkbook(null);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'An error occurred while saving bulk changes.'
      });
    } finally {
      setIsApplying(false);
    }
  };

  const hasApplicableChanges = selectionStats.totalSelected > 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <span>{mode === 'import_only' ? 'Bulk Recipe & Catalog Import' : 'Safe Bulk Import & Export Manager'}</span>
                <span className="text-3xs px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-800">
                  Zero-Hamper Upsert
                </span>
              </h2>
              <p className="text-3xs text-slate-500 dark:text-slate-400 mt-0.5">
                {mode === 'import_only'
                  ? 'Upload Excel or CSV files to add or update Recipes, Ingredients, and Menu Items safely without deleting existing data.'
                  : 'Export, update, or add Recipes, Pantry Stocks, and Menu Items in bulk without deleting or breaking existing items.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* Safety Guarantee Strip */}
          <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/80 flex items-start gap-2.5 text-xs">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-emerald-900 dark:text-emerald-200 space-y-0.5">
              <span className="font-bold">Existing Data Protection Active:</span>{' '}
              <span className="text-emerald-800/90 dark:text-emerald-300/90">
                Matching items update in-place keeping their IDs, existing recipes, add-ons, modifiers, and sales history intact. Items not listed in your file are never deleted.
              </span>
            </div>
          </div>

          {/* Step 1: Export Current Live Data or Sample Templates */}
          {mode === 'import_only' ? (
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300 font-medium">
                Need a starter template before uploading?
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => downloadRecipesSampleFile(products, stockItems, 'xlsx')}
                  className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-2xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                >
                  Recipe Sample .xlsx
                </button>
                <button
                  type="button"
                  onClick={() => downloadRecipesSampleFile(products, stockItems, 'csv')}
                  className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-2xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                >
                  Recipe Sample .csv
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {/* Full 3-Tab Workbook */}
              <div className="p-3.5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/80 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs font-black text-indigo-900 dark:text-indigo-200">
                    <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>Full Live Workbook (3 Tabs)</span>
                  </div>
                  <p className="text-3xs text-indigo-700/80 dark:text-indigo-300/80 mt-1">
                    Exports your current <strong>Menu_Items</strong>, <strong>Stock_Ingredients</strong>, and <strong>Recipes_BOM</strong> together with IDs so you can edit cleanly in Excel and re-upload.
                  </p>
                </div>
                <Button
                  variant="primary-arrow"
                  size="sm"
                  onClick={() => downloadFullCatalogWorkbook(products, stockItems, menuHierarchy?.categoryColors)}
                  icon={<Download className="w-3.5 h-3.5" />}
                >
                  Export All 3 Tabs (.xlsx)
                </Button>
              </div>

              {/* Recipes BOM */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/80 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs font-black text-slate-900 dark:text-slate-100">
                    <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>Recipes &amp; BOM Mapping</span>
                  </div>
                  <p className="text-3xs text-slate-500 dark:text-slate-400 mt-1">
                    Download existing dish ingredient recipes (plus Dish &amp; Stock reference tabs) or grab a starter sample.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => downloadRecipesFile(products, stockItems, 'xlsx')}
                    className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer flex items-center gap-1"
                  >
                    <Download className="w-3 h-3 text-blue-600" />
                    <span>Export .xlsx</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadRecipesSampleFile(products, stockItems, 'xlsx')}
                    className="px-2.5 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-2xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                  >
                    Sample .xlsx
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadRecipesSampleFile(products, stockItems, 'csv')}
                    className="px-2.5 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-2xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                  >
                    Sample .csv
                  </button>
                </div>
              </div>

              {/* Pantry Stocks */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/80 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs font-black text-slate-900 dark:text-slate-100">
                    <Boxes className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Pantry Stocks &amp; Ingredients</span>
                  </div>
                  <p className="text-3xs text-slate-500 dark:text-slate-400 mt-1">
                    Export your {stockItems.length} raw stock items to adjust unit costs/thresholds or bulk-add new pantry ingredients.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      const ok = downloadStocksFile(stockItems, 'xlsx');
                      if (!ok) setFeedback({ type: 'info', message: 'No existing stock items yet—use Sample .xlsx below.' });
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer flex items-center gap-1"
                  >
                    <Download className="w-3 h-3 text-emerald-600" />
                    <span>Export .xlsx</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadStockSampleFile('xlsx')}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-2xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 cursor-pointer"
                  >
                    Sample .xlsx
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadStockSampleFile('csv')}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-2xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 cursor-pointer"
                  >
                    Sample .csv
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Feedback */}
          {feedback && (
            <div className={`p-3 rounded-2xl flex items-center justify-between gap-2 text-xs font-bold border ${
              feedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : feedback.type === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                : 'bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-800 text-blue-800 dark:text-blue-200'
            }`}>
              <div className="flex items-center gap-2">
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>{feedback.message}</span>
              </div>
              <button type="button" onClick={() => setFeedback(null)} className="p-1 opacity-70 hover:opacity-100 cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Step 2: Upload Dropzone */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.txt"
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelected(file);
                e.target.value = '';
              }}
              className="hidden"
            />
            <div
              onDragOver={e => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={e => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleFileSelected(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`p-6 border-2 border-dashed rounded-2xl text-center flex flex-col items-center justify-center gap-2 cursor-pointer transition-all ${
                isDragging
                  ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                  : 'border-slate-300 dark:border-slate-700 hover:border-indigo-400 bg-slate-50/60 dark:bg-slate-800/30'
              }`}
            >
              <Upload className="w-6 h-6 text-indigo-600" />
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {parsedWorkbook ? `Uploaded: ${parsedWorkbook.fileName} (Click to replace file)` : 'Click or drag & drop your Excel (.xlsx / .xls) or CSV file'}
              </div>
              <p className="text-3xs text-slate-500 max-w-xl">
                Automatically detects multi-tab workbooks (Menu_Items, Stock_Ingredients, Recipes_BOM), stacked dish-card Excel sheets (INGREDIENTS / UOM / QTY USED / COST), or single CSV files and previews every change before touching live data.
              </p>
            </div>
          </div>

          {/* Step 3: Safety Controls & Dry-Run Diff Preview */}
          {parsedWorkbook && plan && (
            <div className="space-y-4">
              {/* Policy Controls */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/80 text-xs">
                <div className="space-y-1.5">
                  <label className="text-2xs font-black text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    Existing Stock Quantity Safety Policy
                  </label>
                  <select
                    value={stockQtyPolicy}
                    onChange={e => setStockQtyPolicy(e.target.value as StockQtyPolicy)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100"
                  >
                    <option value="keep">Keep Existing Live Stock Balances Untouched (Recommended)</option>
                    <option value="add">Add File Quantity onto Existing Live Stock</option>
                    <option value="overwrite">Overwrite Live Stock Balance with File Value</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-2xs font-black text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    Recipe BOM Update Mode (Untouched Dishes Stay Safe)
                  </label>
                  <select
                    value={recipeSyncMode}
                    onChange={e => setRecipeSyncMode(e.target.value as RecipeSyncMode)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100"
                  >
                    <option value="replace_listed_dishes">Update Recipes for Listed Dishes Only (Recommended)</option>
                    <option value="append_ingredients">Merge / Add Ingredients Into Listed Dishes</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 text-2xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateMissingIngredients}
                    onChange={e => setAutoCreateMissingIngredients(e.target.checked)}
                    className="rounded accent-indigo-600"
                  />
                  <span>Auto-create missing pantry ingredients referenced in Recipes_BOM</span>
                </label>

                {parsedWorkbook.menuRows.length > 0 && (
                  <label className="flex items-center gap-2 text-2xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeMenuUpdates}
                      onChange={e => setIncludeMenuUpdates(e.target.checked)}
                      className="rounded accent-indigo-600"
                    />
                    <span>Apply safe updates &amp; additions from Menu_Items ({parsedWorkbook.menuRows.length} rows)</span>
                  </label>
                )}
              </div>

              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-3xs font-bold text-slate-400 uppercase">Dish &amp; Prep Recipes</div>
                  <div className="text-sm font-black text-blue-600 mt-0.5">
                    {selectionStats.selectedRecipeUpdate + selectionStats.selectedSubRecipeCreate + selectionStats.selectedSubRecipeUpdate} / {selectionStats.actionableRecipeCount + selectionStats.actionableSubRecipeCount} selected
                  </div>
                  <div className="text-3xs text-slate-500">
                    {plan.subRecipeActions.length > 0
                      ? `${selectionStats.selectedSubRecipeCreate + selectionStats.selectedSubRecipeUpdate} prep • ${plan.summary.recipeDishesUnchanged + plan.summary.subRecipeUnchanged} unchanged`
                      : `${plan.summary.recipeDishesUnchanged} unchanged`}
                  </div>
                </div>

                <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-3xs font-bold text-slate-400 uppercase">Stock Ingredients</div>
                  <div className="text-sm font-black text-emerald-600 mt-0.5">
                    +{selectionStats.selectedStockCreate + selectionStats.selectedAutoCreate} new / ~{selectionStats.selectedStockUpdate} upd
                  </div>
                  <div className="text-3xs text-slate-500">{plan.summary.stockUnchanged} unchanged</div>
                </div>

                <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-3xs font-bold text-slate-400 uppercase">Menu Items</div>
                  <div className="text-sm font-black text-indigo-600 mt-0.5">
                    +{selectionStats.selectedMenuCreate} new / ~{selectionStats.selectedMenuUpdate} upd
                  </div>
                  <div className="text-3xs text-slate-500">{plan.summary.menuUnchanged} unchanged</div>
                </div>

                <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                  <div className="text-3xs font-bold text-slate-400 uppercase">Warnings</div>
                  <div className={`text-sm font-black mt-0.5 ${plan.summary.warningsCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {plan.summary.warningsCount} notice{plan.summary.warningsCount === 1 ? '' : 's'}
                  </div>
                  <div className="text-3xs text-slate-500">Missing UOM &amp; yield flagged safely</div>
                </div>
              </div>

              {/* Preview Tabs + Bulk Selection Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setPreviewSection('recipes')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
                      previewSection === 'recipes'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>
                      Recipes ({selectionStats.selectedRecipeUpdate + selectionStats.selectedSubRecipeCreate + selectionStats.selectedSubRecipeUpdate}/{plan.recipeActions.length + plan.subRecipeActions.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewSection('stocks')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
                      previewSection === 'stocks'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Boxes className="w-3.5 h-3.5" />
                    <span>
                      Stocks ({selectionStats.selectedStockCreate + selectionStats.selectedStockUpdate + selectionStats.selectedAutoCreate}/{plan.stockActions.length + plan.autoCreatedStocks.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewSection('menu')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
                      previewSection === 'menu'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <UtensilsCrossed className="w-3.5 h-3.5" />
                    <span>Menu Items ({selectionStats.selectedMenuCreate + selectionStats.selectedMenuUpdate}/{plan.menuActions.length})</span>
                  </button>
                </div>

                {/* Per-Tab Quick Bulk Select Actions */}
                <div className="flex items-center gap-1.5 flex-wrap text-3xs">
                  {previewSection === 'recipes' && (selectionStats.actionableRecipeCount + selectionStats.actionableSubRecipeCount) > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const allDishes = new Set<string>();
                          const addMenuKeys: string[] = [];
                          plan.recipeActions.forEach(r => {
                            if (r.action === 'update' && r.nextIngredients.length > 0) {
                              allDishes.add(r.dishId);
                              if (r.isNewDishFromFile) {
                                const mk = menuKeyByNewDishId.get(r.dishId);
                                if (mk) addMenuKeys.push(mk);
                              }
                            }
                          });
                          const allSubs = new Set<string>();
                          plan.subRecipeActions.forEach(sr => {
                            if (sr.action === 'create' || sr.action === 'update') {
                              allSubs.add(sr.recipeId);
                            }
                          });
                          setSelectedRecipeKeys(allDishes);
                          setSelectedSubRecipeKeys(allSubs);
                          if (addMenuKeys.length > 0) {
                            setSelectedMenuKeys(prev => {
                              const next = new Set(prev);
                              addMenuKeys.forEach(k => next.add(k));
                              return next;
                            });
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold hover:bg-indigo-100 cursor-pointer"
                      >
                        Select All ({selectionStats.actionableRecipeCount + selectionStats.actionableSubRecipeCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedRecipeKeys(new Set());
                          setSelectedSubRecipeKeys(new Set());
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-200 cursor-pointer"
                      >
                        Deselect All
                      </button>
                    </>
                  )}

                  {previewSection === 'stocks' && selectionStats.actionableStockCount > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const all = new Set<string>();
                          plan.stockActions.forEach((s, idx) => {
                            if (s.action === 'create' || s.action === 'update') all.add(`stock-${idx}`);
                          });
                          plan.autoCreatedStocks.forEach((_, idx) => all.add(`auto-${idx}`));
                          setSelectedStockKeys(all);
                        }}
                        className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold hover:bg-indigo-100 cursor-pointer"
                      >
                        Select All ({selectionStats.actionableStockCount})
                      </button>
                      {plan.summary.stockCreate + plan.summary.autoCreateIngredients > 0 && plan.summary.stockUpdate > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const onlyNew = new Set<string>();
                              plan.stockActions.forEach((s, idx) => {
                                if (s.action === 'create') onlyNew.add(`stock-${idx}`);
                              });
                              plan.autoCreatedStocks.forEach((_, idx) => onlyNew.add(`auto-${idx}`));
                              setSelectedStockKeys(onlyNew);
                            }}
                            className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold hover:bg-emerald-100 cursor-pointer"
                          >
                            Only New ({plan.summary.stockCreate + plan.summary.autoCreateIngredients})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const onlyUpd = new Set<string>();
                              plan.stockActions.forEach((s, idx) => {
                                if (s.action === 'update') onlyUpd.add(`stock-${idx}`);
                              });
                              setSelectedStockKeys(onlyUpd);
                            }}
                            className="px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-bold hover:bg-blue-100 cursor-pointer"
                          >
                            Only Updates ({plan.summary.stockUpdate})
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedStockKeys(new Set())}
                        className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-200 cursor-pointer"
                      >
                        Deselect All
                      </button>
                    </>
                  )}

                  {previewSection === 'menu' && selectionStats.actionableMenuCount > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const all = new Set<string>();
                          plan.menuActions.forEach((m, idx) => {
                            if (m.action === 'create' || m.action === 'update') all.add(`menu-${idx}`);
                          });
                          setSelectedMenuKeys(all);
                        }}
                        className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold hover:bg-indigo-100 cursor-pointer"
                      >
                        Select All ({selectionStats.actionableMenuCount})
                      </button>
                      {plan.summary.menuCreate > 0 && plan.summary.menuUpdate > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const onlyNew = new Set<string>();
                              const droppedNewDishIds = new Set<string>();
                              plan.menuActions.forEach((m, idx) => {
                                if (m.action === 'create') onlyNew.add(`menu-${idx}`);
                                if (m.action !== 'create' && (m.payload as any)?.id) {
                                  droppedNewDishIds.add((m.payload as any).id);
                                }
                              });
                              setSelectedMenuKeys(onlyNew);
                              if (droppedNewDishIds.size > 0) {
                                setSelectedRecipeKeys(prev => {
                                  const next = new Set(prev);
                                  droppedNewDishIds.forEach(id => next.delete(id));
                                  return next;
                                });
                              }
                            }}
                            className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold hover:bg-emerald-100 cursor-pointer"
                          >
                            Only New ({plan.summary.menuCreate})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const onlyUpd = new Set<string>();
                              const droppedNewDishIds = new Set<string>();
                              plan.menuActions.forEach((m, idx) => {
                                if (m.action === 'update') onlyUpd.add(`menu-${idx}`);
                                if (m.action === 'create' && (m.payload as any)?.id) {
                                  droppedNewDishIds.add((m.payload as any).id);
                                }
                              });
                              setSelectedMenuKeys(onlyUpd);
                              if (droppedNewDishIds.size > 0) {
                                setSelectedRecipeKeys(prev => {
                                  const next = new Set(prev);
                                  droppedNewDishIds.forEach(id => next.delete(id));
                                  return next;
                                });
                              }
                            }}
                            className="px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-bold hover:bg-blue-100 cursor-pointer"
                          >
                            Only Updates ({plan.summary.menuUpdate})
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const droppedNewDishIds = new Set<string>();
                          plan.menuActions.forEach(m => {
                            if (m.action === 'create' && (m.payload as any)?.id) {
                              droppedNewDishIds.add((m.payload as any).id);
                            }
                          });
                          setSelectedMenuKeys(new Set());
                          if (droppedNewDishIds.size > 0) {
                            setSelectedRecipeKeys(prev => {
                              const next = new Set(prev);
                              droppedNewDishIds.forEach(id => next.delete(id));
                              return next;
                            });
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-200 cursor-pointer"
                      >
                        Deselect All
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Preview Table */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden max-h-64 overflow-y-auto">
                {previewSection === 'recipes' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-3xs uppercase font-bold text-slate-500 sticky top-0 z-10">
                      <tr>
                        <th className="p-2.5 w-9 text-center">
                          <input
                            type="checkbox"
                            disabled={(selectionStats.actionableRecipeCount + selectionStats.actionableSubRecipeCount) === 0}
                            checked={
                              (selectionStats.actionableRecipeCount + selectionStats.actionableSubRecipeCount) > 0 &&
                              (selectionStats.selectedRecipeUpdate + selectionStats.selectedSubRecipeCreate + selectionStats.selectedSubRecipeUpdate) ===
                                (selectionStats.actionableRecipeCount + selectionStats.actionableSubRecipeCount)
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                const all = new Set<string>();
                                const addMenuKeys: string[] = [];
                                plan.recipeActions.forEach(r => {
                                  if (r.action === 'update' && r.nextIngredients.length > 0) {
                                    all.add(r.dishId);
                                    if (r.isNewDishFromFile) {
                                      const mk = menuKeyByNewDishId.get(r.dishId);
                                      if (mk) addMenuKeys.push(mk);
                                    }
                                  }
                                });
                                const allSubs = new Set<string>();
                                plan.subRecipeActions.forEach(sr => {
                                  if (sr.action === 'create' || sr.action === 'update') allSubs.add(sr.recipeId);
                                });
                                setSelectedRecipeKeys(all);
                                setSelectedSubRecipeKeys(allSubs);
                                if (addMenuKeys.length > 0) {
                                  setSelectedMenuKeys(prev => {
                                    const next = new Set(prev);
                                    addMenuKeys.forEach(k => next.add(k));
                                    return next;
                                  });
                                }
                              } else {
                                setSelectedRecipeKeys(new Set());
                                setSelectedSubRecipeKeys(new Set());
                              }
                            }}
                            title="Select / deselect all recipe & sub-recipe updates"
                            className="rounded accent-indigo-600 cursor-pointer"
                          />
                        </th>
                        <th className="p-2.5">Status</th>
                        <th className="p-2.5">Dish / Prep Recipe</th>
                        <th className="p-2.5">Ingredients</th>
                        <th className="p-2.5 text-right">Est. Food Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {plan.recipeActions.length === 0 && plan.subRecipeActions.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-6 text-center text-slate-400">No recipe rows in uploaded file.</td>
                        </tr>
                      ) : (
                        <>
                          {plan.subRecipeActions.map((sr) => {
                            const isActionable = sr.action === 'create' || sr.action === 'update';
                            const isChecked = isActionable && selectedSubRecipeKeys.has(sr.recipeId);
                            return (
                              <tr key={`sub-${sr.recipeId}`} className={isActionable && !isChecked ? 'opacity-50 bg-slate-50/40 dark:bg-slate-900/30' : 'bg-purple-50/20 dark:bg-purple-950/10'}>
                                <td className="p-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    disabled={!isActionable}
                                    checked={isChecked}
                                    onChange={() => toggleSubRecipeSelection(sr.recipeId)}
                                    title={isActionable ? 'Include this Prep / Sub-Recipe' : 'No changes to apply'}
                                    className={`rounded accent-purple-600 ${isActionable ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed'}`}
                                  />
                                </td>
                                <td className="p-2.5">
                                  <span className={`px-2 py-0.5 rounded-md text-3xs font-black uppercase ${
                                    isActionable && !isChecked
                                      ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                      : sr.action === 'create'
                                      ? 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300'
                                      : sr.action === 'update'
                                      ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                  }`}>
                                    {isActionable && !isChecked ? 'SKIPPED' : sr.action}
                                  </span>
                                </td>
                                <td className="p-2.5 font-bold text-slate-900 dark:text-slate-100">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span>{sr.name}</span>
                                    <span className="px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-3xs font-bold">
                                      Prep / Sub-Recipe
                                    </span>
                                  </div>
                                  <div className="mt-1 flex items-center gap-2 flex-wrap">
                                    <select
                                      value="sub_recipe"
                                      onChange={(e) => {
                                        const nextMode = e.target.value as UnpricedCardMode;
                                        setUnpricedCardModes(prev => ({ ...prev, [sr.unpricedKey]: nextMode }));
                                      }}
                                      className="text-3xs font-semibold px-1.5 py-0.5 rounded border border-purple-200 dark:border-purple-800 bg-white dark:bg-slate-900 text-purple-700 dark:text-purple-300 cursor-pointer"
                                    >
                                      <option value="sub_recipe">Import as Prep / Sub-Recipe (Not on POS)</option>
                                      <option value="menu_draft">Import as Draft Menu Dish (Rs. 0)</option>
                                    </select>
                                  </div>
                                  {sr.warnings.length > 0 && (
                                    <div className="text-3xs text-amber-600 font-normal mt-1 space-y-0.5">
                                      {sr.warnings.map((w, wi) => (
                                        <div key={wi} className="flex items-start gap-1">
                                          <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                                          <span>{w}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                <td className="p-2.5 text-2xs text-slate-600 dark:text-slate-300">
                                  <div className="flex flex-wrap gap-1">
                                    {sr.nextIngredients.map((ing, idx) => (
                                      <span
                                        key={idx}
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-3xs ${
                                          ing.uomMissing || !ing.unit
                                            ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                                            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                        }`}
                                      >
                                        {ing.prepStage && (
                                          <span className="font-bold text-3xs uppercase text-indigo-600 dark:text-indigo-400">
                                            [{ing.prepStage}]
                                          </span>
                                        )}
                                        <span>{ing.ingredientName}</span>
                                        <span className="font-mono">
                                          ({ing.quantityRequired}{ing.uomMissing || !ing.unit ? ' ⚠ Missing UOM' : ` ${ing.unit}`})
                                        </span>
                                      </span>
                                    ))}
                                  </div>
                                  {sr.autoCreatedIngredientNames.length > 0 && (
                                    <div className="text-3xs text-emerald-600 font-semibold mt-1">
                                      + Auto-create stock: {sr.autoCreatedIngredientNames.join(', ')}
                                    </div>
                                  )}
                                </td>
                                <td className="p-2.5 text-right font-mono font-bold">
                                  <div>{sr.nextTotalCost > 0 ? formatNPR(sr.nextTotalCost) : '—'}</div>
                                  <div className={`text-3xs font-normal mt-0.5 ${sr.yieldMissing ? 'text-amber-600' : 'text-slate-500'}`}>
                                    Yield: {sr.yieldQuantity} {sr.yieldUnit}{sr.yieldMissing ? ' (Missing)' : ''}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}

                          {plan.recipeActions.map((r, i) => {
                            const isActionable = r.action === 'update' && r.nextIngredients.length > 0;
                            const isChecked = isActionable && selectedRecipeKeys.has(r.dishId);
                            return (
                              <tr key={`dish-${r.dishId}-${i}`} className={isActionable && !isChecked ? 'opacity-50 bg-slate-50/40 dark:bg-slate-900/30' : ''}>
                                <td className="p-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    disabled={!isActionable}
                                    checked={isChecked}
                                    onChange={() => toggleRecipeSelection(r.dishId, r.isNewDishFromFile)}
                                    title={isActionable ? 'Include this recipe update' : 'No changes to apply'}
                                    className={`rounded accent-indigo-600 ${isActionable ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed'}`}
                                  />
                                </td>
                                <td className="p-2.5">
                                  <span className={`px-2 py-0.5 rounded-md text-3xs font-black uppercase ${
                                    isActionable && !isChecked
                                      ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                      : r.action === 'update'
                                      ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                                      : r.action === 'warning'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                  }`}>
                                    {isActionable && !isChecked ? 'SKIPPED' : r.action}
                                  </span>
                                </td>
                                <td className="p-2.5 font-bold text-slate-900 dark:text-slate-100">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span>{r.dishName}</span>
                                    {r.isUnpricedCard && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-3xs font-bold">
                                        Draft Menu (Rs. 0)
                                      </span>
                                    )}
                                  </div>
                                  {r.isUnpricedCard && r.unpricedKey && (
                                    <div className="mt-1">
                                      <select
                                        value="menu_draft"
                                        onChange={(e) => {
                                          const nextMode = e.target.value as UnpricedCardMode;
                                          setUnpricedCardModes(prev => ({ ...prev, [r.unpricedKey!]: nextMode }));
                                        }}
                                        className="text-3xs font-semibold px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 cursor-pointer"
                                      >
                                        <option value="menu_draft">Import as Draft Menu Dish (Rs. 0)</option>
                                        <option value="sub_recipe">Import as Prep / Sub-Recipe (Not on POS)</option>
                                      </select>
                                    </div>
                                  )}
                                  {r.warnings.length > 0 && (
                                    <div className="text-3xs text-amber-600 font-normal mt-1 space-y-0.5">
                                      {r.warnings.map((w, wi) => (
                                        <div key={wi} className="flex items-start gap-1">
                                          <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                                          <span>{w}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                <td className="p-2.5 text-2xs text-slate-600 dark:text-slate-300">
                                  {r.nextIngredients.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {r.nextIngredients.map((ing, idx) => (
                                        <span
                                          key={idx}
                                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-3xs ${
                                            ing.uomMissing || !ing.unit
                                              ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                                              : ing.ingredientType === 'sub_recipe'
                                              ? 'bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-800 text-purple-800 dark:text-purple-200'
                                              : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                          }`}
                                        >
                                          {ing.ingredientType === 'sub_recipe' && (
                                            <span className="font-bold text-3xs uppercase">[Prep]</span>
                                          )}
                                          {ing.prepStage && (
                                            <span className="font-bold text-3xs uppercase">[{ing.prepStage}]</span>
                                          )}
                                          <span>{ing.ingredientName}</span>
                                          <span className="font-mono">
                                            ({ing.quantityRequired}{ing.uomMissing || !ing.unit ? ' ⚠ Missing UOM' : ` ${ing.unit}`})
                                          </span>
                                        </span>
                                      ))}
                                    </div>
                                  ) : '—'}
                                  {r.autoCreatedIngredientNames.length > 0 && (
                                    <div className="text-3xs text-emerald-600 font-semibold mt-1">
                                      + Auto-create stock: {r.autoCreatedIngredientNames.join(', ')}
                                    </div>
                                  )}
                                </td>
                                <td className="p-2.5 text-right font-mono font-bold">
                                  {r.nextTotalCost > 0 ? formatNPR(r.nextTotalCost) : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </>
                      )}
                    </tbody>
                  </table>
                )}

                {previewSection === 'stocks' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-3xs uppercase font-bold text-slate-500 sticky top-0 z-10">
                      <tr>
                        <th className="p-2.5 w-9 text-center">
                          <input
                            type="checkbox"
                            disabled={selectionStats.actionableStockCount === 0}
                            checked={
                              selectionStats.actionableStockCount > 0 &&
                              (selectionStats.selectedStockCreate + selectionStats.selectedStockUpdate + selectionStats.selectedAutoCreate) === selectionStats.actionableStockCount
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                const all = new Set<string>();
                                plan.stockActions.forEach((s, idx) => {
                                  if (s.action === 'create' || s.action === 'update') all.add(`stock-${idx}`);
                                });
                                plan.autoCreatedStocks.forEach((_, idx) => all.add(`auto-${idx}`));
                                setSelectedStockKeys(all);
                              } else {
                                setSelectedStockKeys(new Set());
                              }
                            }}
                            title="Select / deselect all stock changes"
                            className="rounded accent-indigo-600 cursor-pointer"
                          />
                        </th>
                        <th className="p-2.5">Action</th>
                        <th className="p-2.5">Ingredient Name</th>
                        <th className="p-2.5">Unit &amp; Cost</th>
                        <th className="p-2.5">Changes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {plan.stockActions.length === 0 && plan.autoCreatedStocks.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-6 text-center text-slate-400">No stock rows in uploaded file.</td>
                        </tr>
                      ) : (
                        <>
                          {plan.stockActions.map((s, i) => {
                            const key = `stock-${i}`;
                            const isActionable = s.action === 'create' || s.action === 'update';
                            const isChecked = isActionable && selectedStockKeys.has(key);
                            return (
                              <tr key={key} className={isActionable && !isChecked ? 'opacity-50 bg-slate-50/40 dark:bg-slate-900/30' : ''}>
                                <td className="p-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    disabled={!isActionable}
                                    checked={isChecked}
                                    onChange={() => toggleStockSelection(key)}
                                    title={isActionable ? 'Include this stock item' : 'No changes to apply'}
                                    className={`rounded accent-indigo-600 ${isActionable ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed'}`}
                                  />
                                </td>
                                <td className="p-2.5">
                                  <span className={`px-2 py-0.5 rounded-md text-3xs font-black uppercase ${
                                    isActionable && !isChecked
                                      ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                      : s.action === 'create'
                                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                      : s.action === 'update'
                                      ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                  }`}>
                                    {isActionable && !isChecked ? 'SKIPPED' : s.action}
                                  </span>
                                </td>
                                <td className="p-2.5 font-bold text-slate-900 dark:text-slate-100">{s.row.name}</td>
                                <td className="p-2.5 font-mono text-2xs">{s.row.unit} • {formatNPR(s.row.costPrice)}</td>
                                <td className="p-2.5 text-2xs text-slate-500">{s.changedFields.join(', ') || 'No changes'}</td>
                              </tr>
                            );
                          })}
                          {plan.autoCreatedStocks.map((autoS, idx) => {
                            const key = `auto-${idx}`;
                            const isChecked = selectedStockKeys.has(key);
                            return (
                              <tr key={key} className={!isChecked ? 'opacity-50 bg-slate-50/40 dark:bg-slate-900/30' : ''}>
                                <td className="p-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleStockSelection(key)}
                                    title="Include this new pantry stock item"
                                    className="rounded accent-indigo-600 cursor-pointer"
                                  />
                                </td>
                                <td className="p-2.5">
                                  <span className={`px-2 py-0.5 rounded-md text-3xs font-black uppercase ${
                                    isChecked
                                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                      : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                  }`}>
                                    {isChecked ? 'AUTO-NEW' : 'SKIPPED'}
                                  </span>
                                </td>
                                <td className="p-2.5 font-bold text-slate-900 dark:text-slate-100">{autoS.name}</td>
                                <td className="p-2.5 font-mono text-2xs">{autoS.unit} • {formatNPR(autoS.costPrice)}</td>
                                <td className="p-2.5 text-2xs text-emerald-600">Auto-created from Recipes_BOM</td>
                              </tr>
                            );
                          })}
                        </>
                      )}
                    </tbody>
                  </table>
                )}

                {previewSection === 'menu' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-3xs uppercase font-bold text-slate-500 sticky top-0 z-10">
                      <tr>
                        <th className="p-2.5 w-9 text-center">
                          <input
                            type="checkbox"
                            disabled={selectionStats.actionableMenuCount === 0}
                            checked={
                              selectionStats.actionableMenuCount > 0 &&
                              (selectionStats.selectedMenuCreate + selectionStats.selectedMenuUpdate) === selectionStats.actionableMenuCount
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                const all = new Set<string>();
                                plan.menuActions.forEach((m, idx) => {
                                  if (m.action === 'create' || m.action === 'update') all.add(`menu-${idx}`);
                                });
                                setSelectedMenuKeys(all);
                              } else {
                                const droppedNewDishIds = new Set<string>();
                                plan.menuActions.forEach(m => {
                                  if (m.action === 'create' && (m.payload as any)?.id) {
                                    droppedNewDishIds.add((m.payload as any).id);
                                  }
                                });
                                setSelectedMenuKeys(new Set());
                                if (droppedNewDishIds.size > 0) {
                                  setSelectedRecipeKeys(prev => {
                                    const next = new Set(prev);
                                    droppedNewDishIds.forEach(id => next.delete(id));
                                    return next;
                                  });
                                }
                              }
                            }}
                            title="Select / deselect all menu changes"
                            className="rounded accent-indigo-600 cursor-pointer"
                          />
                        </th>
                        <th className="p-2.5">Action</th>
                        <th className="p-2.5">Dish Name</th>
                        <th className="p-2.5">Dept / Category</th>
                        <th className="p-2.5 text-right">Price</th>
                        <th className="p-2.5">Changes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {plan.menuActions.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-slate-400">No menu item rows in uploaded file.</td>
                        </tr>
                      ) : plan.menuActions.map((m, i) => {
                        const key = `menu-${i}`;
                        const isActionable = m.action === 'create' || m.action === 'update';
                        const isChecked = isActionable && selectedMenuKeys.has(key);
                        return (
                          <tr key={key} className={isActionable && !isChecked ? 'opacity-50 bg-slate-50/40 dark:bg-slate-900/30' : ''}>
                            <td className="p-2.5 text-center">
                              <input
                                type="checkbox"
                                disabled={!isActionable}
                                checked={isChecked}
                                onChange={() => toggleMenuSelection(key, m.action, (m.payload as any)?.id)}
                                title={isActionable ? 'Include this menu item' : 'No changes to apply'}
                                className={`rounded accent-indigo-600 ${isActionable ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed'}`}
                              />
                            </td>
                            <td className="p-2.5">
                              <span className={`px-2 py-0.5 rounded-md text-3xs font-black uppercase ${
                                isActionable && !isChecked
                                  ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                  : m.action === 'create'
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                  : m.action === 'update'
                                  ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                              }`}>
                                {isActionable && !isChecked ? 'SKIPPED' : m.action}
                              </span>
                            </td>
                            <td className="p-2.5 font-bold text-slate-900 dark:text-slate-100">
                              <div>{m.row.name}</div>
                              {m.warnings && m.warnings.length > 0 && (
                                <div className="text-3xs text-amber-600 font-normal mt-0.5">{m.warnings.join(' ')}</div>
                              )}
                            </td>
                            <td className="p-2.5 text-2xs">{m.row.department} › {m.row.category}</td>
                            <td className="p-2.5 text-right font-mono font-bold">{formatNPR(m.row.price)}</td>
                            <td className="p-2.5 text-2xs text-slate-500">{m.changedFields.join(', ') || 'No changes'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-between gap-3 shrink-0">
          <div className="text-3xs text-slate-500">
            {parsedWorkbook
              ? hasApplicableChanges
                ? `Ready to apply ${selectionStats.totalSelected} selected non-destructive change${selectionStats.totalSelected === 1 ? '' : 's'}.`
                : 'Select at least one item to apply, or close to cancel.'
              : 'Upload a file above to preview changes safely.'}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose} disabled={isApplying}>
              Close
            </Button>
            {parsedWorkbook && (
              <Button
                variant="primary-arrow"
                size="sm"
                disabled={!hasApplicableChanges || isApplying}
                onClick={() => void handleApplySync()}
                icon={isApplying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              >
                {isApplying
                  ? 'Applying Safe Sync...'
                  : `Apply Safe Sync (${selectionStats.totalSelected})`}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
