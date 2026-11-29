import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  ChefHat, Plus, Edit2, Search, ArrowRight, 
  Trash2, Scale, AlertTriangle, CheckCircle2, 
  X, BookOpen, FileSpreadsheet, Calculator, Copy,
  ChevronDown, Check
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Product, RecipeIngredient, StockItem } from '../../types';
import { formatNPR } from '../../utils/nepalFormatters';
import { BulkDataSyncModal } from '../common/BulkDataSyncModal';
import {
  calculateSuggestedMenuPrice,
  computeRecipeUnitCostFromStock,
  computeStockUnitCostFromRecipeLine,
  getCompatibleRecipeUnits,
  normalizeUnitSymbol
} from '../../utils/recipeUnitConversion';

type PortionRecipeItem = {
  id: string;
  portionName: string;
  price?: number;
  ingredients: RecipeIngredient[];
};

type IngredientCatalogOption = {
  id: string;
  name: string;
  category: string;
  unit: string;
  costPrice: number;
  currentStock: number;
  isStockItem: boolean;
  usedInMenusCount: number;
};

const normalizeIngredientKey = (name?: string | null): string =>
  String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

interface IngredientComboboxProps {
  value: string;
  linkedId: string;
  options: IngredientCatalogOption[];
  autoOpen?: boolean;
  onSelectExisting: (option: IngredientCatalogOption) => void;
  onTypeName: (name: string) => void;
}

const IngredientCombobox: React.FC<IngredientComboboxProps> = ({
  value,
  linkedId,
  options,
  autoOpen = false,
  onSelectExisting,
  onTypeName
}) => {
  const [isOpen, setIsOpen] = useState(autoOpen);
  const [filterActive, setFilterActive] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoOpen && inputRef.current) {
      inputRef.current.focus();
    }
  }, [autoOpen]);

  const typedKey = normalizeIngredientKey(value);
  const exactMatch = useMemo(
    () => options.find(opt => normalizeIngredientKey(opt.name) === typedKey),
    [options, typedKey]
  );

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setFilterActive(false);
        if (exactMatch && (!linkedId || linkedId !== exactMatch.id)) {
          onSelectExisting(exactMatch);
        }
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [exactMatch, linkedId, onSelectExisting]);

  const filteredOptions = useMemo(() => {
    if (!filterActive || !typedKey) return options;
    return options.filter(opt => normalizeIngredientKey(opt.name).includes(typedKey));
  }, [options, filterActive, typedKey]);

  const isLinked = Boolean(linkedId && exactMatch && exactMatch.id === linkedId);

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          placeholder="Search or type ingredient..."
          value={value}
          onFocus={() => {
            setIsOpen(true);
            setFilterActive(false);
          }}
          onChange={(e) => {
            onTypeName(e.target.value);
            setIsOpen(true);
            setFilterActive(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (exactMatch) {
                onSelectExisting(exactMatch);
              }
              setIsOpen(false);
              setFilterActive(false);
            } else if (e.key === 'Escape') {
              setIsOpen(false);
              setFilterActive(false);
            }
          }}
          className={`w-full text-xs py-1.5 pl-2.5 pr-7 rounded-lg border bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 ${
            isLinked
              ? 'border-emerald-300 dark:border-emerald-700'
              : 'border-slate-200 dark:border-slate-700'
          }`}
        />
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault();
            setFilterActive(false);
            setIsOpen(prev => !prev);
            inputRef.current?.focus();
          }}
          title="Show saved ingredients"
          className="absolute right-1.5 p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
        >
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-52 overflow-y-auto py-1">
          {filteredOptions.length > 0 ? (
            filteredOptions.map(opt => {
              const isSelected = Boolean(linkedId && opt.id === linkedId) || normalizeIngredientKey(opt.name) === typedKey;
              return (
                <button
                  key={`${opt.id || 'rec'}-${opt.name}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelectExisting(opt);
                    setIsOpen(false);
                    setFilterActive(false);
                  }}
                  className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-2 hover:bg-blue-50 dark:hover:bg-blue-950/50 cursor-pointer ${
                    isSelected ? 'bg-blue-50/70 dark:bg-blue-950/30 font-semibold text-blue-700 dark:text-blue-300' : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isSelected && <Check className="w-3 h-3 text-blue-600 shrink-0" />}
                    <span className="truncate">{opt.name}</span>
                  </div>
                  <span className="text-3xs text-slate-400 font-mono shrink-0">
                    {opt.costPrice > 0 ? `${formatNPR(opt.costPrice)}/${opt.unit}` : opt.unit}
                    {opt.usedInMenusCount > 0 ? ` • ${opt.usedInMenusCount}m` : ''}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="px-2.5 py-1.5 text-3xs text-slate-400">
              No existing ingredient matches &ldquo;{value.trim()}&rdquo;
            </div>
          )}

          {value.trim().length > 0 && !exactMatch && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onTypeName(value.trim());
                setIsOpen(false);
                setFilterActive(false);
              }}
              className="w-full px-2.5 py-1.5 text-left text-3xs font-semibold text-blue-600 dark:text-blue-400 border-t border-slate-100 dark:border-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span className="truncate">Use &amp; save &ldquo;{value.trim()}&rdquo; as reusable ingredient</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const RecipesView: React.FC = () => {
  const { products, updateProduct, stockItems, addStockItemsBatch, canStaffDo } = useApp();
  const canUpdateRecipes = canStaffDo('inventoryStock', 'update');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);

  // Available raw ingredients in inventory (sourced from raw stockItems)
  const rawIngredients = useMemo(() => {
    if (stockItems && stockItems.length > 0) {
      return stockItems.map(s => ({
        id: s.id,
        name: s.name,
        category: s.category,
        unit: normalizeUnitSymbol(s.unit) || s.unit || 'unit',
        costPrice: Number(s.costPrice || 0),
        currentStock: Number(s.currentStock || 0)
      }));
    }
    return products
      .filter(p => p.itemType === 'raw_ingredient' || (!p.itemType && String(p.category || '').toLowerCase().includes('raw')))
      .map(p => ({
        id: p.id,
        name: p.name,
        category: p.category,
        unit: normalizeUnitSymbol(p.unit || p.baseUnitSymbol) || 'unit',
        costPrice: Number(p.costPrice || 0),
        currentStock: Number(p.currentStock || 0)
      }));
  }, [stockItems, products]);

  // Menu items (dishes) that can have recipes
  const menuItems = useMemo(() => {
    return products.filter(p => p.status !== 'discontinued' && p.itemType !== 'raw_ingredient' && !String(p.category || '').toLowerCase().includes('raw'));
  }, [products]);

  const filteredMenuItems = useMemo(() => {
    const q = String(searchTerm || '').toLowerCase();
    return menuItems.filter(item => {
      const matchSearch = String(item.name || '').toLowerCase().includes(q) || 
                          String(item.category || '').toLowerCase().includes(q);
      const matchCat = categoryFilter === 'all' || item.category === categoryFilter;
      return matchSearch && matchCat;
    });
  }, [menuItems, searchTerm, categoryFilter]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    menuItems.forEach(m => {
      if (m.category) set.add(m.category);
    });
    return Array.from(set);
  }, [menuItems]);

  // Overall menu average food cost % across mapped dishes
  const menuAvgFoodCostPercent = useMemo(() => {
    const mapped = menuItems.filter(m => m.recipeIngredients && m.recipeIngredients.length > 0 && m.retailPrice > 0);
    if (mapped.length === 0) return 0;
    const sumPct = mapped.reduce((acc, m) => {
      const cost = (m.recipeIngredients || []).reduce((s, i) => s + Number(i.totalCost || 0), 0);
      return acc + (cost / m.retailPrice) * 100;
    }, 0);
    return Math.round(sumPct / mapped.length);
  }, [menuItems]);

  // Edit Recipe Form state
  const [activeRecipe, setActiveRecipe] = useState<RecipeIngredient[]>([]);
  const [portionRecipes, setPortionRecipes] = useState<PortionRecipeItem[]>([]);
  const [activePortionTab, setActivePortionTab] = useState<string>('standard'); // 'standard' | portion.id
  const [targetFoodCostPct, setTargetFoodCostPct] = useState<number>(32);
  const [modalSellingPrice, setModalSellingPrice] = useState<number>(0);
  const [lastAddedRowIdx, setLastAddedRowIdx] = useState<number | null>(null);

  // Unified deduplicated ingredient catalog (Pantry Stock + all existing saved recipe ingredients)
  const ingredientCatalog = useMemo<IngredientCatalogOption[]>(() => {
    const map = new Map<string, IngredientCatalogOption>();
    const usageByMenu = new Map<string, Set<string>>();

    rawIngredients.forEach(raw => {
      const key = normalizeIngredientKey(raw.name);
      if (!key) return;
      map.set(key, {
        id: raw.id,
        name: raw.name.trim(),
        category: raw.category || 'Kitchen Ingredients',
        unit: normalizeUnitSymbol(raw.unit) || raw.unit || 'kg',
        costPrice: Number(raw.costPrice || 0),
        currentStock: Number(raw.currentStock || 0),
        isStockItem: true,
        usedInMenusCount: 0
      });
    });

    const registerIngredientRef = (ing: RecipeIngredient, menuId: string) => {
      const name = String(ing.ingredientName || '').trim();
      const key = normalizeIngredientKey(name);
      if (!key) return;

      if (!usageByMenu.has(key)) usageByMenu.set(key, new Set<string>());
      usageByMenu.get(key)!.add(menuId);

      if (!map.has(key)) {
        const normUnit = normalizeUnitSymbol(ing.stockUnit || ing.unit) || ing.unit || 'g';
        map.set(key, {
          id: ing.ingredientId || '',
          name,
          category: ing.category || 'Kitchen Ingredients',
          unit: normUnit,
          costPrice: Number(ing.costPerUnit || 0),
          currentStock: 0,
          isStockItem: false,
          usedInMenusCount: 0
        });
      }
    };

    menuItems.forEach(dish => {
      (dish.recipeIngredients || []).forEach(ing => registerIngredientRef(ing, dish.id));
      (dish.portionRecipes || []).forEach(pr => {
        (pr.ingredients || []).forEach(ing => registerIngredientRef(ing, dish.id));
      });
    });

    // Include already-typed rows inside the open modal so Standard <-> Half portions share them immediately
    const draftMenuId = selectedProduct?.id || '__draft__';
    activeRecipe.forEach(ing => registerIngredientRef(ing, draftMenuId));
    portionRecipes.forEach(pr => pr.ingredients.forEach(ing => registerIngredientRef(ing, draftMenuId)));

    return Array.from(map.entries())
      .map(([key, opt]) => ({
        ...opt,
        usedInMenusCount: usageByMenu.get(key)?.size || 0
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [rawIngredients, menuItems, selectedProduct?.id, activeRecipe, portionRecipes]);

  const handleOpenEditRecipe = (product: Product) => {
    if (!canUpdateRecipes) return;
    setSelectedProduct(product);
    setActiveRecipe(product.recipeIngredients ? product.recipeIngredients.map(i => ({ ...i })) : []);
    setPortionRecipes(
      product.portionRecipes
        ? product.portionRecipes.map(pr => ({
            ...pr,
            ingredients: pr.ingredients.map(i => ({ ...i }))
          }))
        : []
    );
    setActivePortionTab('standard');
    setTargetFoodCostPct(product.targetFoodCostPercent || 32);
    setModalSellingPrice(product.retailPrice || 0);
    setLastAddedRowIdx(null);
    setIsEditModalOpen(true);
  };

  const currentPortionObj = useMemo(() => {
    if (activePortionTab === 'standard') return null;
    return portionRecipes.find(p => p.id === activePortionTab) || null;
  }, [activePortionTab, portionRecipes]);

  const displayedIngredients = useMemo(() => {
    if (activePortionTab === 'standard') return activeRecipe;
    return currentPortionObj?.ingredients || [];
  }, [activePortionTab, activeRecipe, currentPortionObj]);

  const setDisplayedIngredients = (updater: RecipeIngredient[] | ((prev: RecipeIngredient[]) => RecipeIngredient[])) => {
    if (activePortionTab === 'standard') {
      setActiveRecipe(prev => (typeof updater === 'function' ? updater(prev) : updater));
    } else {
      setPortionRecipes(prev =>
        prev.map(pr =>
          pr.id === activePortionTab
            ? { ...pr, ingredients: typeof updater === 'function' ? updater(pr.ingredients) : updater }
            : pr
        )
      );
    }
  };

  const COMMON_CUSTOM_UNITS = ['g', 'kg', 'ml', 'L', 'pcs', 'portion', 'pack'];

  const handleAddIngredientRow = () => {
    const newRow: RecipeIngredient = {
      ingredientId: '',
      ingredientName: '',
      category: 'Kitchen Ingredients',
      quantityRequired: 0,
      unit: 'g',
      stockUnit: '',
      costPerUnit: 0,
      totalCost: 0
    };
    const nextIdx = displayedIngredients.length;
    setDisplayedIngredients(prev => [...prev, newRow]);
    setLastAddedRowIdx(nextIdx);
  };

  const handleSelectCatalogIngredient = (index: number, option: IngredientCatalogOption) => {
    setDisplayedIngredients(prev => {
      const updated = [...prev];
      const current = updated[index];
      if (!current) return prev;
      const qty = Number(current.quantityRequired || 0);
      const preferredUnit =
        option.unit === 'kg' ? 'g' : option.unit === 'L' ? 'ml' : option.unit || current.unit || 'g';
      const unitCost =
        option.costPrice > 0
          ? computeRecipeUnitCostFromStock(option.costPrice, option.unit, preferredUnit)
          : Number(current.costPerUnit || 0);
      const nextTotalCost =
        unitCost > 0
          ? Number((unitCost * qty).toFixed(4))
          : Number(current.totalCost || 0);
      const resolvedUnitCost =
        unitCost > 0 ? unitCost : (qty > 0 && nextTotalCost > 0 ? Number((nextTotalCost / qty).toFixed(6)) : 0);

      updated[index] = {
        ...current,
        ingredientId: option.id,
        ingredientName: option.name,
        category: option.category,
        unit: preferredUnit,
        stockUnit: option.unit,
        costPerUnit: resolvedUnitCost,
        totalCost: nextTotalCost
      };
      return updated;
    });
    setLastAddedRowIdx(null);
  };

  const handleTypedIngredientNameChange = (index: number, name: string) => {
    setDisplayedIngredients(prev => {
      const updated = [...prev];
      const current = updated[index];
      if (!current) return prev;
      const matched = ingredientCatalog.find(
        opt => normalizeIngredientKey(opt.name) === normalizeIngredientKey(name)
      );
      if (matched && matched.id && matched.id === current.ingredientId) {
        updated[index] = { ...current, ingredientName: name };
      } else {
        updated[index] = {
          ...current,
          ingredientId: '',
          stockUnit: '',
          category: 'Kitchen Ingredients',
          ingredientName: name
        };
      }
      return updated;
    });
  };

  const handleUnitChange = (index: number, newUnit: string) => {
    setDisplayedIngredients(prev => {
      const updated = [...prev];
      const row = updated[index];
      const raw = rawIngredients.find(r => r.id === row.ingredientId);
      const qty = Number(row.quantityRequired || 0);
      const unitCost = raw
        ? computeRecipeUnitCostFromStock(raw.costPrice || 0, raw.unit, newUnit)
        : computeRecipeUnitCostFromStock(row.costPerUnit || 0, row.unit, newUnit);
      const nextTotal =
        unitCost > 0
          ? Number((unitCost * qty).toFixed(4))
          : Number(row.totalCost || 0);
      updated[index] = {
        ...row,
        unit: normalizeUnitSymbol(newUnit) || newUnit,
        stockUnit: raw?.unit || row.stockUnit,
        costPerUnit: unitCost > 0 ? unitCost : (qty > 0 && nextTotal > 0 ? Number((nextTotal / qty).toFixed(6)) : 0),
        totalCost: nextTotal
      };
      return updated;
    });
  };

  const handleQuantityChange = (index: number, qty: number) => {
    setDisplayedIngredients(prev => {
      const updated = [...prev];
      const row = updated[index];
      const costPer = Number(row.costPerUnit || 0);
      const existingTotal = Number(row.totalCost || 0);
      if (costPer === 0 && existingTotal > 0 && qty > 0) {
        updated[index] = {
          ...row,
          quantityRequired: qty,
          costPerUnit: Number((existingTotal / qty).toFixed(6)),
          totalCost: existingTotal
        };
      } else {
        updated[index] = {
          ...row,
          quantityRequired: qty,
          totalCost: Number((costPer * qty).toFixed(4))
        };
      }
      return updated;
    });
  };

  const handleLineCostChange = (index: number, nextLineCost: number) => {
    setDisplayedIngredients(prev => {
      const updated = [...prev];
      const row = updated[index];
      const qty = Number(row.quantityRequired || 0);
      const derivedUnitCost = qty > 0 ? Number((nextLineCost / qty).toFixed(6)) : Number(row.costPerUnit || 0);
      updated[index] = {
        ...row,
        costPerUnit: derivedUnitCost,
        totalCost: Number(Math.max(0, nextLineCost).toFixed(4))
      };
      return updated;
    });
  };

  const handleRemoveIngredientRow = (index: number) => {
    setLastAddedRowIdx(null);
    setDisplayedIngredients(prev => prev.filter((_, i) => i !== index));
  };

  const handleAddHalfPortionVariant = () => {
    const existsHalf = portionRecipes.some(p => p.portionName.toLowerCase() === 'half');
    const name = existsHalf ? `Portion ${portionRecipes.length + 1}` : 'Half';
    const scale = name === 'Half' ? 0.5 : 1;
    const newId = `portion-${Date.now()}`;
    const scaledIngredients: RecipeIngredient[] = activeRecipe.map(ing => {
      const nextQty = Number((Number(ing.quantityRequired || 0) * scale).toFixed(3));
      const nextCost = Number((Number(ing.totalCost || 0) * scale).toFixed(4));
      return {
        ...ing,
        quantityRequired: nextQty,
        totalCost: nextCost
      };
    });
    const newPortion: PortionRecipeItem = {
      id: newId,
      portionName: name,
      price: name === 'Half' && modalSellingPrice > 0 ? Math.round((modalSellingPrice * 0.6) / 10) * 10 : modalSellingPrice,
      ingredients: scaledIngredients
    };
    setPortionRecipes(prev => [...prev, newPortion]);
    setActivePortionTab(newId);
  };

  const totalRecipeCost = useMemo(() => {
    return displayedIngredients.reduce((sum, item) => sum + Number(item.totalCost || 0), 0);
  }, [displayedIngredients]);

  const activeSellingRate = activePortionTab === 'standard'
    ? modalSellingPrice
    : Number(currentPortionObj?.price ?? modalSellingPrice);

  const suggestedPricing = useMemo(() => {
    return calculateSuggestedMenuPrice({
      foodCost: totalRecipeCost,
      targetFoodCostPercent: targetFoodCostPct,
      taxRatePercent: selectedProduct?.taxRatePercent ?? 13,
      roundToNearest: 10
    });
  }, [totalRecipeCost, targetFoodCostPct, selectedProduct?.taxRatePercent]);

  const handleApplySuggestedPrice = () => {
    if (suggestedPricing.roundedPrice <= 0) return;
    if (activePortionTab === 'standard') {
      setModalSellingPrice(suggestedPricing.roundedPrice);
    } else {
      setPortionRecipes(prev =>
        prev.map(pr => (pr.id === activePortionTab ? { ...pr, price: suggestedPricing.roundedPrice } : pr))
      );
    }
  };

  const handleSaveRecipe = async () => {
    if (!canUpdateRecipes) return;
    if (!selectedProduct) return;

    const cleanedActiveRecipe = activeRecipe
      .filter(ing => String(ing.ingredientName || '').trim().length > 0)
      .map(ing => ({ ...ing, ingredientName: ing.ingredientName.trim() }));

    const cleanedPortionRecipes = portionRecipes.map(pr => ({
      ...pr,
      ingredients: pr.ingredients
        .filter(ing => String(ing.ingredientName || '').trim().length > 0)
        .map(ing => ({ ...ing, ingredientName: ing.ingredientName.trim() }))
    }));

    // Build lookup of existing Pantry Stock items (case-insensitive by name and by id)
    const stockById = new Map<string, StockItem>();
    const stockByKey = new Map<string, StockItem>();
    stockItems.forEach(s => {
      stockById.set(s.id, s);
      const key = normalizeIngredientKey(s.name);
      if (key && !stockByKey.has(key)) stockByKey.set(key, s);
    });

    // Collect any brand-new typed ingredients so they are saved once to Pantry Stock and shared across all menus
    const newStockDraftsByKey = new Map<string, Omit<StockItem, 'id' | 'createdAt' | 'updatedAt'>>();
    const allIngredientRows = [
      ...cleanedActiveRecipe,
      ...cleanedPortionRecipes.flatMap(pr => pr.ingredients)
    ];

    allIngredientRows.forEach(ing => {
      const key = normalizeIngredientKey(ing.ingredientName);
      if (!key) return;
      const existing = (ing.ingredientId ? stockById.get(ing.ingredientId) : undefined) || stockByKey.get(key);
      if (!existing && !newStockDraftsByKey.has(key)) {
        const normRecipeUnit = normalizeUnitSymbol(ing.unit) || ing.unit || 'g';
        const baseStockUnit =
          normRecipeUnit === 'g' || normRecipeUnit === 'mg'
            ? 'kg'
            : normRecipeUnit === 'ml'
            ? 'L'
            : normRecipeUnit;
        const derivedStockCost =
          Number(ing.totalCost || 0) > 0 && Number(ing.quantityRequired || 0) > 0
            ? computeStockUnitCostFromRecipeLine(
                Number(ing.totalCost),
                Number(ing.quantityRequired),
                normRecipeUnit,
                baseStockUnit
              )
            : Number(ing.costPerUnit || 0) > 0
            ? computeStockUnitCostFromRecipeLine(
                Number(ing.costPerUnit),
                1,
                normRecipeUnit,
                baseStockUnit
              )
            : 0;

        newStockDraftsByKey.set(key, {
          name: ing.ingredientName.trim(),
          category: ing.category && ing.category !== 'Custom' ? ing.category : 'Kitchen Ingredients',
          unit: baseStockUnit,
          currentStock: 0,
          minReorderLevel: 0,
          costPrice: Number(derivedStockCost.toFixed(2)),
          trackStock: true,
          status: 'active'
        });
      }
    });

    const createdByKey = new Map<string, StockItem>();
    if (newStockDraftsByKey.size > 0) {
      const createdList = await addStockItemsBatch(Array.from(newStockDraftsByKey.values()));
      createdList.forEach(item => {
        createdByKey.set(normalizeIngredientKey(item.name), item);
      });
    }

    const resolveCanonicalIngredient = (ing: RecipeIngredient): RecipeIngredient => {
      const key = normalizeIngredientKey(ing.ingredientName);
      const matched =
        (ing.ingredientId ? stockById.get(ing.ingredientId) : undefined) ||
        stockByKey.get(key) ||
        createdByKey.get(key);
      if (!matched) return ing;
      return {
        ...ing,
        ingredientId: matched.id,
        ingredientName: matched.name,
        category: matched.category || ing.category,
        stockUnit: normalizeUnitSymbol(matched.unit) || matched.unit
      };
    };

    const resolvedActiveRecipe = cleanedActiveRecipe.map(resolveCanonicalIngredient);
    const resolvedPortionRecipes = cleanedPortionRecipes.map(pr => ({
      ...pr,
      ingredients: pr.ingredients.map(resolveCanonicalIngredient)
    }));

    const cleanedStandardCost = resolvedActiveRecipe.reduce(
      (sum, item) => sum + Number(item.totalCost || 0),
      0
    );

    const patch: Partial<Product> = {
      recipeIngredients: resolvedActiveRecipe,
      portionRecipes: resolvedPortionRecipes,
      targetFoodCostPercent: targetFoodCostPct,
      costPrice: cleanedStandardCost > 0 ? Number(cleanedStandardCost.toFixed(2)) : 0
    };

    if (modalSellingPrice > 0 && modalSellingPrice !== selectedProduct.retailPrice) {
      patch.previousPrice = selectedProduct.retailPrice;
      patch.retailPrice = modalSellingPrice;
      patch.wholesalePrice = modalSellingPrice;
    }

    await updateProduct(selectedProduct.id, patch);
    setIsEditModalOpen(false);
  };

  return (
    <div className="space-y-5">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
              <BookOpen className="w-5 h-5 text-blue-600" />
              <span>Recipes &amp; Ingredient Mapping</span>
            </h1>
            <span className="text-3xs px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold border border-blue-200/50">
              Kitchen Cost Control
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Map bill of materials (BOM) with automatic kg/g &amp; L/ml conversion, target food cost pricing, and pantry auto-deduction.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {menuAvgFoodCostPercent > 0 && (
            <div className="px-3.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs">
              <span className="text-amber-700 dark:text-amber-300">Avg Food Cost:</span>{' '}
              <strong className="text-amber-900 dark:text-amber-100">{menuAvgFoodCostPercent}%</strong>
            </div>
          )}
          <div className="px-3.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            <span className="text-slate-500">Pantry Ingredients:</span>{' '}
            <strong className="text-slate-900 dark:text-slate-100">{rawIngredients.length} items</strong>
          </div>
          {canUpdateRecipes && (
            <button
              type="button"
              onClick={() => setShowBulkModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Bulk Import / Export</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search dish or recipe by name..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center gap-2 text-xs">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium"
          >
            <option value="all">All Categories</option>
            {categories.map(cat => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Recipe Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredMenuItems.map(dish => {
          const ingredients = dish.recipeIngredients || [];
          const foodCostNpr = ingredients.reduce((sum, i) => sum + Number(i.totalCost || 0), 0);
          const foodCostPercent = dish.retailPrice > 0 ? Math.round((foodCostNpr / dish.retailPrice) * 100) : 0;
          const threshold = dish.targetFoodCostPercent || 35;
          const isHighCost = foodCostPercent > threshold;

          return (
            <div
              key={dish.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4.5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between"
            >
              <div>
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {dish.name}
                      </h3>
                      {dish.portionRecipes && dish.portionRecipes.length > 0 && (
                        <span className="text-3xs px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold">
                          +{dish.portionRecipes.length} Portion{dish.portionRecipes.length > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-3xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                      <span>{dish.category} • Selling:</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{formatNPR(dish.retailPrice)}</span>
                      {dish.previousPrice !== undefined && dish.previousPrice > 0 && dish.previousPrice !== dish.retailPrice && (
                        <span className="line-through text-slate-400">{formatNPR(dish.previousPrice)}</span>
                      )}
                    </p>
                  </div>

                  {canUpdateRecipes && (
                    <button
                      type="button"
                      onClick={() => handleOpenEditRecipe(dish)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      title="Edit Recipe BOM"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Food Cost Margin Card */}
                <div className="mt-3 flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <span className="text-3xs text-slate-400 uppercase font-semibold">Ingredient Cost</span>
                    <p className="font-bold text-slate-900 dark:text-slate-100">{formatNPR(foodCostNpr)}</p>
                  </div>

                  <div className="text-right">
                    <span className="text-3xs text-slate-400 uppercase font-semibold">
                      Food Cost % {dish.targetFoodCostPercent ? `(Target ${dish.targetFoodCostPercent}%)` : ''}
                    </span>
                    <p className={`font-black flex items-center justify-end gap-1 ${
                      isHighCost ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                    }`}>
                      {foodCostPercent}%
                      {isHighCost && <AlertTriangle className="w-3 h-3 text-rose-500" />}
                    </p>
                  </div>
                </div>

                {/* Ingredients List */}
                <div className="mt-3 space-y-1.5">
                  <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider">
                    Mapped Ingredients ({ingredients.length})
                  </span>

                  {ingredients.length === 0 ? (
                    <p className="text-3xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-2 rounded-lg border border-amber-200/60">
                      No recipe mapped yet. Click Edit to link raw pantry items.
                    </p>
                  ) : (
                    <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                      {ingredients.map((ing, idx) => (
                        <div key={idx} className="flex items-center justify-between text-2xs p-1.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                          <span className="text-slate-700 dark:text-slate-300 font-medium">
                            {ing.ingredientName}
                          </span>
                          <div className="flex items-center gap-2 font-mono">
                            <span className="text-slate-500">{ing.quantityRequired} {normalizeUnitSymbol(ing.unit) || ing.unit}</span>
                            <span className="font-bold text-slate-900 dark:text-slate-100">{formatNPR(ing.totalCost)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Bottom Quick Button */}
              <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span className="text-3xs text-slate-400">
                  Auto-depletes on KOT (unit-converted)
                </span>
                {canUpdateRecipes ? (
                  <button
                    type="button"
                    onClick={() => handleOpenEditRecipe(dish)}
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <span>Configure Recipe</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                ) : (
                  <span className="text-3xs font-semibold text-slate-400">View Only</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Edit Recipe BOM Modal */}
      {isEditModalOpen && selectedProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-3xl w-full border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[92vh]">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/40">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <ChefHat className="w-4 h-4 text-blue-600" />
                  <span>Recipe BOM &amp; Costing: {selectedProduct.name}</span>
                </h3>
                <p className="text-3xs text-slate-500 mt-0.5">
                  Menu Selling Price: {formatNPR(modalSellingPrice)}
                  {selectedProduct.previousPrice ? ` (Previous: ${formatNPR(selectedProduct.previousPrice)})` : ''}
                  {' '}• VAT: {selectedProduct.taxRatePercent ?? 13}%
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-4">
              {/* Portion Variants Switcher (Standard vs Half / Custom) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setActivePortionTab('standard')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      activePortionTab === 'standard'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Standard ({activeRecipe.length})
                  </button>
                  {portionRecipes.map(pr => (
                    <div key={pr.id} className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setActivePortionTab(pr.id)}
                        className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                          activePortionTab === pr.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {pr.portionName} ({pr.ingredients.length})
                      </button>
                      {activePortionTab === pr.id && (
                        <button
                          type="button"
                          onClick={() => {
                            setPortionRecipes(prev => prev.filter(p => p.id !== pr.id));
                            setActivePortionTab('standard');
                          }}
                          className="p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                          title="Remove this portion variant"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleAddHalfPortionVariant}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-3xs font-bold hover:bg-indigo-100 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>+ Half / Portion Variant (50%)</span>
                </button>
              </div>

              {activePortionTab !== 'standard' && currentPortionObj && (
                <div className="grid grid-cols-2 gap-3 p-2.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/60 text-xs">
                  <div>
                    <label className="block text-3xs font-bold text-indigo-700 dark:text-indigo-300 uppercase mb-1">
                      Portion Label
                    </label>
                    <input
                      type="text"
                      value={currentPortionObj.portionName}
                      onChange={(e) =>
                        setPortionRecipes(prev =>
                          prev.map(pr => (pr.id === currentPortionObj.id ? { ...pr, portionName: e.target.value } : pr))
                        )
                      }
                      className="w-full px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-900 font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-3xs font-bold text-indigo-700 dark:text-indigo-300 uppercase mb-1">
                      Portion Selling Price (NPR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={currentPortionObj.price ?? ''}
                      onChange={(e) =>
                        setPortionRecipes(prev =>
                          prev.map(pr =>
                            pr.id === currentPortionObj.id
                              ? { ...pr, price: parseFloat(e.target.value) || 0 }
                              : pr
                          )
                        )
                      }
                      className="w-full px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-900 font-mono font-bold text-right"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Required Ingredients (Edit Qty, Unit, or Total Line Cost)
                </span>
                <button
                  type="button"
                  onClick={handleAddIngredientRow}
                  className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800 rounded-lg text-xs font-semibold cursor-pointer hover:bg-blue-100"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Ingredient</span>
                </button>
              </div>

              {ingredientCatalog.length === 0 && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60 text-2xs text-amber-800 dark:text-amber-300">
                  No saved ingredients yet — type an ingredient name below and save. It will automatically be added to your reusable Pantry Ingredients dropdown across all menus.
                </div>
              )}

              {displayedIngredients.length === 0 ? (
                <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
                  <Scale className="w-8 h-8 mx-auto text-slate-400" />
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">No ingredients added to this portion yet.</p>
                  <button
                    type="button"
                    onClick={handleAddIngredientRow}
                    className="text-xs font-bold text-blue-600 hover:underline cursor-pointer"
                  >
                    + Click here to add the first ingredient
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-12 gap-2 px-2 text-3xs font-bold uppercase text-slate-400">
                    <span className="col-span-5">Ingredient (Stock Unit)</span>
                    <span className="col-span-2 text-right">Qty Used</span>
                    <span className="col-span-2 text-center">UOM</span>
                    <span className="col-span-2 text-right">Line Cost</span>
                    <span className="col-span-1"></span>
                  </div>
                  {displayedIngredients.map((row, idx) => {
                    const matchedRaw = row.ingredientId
                      ? rawIngredients.find(r => r.id === row.ingredientId)
                      : undefined;
                    const unitOptions = matchedRaw
                      ? getCompatibleRecipeUnits(matchedRaw.unit)
                      : COMMON_CUSTOM_UNITS;
                    const normalizedRowUnit = normalizeUnitSymbol(row.unit) || row.unit;

                    return (
                      <div key={`${activePortionTab}-${idx}`} className="grid grid-cols-12 items-center gap-2 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40">
                        {/* Unified searchable ingredient dropdown & deduplicating input */}
                        <div className="col-span-5">
                          <IngredientCombobox
                            value={row.ingredientName}
                            linkedId={row.ingredientId}
                            options={ingredientCatalog}
                            autoOpen={lastAddedRowIdx === idx}
                            onSelectExisting={(opt) => handleSelectCatalogIngredient(idx, opt)}
                            onTypeName={(name) => handleTypedIngredientNameChange(idx, name)}
                          />
                        </div>

                        {/* Quantity input */}
                        <div className="col-span-2">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={row.quantityRequired}
                            onChange={(e) => handleQuantityChange(idx, parseFloat(e.target.value) || 0)}
                            className="w-full text-xs p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-right font-mono"
                          />
                        </div>

                        {/* Compatible UOM Switcher */}
                        <div className="col-span-2">
                          <select
                            value={unitOptions.includes(normalizedRowUnit) ? normalizedRowUnit : unitOptions[0]}
                            onChange={(e) => handleUnitChange(idx, e.target.value)}
                            className="w-full text-xs p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                          >
                            {unitOptions.map(u => (
                              <option key={u} value={u}>{u}</option>
                            ))}
                          </select>
                        </div>

                        {/* Editable Line Total Cost (auto-derives Cost/Unit!) */}
                        <div className="col-span-2">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={Number(Number(row.totalCost || 0).toFixed(2))}
                            onChange={(e) => handleLineCostChange(idx, parseFloat(e.target.value) || 0)}
                            title={`Unit cost: ${formatNPR(row.costPerUnit || 0)}/${normalizedRowUnit}`}
                            className="w-full text-xs p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-right font-mono font-bold"
                          />
                        </div>

                        {/* Delete */}
                        <div className="col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleRemoveIngredientRow(idx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Target Food Cost % & Suggested Selling Price Calculator */}
              <div className="p-3.5 rounded-2xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200/70 dark:border-blue-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="text-3xs font-bold text-blue-900 dark:text-blue-300 uppercase tracking-wider flex items-center gap-1">
                      <Calculator className="w-3.5 h-3.5" />
                      <span>Cost &amp; Target Margin Calculator</span>
                    </span>
                    <div className="flex items-baseline gap-4 mt-1">
                      <div>
                        <span className="text-3xs text-slate-500 block">Total Recipe Cost</span>
                        <span className="text-lg font-black text-blue-700 dark:text-blue-300 font-mono">
                          {formatNPR(totalRecipeCost)}
                        </span>
                      </div>
                      <div>
                        <span className="text-3xs text-slate-500 block">Actual Food Cost %</span>
                        <span className="text-lg font-black text-slate-900 dark:text-slate-100 font-mono">
                          {activeSellingRate > 0 ? Math.round((totalRecipeCost / activeSellingRate) * 100) : 0}%
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="text-3xs font-bold text-blue-900 dark:text-blue-300 uppercase">
                      Target FC %:
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="95"
                      value={targetFoodCostPct}
                      onChange={(e) => setTargetFoodCostPct(Math.max(1, Math.min(95, parseFloat(e.target.value) || 32)))}
                      className="w-16 p-1.5 text-xs font-mono font-bold text-right rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>

                {totalRecipeCost > 0 && (
                  <div className="pt-2.5 border-t border-blue-200/60 dark:border-blue-800/60 flex flex-wrap items-center justify-between gap-3 text-2xs">
                    <div className="flex flex-wrap items-center gap-3 font-mono text-slate-700 dark:text-slate-300">
                      <span>Pre-Tax: <strong>{formatNPR(suggestedPricing.preTaxPrice)}</strong></span>
                      <span>+ VAT ({selectedProduct.taxRatePercent ?? 13}%): <strong>{formatNPR(suggestedPricing.vatAmount)}</strong></span>
                      <span>Total: <strong>{formatNPR(suggestedPricing.totalWithVat)}</strong></span>
                      <span className="text-blue-700 dark:text-blue-300 font-bold">
                        Rounded: {formatNPR(suggestedPricing.roundedPrice)}
                      </span>
                    </div>

                    {suggestedPricing.roundedPrice > 0 && suggestedPricing.roundedPrice !== activeSellingRate && (
                      <button
                        type="button"
                        onClick={handleApplySuggestedPrice}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-3xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Apply {formatNPR(suggestedPricing.roundedPrice)}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50 dark:bg-slate-800/40">
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="px-3.5 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveRecipe}
                className="px-4 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-xs cursor-pointer transition-all active:scale-95"
              >
                Save Recipe BOM
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Recipes, Ingredients & Menu Sync Modal */}
      <BulkDataSyncModal
        isOpen={showBulkModal}
        onClose={() => setShowBulkModal(false)}
        initialFocus="recipes"
      />
    </div>
  );
};
