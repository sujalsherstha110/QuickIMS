import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  ChefHat, Plus, Edit2, Search, 
  Trash2, Scale, AlertTriangle, CheckCircle2, 
  X, BookOpen, Calculator, Copy,
  ChevronDown, Check, Layers, SlidersHorizontal,
  RefreshCw, Percent, Download, CheckSquare, Upload,
  LayoutGrid, Table2
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { KitchenMasterRecipe, Product, RecipeIngredient, StockItem } from '../../types';
import { formatNPR } from '../../utils/nepalFormatters';
import { BulkDataSyncModal } from '../common/BulkDataSyncModal';
import { downloadRecipesFile } from '../../utils/bulkDataSync';
import {
  buildCostLookupMaps,
  calculateSuggestedMenuPrice,
  computeRecipeUnitCostFromStock,
  computeStockUnitCostFromRecipeLine,
  detectRecipeCostChanges,
  dismissIngredientsCostChanges,
  getCompatibleRecipeUnits,
  getUnitConversionFactor,
  normalizeUnitSymbol,
  recalculateBatchRecipeCosts
} from '../../utils/recipeUnitConversion';
import {
  getInitialHierarchyForTenant,
  sanitizeMenuHierarchyForTenant
} from '../../utils/menuHierarchyUtils';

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
  entryType: 'stock' | 'sub_recipe';
  isStockItem: boolean;
  usedInMenusCount: number;
};

type RecipeViewTab = 'all' | 'menu' | 'sub_recipes';
type MappingStatusFilter = 'all' | 'mapped' | 'unmapped' | 'needs_review';

const normalizeIngredientKey = (name?: string | null): string =>
  String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

const formatPriceUpdateNPR = (amount: number): string => {
  const safe = Number(amount || 0);
  if (!Number.isFinite(safe)) return formatNPR(0, false);
  const rounded = Number(safe.toFixed(2));
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  return formatNPR(normalized, !Number.isInteger(normalized));
};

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
                    {opt.entryType === 'sub_recipe' && (
                      <span className="px-1 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-3xs font-black uppercase shrink-0">
                        Prep
                      </span>
                    )}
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
  const {
    products,
    updateProduct,
    updateProductsBatch,
    stockItems,
    addStockItemsBatch,
    masterRecipes,
    addMasterRecipe,
    updateMasterRecipe,
    deleteMasterRecipe,
    menuHierarchy,
    restaurantId,
    canStaffDo
  } = useApp();
  const canUpdateRecipes = canStaffDo('inventoryStock', 'update');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'default' | 'name_asc' | 'name_desc' | 'fc_desc' | 'fc_asc' | 'cost_desc'>('default');
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterContainerRef = useRef<HTMLDivElement>(null);
  const [viewTab, setViewTab] = useState<RecipeViewTab>('all');
  const [mappingStatusFilter, setMappingStatusFilter] = useState<MappingStatusFilter>('all');
  const [layoutMode, setLayoutMode] = useState<'cards' | 'table'>(() => {
    try {
      const saved = localStorage.getItem('kitchen_recipes_layout_mode');
      return saved === 'table' ? 'table' : 'cards';
    } catch {
      return 'cards';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('kitchen_recipes_layout_mode', layoutMode);
    } catch {
      // ignore storage failure
    }
  }, [layoutMode]);

  // Bulk Action & Selection Mode State
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedDishIds, setSelectedDishIds] = useState<Set<string>>(new Set());
  const [selectedSubRecipeIds, setSelectedSubRecipeIds] = useState<Set<string>>(new Set());
  const [showTargetFcBar, setShowTargetFcBar] = useState(false);
  const [bulkTargetFcInput, setBulkTargetFcInput] = useState<string>('32');
  const [isBulkApplying, setIsBulkApplying] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<{ type: 'success' | 'info' | 'error'; message: string } | null>(null);
  const [expandedCostReviewIds, setExpandedCostReviewIds] = useState<Set<string>>(new Set());
  const [expandedIngredientsIds, setExpandedIngredientsIds] = useState<Set<string>>(new Set());

  const toggleCostReviewExpanded = (reviewKey: string) => {
    setExpandedCostReviewIds(prev => {
      const next = new Set(prev);
      if (next.has(reviewKey)) {
        next.delete(reviewKey);
      } else {
        next.add(reviewKey);
      }
      return next;
    });
  };

  const toggleIngredientsExpanded = (cardKey: string) => {
    setExpandedIngredientsIds(prev => {
      const next = new Set(prev);
      if (next.has(cardKey)) {
        next.delete(cardKey);
      } else {
        next.add(cardKey);
      }
      return next;
    });
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (filterContainerRef.current && !filterContainerRef.current.contains(e.target as Node)) {
        setIsFilterOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Edit / Create Modal State (supports both Menu Dishes & Prep / Sub-Recipes)
  const [editingMode, setEditingMode] = useState<'dish' | 'sub_recipe'>('dish');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedSubRecipe, setSelectedSubRecipe] = useState<KitchenMasterRecipe | null>(null);
  const [subRecipeName, setSubRecipeName] = useState('');
  const [subRecipeCategory, setSubRecipeCategory] = useState('Prep & Sub-Recipes');
  const [subRecipeYieldQty, setSubRecipeYieldQty] = useState<number>(1);
  const [subRecipeYieldUnit, setSubRecipeYieldUnit] = useState<string>('batch');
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

  const effectiveHierarchy = useMemo(() => {
    if (menuHierarchy && Array.isArray(menuHierarchy.departments) && menuHierarchy.departments.length > 0) {
      const { cleaned } = sanitizeMenuHierarchyForTenant(menuHierarchy, products || [], restaurantId);
      return cleaned || menuHierarchy;
    }
    return getInitialHierarchyForTenant(restaurantId);
  }, [menuHierarchy, products, restaurantId]);

  const categoryToDepartment = useMemo(() => {
    const map = new Map<string, string>();
    const catsObj = effectiveHierarchy?.categories || {};
    Object.entries(catsObj).forEach(([dept, catList]) => {
      if (Array.isArray(catList)) {
        catList.forEach(c => {
          const key = String(c || '').trim().toLowerCase();
          if (key && !map.has(key)) map.set(key, dept);
        });
      }
    });
    return map;
  }, [effectiveHierarchy]);

  const rootDepartments = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    const addDept = (d?: string) => {
      const clean = String(d || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(clean);
      }
    };
    (effectiveHierarchy?.departments || []).forEach(addDept);
    menuItems.forEach(item => addDept(item.department));
    return list;
  }, [effectiveHierarchy, menuItems]);

  const resolveDishDepartment = (item: Product): string => {
    const rawDept = String(item.department || '').trim();
    if (rawDept) {
      const matched = rootDepartments.find(d => d.toLowerCase() === rawDept.toLowerCase());
      return matched || rawDept;
    }
    const catKey = String(item.category || '').trim().toLowerCase();
    const mapped = categoryToDepartment.get(catKey);
    if (mapped) return mapped;
    return item.orderRoutingStation === 'bar' || item.itemType === 'beverage' ? 'Drink' : 'Food';
  };

  const masterRecipesById = useMemo(() => {
    const map = new Map<string, KitchenMasterRecipe>();
    (masterRecipes || []).forEach(r => map.set(r.id, r));
    return map;
  }, [masterRecipes]);

  const getIngredientRowWarnings = (ing: RecipeIngredient): string[] => {
    const warns: string[] = [];
    const u = normalizeUnitSymbol(ing.unit);
    if (ing.uomMissing || !u) {
      warns.push(`Missing UOM on "${ing.ingredientName}"`);
    }
    if (ing.ingredientType === 'sub_recipe') {
      const sub = masterRecipesById.get(ing.ingredientId);
      if (!sub) {
        warns.push(`Sub-recipe "${ing.ingredientName}" not found`);
      } else {
        if (sub.yieldMissing || !sub.yieldQuantity || sub.yieldQuantity <= 0 || !normalizeUnitSymbol(sub.yieldUnit)) {
          warns.push(`Prep "${sub.name}" needs Batch Yield`);
        } else if (u && getUnitConversionFactor(u, sub.yieldUnit) === null) {
          warns.push(`Unit "${u}" ≠ "${sub.name}" yield unit (${sub.yieldUnit})`);
        }
      }
    } else if (!ing.ingredientId) {
      warns.push(`"${ing.ingredientName}" not linked to Pantry Stock`);
    }
    return warns;
  };

  const getSubRecipeWarnings = (sub: KitchenMasterRecipe): string[] => {
    const warns: string[] = [];
    if (sub.yieldMissing || !sub.yieldQuantity || sub.yieldQuantity <= 0 || !normalizeUnitSymbol(sub.yieldUnit)) {
      warns.push('Batch Yield missing — set actual yield qty & unit to enable cost/yield & auto-deduction.');
    }
    (sub.ingredients || []).forEach(ing => {
      warns.push(...getIngredientRowWarnings(ing));
    });
    return Array.from(new Set(warns));
  };

  const getDishWarnings = (dish: Product): string[] => {
    const warns: string[] = [];
    if (Number(dish.retailPrice || 0) <= 0) {
      warns.push('Selling price is Rs. 0 (Draft Menu Item)');
    }
    (dish.recipeIngredients || []).forEach(ing => {
      warns.push(...getIngredientRowWarnings(ing));
    });
    (dish.portionRecipes || []).forEach(pr => {
      (pr.ingredients || []).forEach(ing => {
        warns.push(...getIngredientRowWarnings(ing));
      });
    });
    return Array.from(new Set(warns));
  };

  const hasDishMappedIngredients = (dish: Product): boolean =>
    (dish.recipeIngredients || []).length > 0 ||
    (dish.portionRecipes || []).some(pr => (pr.ingredients || []).length > 0);

  const baseSubRecipes = useMemo(() => {
    if (viewTab === 'menu') return [];
    const q = String(searchTerm || '').toLowerCase();
    const deptFilterLower = departmentFilter.toLowerCase();
    return (masterRecipes || []).filter(sr => {
      const matchSearch =
        String(sr.name || '').toLowerCase().includes(q) ||
        String(sr.category || '').toLowerCase().includes(q) ||
        (sr.ingredients || []).some(i => String(i.ingredientName || '').toLowerCase().includes(q));
      const matchCat = categoryFilter === 'all' || sr.category === categoryFilter;
      const srCatLower = String(sr.category || '').trim().toLowerCase();
      const mappedDept = categoryToDepartment.get(srCatLower) || '';
      const matchDept =
        departmentFilter === 'all' ||
        mappedDept.toLowerCase() === deptFilterLower ||
        srCatLower === deptFilterLower;
      return matchSearch && matchCat && matchDept;
    });
  }, [masterRecipes, searchTerm, categoryFilter, departmentFilter, viewTab, categoryToDepartment]);

  const baseMenuItems = useMemo(() => {
    if (viewTab === 'sub_recipes') return [];
    const q = String(searchTerm || '').toLowerCase();
    const deptFilterLower = departmentFilter.toLowerCase();
    return menuItems.filter(item => {
      const matchSearch =
        String(item.name || '').toLowerCase().includes(q) ||
        String(item.category || '').toLowerCase().includes(q) ||
        (item.recipeIngredients || []).some(i => String(i.ingredientName || '').toLowerCase().includes(q));
      const matchCat = categoryFilter === 'all' || item.category === categoryFilter;
      const itemDept = resolveDishDepartment(item);
      const matchDept =
        departmentFilter === 'all' || itemDept.toLowerCase() === deptFilterLower;
      return matchSearch && matchCat && matchDept;
    });
  }, [menuItems, searchTerm, categoryFilter, departmentFilter, viewTab, rootDepartments, categoryToDepartment]);

  const costLookups = useMemo(() => {
    const rawProductStocks = (products || []).filter(
      p => p.itemType === 'raw_ingredient' || (!p.itemType && String(p.category || '').toLowerCase().includes('raw'))
    );
    return buildCostLookupMaps(stockItems || [], rawProductStocks, masterRecipes || []);
  }, [stockItems, products, masterRecipes]);

  const getSubRecipeCostReview = (sub: KitchenMasterRecipe) =>
    detectRecipeCostChanges({
      ingredients: sub.ingredients || [],
      lookups: costLookups
    });

  const getDishCostReview = (dish: Product) =>
    detectRecipeCostChanges({
      ingredients: dish.recipeIngredients || [],
      portionRecipes: dish.portionRecipes,
      lookups: costLookups
    });

  const mappingStatusCounts = useMemo(() => {
    let mapped = 0;
    let unmapped = 0;
    let needsReview = 0;

    baseSubRecipes.forEach(sr => {
      const hasWarns = getSubRecipeWarnings(sr).length > 0;
      const hasCostUpdates = getSubRecipeCostReview(sr).changes.length > 0;
      const hasReview = hasWarns || hasCostUpdates;
      const hasIngredients = (sr.ingredients || []).length > 0;
      if (hasReview) needsReview += 1;
      if (!hasIngredients) unmapped += 1;
      else if (!hasReview) mapped += 1;
    });

    baseMenuItems.forEach(item => {
      const hasWarns = getDishWarnings(item).length > 0;
      const hasCostUpdates = getDishCostReview(item).changes.length > 0;
      const hasReview = hasWarns || hasCostUpdates;
      const hasIngredients = hasDishMappedIngredients(item);
      if (hasReview) needsReview += 1;
      if (!hasIngredients) unmapped += 1;
      else if (!hasReview) mapped += 1;
    });

    return {
      all: baseSubRecipes.length + baseMenuItems.length,
      mapped,
      unmapped,
      needsReview
    };
  }, [baseSubRecipes, baseMenuItems, masterRecipesById, costLookups]);

  const filteredSubRecipes = useMemo(() => {
    const list = baseSubRecipes.filter(sr => {
      if (mappingStatusFilter === 'all') return true;
      const hasWarns = getSubRecipeWarnings(sr).length > 0;
      const hasCostUpdates = getSubRecipeCostReview(sr).changes.length > 0;
      const hasReview = hasWarns || hasCostUpdates;
      const hasIngredients = (sr.ingredients || []).length > 0;
      if (mappingStatusFilter === 'mapped') return hasIngredients && !hasReview;
      if (mappingStatusFilter === 'unmapped') return !hasIngredients;
      return hasReview;
    });

    if (sortBy === 'name_asc') {
      return [...list].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    }
    if (sortBy === 'name_desc') {
      return [...list].sort((a, b) => String(b.name || '').localeCompare(String(a.name || '')));
    }
    if (sortBy === 'cost_desc') {
      return [...list].sort((a, b) => Number(b.totalCost || 0) - Number(a.totalCost || 0));
    }
    return list;
  }, [baseSubRecipes, mappingStatusFilter, sortBy, masterRecipesById, costLookups]);

  const filteredMenuItems = useMemo(() => {
    const list = baseMenuItems.filter(item => {
      if (mappingStatusFilter === 'all') return true;
      const hasWarns = getDishWarnings(item).length > 0;
      const hasCostUpdates = getDishCostReview(item).changes.length > 0;
      const hasReview = hasWarns || hasCostUpdates;
      const hasIngredients = hasDishMappedIngredients(item);
      if (mappingStatusFilter === 'mapped') return hasIngredients && !hasReview;
      if (mappingStatusFilter === 'unmapped') return !hasIngredients;
      return hasReview;
    });

    const getCost = (d: Product) => (d.recipeIngredients || []).reduce((s, i) => s + Number(i.totalCost || 0), 0);
    const getFc = (d: Product) => (Number(d.retailPrice || 0) > 0 ? (getCost(d) / Number(d.retailPrice)) * 100 : -1);

    if (sortBy === 'name_asc') {
      return [...list].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    }
    if (sortBy === 'name_desc') {
      return [...list].sort((a, b) => String(b.name || '').localeCompare(String(a.name || '')));
    }
    if (sortBy === 'fc_desc') {
      return [...list].sort((a, b) => getFc(b) - getFc(a));
    }
    if (sortBy === 'fc_asc') {
      return [...list].sort((a, b) => {
        const fa = getFc(a);
        const fb = getFc(b);
        if (fa < 0 && fb < 0) return 0;
        if (fa < 0) return 1;
        if (fb < 0) return -1;
        return fa - fb;
      });
    }
    if (sortBy === 'cost_desc') {
      return [...list].sort((a, b) => getCost(b) - getCost(a));
    }
    return list;
  }, [baseMenuItems, mappingStatusFilter, sortBy, masterRecipesById, costLookups]);

  const handleAcceptDishCostChange = async (dish: Product) => {
    try {
      const { dishUpdates } = recalculateBatchRecipeCosts({
        selectedDishes: [dish],
        selectedSubRecipes: [],
        stockItems: stockItems || [],
        allProducts: products || [],
        allMasterRecipes: masterRecipes || []
      });
      if (dishUpdates.length > 0) {
        await updateProduct(dish.id, dishUpdates[0].updates);
        setBulkFeedback({
          type: 'success',
          message: `Updated recipe costs for ${dish.name} from latest pantry prices.`
        });
      }
    } catch {
      setBulkFeedback({
        type: 'error',
        message: `Could not update costs for ${dish.name}.`
      });
    }
  };

  const handleDismissDishCostChange = async (dish: Product) => {
    try {
      const nextIngredients = dismissIngredientsCostChanges(dish.recipeIngredients || [], costLookups);
      const nextPortions = dish.portionRecipes
        ? dish.portionRecipes.map(pr => ({
            ...pr,
            ingredients: dismissIngredientsCostChanges(pr.ingredients || [], costLookups)
          }))
        : undefined;
      await updateProduct(dish.id, {
        recipeIngredients: nextIngredients,
        ...(nextPortions ? { portionRecipes: nextPortions } : {})
      });
      setBulkFeedback({
        type: 'info',
        message: `Kept current recipe cost for ${dish.name}.`
      });
    } catch {
      setBulkFeedback({
        type: 'error',
        message: `Could not dismiss price update for ${dish.name}.`
      });
    }
  };

  const handleAcceptSubRecipeCostChange = async (sub: KitchenMasterRecipe) => {
    try {
      const { subRecipeUpdates } = recalculateBatchRecipeCosts({
        selectedDishes: [],
        selectedSubRecipes: [sub],
        stockItems: stockItems || [],
        allProducts: products || [],
        allMasterRecipes: masterRecipes || []
      });
      if (subRecipeUpdates.length > 0) {
        await updateMasterRecipe(sub.id, subRecipeUpdates[0].updates);
        setBulkFeedback({
          type: 'success',
          message: `Updated prep batch cost for ${sub.name}.`
        });
      }
    } catch {
      setBulkFeedback({
        type: 'error',
        message: `Could not update prep batch cost for ${sub.name}.`
      });
    }
  };

  const handleDismissSubRecipeCostChange = async (sub: KitchenMasterRecipe) => {
    try {
      const nextIngredients = dismissIngredientsCostChanges(sub.ingredients || [], costLookups);
      await updateMasterRecipe(sub.id, { ingredients: nextIngredients });
      setBulkFeedback({
        type: 'info',
        message: `Kept current prep batch cost for ${sub.name}.`
      });
    } catch {
      setBulkFeedback({
        type: 'error',
        message: `Could not dismiss price update for ${sub.name}.`
      });
    }
  };

  const selectedDishesList = useMemo(
    () => menuItems.filter(d => selectedDishIds.has(d.id)),
    [menuItems, selectedDishIds]
  );

  const selectedSubRecipesList = useMemo(
    () => (masterRecipes || []).filter(s => selectedSubRecipeIds.has(s.id)),
    [masterRecipes, selectedSubRecipeIds]
  );

  const selectedCount = selectedDishesList.length + selectedSubRecipesList.length;
  const visibleCount = filteredSubRecipes.length + filteredMenuItems.length;

  const allVisibleSelected =
    visibleCount > 0 &&
    filteredSubRecipes.every(s => selectedSubRecipeIds.has(s.id)) &&
    filteredMenuItems.every(d => selectedDishIds.has(d.id));

  const toggleDishSelection = (id: string) => {
    setSelectedDishIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSubRecipeSelection = (id: string) => {
    setSelectedSubRecipeIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setIsSelectionMode(true);
    setSelectedSubRecipeIds(prev => {
      const next = new Set(prev);
      filteredSubRecipes.forEach(s => next.add(s.id));
      return next;
    });
    setSelectedDishIds(prev => {
      const next = new Set(prev);
      filteredMenuItems.forEach(d => next.add(d.id));
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedDishIds(new Set());
    setSelectedSubRecipeIds(new Set());
  };

  const handleExitSelectionMode = () => {
    setIsSelectionMode(false);
    setShowTargetFcBar(false);
    handleClearSelection();
  };

  const handleBulkRecalculateCosts = async () => {
    if (selectedCount === 0) {
      setIsSelectionMode(true);
      setBulkFeedback({
        type: 'info',
        message: 'Select recipes below (or click Select All) then click Recalculate Costs.'
      });
      return;
    }
    setIsBulkApplying(true);
    try {
      const { dishUpdates, subRecipeUpdates } = recalculateBatchRecipeCosts({
        selectedDishes: selectedDishesList,
        selectedSubRecipes: selectedSubRecipesList,
        stockItems: stockItems || [],
        allProducts: products || [],
        allMasterRecipes: masterRecipes || []
      });

      for (const sr of subRecipeUpdates) {
        await updateMasterRecipe(sr.id, sr.updates);
      }
      if (dishUpdates.length > 0) {
        await updateProductsBatch(dishUpdates);
      }

      const parts: string[] = [];
      if (dishUpdates.length > 0) parts.push(`${dishUpdates.length} menu dish${dishUpdates.length === 1 ? '' : 'es'}`);
      if (subRecipeUpdates.length > 0) parts.push(`${subRecipeUpdates.length} prep recipe${subRecipeUpdates.length === 1 ? '' : 's'}`);
      setBulkFeedback({
        type: 'success',
        message: `Recalculated costs from latest pantry prices for ${parts.join(' and ')}.`
      });
    } catch {
      setBulkFeedback({
        type: 'error',
        message: 'Could not recalculate recipe costs. Please try again.'
      });
    } finally {
      setIsBulkApplying(false);
    }
  };

  const handleBulkApplyTargetFc = async () => {
    if (selectedCount === 0) {
      setIsSelectionMode(true);
      setShowTargetFcBar(true);
      setBulkFeedback({
        type: 'info',
        message: 'Select recipes below and enter a Target Food Cost % to apply.'
      });
      return;
    }
    const parsedPct = parseFloat(bulkTargetFcInput);
    if (!Number.isFinite(parsedPct) || parsedPct < 1 || parsedPct > 95) {
      setBulkFeedback({
        type: 'error',
        message: 'Enter a valid Target Food Cost % between 1 and 95.'
      });
      return;
    }
    const cleanPct = Math.round(parsedPct * 10) / 10;
    setIsBulkApplying(true);
    try {
      if (selectedDishesList.length > 0) {
        await updateProductsBatch(
          selectedDishesList.map(d => ({
            id: d.id,
            updates: { targetFoodCostPercent: cleanPct }
          }))
        );
      }
      for (const sr of selectedSubRecipesList) {
        await updateMasterRecipe(sr.id, { targetFoodCostPercent: cleanPct });
      }
      setShowTargetFcBar(false);
      setBulkFeedback({
        type: 'success',
        message: `Set Target Food Cost % to ${cleanPct}% on ${selectedCount} selected recipe${selectedCount === 1 ? '' : 's'}.`
      });
    } catch {
      setBulkFeedback({
        type: 'error',
        message: 'Could not update Target Food Cost %. Please try again.'
      });
    } finally {
      setIsBulkApplying(false);
    }
  };

  const handleBulkExportSelected = () => {
    if (selectedCount === 0) {
      setIsSelectionMode(true);
      setBulkFeedback({
        type: 'info',
        message: 'Select the recipes you want to export, then click Export Selected.'
      });
      return;
    }
    const ok = downloadRecipesFile(
      selectedDishesList,
      stockItems || [],
      'xlsx',
      selectedSubRecipesList
    );
    if (ok) {
      setBulkFeedback({
        type: 'success',
        message: `Exported ${selectedCount} selected recipe${selectedCount === 1 ? '' : 's'} to Excel.`
      });
    } else {
      setBulkFeedback({
        type: 'error',
        message: 'No exportable recipe data found for the current selection.'
      });
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    const deptFilterLower = departmentFilter.toLowerCase();
    menuItems.forEach(m => {
      if (!m.category) return;
      if (departmentFilter === 'all' || resolveDishDepartment(m).toLowerCase() === deptFilterLower) {
        set.add(m.category);
      }
    });
    (masterRecipes || []).forEach(sr => {
      if (!sr.category) return;
      if (departmentFilter === 'all') {
        set.add(sr.category);
      } else {
        const mappedDept = categoryToDepartment.get(String(sr.category || '').trim().toLowerCase()) || '';
        if (mappedDept.toLowerCase() === deptFilterLower) {
          set.add(sr.category);
        }
      }
    });
    return Array.from(set);
  }, [menuItems, masterRecipes, departmentFilter, rootDepartments, categoryToDepartment]);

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

  // Unified deduplicated ingredient catalog (Pantry Stock + Prep/Sub-Recipes + existing saved recipe ingredients)
  const ingredientCatalog = useMemo<IngredientCatalogOption[]>(() => {
    const map = new Map<string, IngredientCatalogOption>();
    const usageByMenu = new Map<string, Set<string>>();

    // Register Prep / Sub-Recipes (cannot link self when editing a sub-recipe)
    (masterRecipes || []).forEach(sr => {
      if (editingMode === 'sub_recipe' && selectedSubRecipe && sr.id === selectedSubRecipe.id) return;
      const key = `sub::${normalizeIngredientKey(sr.name)}`;
      if (!sr.name?.trim()) return;
      const yieldUnitNorm = normalizeUnitSymbol(sr.yieldUnit) || sr.yieldUnit || 'batch';
      map.set(key, {
        id: sr.id,
        name: sr.name.trim(),
        category: sr.category || 'Prep & Sub-Recipes',
        unit: yieldUnitNorm,
        costPrice: Number(sr.costPerYieldUnit || 0),
        currentStock: 0,
        entryType: 'sub_recipe',
        isStockItem: false,
        usedInMenusCount: 0
      });
    });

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
        entryType: 'stock',
        isStockItem: true,
        usedInMenusCount: 0
      });
    });

    const registerIngredientRef = (ing: RecipeIngredient, menuId: string) => {
      const name = String(ing.ingredientName || '').trim();
      const nameKey = normalizeIngredientKey(name);
      if (!nameKey) return;

      if (!usageByMenu.has(nameKey)) usageByMenu.set(nameKey, new Set<string>());
      usageByMenu.get(nameKey)!.add(menuId);

      if (ing.ingredientType === 'sub_recipe' || map.has(`sub::${nameKey}`)) return;

      if (!map.has(nameKey)) {
        const normUnit = normalizeUnitSymbol(ing.stockUnit || ing.unit) || ing.unit || '';
        map.set(nameKey, {
          id: ing.ingredientId || '',
          name,
          category: ing.category || 'Kitchen Ingredients',
          unit: normUnit || 'g',
          costPrice: Number(ing.costPerUnit || 0),
          currentStock: 0,
          entryType: 'stock',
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
    const draftMenuId = selectedProduct?.id || selectedSubRecipe?.id || '__draft__';
    activeRecipe.forEach(ing => registerIngredientRef(ing, draftMenuId));
    portionRecipes.forEach(pr => pr.ingredients.forEach(ing => registerIngredientRef(ing, draftMenuId)));

    return Array.from(map.values())
      .map(opt => ({
        ...opt,
        usedInMenusCount: usageByMenu.get(normalizeIngredientKey(opt.name))?.size || 0
      }))
      .sort((a, b) => {
        if (a.entryType !== b.entryType) return a.entryType === 'sub_recipe' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [rawIngredients, masterRecipes, menuItems, editingMode, selectedProduct?.id, selectedSubRecipe, activeRecipe, portionRecipes]);

  const handleOpenEditRecipe = (product: Product) => {
    if (!canUpdateRecipes) return;
    setEditingMode('dish');
    setSelectedProduct(product);
    setSelectedSubRecipe(null);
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

  const handleOpenSubRecipeModal = (sub?: KitchenMasterRecipe) => {
    if (!canUpdateRecipes) return;
    setEditingMode('sub_recipe');
    setSelectedProduct(null);
    setSelectedSubRecipe(sub || null);
    setSubRecipeName(sub?.name || '');
    setSubRecipeCategory(sub?.category || 'Prep & Sub-Recipes');
    setSubRecipeYieldQty(sub?.yieldQuantity || 1);
    setSubRecipeYieldUnit(normalizeUnitSymbol(sub?.yieldUnit) || sub?.yieldUnit || 'kg');
    setActiveRecipe(sub?.ingredients ? sub.ingredients.map(i => ({ ...i })) : []);
    setPortionRecipes([]);
    setActivePortionTab('standard');
    setTargetFoodCostPct(sub?.targetFoodCostPercent || 25);
    setModalSellingPrice(0);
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

  const COMMON_CUSTOM_UNITS = ['g', 'kg', 'ml', 'L', 'pcs', 'portion', 'pack', 'batch'];

  const handleAddIngredientRow = () => {
    const newRow: RecipeIngredient = {
      ingredientId: '',
      ingredientName: '',
      ingredientType: 'stock',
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
        ingredientType: option.entryType,
        category: option.category,
        unit: preferredUnit,
        stockUnit: option.unit,
        costPerUnit: resolvedUnitCost,
        totalCost: nextTotalCost,
        uomMissing: false,
        warningNote: undefined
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
          ingredientType: 'stock',
          stockUnit: '',
          category: 'Kitchen Ingredients',
          ingredientName: name
        };
      }
      return updated;
    });
  };

  const handleUnitChange = (index: number, newUnit: string) => {
    const cleanNewUnit = normalizeUnitSymbol(newUnit) || newUnit;
    setDisplayedIngredients(prev => {
      const updated = [...prev];
      const row = updated[index];
      const raw = row.ingredientId ? rawIngredients.find(r => r.id === row.ingredientId) : undefined;
      const sub = row.ingredientId ? masterRecipesById.get(row.ingredientId) : undefined;
      const qty = Number(row.quantityRequired || 0);

      if (!cleanNewUnit) {
        updated[index] = {
          ...row,
          unit: '',
          uomMissing: true,
          warningNote: 'Missing UOM — assign unit before stock deduction'
        };
        return updated;
      }

      const unitCost = sub
        ? computeRecipeUnitCostFromStock(sub.costPerYieldUnit || 0, sub.yieldUnit, cleanNewUnit)
        : raw
        ? computeRecipeUnitCostFromStock(raw.costPrice || 0, raw.unit, cleanNewUnit)
        : computeRecipeUnitCostFromStock(row.costPerUnit || 0, row.unit || cleanNewUnit, cleanNewUnit);

      const nextTotal =
        unitCost > 0
          ? Number((unitCost * qty).toFixed(4))
          : Number(row.totalCost || 0);
      updated[index] = {
        ...row,
        unit: cleanNewUnit,
        stockUnit: sub?.yieldUnit || raw?.unit || row.stockUnit,
        costPerUnit: unitCost > 0 ? unitCost : (qty > 0 && nextTotal > 0 ? Number((nextTotal / qty).toFixed(6)) : 0),
        totalCost: nextTotal,
        uomMissing: false,
        warningNote: undefined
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
    if (editingMode === 'dish' && !selectedProduct) return;
    if (editingMode === 'sub_recipe' && !subRecipeName.trim()) return;

    const cleanedActiveRecipe = activeRecipe
      .filter(ing => String(ing.ingredientName || '').trim().length > 0)
      .map(ing => {
        const normU = normalizeUnitSymbol(ing.unit);
        const missingUom = Boolean(ing.uomMissing || !normU);
        return {
          ...ing,
          ingredientName: ing.ingredientName.trim(),
          unit: missingUom ? '' : normU,
          uomMissing: missingUom || undefined,
          warningNote: missingUom ? 'Missing UOM — assign unit before stock deduction' : undefined
        };
      });

    const cleanedPortionRecipes = portionRecipes.map(pr => ({
      ...pr,
      ingredients: pr.ingredients
        .filter(ing => String(ing.ingredientName || '').trim().length > 0)
        .map(ing => {
          const normU = normalizeUnitSymbol(ing.unit);
          const missingUom = Boolean(ing.uomMissing || !normU);
          return {
            ...ing,
            ingredientName: ing.ingredientName.trim(),
            unit: missingUom ? '' : normU,
            uomMissing: missingUom || undefined,
            warningNote: missingUom ? 'Missing UOM — assign unit before stock deduction' : undefined
          };
        })
    }));

    // Build lookup of existing Pantry Stock items (case-insensitive by name and by id)
    const stockById = new Map<string, StockItem>();
    const stockByKey = new Map<string, StockItem>();
    stockItems.forEach(s => {
      stockById.set(s.id, s);
      const key = normalizeIngredientKey(s.name);
      if (key && !stockByKey.has(key)) stockByKey.set(key, s);
    });

    // Collect brand-new typed raw ingredients ONLY when UOM is known (never auto-guess units for blank UOM!)
    const newStockDraftsByKey = new Map<string, Omit<StockItem, 'id' | 'createdAt' | 'updatedAt'>>();
    const allIngredientRows = [
      ...cleanedActiveRecipe,
      ...cleanedPortionRecipes.flatMap(pr => pr.ingredients)
    ];

    allIngredientRows.forEach(ing => {
      if (ing.ingredientType === 'sub_recipe') return;
      const key = normalizeIngredientKey(ing.ingredientName);
      if (!key) return;
      if (ing.uomMissing || !normalizeUnitSymbol(ing.unit)) return;

      const subByName = masterRecipes.find(r => normalizeIngredientKey(r.name) === key);
      if (subByName) return;

      const existing = (ing.ingredientId ? stockById.get(ing.ingredientId) : undefined) || stockByKey.get(key);
      if (!existing && !newStockDraftsByKey.has(key)) {
        const normRecipeUnit = normalizeUnitSymbol(ing.unit);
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
      if (ing.ingredientType === 'sub_recipe') {
        const matchedSub =
          (ing.ingredientId ? masterRecipesById.get(ing.ingredientId) : undefined) ||
          masterRecipes.find(r => normalizeIngredientKey(r.name) === normalizeIngredientKey(ing.ingredientName));
        if (matchedSub) {
          return {
            ...ing,
            ingredientId: matchedSub.id,
            ingredientName: matchedSub.name,
            ingredientType: 'sub_recipe',
            category: matchedSub.category || ing.category,
            stockUnit: normalizeUnitSymbol(matchedSub.yieldUnit) || matchedSub.yieldUnit
          };
        }
        return ing;
      }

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
        ingredientType: 'stock',
        category: matched.category || ing.category,
        stockUnit: normalizeUnitSymbol(matched.unit) || matched.unit
      };
    };

    const resolvedActiveRecipe = cleanedActiveRecipe.map(resolveCanonicalIngredient);
    const resolvedPortionRecipes = cleanedPortionRecipes.map(pr => ({
      ...pr,
      ingredients: pr.ingredients.map(resolveCanonicalIngredient)
    }));

    const cleanedStandardCost = Number(
      resolvedActiveRecipe.reduce((sum, item) => sum + Number(item.totalCost || 0), 0).toFixed(2)
    );

    if (editingMode === 'sub_recipe') {
      const cleanYieldQty = Number(subRecipeYieldQty || 0);
      const cleanYieldUnit = normalizeUnitSymbol(subRecipeYieldUnit) || subRecipeYieldUnit || 'batch';
      const yieldMissing = !(cleanYieldQty > 0) || !cleanYieldUnit;
      const safeYield = cleanYieldQty > 0 ? cleanYieldQty : 1;
      const costPerYieldUnit = Number((cleanedStandardCost / safeYield).toFixed(4));
      const warns: string[] = [];
      if (yieldMissing) {
        warns.push('Batch Yield missing — set actual yield qty & unit.');
      }
      resolvedActiveRecipe.forEach(r => warns.push(...getIngredientRowWarnings(r)));

      const payload = {
        name: subRecipeName.trim(),
        category: subRecipeCategory.trim() || 'Prep & Sub-Recipes',
        type: 'batch_base' as const,
        yieldQuantity: safeYield,
        yieldUnit: cleanYieldUnit,
        yieldMissing,
        ingredients: resolvedActiveRecipe,
        totalCost: cleanedStandardCost,
        costPerYieldUnit,
        targetFoodCostPercent: targetFoodCostPct,
        warnings: Array.from(new Set(warns)),
        needsReview: warns.length > 0
      };

      if (selectedSubRecipe) {
        await updateMasterRecipe(selectedSubRecipe.id, payload);
      } else {
        await addMasterRecipe(payload);
      }
      setIsEditModalOpen(false);
      return;
    }

    if (!selectedProduct) return;

    const patch: Partial<Product> = {
      recipeIngredients: resolvedActiveRecipe,
      portionRecipes: resolvedPortionRecipes,
      targetFoodCostPercent: targetFoodCostPct,
      costPrice: cleanedStandardCost > 0 ? cleanedStandardCost : 0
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
        <div className="shrink-0">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2.5 whitespace-nowrap">
            <BookOpen className="w-5 h-5 text-blue-600 shrink-0" />
            <span>Recipe BOM</span>
          </h1>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap sm:justify-end">
          {menuAvgFoodCostPercent > 0 && (
            <div className="px-3.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs whitespace-nowrap">
              <span className="text-amber-700 dark:text-amber-300">Avg Food Cost:</span>{' '}
              <strong className="text-amber-900 dark:text-amber-100">{menuAvgFoodCostPercent}%</strong>
            </div>
          )}
          {canUpdateRecipes && (
            <>
              <button
                type="button"
                onClick={() => handleOpenSubRecipeModal()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>New Prep</span>
              </button>
              <button
                type="button"
                onClick={() => setShowBulkModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>Bulk Import</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filter Bar + Type Tabs */}
      <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <div
              role="group"
              aria-label="View layout"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0"
            >
              <button
                type="button"
                onClick={() => setLayoutMode('cards')}
                title="Card View"
                aria-label="Card View"
                aria-pressed={layoutMode === 'cards'}
                className={`inline-flex items-center justify-center p-1.5 rounded-md transition-colors cursor-pointer ${
                  layoutMode === 'cards'
                    ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('table')}
                title="Table View"
                aria-label="Table View"
                aria-pressed={layoutMode === 'table'}
                className={`inline-flex items-center justify-center p-1.5 rounded-md transition-colors cursor-pointer ${
                  layoutMode === 'table'
                    ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search dish, prep recipe, or ingredient..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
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

            <div ref={filterContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setIsFilterOpen(prev => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  departmentFilter !== 'all' || sortBy !== 'default'
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>Filter</span>
                {(departmentFilter !== 'all' || sortBy !== 'default') && (
                  <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-3xs font-bold">
                    {(departmentFilter !== 'all' ? 1 : 0) + (sortBy !== 'default' ? 1 : 0)}
                  </span>
                )}
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isFilterOpen ? 'rotate-180' : ''}`} />
              </button>

              {isFilterOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-64 z-40 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-3xs font-bold uppercase tracking-wider text-slate-500">
                      Filter &amp; Sort
                    </span>
                    {(departmentFilter !== 'all' || sortBy !== 'default') && (
                      <button
                        type="button"
                        onClick={() => {
                          setDepartmentFilter('all');
                          setSortBy('default');
                        }}
                        className="text-3xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="block text-3xs font-semibold text-slate-600 dark:text-slate-300">
                      Root Department
                    </label>
                    <select
                      value={departmentFilter}
                      onChange={(e) => {
                        setDepartmentFilter(e.target.value);
                        setCategoryFilter('all');
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium"
                    >
                      <option value="all">All Departments</option>
                      {rootDepartments.map(dept => (
                        <option key={dept} value={dept}>{dept}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-3xs font-semibold text-slate-600 dark:text-slate-300">
                      Sort Order
                    </label>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as any)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium"
                    >
                      <option value="default">Default Order</option>
                      <option value="name_asc">Name (A → Z)</option>
                      <option value="name_desc">Name (Z → A)</option>
                      <option value="fc_desc">Food Cost % (High → Low)</option>
                      <option value="fc_asc">Food Cost % (Low → High)</option>
                      <option value="cost_desc">Recipe Cost (High → Low)</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            {canUpdateRecipes && (
              <label
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-colors whitespace-nowrap select-none ${
                  isSelectionMode
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isSelectionMode}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setIsSelectionMode(true);
                    } else {
                      handleExitSelectionMode();
                    }
                  }}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                />
                <span>Bulk Action</span>
                {selectedCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-3xs font-bold">
                    {selectedCount}
                  </span>
                )}
              </label>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setViewTab('all')}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                viewTab === 'all'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              All ({menuItems.length + masterRecipes.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('menu')}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                viewTab === 'menu'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              Menu Dishes ({menuItems.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('sub_recipes')}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1 ${
                viewTab === 'sub_recipes'
                  ? 'bg-purple-600 text-white'
                  : 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200/70 dark:border-purple-800'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>Prep &amp; Sub-Recipes ({masterRecipes.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-3xs font-bold uppercase tracking-wider text-slate-400 mr-0.5">
              Mapping Status:
            </span>
            <button
              type="button"
              onClick={() => setMappingStatusFilter('all')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                mappingStatusFilter === 'all'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              All ({mappingStatusCounts.all})
            </button>
            <button
              type="button"
              onClick={() => setMappingStatusFilter('mapped')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1 ${
                mappingStatusFilter === 'mapped'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800'
              }`}
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>Mapped ({mappingStatusCounts.mapped})</span>
            </button>
            <button
              type="button"
              onClick={() => setMappingStatusFilter('unmapped')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                mappingStatusFilter === 'unmapped'
                  ? 'bg-slate-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              Unmapped ({mappingStatusCounts.unmapped})
            </button>
            <button
              type="button"
              onClick={() => setMappingStatusFilter('needs_review')}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1 ${
                mappingStatusFilter === 'needs_review'
                  ? 'bg-amber-600 text-white'
                  : mappingStatusCounts.needsReview > 0
                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
              }`}
            >
              <AlertTriangle className="w-3 h-3" />
              <span>Needs Review ({mappingStatusCounts.needsReview})</span>
            </button>
          </div>
        </div>
      </div>

      {/* Bulk Action Selection Bar */}
      {isSelectionMode && canUpdateRecipes && (
        <div className="bg-blue-50/80 dark:bg-blue-950/35 border border-blue-200 dark:border-blue-800/80 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold">
              {selectedCount} Selected
            </span>
            <label
              className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border font-semibold transition-colors select-none ${
                visibleCount === 0
                  ? 'opacity-40 cursor-not-allowed bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-400'
                  : allVisibleSelected
                  ? 'bg-blue-100 dark:bg-blue-900/50 border-blue-300 dark:border-blue-700 text-blue-800 dark:text-blue-200 cursor-pointer'
                  : 'bg-white dark:bg-slate-900 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={allVisibleSelected}
                disabled={visibleCount === 0}
                onChange={(e) => {
                  if (e.target.checked) {
                    handleSelectAllVisible();
                  } else {
                    handleClearSelection();
                  }
                }}
                className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0 disabled:cursor-not-allowed"
              />
              <span>{allVisibleSelected ? 'Unselect All' : `Select All (${visibleCount})`}</span>
            </label>
            {selectedCount > 0 && !allVisibleSelected && (
              <button
                type="button"
                onClick={handleClearSelection}
                className="px-2 py-1 text-xs font-semibold text-slate-500 hover:text-slate-700 dark:text-slate-400 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap text-xs">
            <button
              type="button"
              onClick={handleBulkRecalculateCosts}
              disabled={selectedCount === 0 || isBulkApplying}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isBulkApplying ? 'animate-spin' : ''}`} />
              <span>Recalculate Costs</span>
            </button>

            {showTargetFcBar ? (
              <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700">
                <span className="text-3xs font-bold text-slate-500 uppercase">Target FC %</span>
                <input
                  type="number"
                  min={1}
                  max={95}
                  value={bulkTargetFcInput}
                  onChange={(e) => setBulkTargetFcInput(e.target.value)}
                  className="w-14 px-1.5 py-0.5 text-xs font-mono font-bold text-right rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <button
                  type="button"
                  onClick={handleBulkApplyTargetFc}
                  disabled={selectedCount === 0 || isBulkApplying}
                  className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-3xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => setShowTargetFcBar(false)}
                  className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  title="Close Target FC input"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowTargetFcBar(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Percent className="w-3.5 h-3.5 text-emerald-600" />
                <span>Set Target FC %</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleBulkExportSelected}
              disabled={selectedCount === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-indigo-600" />
              <span>Bulk Export</span>
            </button>

            <button
              type="button"
              onClick={handleExitSelectionMode}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800 font-semibold cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Done</span>
            </button>
          </div>
        </div>
      )}

      {/* Bulk Feedback Banner */}
      {bulkFeedback && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            bulkFeedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : bulkFeedback.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {bulkFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : bulkFeedback.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            ) : (
              <CheckSquare className="w-4 h-4 shrink-0 text-blue-600" />
            )}
            <span>{bulkFeedback.message}</span>
          </span>
          <button
            type="button"
            onClick={() => setBulkFeedback(null)}
            className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Empty Search Notice */}
      {filteredSubRecipes.length === 0 && filteredMenuItems.length === 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-500">
          No recipes match the current filter.
        </div>
      )}

      {/* Recipes Display: Card Grid OR Table View */}
      {(filteredSubRecipes.length > 0 || filteredMenuItems.length > 0) && layoutMode === 'table' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 text-3xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isSelectionMode && (
                    <th className="py-2.5 pl-4 pr-2 w-9">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        disabled={visibleCount === 0}
                        onChange={(e) => {
                          if (e.target.checked) {
                            handleSelectAllVisible();
                          } else {
                            handleClearSelection();
                          }
                        }}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        aria-label="Select all visible recipes"
                      />
                    </th>
                  )}
                  <th className="py-2.5 px-3">Recipe / Dish</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Ingredients</th>
                  <th className="py-2.5 px-3 text-right">Selling / Yield</th>
                  <th className="py-2.5 px-3 text-right">Cost</th>
                  <th className="py-2.5 px-3 text-right">FC % / Unit</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 tabular-nums">
                {/* Prep / Sub-Recipe Rows */}
                {filteredSubRecipes.map(sub => {
                  const ingredients = sub.ingredients || [];
                  const subWarnings = getSubRecipeWarnings(sub);
                  const subCostReview = getSubRecipeCostReview(sub);
                  const yieldQty = Number(sub.yieldQuantity || 1);
                  const yieldUnit = normalizeUnitSymbol(sub.yieldUnit) || sub.yieldUnit || 'batch';
                  const costPerUnit = yieldQty > 0 ? Number(sub.totalCost || 0) / yieldQty : Number(sub.totalCost || 0);
                  const isSelected = selectedSubRecipeIds.has(sub.id);
                  const rowKey = `sub:${sub.id}`;
                  const isExpanded = expandedIngredientsIds.has(rowKey);
                  const colSpan = isSelectionMode ? 9 : 8;

                  return (
                    <React.Fragment key={rowKey}>
                      <tr
                        onClick={isSelectionMode ? () => toggleSubRecipeSelection(sub.id) : undefined}
                        className={`transition-colors ${
                          isSelected
                            ? 'bg-blue-50/80 dark:bg-blue-950/35'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                        } ${isSelectionMode ? 'cursor-pointer' : ''}`}
                      >
                        {isSelectionMode && (
                          <td className="py-2.5 pl-4 pr-2 align-middle">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSubRecipeSelection(sub.id)}
                              onClick={(e) => e.stopPropagation()}
                              className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                              aria-label={`Select ${sub.name}`}
                            />
                          </td>
                        )}
                        <td className="py-2.5 px-3 align-middle">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{sub.name}</div>
                          <div className="text-3xs text-purple-700 dark:text-purple-300 font-semibold mt-0.5">
                            Prep / Sub-Recipe · Not on POS
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-middle text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {sub.category || 'Prep & Sub-Recipes'}
                        </td>
                        <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                          {ingredients.length === 0 && subWarnings.length === 0 && subCostReview.changes.length === 0 ? (
                            <span className="text-3xs text-amber-600 dark:text-amber-400 font-semibold">0 mapped</span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleIngredientsExpanded(rowKey);
                              }}
                              className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 font-semibold cursor-pointer"
                            >
                              <span>{ingredients.length} item{ingredients.length === 1 ? '' : 's'}</span>
                              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                            </button>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {sub.yieldMissing ? (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">Yield missing</span>
                          ) : (
                            <span>{yieldQty} {yieldUnit}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right font-mono whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {formatPriceUpdateNPR(Number(sub.totalCost || 0))}
                          </div>
                          {subCostReview.changes.length > 0 && (
                            <div className="text-3xs font-semibold text-blue-600 dark:text-blue-400">
                              → {formatPriceUpdateNPR(subCostReview.proposedRecipeCost)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right font-mono text-purple-700 dark:text-purple-300 font-semibold whitespace-nowrap">
                          {formatPriceUpdateNPR(costPerUnit)}/{yieldUnit}
                        </td>
                        <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                          {subCostReview.changes.length > 0 ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleIngredientsExpanded(rowKey);
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold text-3xs border cursor-pointer ${
                                subCostReview.exceedsThreshold
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border-amber-300/80 dark:border-amber-700'
                                  : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200 border-blue-200 dark:border-blue-800'
                              }`}
                            >
                              <RefreshCw className="w-2.5 h-2.5" />
                              <span>
                                Price Update ({subCostReview.changes.length}) ·{' '}
                                {subCostReview.costChangePercent > 0 ? '+' : ''}
                                {subCostReview.costChangePercent}%
                              </span>
                            </button>
                          ) : subWarnings.length > 0 ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleIngredientsExpanded(rowKey);
                              }}
                              className="inline-flex items-center gap-1 text-3xs font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                            >
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>Needs Review ({subWarnings.length})</span>
                            </button>
                          ) : ingredients.length === 0 ? (
                            <span className="text-3xs font-semibold text-slate-400">Unmapped</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-3xs font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>Mapped</span>
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {subCostReview.changes.length > 0 && canUpdateRecipes && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleAcceptSubRecipeCostChange(sub);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-3xs font-bold cursor-pointer"
                                  title="Accept updated cost"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Accept</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDismissSubRecipeCostChange(sub);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 text-3xs font-semibold cursor-pointer"
                                  title="Keep current cost"
                                >
                                  <X className="w-3 h-3" />
                                  <span>Keep</span>
                                </button>
                              </>
                            )}
                            {canUpdateRecipes && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenSubRecipeModal(sub);
                                }}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-purple-50 hover:text-purple-600 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                                title="Edit Prep Recipe"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70 dark:bg-slate-950/40">
                          <td colSpan={colSpan} className="px-4 py-3 space-y-2.5">
                            {subWarnings.length > 0 && (
                              <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/70 text-3xs text-amber-800 dark:text-amber-200 space-y-0.5">
                                {subWarnings.map((w, wi) => (
                                  <div key={wi} className="flex items-start gap-1">
                                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                                    <span>{w}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {subCostReview.changes.length > 0 && (
                              <div className="p-2.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/80 space-y-2 text-3xs max-w-2xl">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-blue-900 dark:text-blue-200 flex items-center gap-1">
                                    <RefreshCw className="w-3 h-3 text-blue-600 shrink-0" />
                                    <span>Price Update ({subCostReview.changes.length})</span>
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-bold border whitespace-nowrap ${
                                      subCostReview.exceedsThreshold
                                        ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-200 border-amber-300/80 dark:border-amber-700'
                                        : 'bg-blue-100/80 dark:bg-blue-900/50 text-blue-700 dark:text-blue-200 border-blue-200 dark:border-blue-800'
                                    }`}
                                  >
                                    {subCostReview.exceedsThreshold ? '≥ 5% Shift' : '< 5% Minor'} (
                                    {subCostReview.costChangePercent > 0 ? '+' : ''}
                                    {subCostReview.costChangePercent}%)
                                  </span>
                                </div>
                                <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-2 gap-y-1 items-center tabular-nums">
                                  <span className="font-bold text-slate-700 dark:text-slate-200 pb-1 border-b border-blue-200/70 dark:border-blue-800/60">
                                    Batch Cost
                                  </span>
                                  <span className="text-right font-mono font-bold text-slate-600 dark:text-slate-300 pb-1 border-b border-blue-200/70 dark:border-blue-800/60 whitespace-nowrap">
                                    {formatPriceUpdateNPR(subCostReview.currentRecipeCost)}
                                  </span>
                                  <span className="text-center text-slate-400 pb-1 border-b border-blue-200/70 dark:border-blue-800/60">→</span>
                                  <span className="text-right font-mono font-bold text-blue-900 dark:text-blue-100 pb-1 border-b border-blue-200/70 dark:border-blue-800/60 whitespace-nowrap">
                                    {formatPriceUpdateNPR(subCostReview.proposedRecipeCost)}
                                  </span>
                                  {subCostReview.changes.map((chg, ci) => {
                                    const isUp = chg.newTotalCost > chg.oldTotalCost;
                                    const tone = isUp ? 'text-rose-600 dark:text-rose-400' : 'text-blue-600 dark:text-blue-400';
                                    return (
                                      <React.Fragment key={ci}>
                                        <span className="truncate text-slate-700 dark:text-slate-300">
                                          {chg.ingredientName} ({chg.quantityRequired} {chg.unit})
                                        </span>
                                        <span className={`text-right font-mono font-semibold whitespace-nowrap ${tone}`}>
                                          {formatPriceUpdateNPR(chg.oldTotalCost)}
                                        </span>
                                        <span className={`text-center ${tone}`}>→</span>
                                        <span className={`text-right font-mono font-semibold whitespace-nowrap ${tone}`}>
                                          {formatPriceUpdateNPR(chg.newTotalCost)}
                                        </span>
                                      </React.Fragment>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {ingredients.length > 0 && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                                {ingredients.map((ing, idx) => {
                                  const unitMissing = Boolean(ing.uomMissing || !normalizeUnitSymbol(ing.unit));
                                  return (
                                    <div
                                      key={idx}
                                      className={`flex items-center justify-between text-2xs p-1.5 rounded-lg border ${
                                        unitMissing
                                          ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                                          : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
                                      }`}
                                    >
                                      <div className="flex items-center gap-1 min-w-0">
                                        {ing.prepStage && (
                                          <span className="px-1 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-3xs font-bold uppercase shrink-0">
                                            {ing.prepStage}
                                          </span>
                                        )}
                                        <span className="text-slate-700 dark:text-slate-300 font-medium truncate">
                                          {ing.ingredientName}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2 font-mono shrink-0">
                                        {unitMissing ? (
                                          <span className="text-amber-700 dark:text-amber-300 font-bold">
                                            {ing.quantityRequired} ⚠ Missing UOM
                                          </span>
                                        ) : (
                                          <span className="text-slate-500">
                                            {ing.quantityRequired} {normalizeUnitSymbol(ing.unit) || ing.unit}
                                          </span>
                                        )}
                                        <span className="font-bold text-slate-900 dark:text-slate-100">
                                          {formatNPR(ing.totalCost)}
                                        </span>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}

                {/* Menu Dish Rows */}
                {filteredMenuItems.map(dish => {
                  const ingredients = dish.recipeIngredients || [];
                  const dishWarnings = getDishWarnings(dish);
                  const dishCostReview = getDishCostReview(dish);
                  const foodCostNpr = ingredients.reduce((sum, i) => sum + Number(i.totalCost || 0), 0);
                  const foodCostPercent = dish.retailPrice > 0 ? Math.round((foodCostNpr / dish.retailPrice) * 100) : 0;
                  const threshold = dish.targetFoodCostPercent || 35;
                  const isHighCost = foodCostPercent > threshold;
                  const isSelected = selectedDishIds.has(dish.id);
                  const rowKey = `dish:${dish.id}`;
                  const isExpanded = expandedIngredientsIds.has(rowKey);
                  const colSpan = isSelectionMode ? 9 : 8;
                  const proposedFcPct =
                    dish.retailPrice > 0
                      ? Math.round((dishCostReview.proposedRecipeCost / dish.retailPrice) * 100)
                      : 0;
                  const crossesTarget =
                    dish.retailPrice > 0 && proposedFcPct > threshold && foodCostPercent <= threshold;
                  const isMajorShift = dishCostReview.exceedsThreshold || crossesTarget;

                  return (
                    <React.Fragment key={rowKey}>
                      <tr
                        onClick={isSelectionMode ? () => toggleDishSelection(dish.id) : undefined}
                        className={`transition-colors ${
                          isSelected
                            ? 'bg-blue-50/80 dark:bg-blue-950/35'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                        } ${isSelectionMode ? 'cursor-pointer' : ''}`}
                      >
                        {isSelectionMode && (
                          <td className="py-2.5 pl-4 pr-2 align-middle">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleDishSelection(dish.id)}
                              onClick={(e) => e.stopPropagation()}
                              className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                              aria-label={`Select ${dish.name}`}
                            />
                          </td>
                        )}
                        <td className="py-2.5 px-3 align-middle">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{dish.name}</div>
                          {dish.portionRecipes && dish.portionRecipes.length > 0 && (
                            <div className="text-3xs text-indigo-600 dark:text-indigo-300 font-semibold mt-0.5">
                              +{dish.portionRecipes.length} Portion{dish.portionRecipes.length > 1 ? 's' : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {dish.category}
                        </td>
                        <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                          {ingredients.length === 0 && dishWarnings.length === 0 && dishCostReview.changes.length === 0 ? (
                            <span className="text-3xs text-amber-600 dark:text-amber-400 font-semibold">0 mapped</span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleIngredientsExpanded(rowKey);
                              }}
                              className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 font-semibold cursor-pointer"
                            >
                              <span>{ingredients.length} item{ingredients.length === 1 ? '' : 's'}</span>
                              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                            </button>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right font-mono whitespace-nowrap">
                          {dish.retailPrice <= 0 ? (
                            <span className="text-3xs font-bold text-amber-700 dark:text-amber-300">Draft Rs. 0</span>
                          ) : (
                            <div>
                              <span className="font-bold text-slate-800 dark:text-slate-200">{formatNPR(dish.retailPrice)}</span>
                              {dish.previousPrice !== undefined && dish.previousPrice > 0 && dish.previousPrice !== dish.retailPrice && (
                                <span className="ml-1.5 line-through text-3xs text-slate-400">{formatNPR(dish.previousPrice)}</span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right font-mono whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {formatPriceUpdateNPR(foodCostNpr)}
                          </div>
                          {dishCostReview.changes.length > 0 && (
                            <div className="text-3xs font-semibold text-blue-600 dark:text-blue-400">
                              → {formatPriceUpdateNPR(dishCostReview.proposedRecipeCost)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right font-mono whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-bold ${
                              isHighCost ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {foodCostPercent}%
                            {isHighCost && <AlertTriangle className="w-3 h-3 text-rose-500" />}
                          </span>
                          <span className="text-3xs text-slate-400 ml-1">/ {threshold}%</span>
                        </td>
                        <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                          {dishCostReview.changes.length > 0 ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleIngredientsExpanded(rowKey);
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold text-3xs border cursor-pointer ${
                                isMajorShift
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border-amber-300/80 dark:border-amber-700'
                                  : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200 border-blue-200 dark:border-blue-800'
                              }`}
                            >
                              <RefreshCw className="w-2.5 h-2.5" />
                              <span>
                                Price Update ({dishCostReview.changes.length}) ·{' '}
                                {dishCostReview.costChangePercent > 0 ? '+' : ''}
                                {dishCostReview.costChangePercent}%
                              </span>
                            </button>
                          ) : dishWarnings.length > 0 ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleIngredientsExpanded(rowKey);
                              }}
                              className="inline-flex items-center gap-1 text-3xs font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                            >
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>Needs Review ({dishWarnings.length})</span>
                            </button>
                          ) : ingredients.length === 0 ? (
                            <span className="text-3xs font-semibold text-slate-400">Unmapped</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-3xs font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>Mapped</span>
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {dishCostReview.changes.length > 0 && canUpdateRecipes && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleAcceptDishCostChange(dish);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-3xs font-bold cursor-pointer"
                                  title="Accept updated cost"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Accept</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDismissDishCostChange(dish);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 text-3xs font-semibold cursor-pointer"
                                  title="Keep current cost"
                                >
                                  <X className="w-3 h-3" />
                                  <span>Keep</span>
                                </button>
                              </>
                            )}
                            {canUpdateRecipes && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenEditRecipe(dish);
                                }}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                                title="Edit Recipe BOM"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70 dark:bg-slate-950/40">
                          <td colSpan={colSpan} className="px-4 py-3 space-y-2.5">
                            {dishWarnings.length > 0 && (
                              <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/70 text-3xs text-amber-800 dark:text-amber-200 space-y-0.5">
                                {dishWarnings.map((w, wi) => (
                                  <div key={wi} className="flex items-start gap-1">
                                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                                    <span>{w}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {dishCostReview.changes.length > 0 && (
                              <div className="p-2.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/80 space-y-2 text-3xs max-w-2xl">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-blue-900 dark:text-blue-200 flex items-center gap-1">
                                    <RefreshCw className="w-3 h-3 text-blue-600 shrink-0" />
                                    <span>Price Update ({dishCostReview.changes.length})</span>
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-bold border whitespace-nowrap ${
                                      isMajorShift
                                        ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-200 border-amber-300/80 dark:border-amber-700'
                                        : 'bg-blue-100/80 dark:bg-blue-900/50 text-blue-700 dark:text-blue-200 border-blue-200 dark:border-blue-800'
                                    }`}
                                  >
                                    {crossesTarget && !dishCostReview.exceedsThreshold
                                      ? `Crosses Target ${threshold}%`
                                      : dishCostReview.exceedsThreshold
                                      ? '≥ 5% Shift'
                                      : '< 5% Minor'}{' '}
                                    ({dishCostReview.costChangePercent > 0 ? '+' : ''}
                                    {dishCostReview.costChangePercent}%)
                                  </span>
                                </div>
                                <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-2 gap-y-1 items-center tabular-nums">
                                  <span className="font-bold text-slate-700 dark:text-slate-200 pb-1 border-b border-blue-200/70 dark:border-blue-800/60">
                                    Total Cost
                                  </span>
                                  <span className="text-right font-mono font-bold text-slate-600 dark:text-slate-300 pb-1 border-b border-blue-200/70 dark:border-blue-800/60 whitespace-nowrap">
                                    {formatPriceUpdateNPR(dishCostReview.currentRecipeCost)}
                                  </span>
                                  <span className="text-center text-slate-400 pb-1 border-b border-blue-200/70 dark:border-blue-800/60">→</span>
                                  <span className="text-right font-mono font-bold text-blue-900 dark:text-blue-100 pb-1 border-b border-blue-200/70 dark:border-blue-800/60 whitespace-nowrap">
                                    {formatPriceUpdateNPR(dishCostReview.proposedRecipeCost)}
                                  </span>
                                  {dishCostReview.changes.map((chg, ci) => {
                                    const isUp = chg.newTotalCost > chg.oldTotalCost;
                                    const tone = isUp ? 'text-rose-600 dark:text-rose-400' : 'text-blue-600 dark:text-blue-400';
                                    return (
                                      <React.Fragment key={ci}>
                                        <span className="truncate text-slate-700 dark:text-slate-300">
                                          {chg.ingredientName}
                                          {chg.portionLabel ? ` [${chg.portionLabel}]` : ''} ({chg.quantityRequired} {chg.unit})
                                        </span>
                                        <span className={`text-right font-mono font-semibold whitespace-nowrap ${tone}`}>
                                          {formatPriceUpdateNPR(chg.oldTotalCost)}
                                        </span>
                                        <span className={`text-center ${tone}`}>→</span>
                                        <span className={`text-right font-mono font-semibold whitespace-nowrap ${tone}`}>
                                          {formatPriceUpdateNPR(chg.newTotalCost)}
                                        </span>
                                      </React.Fragment>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {ingredients.length > 0 && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                                {ingredients.map((ing, idx) => {
                                  const unitMissing = Boolean(ing.uomMissing || !normalizeUnitSymbol(ing.unit));
                                  return (
                                    <div
                                      key={idx}
                                      className={`flex items-center justify-between text-2xs p-1.5 rounded-lg border ${
                                        unitMissing
                                          ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                                          : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
                                      }`}
                                    >
                                      <div className="flex items-center gap-1 min-w-0">
                                        {ing.ingredientType === 'sub_recipe' && (
                                          <span className="px-1 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-3xs font-bold uppercase shrink-0">
                                            Prep
                                          </span>
                                        )}
                                        {ing.prepStage && (
                                          <span className="px-1 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-3xs font-bold uppercase shrink-0">
                                            {ing.prepStage}
                                          </span>
                                        )}
                                        <span className="text-slate-700 dark:text-slate-300 font-medium truncate">
                                          {ing.ingredientName}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2 font-mono shrink-0">
                                        {unitMissing ? (
                                          <span className="text-amber-700 dark:text-amber-300 font-bold">
                                            {ing.quantityRequired} ⚠ Missing UOM
                                          </span>
                                        ) : (
                                          <span className="text-slate-500">
                                            {ing.quantityRequired} {normalizeUnitSymbol(ing.unit) || ing.unit}
                                          </span>
                                        )}
                                        <span className="font-bold text-slate-900 dark:text-slate-100">
                                          {formatNPR(ing.totalCost)}
                                        </span>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Recipe Cards Grid */}
      {layoutMode === 'cards' && (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Prep / Sub-Recipe Cards */}
        {filteredSubRecipes.map(sub => {
          const ingredients = sub.ingredients || [];
          const subWarnings = getSubRecipeWarnings(sub);
          const subCostReview = getSubRecipeCostReview(sub);
          const yieldQty = Number(sub.yieldQuantity || 1);
          const yieldUnit = normalizeUnitSymbol(sub.yieldUnit) || sub.yieldUnit || 'batch';
          const costPerUnit = yieldQty > 0 ? Number(sub.totalCost || 0) / yieldQty : Number(sub.totalCost || 0);
          const isSelected = selectedSubRecipeIds.has(sub.id);

          return (
            <div
              key={sub.id}
              onClick={isSelectionMode ? () => toggleSubRecipeSelection(sub.id) : undefined}
              className={`bg-white dark:bg-slate-900 rounded-2xl p-4.5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between border ${
                isSelected
                  ? 'border-blue-500 ring-2 ring-blue-500/25 dark:border-blue-400'
                  : 'border-purple-200 dark:border-purple-800/70'
              } ${isSelectionMode ? 'cursor-pointer' : ''}`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {isSelectionMode && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSubRecipeSelection(sub.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                        aria-label={`Select ${sub.name}`}
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {sub.name}
                        </h3>
                        <span className="text-3xs px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 font-bold">
                          Prep / Sub-Recipe
                        </span>
                        <span className="text-3xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                          Not on POS
                        </span>
                      </div>
                      <p className="text-3xs text-slate-500 mt-0.5">
                        {sub.category || 'Prep & Sub-Recipes'}
                        {sub.sourceSheet ? ` • Sheet: ${sub.sourceSheet}` : ''}
                      </p>
                    </div>
                  </div>

                  {canUpdateRecipes && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenSubRecipeModal(sub);
                      }}
                      className="p-1.5 rounded-lg border border-purple-200 dark:border-purple-800 hover:bg-purple-50 hover:text-purple-700 dark:hover:bg-purple-950/60 text-purple-600 cursor-pointer shrink-0"
                      title="Edit Prep / Sub-Recipe"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Batch Yield & Cost Card */}
                <div className="mt-3 grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-purple-50/50 dark:bg-purple-950/25 border border-purple-100 dark:border-purple-900/60 text-xs">
                  <div>
                    <span className="text-3xs text-slate-400 uppercase font-semibold">Batch Cost</span>
                    <p className="font-bold text-slate-900 dark:text-slate-100">{formatNPR(sub.totalCost || 0)}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-3xs text-slate-400 uppercase font-semibold">Batch Yield</span>
                    <p className={`font-black flex items-center justify-end gap-1 ${sub.yieldMissing ? 'text-amber-600 dark:text-amber-400' : 'text-purple-700 dark:text-purple-300'}`}>
                      {sub.yieldMissing ? 'Missing Yield' : `${yieldQty} ${yieldUnit}`}
                      {sub.yieldMissing && <AlertTriangle className="w-3 h-3" />}
                    </p>
                    {!sub.yieldMissing && (
                      <span className="text-3xs text-slate-500 font-mono">
                        {formatNPR(costPerUnit)}/{yieldUnit}
                      </span>
                    )}
                  </div>
                </div>

                {/* Warnings Box */}
                {subWarnings.length > 0 && (
                  <div className="mt-2.5 p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/70 space-y-0.5 text-3xs text-amber-800 dark:text-amber-200">
                    {subWarnings.slice(0, 3).map((w, wi) => (
                      <div key={wi} className="flex items-start gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                        <span>{w}</span>
                      </div>
                    ))}
                    {subWarnings.length > 3 && (
                      <div className="text-3xs font-semibold">+{subWarnings.length - 3} more warning(s) — click Edit to resolve</div>
                    )}
                  </div>
                )}

                {/* Pending Pantry / Prep Cost Changes Review Box */}
                {subCostReview.changes.length > 0 && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2.5 p-2.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/80 space-y-2 text-3xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-blue-900 dark:text-blue-200 flex items-center gap-1">
                        <RefreshCw className="w-3 h-3 text-blue-600 shrink-0" />
                        <span>Price Update ({subCostReview.changes.length})</span>
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-bold border whitespace-nowrap ${
                          subCostReview.exceedsThreshold
                            ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-200 border-amber-300/80 dark:border-amber-700'
                            : 'bg-blue-100/80 dark:bg-blue-900/50 text-blue-700 dark:text-blue-200 border-blue-200 dark:border-blue-800'
                        }`}
                      >
                        {subCostReview.exceedsThreshold ? '≥ 5% Shift' : '< 5% Minor'} (
                        {subCostReview.costChangePercent > 0 ? '+' : ''}
                        {subCostReview.costChangePercent}%)
                      </span>
                    </div>

                    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-1.5 gap-y-1 items-center tabular-nums">
                      <span className="font-bold text-slate-700 dark:text-slate-200 pb-1 border-b border-blue-200/70 dark:border-blue-800/60">
                        Batch Cost
                      </span>
                      <span className="text-right font-mono font-bold text-slate-600 dark:text-slate-300 pb-1 border-b border-blue-200/70 dark:border-blue-800/60 whitespace-nowrap">
                        {formatPriceUpdateNPR(subCostReview.currentRecipeCost)}
                      </span>
                      <span className="text-center text-slate-400 pb-1 border-b border-blue-200/70 dark:border-blue-800/60">
                        →
                      </span>
                      <span className="text-right font-mono font-bold text-blue-900 dark:text-blue-100 pb-1 border-b border-blue-200/70 dark:border-blue-800/60 whitespace-nowrap">
                        {formatPriceUpdateNPR(subCostReview.proposedRecipeCost)}
                      </span>

                      {(expandedCostReviewIds.has(`sub:${sub.id}`)
                        ? subCostReview.changes
                        : subCostReview.changes.slice(0, 3)
                      ).map((chg, ci) => {
                        const isUp = chg.newTotalCost > chg.oldTotalCost;
                        const tone = isUp
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-600 dark:text-blue-400';
                        return (
                          <React.Fragment key={ci}>
                            <span className="truncate text-slate-700 dark:text-slate-300">
                              {chg.ingredientName} ({chg.quantityRequired} {chg.unit})
                            </span>
                            <span className={`text-right font-mono font-semibold whitespace-nowrap ${tone}`}>
                              {formatPriceUpdateNPR(chg.oldTotalCost)}
                            </span>
                            <span className={`text-center ${tone}`}>→</span>
                            <span className={`text-right font-mono font-semibold whitespace-nowrap ${tone}`}>
                              {formatPriceUpdateNPR(chg.newTotalCost)}
                            </span>
                          </React.Fragment>
                        );
                      })}
                    </div>

                    {subCostReview.changes.length > 3 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCostReviewExpanded(`sub:${sub.id}`);
                        }}
                        className="text-3xs text-blue-700 dark:text-blue-300 hover:text-blue-800 dark:hover:text-blue-200 font-semibold hover:underline cursor-pointer text-left"
                      >
                        {expandedCostReviewIds.has(`sub:${sub.id}`)
                          ? 'Show fewer changes'
                          : `+${subCostReview.changes.length - 3} more ingredient change(s)`}
                      </button>
                    )}

                    {canUpdateRecipes && (
                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleAcceptSubRecipeCostChange(sub);
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>Accept Cost</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDismissSubRecipeCostChange(sub);
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 font-semibold cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          <span>Keep Current</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Ingredients List */}
                <div className="mt-3 space-y-1.5">
                  {ingredients.length === 0 ? (
                    <>
                      <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider">
                        Batch Ingredients (0)
                      </span>
                      <p className="text-3xs text-amber-600 bg-amber-50 dark:bg-amber-950/40 p-2 rounded-lg border border-amber-200/60">
                        No ingredients mapped yet.
                      </p>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleIngredientsExpanded(`sub:${sub.id}`);
                        }}
                        className="w-full flex items-center justify-between text-3xs font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 uppercase tracking-wider cursor-pointer py-0.5"
                      >
                        <span>Batch Ingredients ({ingredients.length})</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            expandedIngredientsIds.has(`sub:${sub.id}`) ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {expandedIngredientsIds.has(`sub:${sub.id}`) && (
                        <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                          {ingredients.map((ing, idx) => {
                            const unitMissing = Boolean(ing.uomMissing || !normalizeUnitSymbol(ing.unit));
                            return (
                              <div
                                key={idx}
                                className={`flex items-center justify-between text-2xs p-1.5 rounded-lg border ${
                                  unitMissing
                                    ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                                    : 'bg-slate-50/80 dark:bg-slate-800/40 border-slate-100 dark:border-slate-800'
                                }`}
                              >
                                <div className="flex items-center gap-1 min-w-0">
                                  {ing.prepStage && (
                                    <span className="px-1 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-3xs font-bold uppercase shrink-0">
                                      {ing.prepStage}
                                    </span>
                                  )}
                                  <span className="text-slate-700 dark:text-slate-300 font-medium truncate">
                                    {ing.ingredientName}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 font-mono shrink-0">
                                  {unitMissing ? (
                                    <span className="text-amber-700 dark:text-amber-300 font-bold">
                                      {ing.quantityRequired} ⚠ Missing UOM
                                    </span>
                                  ) : (
                                    <span className="text-slate-500">{ing.quantityRequired} {normalizeUnitSymbol(ing.unit) || ing.unit}</span>
                                  )}
                                  <span className="font-bold text-slate-900 dark:text-slate-100">{formatNPR(ing.totalCost)}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {/* Menu Dish Cards */}
        {filteredMenuItems.map(dish => {
          const ingredients = dish.recipeIngredients || [];
          const dishWarnings = getDishWarnings(dish);
          const dishCostReview = getDishCostReview(dish);
          const foodCostNpr = ingredients.reduce((sum, i) => sum + Number(i.totalCost || 0), 0);
          const foodCostPercent = dish.retailPrice > 0 ? Math.round((foodCostNpr / dish.retailPrice) * 100) : 0;
          const threshold = dish.targetFoodCostPercent || 35;
          const isHighCost = foodCostPercent > threshold;
          const isSelected = selectedDishIds.has(dish.id);

          return (
            <div
              key={dish.id}
              onClick={isSelectionMode ? () => toggleDishSelection(dish.id) : undefined}
              className={`bg-white dark:bg-slate-900 rounded-2xl p-4.5 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between border ${
                isSelected
                  ? 'border-blue-500 ring-2 ring-blue-500/25 dark:border-blue-400'
                  : 'border-slate-200 dark:border-slate-800'
              } ${isSelectionMode ? 'cursor-pointer' : ''}`}
            >
              <div>
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {isSelectionMode && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleDishSelection(dish.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                        aria-label={`Select ${dish.name}`}
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {dish.name}
                        </h3>
                        {dish.portionRecipes && dish.portionRecipes.length > 0 && (
                          <span className="text-3xs px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold">
                            +{dish.portionRecipes.length} Portion{dish.portionRecipes.length > 1 ? 's' : ''}
                          </span>
                        )}
                        {dish.retailPrice <= 0 && (
                          <span className="text-3xs px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-bold">
                            Draft Rs. 0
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
                  </div>

                  {canUpdateRecipes && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenEditRecipe(dish);
                      }}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-slate-800 text-slate-500 cursor-pointer shrink-0"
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

                {dishWarnings.length > 0 && (
                  <div className="mt-2.5 p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/70 space-y-0.5 text-3xs text-amber-800 dark:text-amber-200">
                    {dishWarnings.slice(0, 3).map((w, wi) => (
                      <div key={wi} className="flex items-start gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                        <span>{w}</span>
                      </div>
                    ))}
                    {dishWarnings.length > 3 && (
                      <div className="text-3xs font-semibold">+{dishWarnings.length - 3} more warning(s)</div>
                    )}
                  </div>
                )}

                {dishCostReview.changes.length > 0 && (() => {
                  const proposedFcPct =
                    dish.retailPrice > 0
                      ? Math.round((dishCostReview.proposedRecipeCost / dish.retailPrice) * 100)
                      : 0;
                  const crossesTarget =
                    dish.retailPrice > 0 && proposedFcPct > threshold && foodCostPercent <= threshold;
                  const isMajorShift = dishCostReview.exceedsThreshold || crossesTarget;

                  return (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-2.5 p-2.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/80 space-y-2 text-3xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-blue-900 dark:text-blue-200 flex items-center gap-1">
                          <RefreshCw className="w-3 h-3 text-blue-600 shrink-0" />
                          <span>Price Update ({dishCostReview.changes.length})</span>
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded font-bold border whitespace-nowrap ${
                            isMajorShift
                              ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-200 border-amber-300/80 dark:border-amber-700'
                              : 'bg-blue-100/80 dark:bg-blue-900/50 text-blue-700 dark:text-blue-200 border-blue-200 dark:border-blue-800'
                          }`}
                        >
                          {crossesTarget && !dishCostReview.exceedsThreshold
                            ? `Crosses Target ${threshold}%`
                            : dishCostReview.exceedsThreshold
                            ? '≥ 5% Shift'
                            : '< 5% Minor'}{' '}
                          ({dishCostReview.costChangePercent > 0 ? '+' : ''}
                          {dishCostReview.costChangePercent}%)
                        </span>
                      </div>

                      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-1.5 gap-y-1 items-center tabular-nums">
                        <span className="font-bold text-slate-700 dark:text-slate-200 pb-1 border-b border-blue-200/70 dark:border-blue-800/60">
                          Total Cost
                        </span>
                        <span className="text-right font-mono font-bold text-slate-600 dark:text-slate-300 pb-1 border-b border-blue-200/70 dark:border-blue-800/60 whitespace-nowrap">
                          {formatPriceUpdateNPR(dishCostReview.currentRecipeCost)}
                        </span>
                        <span className="text-center text-slate-400 pb-1 border-b border-blue-200/70 dark:border-blue-800/60">
                          →
                        </span>
                        <span className="text-right font-mono font-bold text-blue-900 dark:text-blue-100 pb-1 border-b border-blue-200/70 dark:border-blue-800/60 whitespace-nowrap">
                          {formatPriceUpdateNPR(dishCostReview.proposedRecipeCost)}
                        </span>

                        {(expandedCostReviewIds.has(`dish:${dish.id}`)
                          ? dishCostReview.changes
                          : dishCostReview.changes.slice(0, 3)
                        ).map((chg, ci) => {
                          const isUp = chg.newTotalCost > chg.oldTotalCost;
                          const tone = isUp
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-blue-600 dark:text-blue-400';
                          return (
                            <React.Fragment key={ci}>
                              <span className="truncate text-slate-700 dark:text-slate-300">
                                {chg.ingredientName}
                                {chg.portionLabel ? ` [${chg.portionLabel}]` : ''} ({chg.quantityRequired} {chg.unit})
                              </span>
                              <span className={`text-right font-mono font-semibold whitespace-nowrap ${tone}`}>
                                {formatPriceUpdateNPR(chg.oldTotalCost)}
                              </span>
                              <span className={`text-center ${tone}`}>→</span>
                              <span className={`text-right font-mono font-semibold whitespace-nowrap ${tone}`}>
                                {formatPriceUpdateNPR(chg.newTotalCost)}
                              </span>
                            </React.Fragment>
                          );
                        })}
                      </div>

                      {dishCostReview.changes.length > 3 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCostReviewExpanded(`dish:${dish.id}`);
                          }}
                          className="text-3xs text-blue-700 dark:text-blue-300 hover:text-blue-800 dark:hover:text-blue-200 font-semibold hover:underline cursor-pointer text-left"
                        >
                          {expandedCostReviewIds.has(`dish:${dish.id}`)
                            ? 'Show fewer changes'
                            : `+${dishCostReview.changes.length - 3} more ingredient change(s)`}
                        </button>
                      )}

                      {canUpdateRecipes && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleAcceptDishCostChange(dish);
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>Accept Cost</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDismissDishCostChange(dish);
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 font-semibold cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                            <span>Keep Current</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Ingredients List */}
                <div className="mt-3 space-y-1.5">
                  {ingredients.length === 0 ? (
                    <>
                      <span className="text-3xs font-bold text-slate-400 uppercase tracking-wider">
                        Mapped Ingredients (0)
                      </span>
                      <p className="text-3xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-2 rounded-lg border border-amber-200/60">
                        No recipe mapped yet. Click Edit to link raw pantry items or prep recipes.
                      </p>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleIngredientsExpanded(`dish:${dish.id}`);
                        }}
                        className="w-full flex items-center justify-between text-3xs font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 uppercase tracking-wider cursor-pointer py-0.5"
                      >
                        <span>Mapped Ingredients ({ingredients.length})</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            expandedIngredientsIds.has(`dish:${dish.id}`) ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {expandedIngredientsIds.has(`dish:${dish.id}`) && (
                        <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                          {ingredients.map((ing, idx) => {
                            const unitMissing = Boolean(ing.uomMissing || !normalizeUnitSymbol(ing.unit));
                            return (
                              <div
                                key={idx}
                                className={`flex items-center justify-between text-2xs p-1.5 rounded-lg border ${
                                  unitMissing
                                    ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                                    : 'bg-slate-50/80 dark:bg-slate-800/40 border-slate-100 dark:border-slate-800'
                                }`}
                              >
                                <div className="flex items-center gap-1 min-w-0">
                                  {ing.ingredientType === 'sub_recipe' && (
                                    <span className="px-1 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-3xs font-bold uppercase shrink-0">
                                      Prep
                                    </span>
                                  )}
                                  {ing.prepStage && (
                                    <span className="px-1 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-3xs font-bold uppercase shrink-0">
                                      {ing.prepStage}
                                    </span>
                                  )}
                                  <span className="text-slate-700 dark:text-slate-300 font-medium truncate">
                                    {ing.ingredientName}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 font-mono shrink-0">
                                  {unitMissing ? (
                                    <span className="text-amber-700 dark:text-amber-300 font-bold">
                                      {ing.quantityRequired} ⚠ Missing UOM
                                    </span>
                                  ) : (
                                    <span className="text-slate-500">{ing.quantityRequired} {normalizeUnitSymbol(ing.unit) || ing.unit}</span>
                                  )}
                                  <span className="font-bold text-slate-900 dark:text-slate-100">{formatNPR(ing.totalCost)}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* Edit Recipe BOM Modal (Menu Dish OR Prep / Sub-Recipe) */}
      {isEditModalOpen && (editingMode === 'sub_recipe' || selectedProduct) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-3xl w-full border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[92vh]">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/40">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  {editingMode === 'sub_recipe' ? (
                    <Layers className="w-4 h-4 text-purple-600" />
                  ) : (
                    <ChefHat className="w-4 h-4 text-blue-600" />
                  )}
                  <span>
                    {editingMode === 'sub_recipe'
                      ? selectedSubRecipe
                        ? `Prep / Sub-Recipe: ${selectedSubRecipe.name}`
                        : 'New Prep / Sub-Recipe'
                      : `Recipe BOM & Costing: ${selectedProduct?.name}`}
                  </span>
                </h3>
                <p className="text-3xs text-slate-500 mt-0.5">
                  {editingMode === 'sub_recipe'
                    ? 'Internal batch prep (hidden from POS menu, linkable inside finished dishes)'
                    : `Menu Selling Price: ${formatNPR(modalSellingPrice)}${
                        selectedProduct?.previousPrice ? ` (Previous: ${formatNPR(selectedProduct.previousPrice)})` : ''
                      } • VAT: ${selectedProduct?.taxRatePercent ?? 13}%`}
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
              {/* Sub-Recipe Metadata & Batch Yield Header OR Dish Portion Switcher */}
              {editingMode === 'sub_recipe' ? (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-3 rounded-xl bg-purple-50/60 dark:bg-purple-950/30 border border-purple-200/80 dark:border-purple-800/70 text-xs">
                  <div className="sm:col-span-5">
                    <label className="block text-3xs font-bold text-purple-800 dark:text-purple-300 uppercase mb-1">
                      Prep Recipe Name
                    </label>
                    <input
                      type="text"
                      value={subRecipeName}
                      onChange={e => setSubRecipeName(e.target.value)}
                      placeholder="e.g. Pizza Dough, Momo Filling"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-purple-200 dark:border-purple-700 bg-white dark:bg-slate-900 font-semibold"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-3xs font-bold text-purple-800 dark:text-purple-300 uppercase mb-1">
                      Category
                    </label>
                    <input
                      type="text"
                      value={subRecipeCategory}
                      onChange={e => setSubRecipeCategory(e.target.value)}
                      placeholder="Prep & Sub-Recipes"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-purple-200 dark:border-purple-700 bg-white dark:bg-slate-900 font-medium"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-3xs font-bold text-purple-800 dark:text-purple-300 uppercase mb-1">
                      Batch Yield Qty
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={subRecipeYieldQty}
                      onChange={e => setSubRecipeYieldQty(parseFloat(e.target.value) || 0)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-purple-200 dark:border-purple-700 bg-white dark:bg-slate-900 font-mono font-bold text-right"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-3xs font-bold text-purple-800 dark:text-purple-300 uppercase mb-1">
                      Yield Unit
                    </label>
                    <select
                      value={subRecipeYieldUnit}
                      onChange={e => setSubRecipeYieldUnit(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border border-purple-200 dark:border-purple-700 bg-white dark:bg-slate-900 font-semibold"
                    >
                      {COMMON_CUSTOM_UNITS.map(u => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <>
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
                </>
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
                  No saved ingredients yet — type an ingredient name below and save. Items with a valid UOM will be added to your reusable Pantry Ingredients dropdown across all menus.
                </div>
              )}

              {displayedIngredients.length === 0 ? (
                <div className="p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
                  <Scale className="w-8 h-8 mx-auto text-slate-400" />
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">No ingredients added yet.</p>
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
                    <span className="col-span-5">Ingredient / Prep Recipe</span>
                    <span className="col-span-2 text-right">Qty Used</span>
                    <span className="col-span-2 text-center">UOM</span>
                    <span className="col-span-2 text-right">Line Cost</span>
                    <span className="col-span-1"></span>
                  </div>
                  {displayedIngredients.map((row, idx) => {
                    const matchedSub =
                      row.ingredientType === 'sub_recipe' && row.ingredientId
                        ? masterRecipesById.get(row.ingredientId)
                        : undefined;
                    const matchedRaw =
                      !matchedSub && row.ingredientId
                        ? rawIngredients.find(r => r.id === row.ingredientId)
                        : undefined;
                    const baseOptions = matchedSub
                      ? Array.from(new Set([matchedSub.yieldUnit, ...getCompatibleRecipeUnits(matchedSub.yieldUnit), ...COMMON_CUSTOM_UNITS])).filter(Boolean)
                      : matchedRaw
                      ? getCompatibleRecipeUnits(matchedRaw.unit)
                      : COMMON_CUSTOM_UNITS;
                    const normalizedRowUnit = normalizeUnitSymbol(row.unit) || row.unit || '';
                    const isRowUomMissing = Boolean(row.uomMissing || !normalizedRowUnit);
                    const unitOptions = normalizedRowUnit && !baseOptions.includes(normalizedRowUnit)
                      ? [normalizedRowUnit, ...baseOptions]
                      : baseOptions;

                    return (
                      <div
                        key={`${activePortionTab}-${idx}`}
                        className={`p-2 rounded-xl border space-y-1.5 ${
                          isRowUomMissing
                            ? 'border-amber-300 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-950/20'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40'
                        }`}
                      >
                        <div className="grid grid-cols-12 items-center gap-2">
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

                          {/* Compatible UOM Switcher — NEVER silently fills blank UOM! */}
                          <div className="col-span-2">
                            <select
                              value={isRowUomMissing ? '' : normalizedRowUnit}
                              onChange={(e) => handleUnitChange(idx, e.target.value)}
                              className={`w-full text-xs p-1.5 rounded-lg border font-semibold ${
                                isRowUomMissing
                                  ? 'border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {isRowUomMissing && (
                                <option value="">-- Missing UOM --</option>
                              )}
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
                              title={`Unit cost: ${formatNPR(row.costPerUnit || 0)}/${normalizedRowUnit || '?'}`}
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

                        {(row.prepStage || row.ingredientType === 'sub_recipe' || isRowUomMissing || (!row.ingredientId && row.ingredientName.trim())) && (
                          <div className="flex items-center gap-2 flex-wrap px-1 text-3xs">
                            {row.prepStage && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold uppercase">
                                Stage: {row.prepStage}
                              </span>
                            )}
                            {row.ingredientType === 'sub_recipe' && (
                              <span className="px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 font-bold">
                                Prep / Sub-Recipe{matchedSub ? ` (Yield: ${matchedSub.yieldQuantity} ${matchedSub.yieldUnit}${matchedSub.yieldMissing ? ' ⚠ Missing' : ''})` : ''}
                              </span>
                            )}
                            {isRowUomMissing && (
                              <span className="text-amber-700 dark:text-amber-300 font-semibold flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>Missing UOM — auto stock deduction paused until unit is selected</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Footer Margin / Batch Yield Calculator */}
              {editingMode === 'sub_recipe' ? (
                <div className="p-3.5 rounded-2xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200/70 dark:border-purple-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="text-3xs font-bold text-purple-900 dark:text-purple-300 uppercase tracking-wider flex items-center gap-1">
                      <Calculator className="w-3.5 h-3.5" />
                      <span>Batch Cost &amp; Yield Summary</span>
                    </span>
                    <div className="flex items-baseline gap-5 mt-1">
                      <div>
                        <span className="text-3xs text-slate-500 block">Total Batch Cost</span>
                        <span className="text-lg font-black text-purple-700 dark:text-purple-300 font-mono">
                          {formatNPR(totalRecipeCost)}
                        </span>
                      </div>
                      <div>
                        <span className="text-3xs text-slate-500 block">Cost per {subRecipeYieldUnit || 'unit'}</span>
                        <span className="text-lg font-black text-slate-900 dark:text-slate-100 font-mono">
                          {formatNPR(subRecipeYieldQty > 0 ? totalRecipeCost / subRecipeYieldQty : totalRecipeCost)}
                        </span>
                      </div>
                    </div>
                  </div>
                  {selectedSubRecipe && (
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteMasterRecipe(selectedSubRecipe.id);
                        setIsEditModalOpen(false);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Prep Recipe</span>
                    </button>
                  )}
                </div>
              ) : (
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

                  {totalRecipeCost > 0 && selectedProduct && (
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
              )}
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
                disabled={editingMode === 'sub_recipe' && !subRecipeName.trim()}
                className="px-4 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl shadow-xs cursor-pointer transition-all active:scale-95"
              >
                {editingMode === 'sub_recipe' ? 'Save Prep / Sub-Recipe' : 'Save Recipe BOM'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Recipe & Catalog Import Modal */}
      <BulkDataSyncModal
        isOpen={showBulkModal}
        onClose={() => setShowBulkModal(false)}
        initialFocus="recipes"
        mode="import_only"
      />
    </div>
  );
};
