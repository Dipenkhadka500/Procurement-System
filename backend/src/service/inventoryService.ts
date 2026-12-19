import type Database from 'better-sqlite3';
import crypto from 'crypto';
import { BadRequestError, ConflictError, NotFoundError } from '../exception/AppError.ts';
import { logAudit, nextDocNumber } from '../util/sequence.ts';
import type { AuthUser } from '../security/auth.ts';

export type InventoryTxnType =
  | 'OPENING'
  | 'GRN_RECEIPT'
  | 'PROD_ISSUE'
  | 'PROD_RECEIPT'
  | 'DISPATCH'
  | 'ADJUSTMENT';

export interface PostInventoryMovementInput {
  txnDate: string;
  txnType: InventoryTxnType;
  itemId: string;
  warehouseId: string;
  referenceType: string;
  referenceId: string;
  referenceNumber: string;
  batchNumber?: string | null;
  inQty?: number;
  outQty?: number;
  unitRate?: number;
  costBasis?: string;
  overheadDetails?: string | null;
  remarks?: string;
  userId: string;
}

/**
 * Compute FIFO issue cost strictly from OPENING and GRN_RECEIPT cost layers (oldest first).
 * Optionally deducts consumed quantities from those layers when mutate=true.
 */
export function consumeFifoCostLayers(
  db: Database.Database,
  itemId: string,
  warehouseId: string,
  qtyToConsume: number,
  mutate: boolean
): { totalCost: number; avgRate: number; breakdown: string } {
  const layers = db
    .prepare(
      `SELECT id, source_type, layer_date, remaining_qty, unit_cost_npr, batch_number
       FROM inventory_cost_layers
       WHERE item_id = ? AND warehouse_id = ? AND source_type IN ('OPENING', 'GRN_RECEIPT') AND remaining_qty > 0
       ORDER BY layer_date ASC, created_at ASC`
    )
    .all(itemId, warehouseId) as Array<{
      id: string;
      source_type: string;
      layer_date: string;
      remaining_qty: number;
      unit_cost_npr: number;
      batch_number: string | null;
    }>;

  let remaining = qtyToConsume;
  let totalCost = 0;
  const parts: string[] = [];

  for (const layer of layers) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, layer.remaining_qty);
    const layerVal = take * layer.unit_cost_npr;
    totalCost += layerVal;
    parts.push(`${take} @ ${layer.unit_cost_npr.toFixed(2)} (${layer.source_type}${layer.batch_number ? ` ${layer.batch_number}` : ''})`);
    if (mutate) {
      db.prepare('UPDATE inventory_cost_layers SET remaining_qty = ROUND(remaining_qty - ?, 4) WHERE id = ?').run(take, layer.id);
    }
    remaining = Number((remaining - take).toFixed(4));
  }

  // Fallback if stock exists from adjustments/receipts without OPENING/GRN layer
  if (remaining > 0) {
    const latestRate = getLatestGrnOrOpeningRate(db, itemId, warehouseId);
    totalCost += remaining * latestRate;
    parts.push(`${remaining} @ ${latestRate.toFixed(2)} (Fallback Rate)`);
  }

  const avgRate = qtyToConsume > 0 ? Number((totalCost / qtyToConsume).toFixed(4)) : 0;
  return {
    totalCost: Number(totalCost.toFixed(4)),
    avgRate,
    breakdown: `FIFO: ${parts.join(' + ')}`,
  };
}

export function getLatestGrnOrOpeningRate(
  db: Database.Database,
  itemId: string,
  warehouseId?: string
): number {
  const grnRow = (warehouseId
    ? db
        .prepare(
          `SELECT unit_rate FROM inventory_transactions
           WHERE item_id = ? AND warehouse_id = ? AND txn_type = 'GRN_RECEIPT' AND unit_rate > 0
           ORDER BY txn_date DESC, created_at DESC LIMIT 1`
        )
        .get(itemId, warehouseId)
    : db
        .prepare(
          `SELECT unit_rate FROM inventory_transactions
           WHERE item_id = ? AND txn_type = 'GRN_RECEIPT' AND unit_rate > 0
           ORDER BY txn_date DESC, created_at DESC LIMIT 1`
        )
        .get(itemId)) as { unit_rate: number } | undefined;

  if (grnRow?.unit_rate) return grnRow.unit_rate;

  const openRow = db
    .prepare(
      `SELECT unit_rate FROM inventory_transactions
       WHERE item_id = ? AND txn_type = 'OPENING' AND unit_rate > 0
       ORDER BY txn_date DESC, created_at DESC LIMIT 1`
    )
    .get(itemId) as { unit_rate: number } | undefined;

  if (openRow?.unit_rate) return openRow.unit_rate;

  const itemRow = db.prepare('SELECT standard_rate FROM items WHERE id = ?').get(itemId) as
    | { standard_rate: number }
    | undefined;
  return itemRow?.standard_rate || 0;
}

export interface ItemFifoRateInfo {
  fifoRate: number;
  source: 'FIFO_LAYER' | 'LAST_GRN' | 'OPENING' | 'STANDARD';
  availableQty: number;
  batchNumber: string | null;
  layerDate: string | null;
}

export function getItemFifoRateMap(db: Database.Database): Record<string, ItemFifoRateInfo> {
  const result: Record<string, ItemFifoRateInfo> = {};

  // 1. Fetch all items for base standard_rate fallback
  const items = db
    .prepare('SELECT id, standard_rate FROM items')
    .all() as Array<{ id: string; standard_rate: number }>;

  // 2. Oldest remaining FIFO cost layers per item (OPENING / GRN_RECEIPT)
  const layers = db
    .prepare(
      `SELECT item_id, remaining_qty, unit_cost_npr, batch_number, layer_date, created_at
       FROM inventory_cost_layers
       WHERE remaining_qty > 0 AND source_type IN ('OPENING', 'GRN_RECEIPT')
       ORDER BY item_id ASC, layer_date ASC, created_at ASC`
    )
    .all() as Array<{
    item_id: string;
    remaining_qty: number;
    unit_cost_npr: number;
    batch_number: string | null;
    layer_date: string;
  }>;

  const layerByItem = new Map<
    string,
    { availableQty: number; oldestRate: number; batchNumber: string | null; layerDate: string | null }
  >();
  for (const l of layers) {
    const existing = layerByItem.get(l.item_id);
    if (!existing) {
      layerByItem.set(l.item_id, {
        availableQty: Number(l.remaining_qty || 0),
        oldestRate: Number(l.unit_cost_npr || 0),
        batchNumber: l.batch_number || null,
        layerDate: l.layer_date || null,
      });
    } else {
      existing.availableQty += Number(l.remaining_qty || 0);
      if (existing.oldestRate <= 0 && l.unit_cost_npr > 0) {
        existing.oldestRate = Number(l.unit_cost_npr);
        existing.batchNumber = l.batch_number || null;
        existing.layerDate = l.layer_date || null;
      }
    }
  }

  // 3. Latest GRN_RECEIPT rate fallback
  const grnRows = db
    .prepare(
      `SELECT item_id, unit_rate, txn_date, batch_number
       FROM inventory_transactions
       WHERE txn_type = 'GRN_RECEIPT' AND unit_rate > 0
       ORDER BY txn_date DESC, created_at DESC`
    )
    .all() as Array<{ item_id: string; unit_rate: number; txn_date: string; batch_number: string | null }>;

  const lastGrnMap = new Map<string, { rate: number; date: string; batch: string | null }>();
  for (const r of grnRows) {
    if (!lastGrnMap.has(r.item_id)) {
      lastGrnMap.set(r.item_id, { rate: Number(r.unit_rate), date: r.txn_date, batch: r.batch_number });
    }
  }

  // 4. Latest OPENING rate fallback
  const openRows = db
    .prepare(
      `SELECT item_id, unit_rate, txn_date, batch_number
       FROM inventory_transactions
       WHERE txn_type = 'OPENING' AND unit_rate > 0
       ORDER BY txn_date DESC, created_at DESC`
    )
    .all() as Array<{ item_id: string; unit_rate: number; txn_date: string; batch_number: string | null }>;

  const openMap = new Map<string, { rate: number; date: string; batch: string | null }>();
  for (const r of openRows) {
    if (!openMap.has(r.item_id)) {
      openMap.set(r.item_id, { rate: Number(r.unit_rate), date: r.txn_date, batch: r.batch_number });
    }
  }

  for (const item of items) {
    const layer = layerByItem.get(item.id);
    if (layer && layer.oldestRate > 0) {
      result[item.id] = {
        fifoRate: Number(layer.oldestRate.toFixed(4)),
        source: 'FIFO_LAYER',
        availableQty: Number(layer.availableQty.toFixed(4)),
        batchNumber: layer.batchNumber,
        layerDate: layer.layerDate,
      };
      continue;
    }

    const lastGrn = lastGrnMap.get(item.id);
    if (lastGrn && lastGrn.rate > 0) {
      result[item.id] = {
        fifoRate: Number(lastGrn.rate.toFixed(4)),
        source: 'LAST_GRN',
        availableQty: Number((layer?.availableQty || 0).toFixed(4)),
        batchNumber: lastGrn.batch,
        layerDate: lastGrn.date,
      };
      continue;
    }

    const open = openMap.get(item.id);
    if (open && open.rate > 0) {
      result[item.id] = {
        fifoRate: Number(open.rate.toFixed(4)),
        source: 'OPENING',
        availableQty: Number((layer?.availableQty || 0).toFixed(4)),
        batchNumber: open.batch,
        layerDate: open.date,
      };
      continue;
    }

    result[item.id] = {
      fifoRate: Number((item.standard_rate || 0).toFixed(4)),
      source: 'STANDARD',
      availableQty: Number((layer?.availableQty || 0).toFixed(4)),
      batchNumber: null,
      layerDate: null,
    };
  }

  return result;
}

export function formatUomConversionDisplay(
  qty: number,
  baseUnit: string,
  conv?: { from_unit: string; to_unit: string; conversion_factor: number } | null
): string {
  if (!conv || !conv.conversion_factor || conv.conversion_factor <= 0) {
    return `${Number(qty.toFixed(2))} ${baseUnit}`;
  }
  const factor = conv.conversion_factor;
  const absQty = Math.abs(qty);
  const sign = qty < 0 ? '-' : '';
  const major = Math.floor(absQty / factor);
  const remainder = Number((absQty - major * factor).toFixed(2));

  if (major > 0 && remainder > 0) {
    return `${sign}${major} ${conv.from_unit} and ${remainder} ${conv.to_unit || baseUnit}`;
  }
  if (major > 0) {
    return `${sign}${major} ${conv.from_unit}`;
  }
  return `${sign}${remainder} ${conv.to_unit || baseUnit}`;
}

export function postInventoryMovement(
  db: Database.Database,
  input: PostInventoryMovementInput
): { balanceAfter: number; txnNumber: string; unitRateUsed: number; totalValueNpr: number } {
  const inQty = Number(input.inQty || 0);
  const outQty = Number(input.outQty || 0);

  if (inQty < 0 || outQty < 0 || (inQty === 0 && outQty === 0)) {
    throw new ConflictError('Invalid inventory movement quantity');
  }

  const item = db
    .prepare('SELECT id, item_code, item_name, standard_rate FROM items WHERE id = ?')
    .get(input.itemId) as { id: string; item_code: string; item_name: string; standard_rate: number } | undefined;

  if (!item) {
    throw new ConflictError('Referenced inventory item does not exist');
  }

  const bal = db
    .prepare('SELECT * FROM inventory_balances WHERE item_id = ? AND warehouse_id = ?')
    .get(input.itemId, input.warehouseId) as
    | {
        id: string;
        opening_qty: number;
        received_qty: number;
        issued_qty: number;
        closing_qty: number;
        weighted_avg_rate: number;
        stock_value_npr: number;
        version: number;
      }
    | undefined;

  const currentQty = bal ? bal.closing_qty : 0;
  const currentRate = bal ? bal.weighted_avg_rate : item.standard_rate;
  const currentVal = bal ? bal.stock_value_npr : 0;

  const newClosing = Number((currentQty + inQty - outQty).toFixed(4));
  if (newClosing < 0) {
    throw new ConflictError(
      `Insufficient stock for ${item.item_code} (${item.item_name}). Available: ${currentQty}, Requested: ${outQty}`
    );
  }

  let effectiveRate = input.unitRate !== undefined && input.unitRate > 0 ? input.unitRate : currentRate;
  let txnValueNpr = 0;
  let remarksText = input.remarks || '';
  let costBasis = input.costBasis || input.txnType;

  if (input.txnType === 'OPENING') {
    costBasis = 'OPENING';
    txnValueNpr = Number((inQty * effectiveRate).toFixed(4));
  } else if (input.txnType === 'GRN_RECEIPT') {
    costBasis = 'GRN_LANDED';
    txnValueNpr = Number((inQty * effectiveRate).toFixed(4));
  } else if (input.txnType === 'PROD_ISSUE' && outQty > 0) {
    // Always consume physical FIFO stock layers from OPENING + GRN_RECEIPT
    const fifo = consumeFifoCostLayers(db, input.itemId, input.warehouseId, outQty, true);
    if (input.costBasis === 'MANUAL' && input.unitRate !== undefined && input.unitRate >= 0) {
      effectiveRate = Number(input.unitRate);
      txnValueNpr = Number((outQty * effectiveRate).toFixed(4));
      costBasis = 'MANUAL';
      remarksText = remarksText
        ? `${remarksText} | Manual Rate ${effectiveRate.toFixed(4)} (${fifo.breakdown})`
        : `Manual Rate ${effectiveRate.toFixed(4)} (${fifo.breakdown})`;
    } else {
      effectiveRate = fifo.avgRate > 0 ? fifo.avgRate : effectiveRate;
      txnValueNpr = fifo.totalCost;
      costBasis = 'FIFO';
      remarksText = remarksText ? `${remarksText} | ${fifo.breakdown}` : fifo.breakdown;
    }
  } else if (input.txnType === 'PROD_RECEIPT') {
    costBasis = 'ISSUE_PLUS_OVERHEAD';
    txnValueNpr = Number((inQty * effectiveRate).toFixed(4));
  } else if (input.txnType === 'DISPATCH') {
    // Billing rate per item
    costBasis = 'BILLING_RATE';
    txnValueNpr = Number((outQty * effectiveRate).toFixed(4));
  } else if (input.txnType === 'ADJUSTMENT') {
    costBasis = 'ADJUSTMENT';
    const qty = inQty > 0 ? inQty : outQty;
    txnValueNpr = Number((qty * effectiveRate).toFixed(4));
  } else {
    txnValueNpr = Number(((inQty > 0 ? inQty : outQty) * effectiveRate).toFixed(4));
  }

  let newRate = currentRate;
  let newStockVal = 0;
  if (inQty > 0) {
    const combinedQty = currentQty + inQty;
    newRate = combinedQty > 0 ? Number(((currentVal + txnValueNpr) / combinedQty).toFixed(4)) : effectiveRate;
    newStockVal = Number((newClosing * newRate).toFixed(4));
  } else {
    // For outgoing DISPATCH/ISSUE/ADJUSTMENT keep remaining stock valued at current cost rate (avoid billing rate distorting warehouse cost)
    const costOut = input.txnType === 'PROD_ISSUE' ? txnValueNpr : outQty * currentRate;
    newStockVal = Math.max(0, Number((currentVal - costOut).toFixed(4)));
    newRate = newClosing > 0 ? Number((newStockVal / newClosing).toFixed(4)) : currentRate;
  }

  if (!bal) {
    db.prepare(
      `INSERT INTO inventory_balances
       (id, item_id, warehouse_id, opening_qty, received_qty, issued_qty, closing_qty, weighted_avg_rate, stock_value_npr, version, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))`
    ).run(
      crypto.randomUUID(),
      input.itemId,
      input.warehouseId,
      input.txnType === 'OPENING' ? inQty : 0,
      input.txnType === 'OPENING' ? 0 : inQty,
      outQty,
      newClosing,
      newRate,
      newStockVal
    );
  } else {
    const updateRes = db
      .prepare(
        `UPDATE inventory_balances
         SET received_qty = received_qty + ?,
             issued_qty = issued_qty + ?,
             closing_qty = ?,
             weighted_avg_rate = ?,
             stock_value_npr = ?,
             version = version + 1,
             updated_at = datetime('now')
         WHERE id = ? AND version = ?`
      )
      .run(
        input.txnType === 'OPENING' ? 0 : inQty,
        outQty,
        newClosing,
        newRate,
        newStockVal,
        bal.id,
        bal.version
      );

    if (updateRes.changes === 0) {
      throw new ConflictError('Concurrent inventory update detected; please retry transaction');
    }
  }

  const txnId = crypto.randomUUID();
  const txnNumber = nextDocNumber(db, 'inventory_transactions', 'txn_number', 'TXN');
  db.prepare(
    `INSERT INTO inventory_transactions
     (id, txn_number, txn_date, txn_type, item_id, warehouse_id, reference_type, reference_id, reference_number, batch_number, in_qty, out_qty, unit_rate, total_value_npr, balance_after, cost_basis, overhead_details, remarks, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    txnId,
    txnNumber,
    input.txnDate,
    input.txnType,
    input.itemId,
    input.warehouseId,
    input.referenceType,
    input.referenceId,
    input.referenceNumber,
    input.batchNumber || null,
    inQty,
    outQty,
    effectiveRate,
    txnValueNpr,
    newClosing,
    costBasis,
    input.overheadDetails || null,
    remarksText || null,
    input.userId
  );

  // Register FIFO layer for OPENING and GRN_RECEIPT
  if (inQty > 0 && (input.txnType === 'OPENING' || input.txnType === 'GRN_RECEIPT')) {
    db.prepare(
      `INSERT INTO inventory_cost_layers
       (id, item_id, warehouse_id, source_type, source_txn_id, layer_date, original_qty, remaining_qty, unit_cost_npr, batch_number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      input.itemId,
      input.warehouseId,
      input.txnType,
      txnId,
      input.txnDate,
      inQty,
      inQty,
      effectiveRate,
      input.batchNumber || null
    );
  }

  return { balanceAfter: newClosing, txnNumber, unitRateUsed: effectiveRate, totalValueNpr: txnValueNpr };
}

export function postInventoryAdjustment(
  db: Database.Database,
  payload: {
    adjustmentDate: string;
    itemId: string;
    warehouseId: string;
    direction: 'IN' | 'OUT';
    quantity: number;
    unitRate?: number;
    batchNumber?: string;
    remarks: string;
  },
  user: AuthUser
) {
  if (payload.quantity <= 0) {
    throw new BadRequestError('Adjustment quantity must be greater than zero');
  }
  const defaultRate = getLatestGrnOrOpeningRate(db, payload.itemId, payload.warehouseId);
  const rateToUse = payload.unitRate && payload.unitRate > 0 ? payload.unitRate : defaultRate;
  const refNumber = nextDocNumber(db, 'inventory_transactions', 'reference_number', 'ADJ');
  const refId = crypto.randomUUID();

  const res = postInventoryMovement(db, {
    txnDate: payload.adjustmentDate,
    txnType: 'ADJUSTMENT',
    itemId: payload.itemId,
    warehouseId: payload.warehouseId,
    referenceType: 'ADJUSTMENT',
    referenceId: refId,
    referenceNumber: refNumber,
    batchNumber: payload.batchNumber || null,
    inQty: payload.direction === 'IN' ? payload.quantity : 0,
    outQty: payload.direction === 'OUT' ? payload.quantity : 0,
    unitRate: rateToUse,
    costBasis: 'ADJUSTMENT',
    remarks: `${payload.direction === 'IN' ? 'Increment' : 'Decrement'} adjustment: ${payload.remarks}`,
    userId: user.id,
  });

  logAudit(
    db,
    user.id,
    user.username,
    'INVENTORY_ADJUSTMENT',
    'INVENTORY',
    refId,
    `${payload.direction} ${payload.quantity} @ ${rateToUse} (${refNumber})`
  );

  return {
    txnNumber: res.txnNumber,
    referenceNumber: refNumber,
    unitRateUsed: res.unitRateUsed,
    balanceAfter: res.balanceAfter,
  };
}

export function getStockBalances(filters: {
  db: Database.Database;
  warehouseId?: string;
  categoryType?: string;
  lowStockOnly?: boolean;
  search?: string;
  uomFilter?: string;
}) {
  const conditions: string[] = ['i.is_active = 1'];
  const params: unknown[] = [];

  if (filters.warehouseId) {
    conditions.push('ib.warehouse_id = ?');
    params.push(filters.warehouseId);
  }
  if (filters.categoryType) {
    conditions.push('c.category_type = ?');
    params.push(filters.categoryType);
  }
  if (filters.uomFilter) {
    conditions.push('(u.symbol = ? OR EXISTS (SELECT 1 FROM uom_conversions uc JOIN units fu ON fu.id = uc.from_unit_id WHERE uc.item_id = i.id AND fu.symbol = ?))');
    params.push(filters.uomFilter, filters.uomFilter);
  }
  if (filters.search) {
    conditions.push('(i.item_code LIKE ? OR i.item_name LIKE ?)');
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }
  if (filters.lowStockOnly) {
    conditions.push('COALESCE(ib.closing_qty, 0) <= i.reorder_level AND i.reorder_level > 0');
  }

  const rows = filters.db
    .prepare(
      `SELECT
        ib.id,
        i.id AS item_id,
        i.item_code,
        i.item_name,
        i.hsn_code,
        c.category_type,
        u.symbol AS unit_symbol,
        w.id AS warehouse_id,
        w.name AS warehouse_name,
        COALESCE(ib.opening_qty, 0) AS opening_qty,
        COALESCE(ib.received_qty, 0) AS received_qty,
        COALESCE(ib.issued_qty, 0) AS issued_qty,
        COALESCE(ib.closing_qty, 0) AS closing_qty,
        COALESCE(ib.weighted_avg_rate, i.standard_rate) AS rate,
        COALESCE(ib.stock_value_npr, 0) AS stock_value_npr,
        i.reorder_level,
        CASE WHEN COALESCE(ib.closing_qty, 0) <= i.reorder_level AND i.reorder_level > 0 THEN 1 ELSE 0 END AS is_low_stock
       FROM inventory_balances ib
       JOIN items i ON i.id = ib.item_id
       JOIN categories c ON c.id = i.category_id
       JOIN units u ON u.id = i.unit_id
       JOIN warehouses w ON w.id = ib.warehouse_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY is_low_stock DESC, i.item_code ASC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const convStmt = filters.db.prepare(
    `SELECT fu.symbol AS from_unit, tu.symbol AS to_unit, uc.conversion_factor, uc.description
     FROM uom_conversions uc
     JOIN units fu ON fu.id = uc.from_unit_id
     JOIN units tu ON tu.id = uc.to_unit_id
     WHERE uc.item_id = ?
     ORDER BY uc.conversion_factor DESC
     LIMIT 1`
  );

  return rows.map((row) => {
    const conv = convStmt.get(row.item_id) as
      | { from_unit: string; to_unit: string; conversion_factor: number; description: string }
      | undefined;
    const latestGrnRate = getLatestGrnOrOpeningRate(filters.db, String(row.item_id), String(row.warehouse_id));
    const uomConversionText = formatUomConversionDisplay(
      Number(row.closing_qty || 0),
      String(row.unit_symbol || ''),
      conv
    );
    const uomRuleText = conv ? `1 ${conv.from_unit} = ${conv.conversion_factor} ${conv.to_unit}` : `Base: ${row.unit_symbol}`;
    return {
      ...row,
      latest_grn_rate: latestGrnRate,
      uom_conversion_display: uomConversionText,
      uom_rule: uomRuleText,
      conversion_from_unit: conv?.from_unit || null,
      conversion_to_unit: conv?.to_unit || null,
      conversion_factor: conv?.conversion_factor || null,
    };
  });
}

export function getInventoryLedger(filters: {
  db: Database.Database;
  itemId?: string;
  warehouseId?: string;
  dateFrom?: string;
  dateTo?: string;
  txnType?: string;
}) {
  const conditions: string[] = ['1=1'];
  const params: unknown[] = [];

  if (filters.itemId) {
    conditions.push('t.item_id = ?');
    params.push(filters.itemId);
  }
  if (filters.warehouseId) {
    conditions.push('t.warehouse_id = ?');
    params.push(filters.warehouseId);
  }
  if (filters.dateFrom) {
    conditions.push('t.txn_date >= ?');
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    conditions.push('t.txn_date <= ?');
    params.push(filters.dateTo);
  }
  if (filters.txnType) {
    conditions.push('t.txn_type = ?');
    params.push(filters.txnType);
  }

  return filters.db
    .prepare(
      `SELECT
        t.*,
        i.item_code,
        i.item_name,
        c.category_type,
        u.symbol AS unit_symbol,
        w.name AS warehouse_name,
        usr.full_name AS created_by_name
       FROM inventory_transactions t
       JOIN items i ON i.id = t.item_id
       JOIN categories c ON c.id = i.category_id
       JOIN units u ON u.id = i.unit_id
       JOIN warehouses w ON w.id = t.warehouse_id
       LEFT JOIN users usr ON usr.id = t.created_by
       WHERE ${conditions.join(' AND ')}
       ORDER BY t.txn_date ASC, t.created_at ASC
       LIMIT 1000`
    )
    .all(...params);
}

export function getIndividualItemLedger(filters: {
  db: Database.Database;
  itemId: string;
  warehouseId?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  const item = filters.db
    .prepare(
      `SELECT i.*, c.category_type, u.symbol AS unit_symbol, u.name AS unit_name
       FROM items i
       JOIN categories c ON c.id = i.category_id
       JOIN units u ON u.id = i.unit_id
       WHERE i.id = ?`
    )
    .get(filters.itemId) as Record<string, unknown> | undefined;

  if (!item) {
    throw new NotFoundError('Item not found');
  }

  const conv = filters.db
    .prepare(
      `SELECT fu.symbol AS from_unit, tu.symbol AS to_unit, uc.conversion_factor, uc.description
       FROM uom_conversions uc
       JOIN units fu ON fu.id = uc.from_unit_id
       JOIN units tu ON tu.id = uc.to_unit_id
       WHERE uc.item_id = ?
       ORDER BY uc.conversion_factor DESC LIMIT 1`
    )
    .get(filters.itemId) as
    | { from_unit: string; to_unit: string; conversion_factor: number; description: string }
    | undefined;

  const baseConds = ['t.item_id = ?'];
  const baseArgs: unknown[] = [filters.itemId];
  if (filters.warehouseId) {
    baseConds.push('t.warehouse_id = ?');
    baseArgs.push(filters.warehouseId);
  }

  // Opening balance prior to dateFrom
  let openingQty = 0;
  let openingValue = 0;
  if (filters.dateFrom) {
    const prior = filters.db
      .prepare(
        `SELECT COALESCE(SUM(t.in_qty - t.out_qty), 0) AS qty,
                COALESCE(SUM(CASE WHEN t.in_qty > 0 THEN t.total_value_npr ELSE -t.total_value_npr END), 0) AS val
         FROM inventory_transactions t
         WHERE ${baseConds.join(' AND ')} AND t.txn_date < ?`
      )
      .get(...baseArgs, filters.dateFrom) as { qty: number; val: number };
    openingQty = Number((prior.qty || 0).toFixed(4));
    openingValue = Number((prior.val || 0).toFixed(4));
  }

  const txnConds = [...baseConds];
  const txnArgs = [...baseArgs];
  if (filters.dateFrom) {
    txnConds.push('t.txn_date >= ?');
    txnArgs.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    txnConds.push('t.txn_date <= ?');
    txnArgs.push(filters.dateTo);
  }

  const rawTxns = filters.db
    .prepare(
      `SELECT t.*, w.name AS warehouse_name, usr.full_name AS created_by_name
       FROM inventory_transactions t
       JOIN warehouses w ON w.id = t.warehouse_id
       LEFT JOIN users usr ON usr.id = t.created_by
       WHERE ${txnConds.join(' AND ')}
       ORDER BY t.txn_date ASC, t.created_at ASC`
    )
    .all(...txnArgs) as Array<Record<string, unknown>>;

  let runningQty = openingQty;
  const transactions = rawTxns.map((t) => {
    const inQ = Number(t.in_qty || 0);
    const outQ = Number(t.out_qty || 0);
    runningQty = Number((runningQty + inQ - outQ).toFixed(4));
    return {
      ...t,
      running_balance: runningQty,
      uom_balance_display: formatUomConversionDisplay(runningQty, String(item.unit_symbol), conv),
      in_uom_display: inQ > 0 ? formatUomConversionDisplay(inQ, String(item.unit_symbol), conv) : '—',
      out_uom_display: outQ > 0 ? formatUomConversionDisplay(outQ, String(item.unit_symbol), conv) : '—',
    };
  });

  const latestGrnRate = getLatestGrnOrOpeningRate(filters.db, filters.itemId, filters.warehouseId);

  const summary = {
    openingQty,
    openingValue: Math.max(0, openingValue),
    totalInQty: Number(rawTxns.reduce((a, b) => a + Number(b.in_qty || 0), 0).toFixed(4)),
    totalOutQty: Number(rawTxns.reduce((a, b) => a + Number(b.out_qty || 0), 0).toFixed(4)),
    closingQty: runningQty,
    closingUomDisplay: formatUomConversionDisplay(runningQty, String(item.unit_symbol), conv),
    latestGrnRate,
    fifoLayers: filters.db
      .prepare(
        `SELECT layer_date, source_type, batch_number, original_qty, remaining_qty, unit_cost_npr
         FROM inventory_cost_layers
         WHERE item_id = ? AND remaining_qty > 0
         ORDER BY layer_date ASC, created_at ASC`
      )
      .all(filters.itemId),
  };

  return {
    item: {
      ...item,
      uom_rule: conv ? `1 ${conv.from_unit} = ${conv.conversion_factor} ${conv.to_unit}` : `Base: ${item.unit_symbol}`,
      conversion: conv || null,
    },
    summary,
    transactions,
  };
}
