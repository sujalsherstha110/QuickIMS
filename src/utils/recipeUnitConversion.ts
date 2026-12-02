import type { KitchenMasterRecipe, RecipeIngredient } from '../types';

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
