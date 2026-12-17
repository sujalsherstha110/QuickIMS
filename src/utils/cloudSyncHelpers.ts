import {
  DiningTable,
  KitchenOrderTicket,
  Product,
  RestaurantFloor,
  RestaurantSection,
  SaleInvoice,
  TableDraftOrder
} from '../types';
import { normalizeSaleInvoicePayment } from './invoicePaymentUtils';
import { computeTableMetrics, doesTicketBelongToTable, makeAvailableTable } from './tableOperations';

const LEGACY_DUMMY_SECTION_IDS = new Set(['sec-indoor', 'sec-bar', 'sec-garden']);
const LEGACY_DUMMY_SECTION_NAMES = new Set([
  'Indoor Dining',
  'Espresso & Cocktail Bar',
  'Garden Terrace'
]);

export function chunkArray<T>(items: T[], chunkSize: number = 450): T[][] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const size = Math.max(1, chunkSize);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function filterAndNormalizeProductsForTenant(
  tenantDocs: Array<Record<string, any> & { id: string }>,
  legacyGlobalDocs: Array<Record<string, any> & { id: string }>,
  activeRestroId: string,
  isFreshBeansTenant: boolean,
  isDummyProduct: (p: any) => boolean
): { products: Product[]; foreignProductIdsToDelete: string[] } {
  const prodsMap = new Map<string, Product>();
  const foreignProductIdsToDelete: string[] = [];

  for (const raw of tenantDocs) {
    const p = raw as Product;
    if (!isDummyProduct(p) && p.name) {
      if (!p.restaurantId || p.restaurantId === activeRestroId) {
        prodsMap.set(p.id, p);
      } else {
        foreignProductIdsToDelete.push(p.id);
      }
    }
  }

  if (isFreshBeansTenant) {
    for (const raw of legacyGlobalDocs) {
      const p = raw as Product;
      if (!isDummyProduct(p) && p.name && !prodsMap.has(p.id)) {
        if (p.restaurantId === activeRestroId || !p.restaurantId) {
          prodsMap.set(p.id, p);
        }
      }
    }
  }

  const products = Array.from(prodsMap.values()).map(p => ({
    ...p,
    isTaxInclusive: p.isTaxInclusive !== undefined ? p.isTaxInclusive : true,
    taxRatePercent: p.taxRatePercent !== undefined ? p.taxRatePercent : 13
  }));

  return { products, foreignProductIdsToDelete };
}

export function reconcileSyncedSalesInvoices(loadedSales: SaleInvoice[]): {
  sortedSales: SaleInvoice[];
  healedSalesToPersist: SaleInvoice[];
} {
  const healedSalesToPersist: SaleInvoice[] = [];
  const normalizedSales = loadedSales.map(raw => {
    const norm = normalizeSaleInvoicePayment(raw);
    const dueChanged = Math.abs(Number(norm.dueAmount ?? 0) - Number(raw.dueAmount ?? 0)) > 0.01;
    const paidChanged = Math.abs(Number(norm.paidAmount ?? 0) - Number(raw.paidAmount ?? 0)) > 0.01;
    const statusChanged = norm.paymentStatus !== raw.paymentStatus;

    if (statusChanged || dueChanged || paidChanged) {
      healedSalesToPersist.push(norm);
    }
    return norm;
  });

  const sortedSales = normalizedSales.sort(
    (a, b) => (b.createdAt || b.date || 0) - (a.createdAt || a.date || 0)
  );

  return { sortedSales, healedSalesToPersist };
}

export function buildSyncedFloorAndTableState(params: {
  planData: any;
  liveData: any;
  activeTicketsList: KitchenOrderTicket[];
  isDummyTable: (t: any) => boolean;
  taxInclusivePricing: boolean;
  defaultVatRate: number;
}): {
  activeFloors: RestaurantFloor[];
  activeSections: RestaurantSection[];
  liveDrafts: Record<string, TableDraftOrder>;
  mergedTables: DiningTable[];
} {
  const {
    planData,
    liveData,
    activeTicketsList,
    isDummyTable,
    taxInclusivePricing,
    defaultVatRate
  } = params;

  let activeFloors: RestaurantFloor[] = [];
  if (planData && Array.isArray(planData.floors) && planData.floors.length > 0) {
    activeFloors = planData.floors.filter((f: any) => f.name !== 'Terrace & Lounge');
  }
  if (activeFloors.length === 0) {
    activeFloors = [
      { id: 'flr-ground', name: 'Ground Floor', code: 'GF', description: 'Main Floor', active: true, order: 1 }
    ];
  }

  let activeSections: RestaurantSection[] = [];
  if (planData && Array.isArray(planData.sections)) {
    activeSections = planData.sections.filter(
      (s: any) =>
        !LEGACY_DUMMY_SECTION_IDS.has(s.id) &&
        !LEGACY_DUMMY_SECTION_NAMES.has(s.name)
    );
  }

  let baseLayoutTables: DiningTable[] = [];
  if (planData && Array.isArray(planData.diningTables) && planData.diningTables.length > 0) {
    baseLayoutTables = planData.diningTables
      .filter((t: any) => !isDummyTable(t))
      .map((t: any) => {
        if (
          LEGACY_DUMMY_SECTION_IDS.has(t.sectionId) ||
          LEGACY_DUMMY_SECTION_NAMES.has(t.sectionName)
        ) {
          return { ...t, sectionId: undefined, sectionName: undefined };
        }
        return t;
      });
  }

  let liveTables: DiningTable[] = [];
  let liveDrafts: Record<string, TableDraftOrder> = {};

  if (liveData) {
    if (Array.isArray(liveData.tables) && liveData.tables.length > 0) {
      liveTables = liveData.tables.filter((t: any) => !isDummyTable(t));
    }
    if (liveData.tableDrafts && typeof liveData.tableDrafts === 'object') {
      liveDrafts = liveData.tableDrafts;
    }
  }

  const mergedTables: DiningTable[] = baseLayoutTables.map(layoutT => {
    const liveT = liveTables.find(lt => lt.id === layoutT.id);
    const candidate: DiningTable = {
      ...layoutT,
      ...(liveT || {}),
      status: (liveT && (liveT.status as any) !== 'billed'
        ? liveT.status
        : layoutT.status || 'available') as DiningTable['status']
    };
    const metrics = computeTableMetrics(
      candidate,
      activeTicketsList,
      liveDrafts,
      baseLayoutTables,
      taxInclusivePricing,
      defaultVatRate
    );

    if (metrics.status === 'available') {
      return makeAvailableTable({
        ...layoutT,
        ...(liveT || {})
      });
    }

    const tableActiveTickets = activeTicketsList.filter(
      k =>
        !k.isSettled &&
        k.status !== 'cancelled' &&
        doesTicketBelongToTable(k, candidate, baseLayoutTables)
    );
    const earliestTicketCreatedAt = tableActiveTickets.reduce(
      (min, k) => (k.createdAt ? Math.min(min, k.createdAt) : min),
      Infinity
    );
    const resolvedOpenedAt =
      liveT?.openedAt ||
      layoutT.openedAt ||
      (Number.isFinite(earliestTicketCreatedAt)
        ? earliestTicketCreatedAt
        : liveT?.lastOrderAt || Date.now());

    return {
      ...layoutT,
      ...(liveT || {}),
      status: metrics.status,
      currentGuests:
        liveT?.currentGuests ?? (metrics.status === 'seated' ? layoutT.capacity || 2 : undefined),
      assignedWaiter: liveT?.assignedWaiter || layoutT.assignedWaiter,
      openedAt: resolvedOpenedAt,
      lastOrderAt: liveT?.lastOrderAt || Date.now(),
      subtotal: metrics.subtotal,
      totalWithTax: metrics.totalWithTax,
      activeKOTCount: metrics.activeKOTCount
    };
  });

  return { activeFloors, activeSections, liveDrafts, mergedTables };
}
