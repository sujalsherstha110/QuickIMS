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
