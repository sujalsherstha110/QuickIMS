import * as XLSX from 'xlsx';
import { Product, RecipeIngredient, StockItem } from '../types';
import {
  computeRecipeUnitCostFromStock,
  computeStockUnitCostFromRecipeLine,
  normalizeUnitSymbol
} from './recipeUnitConversion';

export type StockQtyPolicy = 'keep' | 'add' | 'overwrite';
export type RecipeSyncMode = 'replace_listed_dishes' | 'append_ingredients';

export interface ParsedMenuRow {
  rowIndex: number;
  id?: string;
  sku?: string;
  department: string;
  category: string;
  name: string;
  price: number;
  previousPrice?: number;
  targetFoodCostPercent?: number;
  subCategory: string;
  prepStyle: string;
  tileColor: string;
  orderRoutingStation: 'kitchen' | 'bar';
  taxRatePercent?: number;
  isTaxInclusive?: boolean;
  preserveExistingClassification?: boolean;
}

export interface ParsedStockRow {
  rowIndex: number;
  id?: string;
  sku?: string;
  name: string;
  category: string;
  unit: string;
  costPrice: number;
  currentStock?: number;
  minReorderLevel?: number;
  storageLocation?: string;
  supplierName?: string;
  trackStock?: boolean;
}

export interface ParsedRecipeRow {
  rowIndex: number;
  dishId?: string;
  dishSku?: string;
  dishName: string;
  ingredientId?: string;
  ingredientSku?: string;
  ingredientName: string;
  ingredientCategory?: string;
  ingredientUnit?: string;
  ingredientCostPrice?: number;
  lineTotalCost?: number;
  quantityRequired: number;
  targetFoodCostPercent?: number;
}

export interface ParsedBulkWorkbook {
  fileName: string;
  menuRows: ParsedMenuRow[];
  stockRows: ParsedStockRow[];
  recipeRows: ParsedRecipeRow[];
  detectedSheets: string[];
  warnings: string[];
}

export interface PlannedMenuAction {
  action: 'create' | 'update' | 'unchanged';
  row: ParsedMenuRow;
  existingProduct?: Product;
  changedFields: string[];
  payload?: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>;
  updatePatch?: Partial<Product>;
}

export interface PlannedStockAction {
  action: 'create' | 'update' | 'unchanged';
  row: ParsedStockRow;
  existingStock?: StockItem;
  changedFields: string[];
  payload?: Omit<StockItem, 'id' | 'createdAt' | 'updatedAt'>;
  updatePatch?: Partial<StockItem>;
}

export interface PlannedDishRecipeAction {
  dishId: string;
  dishName: string;
  dishSku?: string;
  isNewDishFromFile?: boolean;
  action: 'update' | 'unchanged' | 'warning';
  previousCount: number;
  nextIngredients: RecipeIngredient[];
  nextTotalCost: number;
  matchedIngredientsCount: number;
  autoCreatedIngredientNames: string[];
  warnings: string[];
}

export interface BulkSyncPlan {
  menuActions: PlannedMenuAction[];
  stockActions: PlannedStockAction[];
  autoCreatedStocks: Omit<StockItem, 'id' | 'createdAt' | 'updatedAt'>[];
  recipeActions: PlannedDishRecipeAction[];
  recipeWarnings: string[];
  summary: {
    menuCreate: number;
    menuUpdate: number;
    menuUnchanged: number;
    stockCreate: number;
    stockUpdate: number;
    stockUnchanged: number;
    autoCreateIngredients: number;
    recipeDishesUpdated: number;
    recipeDishesUnchanged: number;
    warningsCount: number;
  };
}

const normalizeKey = (val: string | undefined | null): string =>
  String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');

const normalizeHeader = (header: string): string =>
  String(header || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

const parseNum = (val: unknown): number | undefined => {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  if (!cleaned) return undefined;
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : undefined;
};

const parseBool = (val: unknown): boolean | undefined => {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (['true', 'yes', '1', 'y', 'on', 'active'].includes(s)) return true;
  if (['false', 'no', '0', 'n', 'off', 'inactive'].includes(s)) return false;
  return undefined;
};

export const inferMenuDepartment = (p: Product): string => {
  if (p.department && p.department.trim()) return p.department.trim();
  const cat = String(p.category || '').toLowerCase();
  if (
    p.orderRoutingStation === 'bar' ||
    p.itemType === 'beverage' ||
    cat.includes('alcohol') ||
    cat.includes('cold') ||
    cat.includes('hot') ||
    cat.includes('coffee') ||
    cat.includes('drink') ||
    cat.includes('bar') ||
    cat.includes('beverage')
  ) {
    return 'Drink';
  }
  return 'Food';
};

export const isMenuProduct = (p: Product | undefined | null): p is Product => {
  if (!p) return false;
  return (
    p.status !== 'discontinued' &&
    p.itemType !== 'raw_ingredient' &&
    !String(p.category || '').toLowerCase().includes('raw')
  );
};

// Parse raw CSV/TSV text into normalized object rows using header line
const parseCsvTextToObjects = (csvText: string): Record<string, string>[] => {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter(l => l.trim().length > 0);
  if (lines.length < 2) return [];

  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };

  const headers = splitLine(lines[0]);
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitLine(lines[i]);
    if (cells.every(c => !c)) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cells[idx] ?? '';
    });
    rows.push(obj);
  }
  return rows;
};

const pickVal = (row: Record<string, any>, aliases: string[]): any => {
  const normalizedMap = new Map<string, any>();
  Object.keys(row).forEach(k => {
    normalizedMap.set(normalizeHeader(k), row[k]);
  });
  for (const alias of aliases) {
    const v = normalizedMap.get(normalizeHeader(alias));
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      return v;
    }
  }
  return undefined;
};

const classifySheetKind = (
  sheetName: string,
  sampleRow: Record<string, any> | undefined
): 'menu' | 'stock' | 'recipe' | 'unknown' => {
  const sName = normalizeHeader(sheetName);
  const keys = sampleRow ? Object.keys(sampleRow).map(normalizeHeader) : [];

  const hasDishCol = keys.some(k => ['dishname', 'dishid', 'dishsku', 'menuitem', 'recipefor'].includes(k));
  const hasIngredientCol = keys.some(k => ['ingredientname', 'ingredientid', 'ingredientsku', 'ingredient'].includes(k));
  const hasQtyReq = keys.some(k => ['quantityrequired', 'qtyrequired', 'recipeqty', 'qtyperportion', 'amountrequired'].includes(k));

  if (
    sName.includes('recipe') ||
    sName.includes('bom') ||
    (hasIngredientCol && (hasDishCol || hasQtyReq))
  ) {
    return 'recipe';
  }

  const hasStockUnit = keys.some(k => ['unit', 'baseunit', 'stockunit'].includes(k));
  const hasStockQty = keys.some(k => ['currentstock', 'stock', 'qtyonhand', 'minreorderlevel', 'reorderlevel'].includes(k));
  const hasMenuPrice = keys.some(k => ['price', 'retailprice', 'sellingprice', 'rate'].includes(k));
  const hasCostPrice = keys.some(k => ['costprice', 'cost', 'unitcost', 'purchaseprice'].includes(k));

  if (
    sName.includes('stock') ||
    sName.includes('ingredient') ||
    sName.includes('pantry') ||
    ((hasStockUnit || hasStockQty || hasCostPrice) && !hasMenuPrice)
  ) {
    return 'stock';
  }

  if (
    sName.includes('menu') ||
    sName.includes('dish') ||
    sName.includes('product') ||
    hasMenuPrice ||
    keys.includes('department') ||
    keys.includes('orderroutingstation')
  ) {
    return 'menu';
  }

  return 'unknown';
};

const parseMenuObjects = (objects: Record<string, any>[]): ParsedMenuRow[] => {
  const out: ParsedMenuRow[] = [];
  objects.forEach((raw, idx) => {
    const name = String(pickVal(raw, ['Name', 'ItemName', 'DishName', 'ProductName', 'Title']) || '').trim();
    const priceRaw = parseNum(pickVal(raw, ['Price', 'RetailPrice', 'SellingPrice', 'Rate', 'MRP']));
    if (!name || priceRaw === undefined || priceRaw <= 0) return;

    const id = String(pickVal(raw, ['ID', 'ProductID', 'DishID']) || '').trim() || undefined;
    const sku = String(pickVal(raw, ['SKU', 'ItemCode', 'Code']) || '').trim() || undefined;
    let dept = String(pickVal(raw, ['Department', 'Dept']) || '').trim();
    const cat = String(pickVal(raw, ['Category', 'MenuCategory']) || '').trim() || 'General';
    const subCat = String(pickVal(raw, ['SubCategory', 'SubCat']) || '').trim() || 'Standard';
    const prep = String(pickVal(raw, ['PrepStyle', 'Prep', 'Style']) || '').trim() || 'Normal';
    const color = String(pickVal(raw, ['TileColorHex', 'TileColor', 'Color']) || '').trim();
    const routing = String(pickVal(raw, ['OrderRoutingStation', 'Station', 'Routing']) || '').trim().toLowerCase();
    const taxRatePercent = parseNum(pickVal(raw, ['TaxRatePercent', 'VAT', 'VATPercent', 'TaxPercent']));
    const isTaxInclusive = parseBool(pickVal(raw, ['IsTaxInclusive', 'TaxInclusive', 'VatInclusive']));
    const previousPrice = parseNum(pickVal(raw, ['PreviousPrice', 'OldPrice', 'PriceBeforeRevision']));
    const targetFoodCostPercent = parseNum(pickVal(raw, ['TargetFoodCostPercent', 'TargetFoodCost', 'FoodCostTarget']));

    const deptLower = dept.toLowerCase();
    const catLower = cat.toLowerCase();
    const nameLower = name.toLowerCase();

    const isDrink =
      routing === 'bar' ||
      deptLower.includes('drink') ||
      deptLower.includes('bar') ||
      deptLower.includes('beverage') ||
      catLower.includes('bar') ||
      catLower.includes('beer') ||
      catLower.includes('wine') ||
      catLower.includes('cocktail') ||
      catLower.includes('drink') ||
      catLower.includes('beverage') ||
      nameLower.includes('beer') ||
      nameLower.includes('cocktail') ||
      nameLower.includes('whiskey') ||
      nameLower.includes('vodka') ||
      nameLower.includes('wine') ||
      nameLower.includes('juice') ||
      nameLower.includes('tea') ||
      nameLower.includes('coffee') ||
      nameLower.includes('shake');

    if (!dept) dept = isDrink ? 'Drink' : 'Food';
    const station: 'kitchen' | 'bar' = routing === 'kitchen' ? 'kitchen' : isDrink ? 'bar' : 'kitchen';
    const tileColor = color && color.startsWith('#') ? color : isDrink ? '#2563eb' : '#d97706';

    out.push({
      rowIndex: idx + 2,
      id,
      sku,
      department: dept,
      category: cat,
      name,
      price: priceRaw,
      previousPrice,
      targetFoodCostPercent,
      subCategory: subCat,
      prepStyle: prep,
      tileColor,
      orderRoutingStation: station,
      taxRatePercent,
      isTaxInclusive
    });
  });
  return out;
};

const parseStockObjects = (objects: Record<string, any>[]): ParsedStockRow[] => {
  const out: ParsedStockRow[] = [];
  objects.forEach((raw, idx) => {
    const name = String(pickVal(raw, ['Name', 'IngredientName', 'StockName', 'ItemName']) || '').trim();
    if (!name) return;

    const id = String(pickVal(raw, ['ID', 'StockID', 'IngredientID']) || '').trim() || undefined;
    const sku = String(pickVal(raw, ['SKU', 'Code', 'ItemCode']) || '').trim() || undefined;
    const category = String(pickVal(raw, ['Category', 'StockCategory', 'IngredientCategory']) || '').trim() || 'Pantry';
    const rawUnit = String(pickVal(raw, ['Unit', 'BaseUnit', 'StockUnit', 'UOM']) || '').trim() || 'kg';
    const unit = normalizeUnitSymbol(rawUnit) || 'kg';
    const costPrice = parseNum(pickVal(raw, ['CostPrice', 'Cost', 'UnitCost', 'PurchasePrice'])) ?? 0;
    const currentStock = parseNum(pickVal(raw, ['CurrentStock', 'Stock', 'QtyOnHand', 'Quantity']));
    const minReorderLevel = parseNum(pickVal(raw, ['MinReorderLevel', 'ReorderLevel', 'MinStock']));
    const storageLocation = String(pickVal(raw, ['StorageLocation', 'Location', 'Storage']) || '').trim() || undefined;
    const supplierName = String(pickVal(raw, ['SupplierName', 'Supplier', 'Vendor']) || '').trim() || undefined;
    const trackStock = parseBool(pickVal(raw, ['TrackStock', 'Tracked']));

    out.push({
      rowIndex: idx + 2,
      id,
      sku,
      name,
      category,
      unit,
      costPrice: Math.max(0, costPrice),
      currentStock: currentStock !== undefined ? Math.max(0, currentStock) : undefined,
      minReorderLevel: minReorderLevel !== undefined ? Math.max(0, minReorderLevel) : undefined,
      storageLocation,
      supplierName,
      trackStock
    });
  });
  return out;
};

const parseRecipeObjects = (objects: Record<string, any>[]): ParsedRecipeRow[] => {
  const out: ParsedRecipeRow[] = [];
  objects.forEach((raw, idx) => {
    const dishName = String(pickVal(raw, ['DishName', 'MenuItem', 'MenuName', 'Dish', 'ProductName', 'RecipeFor']) || '').trim();
    const dishId = String(pickVal(raw, ['DishID', 'ProductID']) || '').trim() || undefined;
    const dishSku = String(pickVal(raw, ['DishSKU', 'MenuSKU']) || '').trim() || undefined;

    const ingredientName = String(pickVal(raw, ['IngredientName', 'Ingredient', 'StockName', 'RawItem', 'Ingredients']) || '').trim();
    const ingredientId = String(pickVal(raw, ['IngredientID', 'StockID']) || '').trim() || undefined;
    const ingredientSku = String(pickVal(raw, ['IngredientSKU', 'StockSKU']) || '').trim() || undefined;
    const ingredientCategory = String(pickVal(raw, ['IngredientCategory', 'Category']) || '').trim() || undefined;
    const rawIngUnit = String(pickVal(raw, ['IngredientUnit', 'Unit', 'UOM']) || '').trim();
    const ingredientUnit = rawIngUnit ? normalizeUnitSymbol(rawIngUnit) : undefined;
    const explicitUnitCost = parseNum(pickVal(raw, ['IngredientCostPrice', 'CostPerUnit', 'UnitCost', 'CostPrice']));
    const lineTotalCost = parseNum(pickVal(raw, ['LineTotalCost', 'LineCost', 'TotalCost', 'Cost']));
    const qty = parseNum(pickVal(raw, ['QuantityRequired', 'QtyRequired', 'QtyUsed', 'Quantity', 'Qty', 'RecipeQty', 'Amount']));
    const targetFoodCostPercent = parseNum(pickVal(raw, ['TargetFoodCostPercent', 'TargetFoodCost']));

    if ((!dishName && !dishId && !dishSku) || (!ingredientName && !ingredientId && !ingredientSku)) return;
    if (qty === undefined || qty <= 0) return;

    const derivedUnitCost =
      explicitUnitCost !== undefined && explicitUnitCost > 0
        ? explicitUnitCost
        : lineTotalCost !== undefined && lineTotalCost > 0
        ? Number((lineTotalCost / qty).toFixed(6))
        : undefined;

    out.push({
      rowIndex: idx + 2,
      dishId,
      dishSku,
      dishName,
      ingredientId,
      ingredientSku,
      ingredientName,
      ingredientCategory,
      ingredientUnit,
      ingredientCostPrice: derivedUnitCost !== undefined ? Math.max(0, derivedUnitCost) : undefined,
      lineTotalCost: lineTotalCost !== undefined ? Math.max(0, lineTotalCost) : undefined,
      quantityRequired: qty,
      targetFoodCostPercent
    });
  });
  return out;
};

const parsePercentCell = (val: unknown): number | undefined => {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return undefined;
    return val <= 1 ? Number((val * 100).toFixed(2)) : Number(val.toFixed(2));
  }
  const str = String(val).trim();
  const parsed = parseNum(str);
  if (parsed === undefined || parsed <= 0) return undefined;
  if (!str.includes('%') && parsed <= 1) {
    return Number((parsed * 100).toFixed(2));
  }
  return Number(parsed.toFixed(2));
};

const isMeaningfulSheetCategory = (sheetName: string): string | undefined => {
  const cleaned = String(sheetName || '').trim();
  const norm = normalizeHeader(cleaned);
  if (!norm) return undefined;
  if (/^sheet\d*$/.test(norm)) return undefined;
  const genericNames = new Set([
    'recipes', 'recipe', 'bom', 'recipesbom', 'foodcost', 'foodcosting',
    'costing', 'menu', 'menuitems', 'all', 'master', 'template', 'summary',
    'legend', 'index', 'data'
  ]);
  return genericNames.has(norm) ? undefined : cleaned;
};

const inferStationAndDeptFromCategory = (category: string, dishName: string): {
  department: string;
  station: 'kitchen' | 'bar';
  tileColor: string;
} => {
  const combined = `${category} ${dishName}`.toLowerCase();
  const isDrink =
    combined.includes('drink') ||
    combined.includes('bar') ||
    combined.includes('beverage') ||
    combined.includes('cocktail') ||
    combined.includes('mocktail') ||
    combined.includes('beer') ||
    combined.includes('wine') ||
    combined.includes('whiskey') ||
    combined.includes('vodka') ||
    combined.includes('coffee') ||
    combined.includes('tea') ||
    combined.includes('juice') ||
    combined.includes('shake') ||
    combined.includes('smoothie');
  return {
    department: isDrink ? 'Drink' : 'Food',
    station: isDrink ? 'bar' : 'kitchen',
    tileColor: isDrink ? '#2563eb' : '#d97706'
  };
};

/**
 * Parses stacked or side-by-side dish-card Excel sheets where each dish card looks like:
 *   Row N:   [DISH TITLE]                           (optional adjacent price)
 *   Row N+1: [INGREDIENTS] | [UOM] | [QTY USED] | [COST]
 *   Row N+2: [RICE]        | [GM]  | [100]      | [9.20]
 *   ...
 *   Footer:  [Food Cost]   | [20%] |            | [108.35]
 *            [Vat]         | [13%] |            | [70.43]
 *            [Total Menu Sales Price]           | [612.18]
 *            [Rounded Off]                      | [610.00]
 */
const parseStackedDishCardSheet = (
  sheetName: string,
  grid: any[][]
): {
  isStackedSheet: boolean;
  cardCount: number;
  menuRows: ParsedMenuRow[];
  recipeRows: ParsedRecipeRow[];
} => {
  const ingHeaders = new Set(['ingredients', 'ingredient', 'ingredientname', 'rawmaterial', 'rawmaterials', 'items', 'item']);
  const uomHeaders = new Set(['uom', 'unit', 'units', 'measure']);
  const qtyHeaders = new Set(['qtyused', 'qty', 'quantity', 'quantityused', 'qtyrequired', 'quantityrequired', 'recipeqty', 'usedqty']);
  const costHeaders = new Set(['cost', 'linecost', 'totalcost', 'amount', 'price']);
  const flatDishHeaders = new Set(['dishname', 'dishid', 'dishsku', 'menuitem', 'recipefor', 'productname']);

  const legendSkipPrefixes = ['averagefoodcost', 'legend', 'revisedprice', 'pricebeforerevision', 'pricesbeforerevision'];
  const summaryStartLabels = new Set([
    'foodcost', 'calculation', 'vat', 'tax', 'totalmenusalesprice', 'totalsalesprice',
    'menusalesprice', 'roundedoff', 'roundedprice', 'totalcost', 'subtotal', 'sellingprice'
  ]);

  interface CardHeaderAnchor {
    row: number;
    cIng: number;
    cUom: number;
    cQty: number;
    cCost: number;
    maxCol: number;
  }

  const anchors: CardHeaderAnchor[] = [];
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r];
    if (!Array.isArray(row)) continue;

    // If this row already has a flat-table DishName column, it is NOT a stacked dish-card header
    const rowNorms = row.map(c => normalizeHeader(String(c ?? '')));
    if (rowNorms.some(h => flatDishHeaders.has(h))) {
      continue;
    }

    for (let c = 0; c < row.length; c++) {
      if (!ingHeaders.has(rowNorms[c])) continue;

      let cUom = -1;
      let cQty = -1;
      let cCost = -1;
      const searchLimit = Math.min(row.length - 1, c + 6);
      for (let k = c + 1; k <= searchLimit; k++) {
        const h = rowNorms[k];
        if (!h) continue;
        if (ingHeaders.has(h)) break; // next horizontal card starts
        if (cUom === -1 && uomHeaders.has(h)) cUom = k;
        else if (cQty === -1 && qtyHeaders.has(h)) cQty = k;
        else if (cCost === -1 && costHeaders.has(h)) cCost = k;
      }

      if (cQty !== -1 && (cUom !== -1 || cCost !== -1)) {
        const maxCol = Math.max(c, cUom, cQty, cCost);
        anchors.push({ row: r, cIng: c, cUom, cQty, cCost, maxCol });
        c = maxCol;
      }
    }
  }

  if (anchors.length === 0) {
    return { isStackedSheet: false, cardCount: 0, menuRows: [], recipeRows: [] };
  }

  const sheetCategory = isMeaningfulSheetCategory(sheetName);
  const menuRows: ParsedMenuRow[] = [];
  const recipeRows: ParsedRecipeRow[] = [];
  let cardCount = 0;

  anchors.forEach((anchor, anchorIdx) => {
    const { row: headerRow, cIng, cUom, cQty, cCost, maxCol } = anchor;

    // Find next anchor below in overlapping columns so cards don't bleed into one another
    let nextOverlappingAnchorRow = grid.length;
    for (let j = anchorIdx + 1; j < anchors.length; j++) {
      const other = anchors[j];
      const overlapsCols = !(other.maxCol < cIng || other.cIng > maxCol);
      if (overlapsCols && other.row > headerRow) {
        nextOverlappingAnchorRow = other.row;
        break;
      }
    }

    // 1. Find dish title 1-3 rows above headerRow
    let dishName = '';
    let titleAdjacentPrice: number | undefined;
    for (let rUp = headerRow - 1; rUp >= Math.max(0, headerRow - 3); rUp--) {
      const upRow = grid[rUp] || [];
      let candidateText = '';
      for (let c = cIng; c <= maxCol; c++) {
        const raw = String(upRow[c] ?? '').trim();
        if (raw && parseNum(raw) === undefined) {
          candidateText = raw;
          break;
        }
      }
      if (!candidateText) continue;

      const normCand = normalizeHeader(candidateText);
      if (legendSkipPrefixes.some(p => normCand.startsWith(p))) break;
      if (summaryStartLabels.has(normCand) || ingHeaders.has(normCand)) break;

      dishName = candidateText;
      for (let cRight = maxCol + 1; cRight <= Math.min((upRow.length || 0) - 1, maxCol + 2); cRight++) {
        const adjNum = parseNum(upRow[cRight]);
        if (adjNum !== undefined && adjNum > 0) {
          titleAdjacentPrice = adjNum;
          break;
        }
      }
      break;
    }

    if (!dishName && anchors.length === 1 && sheetCategory) {
      dishName = sheetCategory;
    }
    if (!dishName) return;

    // 2. Parse ingredient rows until summary block, empty gap, or next card
    const cardIngredients: ParsedRecipeRow[] = [];
    let footerStartRow = nextOverlappingAnchorRow;
    let emptyRun = 0;

    for (let r = headerRow + 1; r < nextOverlappingAnchorRow; r++) {
      const row = grid[r] || [];
      const rawIngCell = String(row[cIng] ?? '').trim();
      const normIng = normalizeHeader(rawIngCell);

      if (summaryStartLabels.has(normIng) || normIng.startsWith('foodcost') || normIng.startsWith('totalmenusales') || normIng.startsWith('roundedoff')) {
        footerStartRow = r;
        break;
      }

      const rowEmpty = row.slice(cIng, maxCol + 1).every(cell => String(cell ?? '').trim() === '');
      if (rowEmpty) {
        emptyRun++;
        if (emptyRun >= 2) {
          footerStartRow = r + 1;
          break;
        }
        continue;
      }
      emptyRun = 0;

      if (!rawIngCell) continue;
      const qty = parseNum(row[cQty]);
      if (qty === undefined || qty <= 0) continue;

      const rawUom = cUom >= 0 ? String(row[cUom] ?? '').trim() : '';
      const unit = rawUom ? normalizeUnitSymbol(rawUom) : undefined;
      const lineCost = cCost >= 0 ? parseNum(row[cCost]) : undefined;
      const unitCost = lineCost !== undefined && lineCost >= 0 ? Number((lineCost / qty).toFixed(6)) : undefined;

      cardIngredients.push({
        rowIndex: r + 1,
        dishName,
        ingredientName: rawIngCell,
        ingredientUnit: unit,
        ingredientCostPrice: unitCost,
        lineTotalCost: lineCost !== undefined ? Math.max(0, lineCost) : undefined,
        quantityRequired: qty
      });
    }

    if (cardIngredients.length === 0) return;

    // 3. Parse summary footer rows (Food Cost %, Vat %, Total Menu Sales Price, Rounded Off)
    let targetFoodCostPercent: number | undefined;
    let taxRatePercent: number | undefined;
    let totalSalesPrice: number | undefined;
    let roundedPrice: number | undefined;
    let previousPrice: number | undefined;

    const footerLimit = Math.min(nextOverlappingAnchorRow, footerStartRow + 8);
    for (let rf = footerStartRow; rf < footerLimit; rf++) {
      const fRow = grid[rf] || [];
      const label = normalizeHeader(String(fRow[cIng] ?? ''));
      if (!label) continue;
      if (!summaryStartLabels.has(label) && !label.startsWith('foodcost') && !label.startsWith('vat') && !label.startsWith('totalmenu') && !label.startsWith('rounded')) {
        // Stop once we hit blank/unrelated rows past the footer
        if (rf > footerStartRow + 1) break;
        continue;
      }

      const readFooterNumericValue = (): number | undefined => {
        if (cCost >= 0) {
          const v = parseNum(fRow[cCost]);
          if (v !== undefined && v > 0) return v;
        }
        for (let ck = maxCol; ck > cIng; ck--) {
          const v = parseNum(fRow[ck]);
          if (v !== undefined && v > 0) return v;
        }
        return undefined;
      };

      const readFooterPercentValue = (): number | undefined => {
        for (let ck = cIng + 1; ck < maxCol; ck++) {
          const p = parsePercentCell(fRow[ck]);
          if (p !== undefined) return p;
        }
        if (cCost > cIng + 1) {
          const p = parsePercentCell(fRow[cIng + 1]);
          if (p !== undefined) return p;
        }
        const labelStr = String(fRow[cIng] ?? '');
        if (labelStr.includes('%')) {
          return parsePercentCell(labelStr);
        }
        return undefined;
      };

      if (label.startsWith('foodcost')) {
        targetFoodCostPercent = readFooterPercentValue();
      } else if (label === 'vat' || label === 'tax' || label.startsWith('vat')) {
        taxRatePercent = readFooterPercentValue();
      } else if (label.includes('salesprice') || label.includes('menusales')) {
        totalSalesPrice = readFooterNumericValue();
      } else if (label.startsWith('rounded')) {
        roundedPrice = readFooterNumericValue();
        for (let cRight = maxCol + 1; cRight <= Math.min((fRow.length || 0) - 1, maxCol + 2); cRight++) {
          const rawAdj = String(fRow[cRight] ?? '').trim();
          if (rawAdj && /^[0-9.,]+$/.test(rawAdj)) {
            const p = parseNum(rawAdj);
            if (p !== undefined && p > 0) {
              previousPrice = p;
              break;
            }
          }
        }
      }
    }

    const finalMenuPrice =
      roundedPrice ??
      (totalSalesPrice !== undefined ? Math.round(totalSalesPrice) : undefined) ??
      titleAdjacentPrice;

    cardIngredients.forEach(ri => {
      if (targetFoodCostPercent !== undefined) {
        ri.targetFoodCostPercent = targetFoodCostPercent;
      }
      recipeRows.push(ri);
    });

    if (finalMenuPrice !== undefined && finalMenuPrice > 0) {
      const cat = sheetCategory || 'General';
      const { department, station, tileColor } = inferStationAndDeptFromCategory(cat, dishName);
      menuRows.push({
        rowIndex: headerRow + 1,
        department,
        category: cat,
        name: dishName,
        price: Number(finalMenuPrice.toFixed(2)),
        previousPrice: previousPrice && previousPrice !== finalMenuPrice ? previousPrice : undefined,
        targetFoodCostPercent,
        subCategory: 'Standard',
        prepStyle: 'Normal',
        tileColor,
        orderRoutingStation: station,
        taxRatePercent,
        isTaxInclusive: true,
        preserveExistingClassification: true
      });
    }

    cardCount++;
  });

  return {
    isStackedSheet: cardCount > 0,
    cardCount,
    menuRows,
    recipeRows
  };
};

export const parseUploadedWorkbookFile = async (
  file: File,
  fallbackKind?: 'menu' | 'stock' | 'recipe'
): Promise<ParsedBulkWorkbook> => {
  const lower = file.name.toLowerCase();
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');
  const menuRows: ParsedMenuRow[] = [];
  const stockRows: ParsedStockRow[] = [];
  const recipeRows: ParsedRecipeRow[] = [];
  const detectedSheets: string[] = [];
  const warnings: string[] = [];

  if (isExcel) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    workbook.SheetNames.forEach(sheetName => {
      const sheet = workbook.Sheets[sheetName];

      // 1. Check first for stacked dish-card Excel layout (single or multiple dish cards on this sheet)
      const grid = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
      if (grid.length > 0) {
        const stacked = parseStackedDishCardSheet(sheetName, grid);
        if (stacked.isStackedSheet) {
          menuRows.push(...stacked.menuRows);
          recipeRows.push(...stacked.recipeRows);
          detectedSheets.push(
            `${sheetName} (${stacked.cardCount} dish card${stacked.cardCount === 1 ? '' : 's'}, ${stacked.recipeRows.length} ingredients)`
          );
          return;
        }
      }

      // 2. Standard flat-table parsing (Menu_Items / Stock_Ingredients / Recipes_BOM)
      const objects = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });
      if (objects.length === 0) return;

      let kind = classifySheetKind(sheetName, objects[0]);
      if (kind === 'unknown' && fallbackKind) kind = fallbackKind;

      if (kind === 'menu') {
        const parsed = parseMenuObjects(objects);
        menuRows.push(...parsed);
        detectedSheets.push(`${sheetName} (${parsed.length} menu)`);
      } else if (kind === 'stock') {
        const parsed = parseStockObjects(objects);
        stockRows.push(...parsed);
        detectedSheets.push(`${sheetName} (${parsed.length} stocks)`);
      } else if (kind === 'recipe') {
        const parsed = parseRecipeObjects(objects);
        recipeRows.push(...parsed);
        detectedSheets.push(`${sheetName} (${parsed.length} recipe rows)`);
      } else {
        warnings.push(`Skipped unrecognized sheet "${sheetName}" (${objects.length} rows).`);
      }
    });
  } else {
    const text = await file.text();
    const objects = parseCsvTextToObjects(text);
    if (objects.length === 0) {
      warnings.push('No data rows found in uploaded CSV file.');
    } else {
      let kind = classifySheetKind(file.name, objects[0]);
      if (kind === 'unknown' && fallbackKind) kind = fallbackKind;

      if (kind === 'menu') {
        const parsed = parseMenuObjects(objects);
        menuRows.push(...parsed);
        detectedSheets.push(`CSV (${parsed.length} menu items)`);
      } else if (kind === 'stock') {
        const parsed = parseStockObjects(objects);
        stockRows.push(...parsed);
        detectedSheets.push(`CSV (${parsed.length} stock items)`);
      } else if (kind === 'recipe') {
        const parsed = parseRecipeObjects(objects);
        recipeRows.push(...parsed);
        detectedSheets.push(`CSV (${parsed.length} recipe rows)`);
      } else {
        warnings.push('Could not detect columns for Menu, Stock Ingredients, or Recipes BOM.');
      }
    }
  }

  return {
    fileName: file.name,
    menuRows,
    stockRows,
    recipeRows,
    detectedSheets,
    warnings
  };
};

export const buildBulkSyncPlan = (params: {
  parsed: ParsedBulkWorkbook;
  existingProducts: Product[];
  existingStocks: StockItem[];
  stockQtyPolicy: StockQtyPolicy;
  recipeSyncMode: RecipeSyncMode;
  autoCreateMissingIngredients: boolean;
  includeMenuUpdates?: boolean;
}): BulkSyncPlan => {
  const {
    parsed,
    existingProducts,
    existingStocks,
    stockQtyPolicy,
    recipeSyncMode,
    autoCreateMissingIngredients,
    includeMenuUpdates = true
  } = params;

  const menuProducts = (existingProducts || []).filter(isMenuProduct);

  // Build quick lookup indices for existing menu items (preserving IDs & links!)
  const menuById = new Map<string, Product>();
  const menuBySku = new Map<string, Product>();
  const menuByNameCat = new Map<string, Product>();
  const menuByNameCounts = new Map<string, number>();
  const menuByName = new Map<string, Product>();

  menuProducts.forEach(p => {
    menuById.set(p.id, p);
    if (p.sku) menuBySku.set(normalizeKey(p.sku), p);
    const nName = normalizeKey(p.name);
    const nCat = normalizeKey(p.category);
    menuByNameCat.set(`${nName}::${nCat}`, p);
    menuByNameCounts.set(nName, (menuByNameCounts.get(nName) || 0) + 1);
    menuByName.set(nName, p);
  });

  const usedSkus = new Set((existingProducts || []).map(p => p.sku).filter(Boolean));
  const usedBarcodes = new Set((existingProducts || []).map(p => p.barcode).filter(Boolean));
  const timestamp = Date.now();

  // 1. Plan Menu Upserts
  const menuActions: PlannedMenuAction[] = [];
  const syntheticDishesForRecipes: Product[] = [];

  if (includeMenuUpdates && parsed.menuRows.length > 0) {
    parsed.menuRows.forEach((row, idx) => {
      const nName = normalizeKey(row.name);
      const nCat = normalizeKey(row.category);

      let matched: Product | undefined;
      if (row.id) matched = menuById.get(row.id);
      if (!matched && row.sku) matched = menuBySku.get(normalizeKey(row.sku));
      if (!matched) matched = menuByNameCat.get(`${nName}::${nCat}`);
      if (!matched && menuByNameCounts.get(nName) === 1) {
        matched = menuByName.get(nName);
      }

      if (matched) {
        const changedFields: string[] = [];
        const updatePatch: Partial<Product> = {};

        if (matched.name !== row.name) {
          changedFields.push(`Name: "${matched.name}" → "${row.name}"`);
          updatePatch.name = row.name;
        }
        if (Number(matched.retailPrice ?? 0) !== Number(row.price)) {
          changedFields.push(`Price: ${matched.retailPrice ?? 0} → ${row.price}`);
          updatePatch.previousPrice = row.previousPrice ?? Number(matched.retailPrice ?? 0);
          updatePatch.retailPrice = row.price;
          updatePatch.wholesalePrice = row.price;
        } else if (row.previousPrice !== undefined && matched.previousPrice !== row.previousPrice) {
          updatePatch.previousPrice = row.previousPrice;
          changedFields.push(`Prev Price: ${row.previousPrice}`);
        }
        if (row.targetFoodCostPercent !== undefined && matched.targetFoodCostPercent !== row.targetFoodCostPercent) {
          updatePatch.targetFoodCostPercent = row.targetFoodCostPercent;
          changedFields.push(`Target FC%: ${row.targetFoodCostPercent}%`);
        }
        if (!row.preserveExistingClassification) {
          if (inferMenuDepartment(matched) !== row.department) {
            changedFields.push(`Dept: ${inferMenuDepartment(matched)} → ${row.department}`);
            updatePatch.department = row.department;
          }
          if ((matched.category || 'General') !== row.category) {
            changedFields.push(`Category: ${matched.category} → ${row.category}`);
            updatePatch.category = row.category;
          }
          const curSub = matched.subCategory || matched.subcategory || 'Standard';
          if (row.subCategory && curSub !== row.subCategory) {
            changedFields.push(`SubCategory: ${curSub} → ${row.subCategory}`);
            updatePatch.subCategory = row.subCategory;
            updatePatch.subcategory = row.subCategory;
          }
          const curPrep = matched.prepStyle || 'Normal';
          if (row.prepStyle && curPrep !== row.prepStyle) {
            changedFields.push(`Prep: ${curPrep} → ${row.prepStyle}`);
            updatePatch.prepStyle = row.prepStyle;
          }
          if (row.tileColor && matched.tileColor !== row.tileColor) {
            updatePatch.tileColor = row.tileColor;
            changedFields.push('Tile Color');
          }
          const curStation = matched.orderRoutingStation || (inferMenuDepartment(matched) === 'Drink' ? 'bar' : 'kitchen');
          if (curStation !== row.orderRoutingStation) {
            changedFields.push(`Station: ${curStation} → ${row.orderRoutingStation}`);
            updatePatch.orderRoutingStation = row.orderRoutingStation;
          }
        }
        if (row.taxRatePercent !== undefined && matched.taxRatePercent !== row.taxRatePercent) {
          changedFields.push(`VAT: ${matched.taxRatePercent}% → ${row.taxRatePercent}%`);
          updatePatch.taxRatePercent = row.taxRatePercent;
        }
        if (row.isTaxInclusive !== undefined && matched.isTaxInclusive !== row.isTaxInclusive) {
          changedFields.push(`Tax Incl: ${matched.isTaxInclusive !== false ? 'Yes' : 'No'} → ${row.isTaxInclusive ? 'Yes' : 'No'}`);
          updatePatch.isTaxInclusive = row.isTaxInclusive;
        }

        menuActions.push({
          action: changedFields.length > 0 ? 'update' : 'unchanged',
          row,
          existingProduct: matched,
          changedFields,
          updatePatch: changedFields.length > 0 ? updatePatch : undefined
        });
      } else {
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

        const newId = row.id || `prod-${timestamp}-${idx}-${Math.random().toString(36).substring(2, 6)}`;
        const payload: Omit<Product, 'id' | 'createdAt' | 'updatedAt'> & { id?: string } = {
          id: newId,
          sku: candidateSku,
          barcode: candidateBarcode,
          name: row.name,
          retailPrice: row.price,
          previousPrice: row.previousPrice,
          targetFoodCostPercent: row.targetFoodCostPercent,
          costPrice: Math.round(row.price * 0.35),
          wholesalePrice: row.price,
          department: row.department,
          category: row.category,
          subCategory: row.subCategory,
          subcategory: row.subCategory,
          prepStyle: row.prepStyle,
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
          itemType: row.department.toLowerCase() === 'drink' || row.orderRoutingStation === 'bar' ? 'beverage' : 'menu_item',
          status: 'active'
        };

        menuActions.push({
          action: 'create',
          row,
          changedFields: ['New Menu Item'],
          payload
        });

        syntheticDishesForRecipes.push({
          ...(payload as Product),
          id: newId,
          createdAt: timestamp,
          updatedAt: timestamp
        });
      }
    });
  }

  // 2. Plan Stock / Ingredient Upserts
  const stockById = new Map<string, StockItem>();
  const stockBySku = new Map<string, StockItem>();
  const stockByName = new Map<string, StockItem>();

  (existingStocks || []).forEach(s => {
    if (!s) return;
    stockById.set(s.id, s);
    if (s.sku) stockBySku.set(normalizeKey(s.sku), s);
    if (s.name) stockByName.set(normalizeKey(s.name), s);
  });

  const usedStockSkus = new Set((existingStocks || []).map(s => s.sku).filter(Boolean));
  const stockActions: PlannedStockAction[] = [];
  const queuedStockVirtualList: StockItem[] = [...(existingStocks || [])];

  parsed.stockRows.forEach((row, idx) => {
    let matched: StockItem | undefined;
    if (row.id) matched = stockById.get(row.id);
    if (!matched && row.sku) matched = stockBySku.get(normalizeKey(row.sku));
    if (!matched) matched = stockByName.get(normalizeKey(row.name));

    if (matched) {
      const changedFields: string[] = [];
      const updatePatch: Partial<StockItem> = {};

      if (matched.name !== row.name) {
        changedFields.push(`Name: "${matched.name}" → "${row.name}"`);
        updatePatch.name = row.name;
      }
      if (row.category && matched.category !== row.category) {
        changedFields.push(`Category: ${matched.category} → ${row.category}`);
        updatePatch.category = row.category;
      }
      if (row.unit && matched.unit !== row.unit) {
        changedFields.push(`Unit: ${matched.unit} → ${row.unit}`);
        updatePatch.unit = row.unit;
      }
      if (Number(matched.costPrice || 0) !== Number(row.costPrice)) {
        changedFields.push(`Cost: ${matched.costPrice || 0} → ${row.costPrice}`);
        updatePatch.costPrice = row.costPrice;
      }
      if (row.minReorderLevel !== undefined && Number(matched.minReorderLevel || 0) !== row.minReorderLevel) {
        changedFields.push(`Reorder Min: ${matched.minReorderLevel || 0} → ${row.minReorderLevel}`);
        updatePatch.minReorderLevel = row.minReorderLevel;
      }
      if (row.storageLocation && matched.storageLocation !== row.storageLocation) {
        changedFields.push(`Location: ${row.storageLocation}`);
        updatePatch.storageLocation = row.storageLocation;
      }
      if (row.supplierName && matched.supplierName !== row.supplierName) {
        changedFields.push(`Supplier: ${row.supplierName}`);
        updatePatch.supplierName = row.supplierName;
      }
      if (row.trackStock !== undefined && (matched.trackStock !== false) !== row.trackStock) {
        changedFields.push(`Track Stock: ${row.trackStock ? 'ON' : 'OFF'}`);
        updatePatch.trackStock = row.trackStock;
      }

      if (row.currentStock !== undefined) {
        if (stockQtyPolicy === 'add' && row.currentStock > 0) {
          const nextBal = Number(matched.currentStock || 0) + row.currentStock;
          changedFields.push(`Stock: ${matched.currentStock} + ${row.currentStock} → ${nextBal}`);
          updatePatch.currentStock = nextBal;
        } else if (stockQtyPolicy === 'overwrite' && Number(matched.currentStock || 0) !== row.currentStock) {
          changedFields.push(`Stock: ${matched.currentStock} → ${row.currentStock}`);
          updatePatch.currentStock = row.currentStock;
        }
      }

      stockActions.push({
        action: changedFields.length > 0 ? 'update' : 'unchanged',
        row,
        existingStock: matched,
        changedFields,
        updatePatch: changedFields.length > 0 ? updatePatch : undefined
      });

      if (changedFields.length > 0) {
        const idxVirt = queuedStockVirtualList.findIndex(s => s.id === matched!.id);
        if (idxVirt >= 0) {
          queuedStockVirtualList[idxVirt] = { ...queuedStockVirtualList[idxVirt], ...updatePatch };
        }
      }
    } else {
      const prefix = (row.category || 'RAW').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'RAW';
      let candidateSku = row.sku && !usedStockSkus.has(row.sku) ? row.sku : '';
      if (!candidateSku) {
        let counter = 100 + idx;
        candidateSku = `${prefix}-${counter}`;
        while (usedStockSkus.has(candidateSku)) {
          counter++;
          candidateSku = `${prefix}-${counter}`;
        }
      }
      usedStockSkus.add(candidateSku);

      const newId = row.id || `raw-${timestamp}-${idx}-${Math.random().toString(36).substring(2, 6)}`;
      const payload: Omit<StockItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string } = {
        id: newId,
        name: row.name,
        sku: candidateSku,
        category: row.category || 'Pantry',
        unit: row.unit || 'kg',
        costPrice: row.costPrice || 0,
        currentStock: row.currentStock ?? 0,
        minReorderLevel: row.minReorderLevel ?? 5,
        storageLocation: row.storageLocation || 'Main Kitchen Store',
        supplierName: row.supplierName,
        trackStock: row.trackStock !== undefined ? row.trackStock : true,
        status: 'active'
      };

      stockActions.push({
        action: 'create',
        row,
        changedFields: ['New Pantry Item'],
        payload
      });

      const virtualStock: StockItem = {
        ...(payload as StockItem),
        id: newId,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      queuedStockVirtualList.push(virtualStock);
      stockById.set(newId, virtualStock);
      if (candidateSku) stockBySku.set(normalizeKey(candidateSku), virtualStock);
      stockByName.set(normalizeKey(row.name), virtualStock);
    }
  });

  // 3. Plan Dish Recipes (BOM) — NEVER alters unlisted dishes!
  const allCandidateDishes = [...menuProducts, ...syntheticDishesForRecipes];
  const dishById = new Map<string, Product>();
  const dishBySku = new Map<string, Product>();
  const dishByName = new Map<string, Product>();
  const syntheticDishIds = new Set(syntheticDishesForRecipes.map(d => d.id));

  allCandidateDishes.forEach(d => {
    dishById.set(d.id, d);
    if (d.sku) dishBySku.set(normalizeKey(d.sku), d);
    dishByName.set(normalizeKey(d.name), d);
  });

  const groupedRecipeRows = new Map<string, { dish?: Product; fallbackLabel: string; rows: ParsedRecipeRow[] }>();
  const recipeWarnings: string[] = [];

  parsed.recipeRows.forEach(r => {
    let dish: Product | undefined;
    if (r.dishId) dish = dishById.get(r.dishId);
    if (!dish && r.dishSku) dish = dishBySku.get(normalizeKey(r.dishSku));
    if (!dish && r.dishName) dish = dishByName.get(normalizeKey(r.dishName));

    const groupKey = dish ? dish.id : `unmatched::${normalizeKey(r.dishName || r.dishSku || r.dishId)}`;
    const existingGroup = groupedRecipeRows.get(groupKey);
    if (existingGroup) {
      existingGroup.rows.push(r);
    } else {
      groupedRecipeRows.set(groupKey, {
        dish,
        fallbackLabel: r.dishName || r.dishSku || r.dishId || `Row ${r.rowIndex}`,
        rows: [r]
      });
    }
  });

  const autoCreatedStocks: Omit<StockItem, 'id' | 'createdAt' | 'updatedAt'>[] = [];
  const recipeActions: PlannedDishRecipeAction[] = [];

  groupedRecipeRows.forEach((group, idxKey) => {
    if (!group.dish) {
      const msg = `Dish "${group.fallbackLabel}" (${group.rows.length} recipe row${group.rows.length > 1 ? 's' : ''}) was not found in your Menu Items. Create or include it in Menu_Items first.`;
      recipeWarnings.push(msg);
      recipeActions.push({
        dishId: idxKey,
        dishName: group.fallbackLabel,
        action: 'warning',
        previousCount: 0,
        nextIngredients: [],
        nextTotalCost: 0,
        matchedIngredientsCount: 0,
        autoCreatedIngredientNames: [],
        warnings: [msg]
      });
      return;
    }

    const dish = group.dish;
    const prevIngredients = Array.isArray(dish.recipeIngredients) ? dish.recipeIngredients : [];
    const dishWarnings: string[] = [];
    const autoCreatedNames: string[] = [];
    const incomingIngredients: RecipeIngredient[] = [];

    group.rows.forEach((r, rIdx) => {
      let stockMatch: StockItem | undefined;
      if (r.ingredientId) stockMatch = stockById.get(r.ingredientId);
      if (!stockMatch && r.ingredientSku) stockMatch = stockBySku.get(normalizeKey(r.ingredientSku));
      if (!stockMatch && r.ingredientName) stockMatch = stockByName.get(normalizeKey(r.ingredientName));

      if (!stockMatch) {
        if (autoCreateMissingIngredients && r.ingredientName) {
          const autoId = `raw-auto-${timestamp}-${autoCreatedStocks.length}-${Math.random().toString(36).substring(2, 6)}`;
          let autoSku = r.ingredientSku && !usedStockSkus.has(r.ingredientSku) ? r.ingredientSku : '';
          if (!autoSku) {
            let c = 500 + autoCreatedStocks.length;
            autoSku = `ING-${c}`;
            while (usedStockSkus.has(autoSku)) {
              c++;
              autoSku = `ING-${c}`;
            }
          }
          usedStockSkus.add(autoSku);

          const normRecipeUnit = normalizeUnitSymbol(r.ingredientUnit) || 'g';
          const baseStockUnit =
            normRecipeUnit === 'g' || normRecipeUnit === 'mg'
              ? 'kg'
              : normRecipeUnit === 'ml'
              ? 'L'
              : normRecipeUnit;
          const derivedStockCost =
            r.lineTotalCost !== undefined && r.lineTotalCost > 0 && r.quantityRequired > 0
              ? computeStockUnitCostFromRecipeLine(r.lineTotalCost, r.quantityRequired, normRecipeUnit, baseStockUnit)
              : r.ingredientCostPrice !== undefined && r.ingredientCostPrice > 0
              ? computeStockUnitCostFromRecipeLine(r.ingredientCostPrice, 1, normRecipeUnit, baseStockUnit)
              : 0;

          const newStockPayload: Omit<StockItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string } = {
            id: autoId,
            name: r.ingredientName,
            sku: autoSku,
            category: r.ingredientCategory || 'Kitchen Ingredients',
            unit: baseStockUnit,
            costPrice: Number(derivedStockCost.toFixed(2)),
            currentStock: 0,
            minReorderLevel: 5,
            storageLocation: 'Main Kitchen Store',
            trackStock: true,
            status: 'active'
          };
          autoCreatedStocks.push(newStockPayload);
          const virtualItem: StockItem = {
            ...(newStockPayload as StockItem),
            id: autoId,
            createdAt: timestamp + rIdx,
            updatedAt: timestamp + rIdx
          };
          stockById.set(autoId, virtualItem);
          stockBySku.set(normalizeKey(autoSku), virtualItem);
          stockByName.set(normalizeKey(r.ingredientName), virtualItem);
          stockMatch = virtualItem;
          autoCreatedNames.push(r.ingredientName);
        } else {
          const w = `Ingredient "${r.ingredientName || r.ingredientSku || r.ingredientId}" not found in Stock Items (skipped).`;
          dishWarnings.push(w);
          recipeWarnings.push(`${dish.name}: ${w}`);
          return;
        }
      }

      const unitLabel = normalizeUnitSymbol(r.ingredientUnit || stockMatch.unit) || 'unit';
      const convertedStockUnitCost = computeRecipeUnitCostFromStock(
        Number(stockMatch.costPrice || 0),
        stockMatch.unit,
        unitLabel
      );
      const unitCost =
        r.ingredientCostPrice !== undefined && r.ingredientCostPrice > 0
          ? r.ingredientCostPrice
          : convertedStockUnitCost;
      const totalCost =
        r.lineTotalCost !== undefined && r.lineTotalCost > 0 && r.ingredientCostPrice === undefined
          ? Number(r.lineTotalCost.toFixed(4))
          : Number((unitCost * r.quantityRequired).toFixed(4));

      incomingIngredients.push({
        ingredientId: stockMatch.id,
        ingredientName: stockMatch.name,
        category: stockMatch.category,
        quantityRequired: r.quantityRequired,
        unit: unitLabel,
        stockUnit: normalizeUnitSymbol(stockMatch.unit) || stockMatch.unit,
        costPerUnit: unitCost,
        totalCost,
        currentStock: stockMatch.currentStock,
        trackStock: stockMatch.trackStock !== false
      });
    });

    // Combine according to recipeSyncMode
    let finalIngredients: RecipeIngredient[];
    if (recipeSyncMode === 'append_ingredients') {
      const mergedMap = new Map<string, RecipeIngredient>();
      prevIngredients.forEach(pi => mergedMap.set(pi.ingredientId, { ...pi }));
      incomingIngredients.forEach(ii => mergedMap.set(ii.ingredientId, ii));
      finalIngredients = Array.from(mergedMap.values());
    } else {
      // Deduplicate by ingredientId within the uploaded sheet for this dish
      const deduped = new Map<string, RecipeIngredient>();
      incomingIngredients.forEach(ii => deduped.set(ii.ingredientId, ii));
      finalIngredients = Array.from(deduped.values());
    }

    const nextTotalCost = Number(
      finalIngredients.reduce((sum, i) => sum + Number(i.totalCost || 0), 0).toFixed(2)
    );

    const prevSignature = JSON.stringify(
      prevIngredients.map(i => [i.ingredientId, i.quantityRequired, i.unit, Number(i.costPerUnit || 0)])
    );
    const nextSignature = JSON.stringify(
      finalIngredients.map(i => [i.ingredientId, i.quantityRequired, i.unit, Number(i.costPerUnit || 0)])
    );

    const isChanged = prevSignature !== nextSignature && finalIngredients.length > 0;

    recipeActions.push({
      dishId: dish.id,
      dishName: dish.name,
      dishSku: dish.sku,
      isNewDishFromFile: syntheticDishIds.has(dish.id),
      action: finalIngredients.length === 0 ? 'warning' : isChanged ? 'update' : 'unchanged',
      previousCount: prevIngredients.length,
      nextIngredients: finalIngredients,
      nextTotalCost,
      matchedIngredientsCount: incomingIngredients.length,
      autoCreatedIngredientNames: autoCreatedNames,
      warnings: dishWarnings
    });
  });

  const summary = {
    menuCreate: menuActions.filter(a => a.action === 'create').length,
    menuUpdate: menuActions.filter(a => a.action === 'update').length,
    menuUnchanged: menuActions.filter(a => a.action === 'unchanged').length,
    stockCreate: stockActions.filter(a => a.action === 'create').length,
    stockUpdate: stockActions.filter(a => a.action === 'update').length,
    stockUnchanged: stockActions.filter(a => a.action === 'unchanged').length,
    autoCreateIngredients: autoCreatedStocks.length,
    recipeDishesUpdated: recipeActions.filter(a => a.action === 'update').length,
    recipeDishesUnchanged: recipeActions.filter(a => a.action === 'unchanged').length,
    warningsCount: recipeWarnings.length + parsed.warnings.length
  };

  return {
    menuActions,
    stockActions,
    autoCreatedStocks,
    recipeActions,
    recipeWarnings,
    summary
  };
};

// ===================== EXPORT HELPERS =====================

const triggerCsvDownload = (headers: string[], rows: Record<string, any>[], filename: string) => {
  const escapeCell = (val: any) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvLines = [
    headers.join(','),
    ...rows.map(row => headers.map(h => escapeCell(row[h])).join(','))
  ];
  const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const buildMenuExportRows = (products: Product[], categoryColors: Record<string, string> = {}) => {
  return (products || [])
    .filter(isMenuProduct)
    .sort((a, b) => {
      const dA = inferMenuDepartment(a).toLowerCase();
      const dB = inferMenuDepartment(b).toLowerCase();
      if (dA !== dB) return dA.localeCompare(dB);
      const cA = String(a.category || '').toLowerCase();
      const cB = String(b.category || '').toLowerCase();
      if (cA !== cB) return cA.localeCompare(cB);
      return String(a.name || '').toLowerCase().localeCompare(String(b.name || '').toLowerCase());
    })
    .map(item => {
      const dept = inferMenuDepartment(item);
      const isDrink = dept.toLowerCase() === 'drink' || item.orderRoutingStation === 'bar';
      const station = item.orderRoutingStation === 'bar' ? 'bar' : isDrink ? 'bar' : 'kitchen';
      const tileColor = item.tileColor || categoryColors[item.category || ''] || (isDrink ? '#2563eb' : '#d97706');
      return {
        ID: item.id,
        SKU: item.sku || '',
        Department: dept,
        Category: item.category || 'General',
        Name: item.name || '',
        Price: Number(item.retailPrice ?? 0),
        PreviousPrice: item.previousPrice ?? '',
        TargetFoodCostPercent: item.targetFoodCostPercent ?? '',
        SubCategory: item.subCategory || item.subcategory || 'Standard',
        PrepStyle: item.prepStyle || 'Normal',
        TileColorHex: tileColor,
        OrderRoutingStation: station,
        TaxRatePercent: item.taxRatePercent ?? 13,
        IsTaxInclusive: item.isTaxInclusive !== false ? 'Yes' : 'No'
      };
    });
};

export const buildStockExportRows = (stockItems: StockItem[]) => {
  return [...(stockItems || [])]
    .sort((a, b) => {
      const cA = String(a.category || '').toLowerCase();
      const cB = String(b.category || '').toLowerCase();
      if (cA !== cB) return cA.localeCompare(cB);
      return String(a.name || '').toLowerCase().localeCompare(String(b.name || '').toLowerCase());
    })
    .map(s => ({
      ID: s.id,
      SKU: s.sku || '',
      Name: s.name || '',
      Category: s.category || 'Pantry',
      Unit: normalizeUnitSymbol(s.unit) || 'kg',
      CostPrice: Number(s.costPrice || 0),
      CurrentStock: Number(s.currentStock || 0),
      MinReorderLevel: Number(s.minReorderLevel || 0),
      StorageLocation: s.storageLocation || 'Main Kitchen Store',
      SupplierName: s.supplierName || '',
      TrackStock: s.trackStock !== false ? 'Yes' : 'No'
    }));
};

export const buildRecipeExportRows = (products: Product[], stockItems: StockItem[]) => {
  const stockMap = new Map((stockItems || []).map(s => [s.id, s]));
  const rows: Record<string, any>[] = [];

  (products || [])
    .filter(isMenuProduct)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
    .forEach(dish => {
      const ings = dish.recipeIngredients || [];
      ings.forEach(ing => {
        const matchedStock = stockMap.get(ing.ingredientId);
        rows.push({
          DishID: dish.id,
          DishSKU: dish.sku || '',
          DishName: dish.name,
          IngredientID: matchedStock?.id || ing.ingredientId || '',
          IngredientSKU: matchedStock?.sku || '',
          IngredientName: matchedStock?.name || ing.ingredientName || '',
          IngredientCategory: matchedStock?.category || ing.category || 'Pantry',
          IngredientUnit: normalizeUnitSymbol(ing.unit || matchedStock?.unit) || 'g',
          IngredientCostPrice: Number(ing.costPerUnit ?? matchedStock?.costPrice ?? 0),
          QuantityRequired: Number(ing.quantityRequired || 0),
          LineTotalCost: Number(Number(ing.totalCost || 0).toFixed(2))
        });
      });
    });

  return rows;
};

export const downloadFullCatalogWorkbook = (
  products: Product[],
  stockItems: StockItem[],
  categoryColors: Record<string, string> = {}
) => {
  const dateTag = new Date().toISOString().slice(0, 10);
  const wb = XLSX.utils.book_new();

  const menuRows = buildMenuExportRows(products, categoryColors);
  const stockRows = buildStockExportRows(stockItems);
  const recipeRows = buildRecipeExportRows(products, stockItems);

  const safeMenu = menuRows.length > 0 ? menuRows : [{
    ID: '',
    SKU: '',
    Department: 'Food',
    Category: 'Main Courses',
    Name: 'Sample Dish Name',
    Price: 350,
    SubCategory: 'Standard',
    PrepStyle: 'Normal',
    TileColorHex: '#d97706',
    OrderRoutingStation: 'kitchen',
    TaxRatePercent: 13,
    IsTaxInclusive: 'Yes'
  }];

  const safeStocks = stockRows.length > 0 ? stockRows : [{
    ID: '',
    SKU: 'RAW-101',
    Name: 'Chicken Breast Boneless',
    Category: 'Meat & Poultry',
    Unit: 'g',
    CostPrice: 0.55,
    CurrentStock: 5000,
    MinReorderLevel: 1000,
    StorageLocation: 'Cold Room',
    SupplierName: '',
    TrackStock: 'Yes'
  }];

  const firstMenu = menuRows[0];
  const firstStock = stockRows[0];
  const safeRecipes = recipeRows.length > 0 ? recipeRows : [{
    DishID: firstMenu?.ID || '',
    DishSKU: firstMenu?.SKU || '',
    DishName: firstMenu?.Name || 'Sample Dish Name',
    IngredientID: firstStock?.ID || '',
    IngredientSKU: firstStock?.SKU || 'RAW-101',
    IngredientName: firstStock?.Name || 'Chicken Breast Boneless',
    IngredientCategory: firstStock?.Category || 'Meat & Poultry',
    IngredientUnit: firstStock?.Unit || 'g',
    IngredientCostPrice: firstStock?.CostPrice ?? 0.55,
    QuantityRequired: 150
  }];

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(safeMenu), 'Menu_Items');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(safeStocks), 'Stock_Ingredients');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(safeRecipes), 'Recipes_BOM');

  XLSX.writeFile(wb, `quickims_menu_stocks_recipes_${dateTag}.xlsx`);
};

export const downloadStocksFile = (stockItems: StockItem[], format: 'xlsx' | 'csv') => {
  const dateTag = new Date().toISOString().slice(0, 10);
  const rows = buildStockExportRows(stockItems);
  if (rows.length === 0) return false;

  if (format === 'csv') {
    const headers = Object.keys(rows[0]);
    triggerCsvDownload(headers, rows, `pantry_stocks_export_${dateTag}.csv`);
  } else {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Stock_Ingredients');
    XLSX.writeFile(wb, `pantry_stocks_export_${dateTag}.xlsx`);
  }
  return true;
};

export const downloadStockSampleFile = (format: 'xlsx' | 'csv') => {
  const sample = [
    {
      SKU: 'RAW-101',
      Name: 'Chicken Breast Boneless',
      Category: 'Meat & Poultry',
      Unit: 'g',
      CostPrice: 0.55,
      CurrentStock: 10000,
      MinReorderLevel: 2000,
      StorageLocation: 'Main Cold Room',
      SupplierName: 'Fresh Poultry Suppliers',
      TrackStock: 'Yes'
    },
    {
      SKU: 'RAW-102',
      Name: 'Refined Cooking Oil',
      Category: 'Oils & Condiments',
      Unit: 'ml',
      CostPrice: 0.28,
      CurrentStock: 15000,
      MinReorderLevel: 3000,
      StorageLocation: 'Dry Pantry',
      SupplierName: 'Himalayan Wholesale',
      TrackStock: 'Yes'
    }
  ];

  if (format === 'csv') {
    triggerCsvDownload(Object.keys(sample[0]), sample, 'pantry_stocks_sample_template.csv');
  } else {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sample), 'Stock_Ingredients');
    XLSX.writeFile(wb, 'pantry_stocks_sample_template.xlsx');
  }
};

export const downloadRecipesFile = (products: Product[], stockItems: StockItem[], format: 'xlsx' | 'csv') => {
  const dateTag = new Date().toISOString().slice(0, 10);
  const rows = buildRecipeExportRows(products, stockItems);
  if (format === 'csv') {
    if (rows.length === 0) return false;
    triggerCsvDownload(Object.keys(rows[0]), rows, `recipes_bom_export_${dateTag}.csv`);
    return true;
  }

  // For Excel, include Recipes_BOM + Stock_Ingredients + Menu_Items reference tabs so editing is effortless
  const wb = XLSX.utils.book_new();
  const menuRows = buildMenuExportRows(products);
  const stockRows = buildStockExportRows(stockItems);

  const safeRecipes = rows.length > 0 ? rows : [{
    DishID: menuRows[0]?.ID || '',
    DishSKU: menuRows[0]?.SKU || '',
    DishName: menuRows[0]?.Name || 'Sample Dish Name',
    IngredientID: stockRows[0]?.ID || '',
    IngredientSKU: stockRows[0]?.SKU || 'RAW-101',
    IngredientName: stockRows[0]?.Name || 'Sample Ingredient',
    IngredientCategory: stockRows[0]?.Category || 'Pantry',
    IngredientUnit: stockRows[0]?.Unit || 'g',
    IngredientCostPrice: stockRows[0]?.CostPrice ?? 0,
    QuantityRequired: 100
  }];

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(safeRecipes), 'Recipes_BOM');
  if (stockRows.length > 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stockRows), 'Stock_Ingredients');
  }
  if (menuRows.length > 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(menuRows), 'Menu_Items');
  }
  XLSX.writeFile(wb, `recipes_bom_workbook_${dateTag}.xlsx`);
  return true;
};

export const downloadRecipesSampleFile = (products: Product[], stockItems: StockItem[], format: 'xlsx' | 'csv') => {
  const firstDish = (products || []).find(isMenuProduct);
  const firstStock = (stockItems || [])[0];
  const sample = [
    {
      DishID: firstDish?.id || '',
      DishSKU: firstDish?.sku || '',
      DishName: firstDish?.name || 'Steamed Chicken Momo (10 pcs)',
      IngredientID: firstStock?.id || '',
      IngredientSKU: firstStock?.sku || 'RAW-101',
      IngredientName: firstStock?.name || 'Chicken Mince',
      IngredientCategory: firstStock?.category || 'Meat & Poultry',
      IngredientUnit: firstStock?.unit || 'g',
      IngredientCostPrice: firstStock?.costPrice ?? 0.55,
      QuantityRequired: 120
    },
    {
      DishID: firstDish?.id || '',
      DishSKU: firstDish?.sku || '',
      DishName: firstDish?.name || 'Steamed Chicken Momo (10 pcs)',
      IngredientID: '',
      IngredientSKU: 'RAW-105',
      IngredientName: 'Refined Flour (Maida)',
      IngredientCategory: 'Dry Pantry',
      IngredientUnit: 'g',
      IngredientCostPrice: 0.08,
      QuantityRequired: 90
    }
  ];

  if (format === 'csv') {
    triggerCsvDownload(Object.keys(sample[0]), sample, 'recipes_bom_sample_template.csv');
  } else {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sample), 'Recipes_BOM');
    XLSX.writeFile(wb, 'recipes_bom_sample_template.xlsx');
  }
};
