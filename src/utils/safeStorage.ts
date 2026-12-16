export interface StorageLike {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
  removeItem?(key: string): void;
  length?: number;
  key?(index: number): string | null;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function safeGetStorageFlag(
  key: string,
  storage: StorageLike | null = getDefaultStorage()
): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetStorageFlag(
  key: string,
  value: string,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage || !storage.setItem) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota or security errors
  }
}

export function safeReadJsonArray<T = any>(
  key: string,
  fallback: T[],
  storage: StorageLike | null = getDefaultStorage()
): T[] {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    return parsed.filter((item): item is T => item !== null && item !== undefined);
  } catch {
    return fallback;
  }
}

export function safeReadJsonObject<T extends Record<string, any>>(
  key: string,
  fallback: T,
  storage: StorageLike | null = getDefaultStorage()
): T {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fallback;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

const KNOWN_JSON_ARRAY_KEYS = new Set([
  'quickims_products',
  'quickims_categories',
  'quickims_units',
  'quickims_customers',
  'quickims_suppliers',
  'quickims_warehouses',
  'quickims_sales',
  'quickims_purchases',
  'quickims_expenses',
  'quickims_movements',
  'quickims_adjustments',
  'quickims_transfers',
  'quickims_stock_items',
  'quickims_raw_categories',
  'quickims_quotations',
  'quickims_returns',
  'quickims_floors',
  'quickims_sections',
  'quickims_tables',
  'restro_tables',
  'restro_kots',
  'quickims_staff',
  'quickims_printers',
  'quickims_attendance',
  'quickims_staff_audit_logs',
  'quickims_staff_shifts',
  'quickims_staff_roles',
  'quickims_staff_departments',
  'quickims_staff_statuses',
  'quickims_food_waste',
  'quickims_master_recipes',
  'quickims_registered_users',
]);

const KNOWN_JSON_OBJECT_KEYS = new Set([
  'quickims_settings',
  'quickims_menu_hierarchy_v5',
  'quickims_table_drafts',
  'quickims_floor_plan_draft',
  'quickims_active_staff_session',
  'quickims_active_auth_session',
]);

/**
 * Removes corrupted JSON entries from quickims/restro localStorage keys
 * so a bad cached payload cannot cause an infinite ErrorBoundary reload loop.
 */
export function pruneCorruptedLocalStorage(
  storage: StorageLike | null = getDefaultStorage()
): string[] {
  if (!storage || typeof storage.length !== 'number' || !storage.key || !storage.removeItem) {
    return [];
  }

  const keysToInspect: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && (KNOWN_JSON_ARRAY_KEYS.has(k) || KNOWN_JSON_OBJECT_KEYS.has(k) || k.startsWith('quickims_ticket_counters_'))) {
      keysToInspect.push(k);
    }
  }

  const removed: string[] = [];
  for (const k of keysToInspect) {
    try {
      const raw = storage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (KNOWN_JSON_ARRAY_KEYS.has(k) && !Array.isArray(parsed)) {
        storage.removeItem(k);
        removed.push(k);
      } else if (
        (KNOWN_JSON_OBJECT_KEYS.has(k) || k.startsWith('quickims_ticket_counters_')) &&
        (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      ) {
        storage.removeItem(k);
        removed.push(k);
      }
    } catch {
      try {
        storage.removeItem(k);
        removed.push(k);
      } catch {
        // Ignore removal failure
      }
    }
  }
  return removed;
}
