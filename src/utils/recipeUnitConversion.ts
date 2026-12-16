import type { KitchenMasterRecipe, Product, RecipeIngredient, StockItem } from '../types';

/**
 * Shared unit normalization, purchase-to-recipe unit conversion, and menu pricing helpers.
 * Keeps Pantry Stock in bulk units (kg, L, pcs) while letting Recipes use kitchen units (g, ml, pcs).
 */

export const normalizeUnitSymbol = (unit?: string | null): string => {
  const raw = String(unit || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();

  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(lower)) return 'g';
  if (['kg', 'kgs', 'kilo', 'kilogram', 'kilograms'].includes(lower)) return 'kg';
  if (['mg', 'milligram', 'milligrams'].includes(lower)) return 'mg';
  if (['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'].includes(lower)) return 'ml';
  if (['l', 'lt', 'ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres'].includes(lower)) return 'L';
  if (['pc', 'pcs', 'piece', 'pieces'].includes(lower)) return 'pcs';
  if (['pack', 'packs', 'pkt', 'pkts', 'packet', 'packets'].includes(lower)) return 'pack';
  if (['box', 'boxes'].includes(lower)) return 'box';
  if (['bottle', 'bottles', 'btl'].includes(lower)) return 'bottle';
  if (['can', 'cans'].includes(lower)) return 'can';
  if (['portion', 'portions', 'serving', 'servings'].includes(lower)) return 'portion';

  return raw;
};

const WEIGHT_IN_GRAMS: Record<string, number> = {
  mg: 0.001,
  g: 1,
  kg: 1000
};

const VOLUME_IN_ML: Record<string, number> = {
  ml: 1,
  L: 1000
};

/**
 * Returns the multiplier such that: qtyInFromUnit * factor === qtyInToUnit.
 * Returns null when units belong to incompatible dimensions (e.g., g vs pcs).
 */
export const getUnitConversionFactor = (
  fromUnit?: string | null,
  toUnit?: string | null
): number | null => {
  const from = normalizeUnitSymbol(fromUnit);
  const to = normalizeUnitSymbol(toUnit);
  if (!from || !to) return 1;
  if (from === to) return 1;

  if (WEIGHT_IN_GRAMS[from] !== undefined && WEIGHT_IN_GRAMS[to] !== undefined) {
    return WEIGHT_IN_GRAMS[from] / WEIGHT_IN_GRAMS[to];
  }

  if (VOLUME_IN_ML[from] !== undefined && VOLUME_IN_ML[to] !== undefined) {
    return VOLUME_IN_ML[from] / VOLUME_IN_ML[to];
  }

  return null;
};

/**
 * Converts a recipe quantity (e.g., 100 g) into the StockItem's base tracking unit (e.g., 0.1 kg).
 * Falls back safely to raw qty when units are custom or identical.
 */
export const convertRecipeQtyToStockUnit = (
  qtyInRecipeUnit: number,
  recipeUnit?: string | null,
  stockUnit?: string | null
): number => {
  const safeQty = Number(qtyInRecipeUnit || 0);
  if (!Number.isFinite(safeQty) || safeQty === 0) return 0;
  const factor = getUnitConversionFactor(recipeUnit, stockUnit);
  if (factor === null) return safeQty;
  return Number((safeQty * factor).toFixed(6));
};

/**
 * Computes cost per 1 recipe unit from a stock item's cost per 1 stock unit.
 * Example: Rice is 92/kg -> cost per 1 g = 92 * (1 g in kg = 0.001) = 0.092/g.
 */
export const computeRecipeUnitCostFromStock = (
  stockCostPerStockUnit: number,
  stockUnit?: string | null,
  recipeUnit?: string | null
): number => {
  const safeCost = Number(stockCostPerStockUnit || 0);
  if (!Number.isFinite(safeCost) || safeCost <= 0) return 0;
  const factor = getUnitConversionFactor(recipeUnit, stockUnit);
  if (factor === null) return safeCost;
  return Number((safeCost * factor).toFixed(6));
};

/**
 * Computes stock unit cost from a recipe line total cost (e.g., 100 g used costs 9.20,
 * and stock is tracked in kg -> 9.20 / (100 g in kg = 0.1 kg) = 92/kg).
 */
export const computeStockUnitCostFromRecipeLine = (
  lineTotalCost: number,
  qtyInRecipeUnit: number,
  recipeUnit?: string | null,
  stockUnit?: string | null
): number => {
  const qtyInStock = convertRecipeQtyToStockUnit(qtyInRecipeUnit, recipeUnit, stockUnit || recipeUnit);
  if (qtyInStock <= 0 || lineTotalCost <= 0) return 0;
  return Number((lineTotalCost / qtyInStock).toFixed(6));
};

export const isRecipeIngredientSafeForStockDeduction = (
  ingredient: {
    unit?: string | null;
    uomMissing?: boolean;
    quantityRequired?: number;
  },
  targetUnit?: string | null
): { safe: boolean; reason?: string } => {
  if (ingredient.uomMissing) {
    return { safe: false, reason: 'Missing UOM' };
  }
  const from = normalizeUnitSymbol(ingredient.unit);
  if (!from) {
    return { safe: false, reason: 'Missing UOM' };
  }
  const to = normalizeUnitSymbol(targetUnit);
  if (to && getUnitConversionFactor(from, to) === null) {
    return { safe: false, reason: `Incompatible unit (${from} vs ${to})` };
  }
  if (!Number.isFinite(Number(ingredient.quantityRequired || 0)) || Number(ingredient.quantityRequired || 0) <= 0) {
    return { safe: false, reason: 'Zero quantity' };
  }
  return { safe: true };
};

export interface ExpandedStockDeduction {
  ingredientId: string;
  ingredientName: string;
  quantityRequired: number;
  unit: string;
  stockUnit?: string;
}

export interface ExpandRecipeDeductionResult {
  deductions: ExpandedStockDeduction[];
  skippedWarnings: string[];
}

const normRecipeLookupKey = (name?: string | null): string =>
  String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Recursively expands recipe BOM rows (including nested Prep / Sub-Recipes) into raw Stock/Product deductions.
 * Strictly skips blank/missing-UOM rows, unverified batch yields, incompatible units, and circular references
 * so pantry stock is NEVER falsely deducted.
 */
export const expandRecipeIngredientsToStockDeductions = (params: {
  ingredients: RecipeIngredient[];
  masterRecipes?: KitchenMasterRecipe[];
  multiplier?: number;
  visitedSubRecipeIds?: Set<string>;
}): ExpandRecipeDeductionResult => {
  const multiplier = Number(params.multiplier ?? 1);
  if (!Number.isFinite(multiplier) || multiplier <= 0 || !Array.isArray(params.ingredients)) {
    return { deductions: [], skippedWarnings: [] };
  }

  const byId = new Map<string, KitchenMasterRecipe>();
  const byName = new Map<string, KitchenMasterRecipe>();
  (params.masterRecipes || []).forEach(r => {
    if (!r) return;
    byId.set(r.id, r);
    const k = normRecipeLookupKey(r.name);
    if (k && !byName.has(k)) byName.set(k, r);
  });

  const visited = params.visitedSubRecipeIds || new Set<string>();
  const deductions: ExpandedStockDeduction[] = [];
  const skippedWarnings: string[] = [];

  params.ingredients.forEach(ing => {
    if (!ing || ing.trackStock === false) return;

    const subMatch =
      (ing.ingredientId ? byId.get(ing.ingredientId) : undefined) ||
      (ing.ingredientType === 'sub_recipe' ? byName.get(normRecipeLookupKey(ing.ingredientName)) : undefined);

    if (ing.ingredientType === 'sub_recipe' || subMatch) {
      if (!subMatch) {
        skippedWarnings.push(`${ing.ingredientName}: Sub-recipe reference missing`);
        return;
      }
      if (visited.has(subMatch.id)) {
        skippedWarnings.push(`${subMatch.name}: Circular sub-recipe reference skipped`);
        return;
      }
      if (subMatch.yieldMissing || !subMatch.yieldQuantity || subMatch.yieldQuantity <= 0 || !normalizeUnitSymbol(subMatch.yieldUnit)) {
        skippedWarnings.push(`${subMatch.name}: Batch yield missing — skipped stock deduction`);
        return;
      }
      const safety = isRecipeIngredientSafeForStockDeduction(ing, subMatch.yieldUnit);
      if (!safety.safe) {
        skippedWarnings.push(`${subMatch.name}: ${safety.reason || 'Unsafe unit'} — skipped stock deduction`);
        return;
      }

      const usedInYieldUnit = convertRecipeQtyToStockUnit(Number(ing.quantityRequired || 0), ing.unit, subMatch.yieldUnit);
      const batchFraction = (usedInYieldUnit * multiplier) / Number(subMatch.yieldQuantity);
      if (batchFraction <= 0 || !Number.isFinite(batchFraction)) return;

      const nextVisited = new Set(visited);
      nextVisited.add(subMatch.id);
      const nested = expandRecipeIngredientsToStockDeductions({
        ingredients: subMatch.ingredients || [],
        masterRecipes: params.masterRecipes,
        multiplier: batchFraction,
        visitedSubRecipeIds: nextVisited
      });
      deductions.push(...nested.deductions);
      skippedWarnings.push(...nested.skippedWarnings);
      return;
    }

    if (ing.uomMissing || !normalizeUnitSymbol(ing.unit)) {
      skippedWarnings.push(`${ing.ingredientName}: Missing UOM — skipped stock deduction`);
      return;
    }

    if (!ing.ingredientId) {
      skippedWarnings.push(`${ing.ingredientName}: Unlinked ingredient — skipped stock deduction`);
      return;
    }

    const safety = isRecipeIngredientSafeForStockDeduction(ing, ing.stockUnit);
    if (!safety.safe) {
      skippedWarnings.push(`${ing.ingredientName}: ${safety.reason || 'Unsafe unit'} — skipped stock deduction`);
      return;
    }

    deductions.push({
      ingredientId: ing.ingredientId,
      ingredientName: ing.ingredientName,
      quantityRequired: Number((Number(ing.quantityRequired || 0) * multiplier).toFixed(6)),
      unit: ing.unit,
      stockUnit: ing.stockUnit
    });
  });

  return { deductions, skippedWarnings };
};

/**
 * Returns compatible recipe UOM choices given a StockItem's base tracking unit.
 */
export const getCompatibleRecipeUnits = (stockUnit?: string | null): string[] => {
  const norm = normalizeUnitSymbol(stockUnit);
  if (norm === 'kg' || norm === 'g' || norm === 'mg') {
    return ['g', 'kg'];
  }
  if (norm === 'L' || norm === 'ml') {
    return ['ml', 'L'];
  }
  return norm ? [norm] : ['pcs', 'g', 'kg', 'ml', 'L', 'portion'];
};

export interface SuggestedMenuPriceResult {
  foodCost: number;
  targetFoodCostPercent: number;
  preTaxPrice: number;
  vatAmount: number;
  totalWithVat: number;
  roundedPrice: number;
}

export const calculateSuggestedMenuPrice = (params: {
  foodCost: number;
  targetFoodCostPercent: number;
  taxRatePercent?: number;
  roundToNearest?: number;
}): SuggestedMenuPriceResult => {
  const foodCost = Math.max(0, Number(params.foodCost || 0));
  const targetPct = Math.max(1, Math.min(99, Number(params.targetFoodCostPercent || 32)));
  const taxPct = Math.max(0, Number(params.taxRatePercent ?? 13));
  const step = Math.max(1, Number(params.roundToNearest ?? 10));

  const preTaxPrice = foodCost > 0 ? foodCost / (targetPct / 100) : 0;
  const vatAmount = preTaxPrice * (taxPct / 100);
  const totalWithVat = preTaxPrice + vatAmount;
  const roundedPrice = totalWithVat > 0 ? Math.round(totalWithVat / step) * step : 0;

  return {
    foodCost: Number(foodCost.toFixed(2)),
    targetFoodCostPercent: targetPct,
    preTaxPrice: Number(preTaxPrice.toFixed(2)),
    vatAmount: Number(vatAmount.toFixed(2)),
    totalWithVat: Number(totalWithVat.toFixed(2)),
    roundedPrice
  };
};

export interface CostLookupStock {
  id: string;
  name: string;
  unit: string;
  costPrice: number;
  currentStock: number;
}

const buildCostLookupMaps = (
  stockItems: StockItem[],
  rawProductStocks: Product[] = [],
  masterRecipes: KitchenMasterRecipe[] = []
) => {
  const stockById = new Map<string, CostLookupStock>();
  const stockByName = new Map<string, CostLookupStock>();
  const subById = new Map<string, KitchenMasterRecipe>();
  const subByName = new Map<string, KitchenMasterRecipe>();

  const registerStock = (s: CostLookupStock) => {
    if (!s || !s.id) return;
    stockById.set(s.id, s);
    const k = normRecipeLookupKey(s.name);
    if (k && !stockByName.has(k)) stockByName.set(k, s);
  };

  if (stockItems && stockItems.length > 0) {
    stockItems.forEach(s =>
      registerStock({
        id: s.id,
        name: s.name,
        unit: normalizeUnitSymbol(s.unit) || s.unit || 'unit',
        costPrice: Number(s.costPrice || 0),
        currentStock: Number(s.currentStock || 0)
      })
    );
  } else {
    rawProductStocks.forEach(p =>
      registerStock({
        id: p.id,
        name: p.name,
        unit: normalizeUnitSymbol(p.unit || p.baseUnitSymbol) || 'unit',
        costPrice: Number(p.costPrice || 0),
        currentStock: Number(p.currentStock || 0)
      })
    );
  }

  (masterRecipes || []).forEach(r => {
    if (!r || !r.id) return;
    subById.set(r.id, r);
    const k = normRecipeLookupKey(r.name);
    if (k && !subByName.has(k)) subByName.set(k, r);
  });

  return { stockById, stockByName, subById, subByName };
};

export interface IngredientCostChange {
  ingredientName: string;
  quantityRequired: number;
  unit: string;
  oldCostPerUnit: number;
  newCostPerUnit: number;
  oldTotalCost: number;
  newTotalCost: number;
  sourceType: 'stock' | 'sub_recipe';
  portionLabel?: string;
}

export interface RecipeCostReviewSummary {
  changes: IngredientCostChange[];
  currentRecipeCost: number;
  proposedRecipeCost: number;
  costChangePercent: number;
  exceedsThreshold: boolean;
}

export type CostLookupMaps = ReturnType<typeof buildCostLookupMaps>;

export { buildCostLookupMaps };

const stripDismissedCost = (ing: RecipeIngredient): RecipeIngredient => {
  if (ing.dismissedCostPerUnit === undefined) return ing;
  const { dismissedCostPerUnit: _ignored, ...rest } = ing;
  return rest;
};

export const recalculateRecipeIngredientsCost = (
  ingredients: RecipeIngredient[],
  lookups: CostLookupMaps
): RecipeIngredient[] => {
  return (ingredients || []).map(rawIng => {
    const ing = stripDismissedCost(rawIng);
    const qty = Number(ing.quantityRequired || 0);
    const unitNorm = normalizeUnitSymbol(ing.unit);

    // Never auto-guess missing UOMs
    if (ing.uomMissing || !unitNorm) {
      return { ...ing };
    }

    const subMatch =
      (ing.ingredientId ? lookups.subById.get(ing.ingredientId) : undefined) ||
      (ing.ingredientType === 'sub_recipe'
        ? lookups.subByName.get(normRecipeLookupKey(ing.ingredientName))
        : undefined);

    if (ing.ingredientType === 'sub_recipe' || subMatch) {
      if (!subMatch) {
        return {
          ...ing,
          totalCost: Number((qty * Number(ing.costPerUnit || 0)).toFixed(2))
        };
      }
      const yieldUnitNorm = normalizeUnitSymbol(subMatch.yieldUnit) || subMatch.yieldUnit;
      const yieldQty = Number(subMatch.yieldQuantity || 0);
      const subCostPerYield =
        Number(subMatch.costPerYieldUnit || 0) > 0
          ? Number(subMatch.costPerYieldUnit)
          : yieldQty > 0
          ? Number(subMatch.totalCost || 0) / yieldQty
          : 0;

      if (subCostPerYield > 0 && yieldUnitNorm && getUnitConversionFactor(unitNorm, yieldUnitNorm) !== null) {
        const nextCostPerUnit = computeRecipeUnitCostFromStock(subCostPerYield, yieldUnitNorm, unitNorm);
        return {
          ...ing,
          ingredientId: ing.ingredientId || subMatch.id,
          ingredientType: 'sub_recipe',
          stockUnit: yieldUnitNorm,
          costPerUnit: nextCostPerUnit,
          totalCost: Number((qty * nextCostPerUnit).toFixed(2))
        };
      }

      return {
        ...ing,
        ingredientId: ing.ingredientId || subMatch.id,
        ingredientType: 'sub_recipe',
        stockUnit: yieldUnitNorm || ing.stockUnit,
        totalCost: Number((qty * Number(ing.costPerUnit || 0)).toFixed(2))
      };
    }

    const stockMatch =
      (ing.ingredientId ? lookups.stockById.get(ing.ingredientId) : undefined) ||
      lookups.stockByName.get(normRecipeLookupKey(ing.ingredientName));

    if (!stockMatch) {
      return {
        ...ing,
        totalCost: Number((qty * Number(ing.costPerUnit || 0)).toFixed(2))
      };
    }

    const stockUnitNorm = normalizeUnitSymbol(stockMatch.unit) || stockMatch.unit;
    if (stockUnitNorm && getUnitConversionFactor(unitNorm, stockUnitNorm) === null) {
      // Incompatible units (e.g. pcs vs kg) — keep existing costPerUnit safely
      return {
        ...ing,
        ingredientId: ing.ingredientId || stockMatch.id,
        stockUnit: stockUnitNorm,
        currentStock: stockMatch.currentStock,
        totalCost: Number((qty * Number(ing.costPerUnit || 0)).toFixed(2))
      };
    }

    const nextCostPerUnit =
      stockMatch.costPrice > 0
        ? computeRecipeUnitCostFromStock(stockMatch.costPrice, stockUnitNorm, unitNorm)
        : Number(ing.costPerUnit || 0);

    return {
      ...ing,
      ingredientId: ing.ingredientId || stockMatch.id,
      stockUnit: stockUnitNorm || ing.stockUnit,
      currentStock: stockMatch.currentStock,
      costPerUnit: nextCostPerUnit,
      totalCost: Number((qty * nextCostPerUnit).toFixed(2))
    };
  });
};

const resolveIngredientLatestUnitCost = (
  ing: RecipeIngredient,
  lookups: CostLookupMaps
): { newCostPerUnit: number; sourceType: 'stock' | 'sub_recipe' } | null => {
  const unitNorm = normalizeUnitSymbol(ing.unit);
  if (ing.uomMissing || !unitNorm) return null;

  const subMatch =
    (ing.ingredientId ? lookups.subById.get(ing.ingredientId) : undefined) ||
    (ing.ingredientType === 'sub_recipe'
      ? lookups.subByName.get(normRecipeLookupKey(ing.ingredientName))
      : undefined);

  if (ing.ingredientType === 'sub_recipe' || subMatch) {
    if (!subMatch) return null;
    const yieldUnitNorm = normalizeUnitSymbol(subMatch.yieldUnit) || subMatch.yieldUnit;
    const yieldQty = Number(subMatch.yieldQuantity || 0);
    const subCostPerYield =
      Number(subMatch.costPerYieldUnit || 0) > 0
        ? Number(subMatch.costPerYieldUnit)
        : yieldQty > 0
        ? Number(subMatch.totalCost || 0) / yieldQty
        : 0;
    if (subCostPerYield <= 0 || !yieldUnitNorm || getUnitConversionFactor(unitNorm, yieldUnitNorm) === null) {
      return null;
    }
    const nextCostPerUnit = computeRecipeUnitCostFromStock(subCostPerYield, yieldUnitNorm, unitNorm);
    return nextCostPerUnit > 0 ? { newCostPerUnit: nextCostPerUnit, sourceType: 'sub_recipe' } : null;
  }

  const stockMatch =
    (ing.ingredientId ? lookups.stockById.get(ing.ingredientId) : undefined) ||
    lookups.stockByName.get(normRecipeLookupKey(ing.ingredientName));
  if (!stockMatch || Number(stockMatch.costPrice || 0) <= 0) return null;

  const stockUnitNorm = normalizeUnitSymbol(stockMatch.unit) || stockMatch.unit;
  if (stockUnitNorm && getUnitConversionFactor(unitNorm, stockUnitNorm) === null) {
    return null;
  }
  const nextCostPerUnit = computeRecipeUnitCostFromStock(stockMatch.costPrice, stockUnitNorm, unitNorm);
  return nextCostPerUnit > 0 ? { newCostPerUnit: nextCostPerUnit, sourceType: 'stock' } : null;
};

const isActiveCostDiff = (ing: RecipeIngredient, resolvedCostPerUnit: number): boolean => {
  const qty = Number(ing.quantityRequired || 0);
  const oldTotal = Number(Number(ing.totalCost || 0).toFixed(2));
  const newTotal = Number((qty * resolvedCostPerUnit).toFixed(2));
  const oldUnit = Number(ing.costPerUnit || 0);

  if (Math.abs(newTotal - oldTotal) < 0.01 && Math.abs(resolvedCostPerUnit - oldUnit) < 0.001) {
    return false;
  }
  if (
    ing.dismissedCostPerUnit !== undefined &&
    Math.abs(Number(ing.dismissedCostPerUnit) - resolvedCostPerUnit) < 0.0001
  ) {
    return false;
  }
  return true;
};

export const detectRecipeCostChanges = (params: {
  ingredients: RecipeIngredient[];
  portionRecipes?: Array<{ portionName: string; ingredients: RecipeIngredient[] }>;
  lookups: CostLookupMaps;
}): RecipeCostReviewSummary => {
  const changes: IngredientCostChange[] = [];
  let currentRecipeCost = 0;
  let proposedRecipeCost = 0;

  (params.ingredients || []).forEach(ing => {
    const qty = Number(ing.quantityRequired || 0);
    const oldTotal = Number(Number(ing.totalCost || 0).toFixed(2));
    currentRecipeCost += oldTotal;

    const resolved = resolveIngredientLatestUnitCost(ing, params.lookups);
    if (resolved && isActiveCostDiff(ing, resolved.newCostPerUnit)) {
      const newTotal = Number((qty * resolved.newCostPerUnit).toFixed(2));
      proposedRecipeCost += newTotal;
      changes.push({
        ingredientName: ing.ingredientName,
        quantityRequired: qty,
        unit: normalizeUnitSymbol(ing.unit) || ing.unit,
        oldCostPerUnit: Number(ing.costPerUnit || 0),
        newCostPerUnit: resolved.newCostPerUnit,
        oldTotalCost: oldTotal,
        newTotalCost: newTotal,
        sourceType: resolved.sourceType
      });
    } else {
      proposedRecipeCost += oldTotal;
    }
  });

  (params.portionRecipes || []).forEach(pr => {
    (pr.ingredients || []).forEach(ing => {
      const qty = Number(ing.quantityRequired || 0);
      const oldTotal = Number(Number(ing.totalCost || 0).toFixed(2));
      const resolved = resolveIngredientLatestUnitCost(ing, params.lookups);
      if (resolved && isActiveCostDiff(ing, resolved.newCostPerUnit)) {
        const newTotal = Number((qty * resolved.newCostPerUnit).toFixed(2));
        changes.push({
          ingredientName: ing.ingredientName,
          quantityRequired: qty,
          unit: normalizeUnitSymbol(ing.unit) || ing.unit,
          oldCostPerUnit: Number(ing.costPerUnit || 0),
          newCostPerUnit: resolved.newCostPerUnit,
          oldTotalCost: oldTotal,
          newTotalCost: newTotal,
          sourceType: resolved.sourceType,
          portionLabel: pr.portionName
        });
      }
    });
  });

  const roundedCurrent = Number(currentRecipeCost.toFixed(2));
  const roundedProposed = Number(proposedRecipeCost.toFixed(2));

  let rawPct = 0;
  if (changes.length > 0) {
    if (roundedCurrent > 0 && Math.abs(roundedProposed - roundedCurrent) >= 0.01) {
      rawPct = ((roundedProposed - roundedCurrent) / roundedCurrent) * 100;
    } else {
      const oldChangesSum = changes.reduce((s, c) => s + Number(c.oldTotalCost || 0), 0);
      const newChangesSum = changes.reduce((s, c) => s + Number(c.newTotalCost || 0), 0);
      if (oldChangesSum > 0) {
        rawPct = ((newChangesSum - oldChangesSum) / oldChangesSum) * 100;
      } else if (newChangesSum > 0) {
        rawPct = 100;
      }
    }
  }
  const costChangePercent = Number(rawPct.toFixed(1));
  const exceedsThreshold = Math.abs(costChangePercent) >= 5;

  return {
    changes,
    currentRecipeCost: roundedCurrent,
    proposedRecipeCost: roundedProposed,
    costChangePercent,
    exceedsThreshold
  };
};

export const dismissIngredientsCostChanges = (
  ingredients: RecipeIngredient[],
  lookups: CostLookupMaps
): RecipeIngredient[] => {
  return (ingredients || []).map(ing => {
    const resolved = resolveIngredientLatestUnitCost(ing, lookups);
    if (resolved && isActiveCostDiff(ing, resolved.newCostPerUnit)) {
      return {
        ...ing,
        dismissedCostPerUnit: resolved.newCostPerUnit
      };
    }
    return ing;
  });
};

export const recalculateBatchRecipeCosts = (params: {
  selectedDishes: Product[];
  selectedSubRecipes: KitchenMasterRecipe[];
  stockItems: StockItem[];
  allProducts?: Product[];
  allMasterRecipes: KitchenMasterRecipe[];
}): {
  dishUpdates: Array<{ id: string; updates: Partial<Product> }>;
  subRecipeUpdates: Array<{ id: string; updates: Partial<KitchenMasterRecipe> }>;
} => {
  const rawProductStocks = (params.allProducts || []).filter(
    p => p.itemType === 'raw_ingredient' || (!p.itemType && String(p.category || '').toLowerCase().includes('raw'))
  );

  const lookups = buildCostLookupMaps(params.stockItems, rawProductStocks, params.allMasterRecipes);

  // Two passes for selected prep/sub-recipes so nested sub-recipe costs propagate cleanly
  const updatedSubById = new Map<string, KitchenMasterRecipe>();
  for (let pass = 0; pass < 2; pass++) {
    params.selectedSubRecipes.forEach(sub => {
      const nextIngredients = recalculateRecipeIngredientsCost(sub.ingredients || [], lookups);
      const nextTotalCost = Number(
        nextIngredients.reduce((s, i) => s + Number(i.totalCost || 0), 0).toFixed(2)
      );
      const yieldQty = Number(sub.yieldQuantity || 1);
      const nextCostPerYield =
        yieldQty > 0 ? Number((nextTotalCost / yieldQty).toFixed(4)) : nextTotalCost;

      const updatedSub: KitchenMasterRecipe = {
        ...sub,
        ingredients: nextIngredients,
        totalCost: nextTotalCost,
        costPerYieldUnit: nextCostPerYield
      };
      updatedSubById.set(sub.id, updatedSub);
      lookups.subById.set(sub.id, updatedSub);
      const k = normRecipeLookupKey(sub.name);
      if (k) lookups.subByName.set(k, updatedSub);
    });
  }

  const subRecipeUpdates = Array.from(updatedSubById.values()).map(updated => ({
    id: updated.id,
    updates: {
      ingredients: updated.ingredients,
      totalCost: updated.totalCost,
      costPerYieldUnit: updated.costPerYieldUnit
    }
  }));

  const dishUpdates = params.selectedDishes.map(dish => {
    const nextIngredients = recalculateRecipeIngredientsCost(dish.recipeIngredients || [], lookups);
    const nextStandardCost = Number(
      nextIngredients.reduce((s, i) => s + Number(i.totalCost || 0), 0).toFixed(2)
    );
    const nextPortionRecipes = (dish.portionRecipes || []).map(pr => ({
      ...pr,
      ingredients: recalculateRecipeIngredientsCost(pr.ingredients || [], lookups)
    }));

    const hasMapped =
      nextIngredients.length > 0 ||
      nextPortionRecipes.some(pr => (pr.ingredients || []).length > 0);

    const updates: Partial<Product> = {
      recipeIngredients: nextIngredients,
      ...(dish.portionRecipes ? { portionRecipes: nextPortionRecipes } : {}),
      ...(hasMapped
        ? { costPrice: nextStandardCost > 0 ? nextStandardCost : 0 }
        : {})
    };

    return { id: dish.id, updates };
  });

  return { dishUpdates, subRecipeUpdates };
};
