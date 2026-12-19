import crypto from 'crypto';
import { getDb, withTransaction } from '../../../database/db.ts';
import { BadRequestError, ConflictError, NotFoundError } from '../exception/AppError.ts';
import { getExchangeRateToNpr, logAudit, nextBomCode, nextDocNumber } from '../util/sequence.ts';
import { getItemFifoRateMap, postInventoryMovement } from './inventoryService.ts';
import type { AuthUser } from '../security/auth.ts';

// ======================== BILL OF MATERIALS (BOM) ========================

export function getBomItemFifoRates() {
  return getItemFifoRateMap(getDb());
}

export function listBoms() {
  const db = getDb();
  const boms = db
    .prepare(
      `SELECT b.*, i.item_code AS finished_item_code, i.item_name AS finished_item_name, u.symbol AS finished_unit_symbol
       FROM bom b
       JOIN items i ON i.id = b.finished_item_id
       JOIN units u ON u.id = i.unit_id
       ORDER BY b.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(
    `SELECT bi.*, i.item_code, i.item_name, u.symbol AS unit_symbol
     FROM bom_items bi
     JOIN items i ON i.id = bi.item_id
     JOIN units u ON u.id = i.unit_id
     WHERE bi.bom_id = ?
     ORDER BY bi.side ASC, i.item_code ASC`
  );

  return boms.map((b) => {
    const allItems = itemStmt.all(b.id) as Array<{ side: 'INPUT' | 'OUTPUT' } & Record<string, unknown>>;
    return {
      ...b,
      inputs: allItems.filter((x) => x.side === 'INPUT'),
      outputs: allItems.filter((x) => x.side === 'OUTPUT'),
    };
  });
}

interface BomLinePayload {
  itemId: string;
  quantity: number;
  rate: number;
  specWidth?: string | null;
  specLength?: string | null;
  specGsm?: string | null;
  rateSource?: 'FIFO' | 'MANUAL';
  overheadPerUnit?: number;
  actualQty?: number | null;
}

interface BomPayload {
  bomType?: 'WIP' | 'FG';
  bomName: string;
  finishedItemId: string;
  notes?: string;
  inputs: BomLinePayload[];
  outputs: BomLinePayload[];
}

function computeBomSummary(payload: BomPayload) {
  const totalInputCost = Number(payload.inputs.reduce((a, b) => a + b.quantity * b.rate, 0).toFixed(4));
  let totalOutputBaseValue = 0;
  let totalOverheadCost = 0;
  let totalActualOutputQty = 0;

  for (const out of payload.outputs) {
    const effQty = out.actualQty !== undefined && out.actualQty !== null && out.actualQty > 0 ? Number(out.actualQty) : Number(out.quantity);
    const ohUnit = Math.max(0, Number(out.overheadPerUnit || 0));
    totalOutputBaseValue += effQty * Number(out.rate);
    totalOverheadCost += effQty * ohUnit;
    totalActualOutputQty += effQty;
  }

  const totalOutputValue = Number((totalOutputBaseValue + totalOverheadCost).toFixed(4));
  const firstOut = payload.outputs[0];
  const primaryOutQty =
    firstOut.actualQty !== undefined && firstOut.actualQty !== null && firstOut.actualQty > 0
      ? Number(firstOut.actualQty)
      : Number(firstOut.quantity);

  return {
    totalInputCost,
    totalOutputBaseValue: Number(totalOutputBaseValue.toFixed(4)),
    totalOverheadCost: Number(totalOverheadCost.toFixed(4)),
    totalActualOutputQty: Number(totalActualOutputQty.toFixed(4)),
    totalOutputValue,
    primaryOutQty,
  };
}

function insertBomLines(db: ReturnType<typeof getDb>, bomId: string, payload: BomPayload) {
  const insertItem = db.prepare(
    `INSERT INTO bom_items
      (id, bom_id, side, item_id, quantity, rate, amount, spec_width, spec_length, spec_gsm, rate_source, overhead_per_unit, actual_qty)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const inp of payload.inputs) {
    const amount = Number((inp.quantity * inp.rate).toFixed(4));
    insertItem.run(
      crypto.randomUUID(),
      bomId,
      'INPUT',
      inp.itemId,
      inp.quantity,
      inp.rate,
      amount,
      inp.specWidth || null,
      inp.specLength || null,
      inp.specGsm || null,
      inp.rateSource === 'MANUAL' ? 'MANUAL' : 'FIFO',
      0,
      null
    );
  }
  for (const out of payload.outputs) {
    const effQty = out.actualQty !== undefined && out.actualQty !== null && out.actualQty > 0 ? Number(out.actualQty) : Number(out.quantity);
    const ohUnit = Math.max(0, Number(out.overheadPerUnit || 0));
    const overallAmount = Number((effQty * (Number(out.rate) + ohUnit)).toFixed(4));
    insertItem.run(
      crypto.randomUUID(),
      bomId,
      'OUTPUT',
      out.itemId,
      out.quantity,
      out.rate,
      overallAmount,
      out.specWidth || null,
      out.specLength || null,
      out.specGsm || null,
      out.rateSource === 'MANUAL' ? 'MANUAL' : 'FIFO',
      ohUnit,
      effQty
    );
  }
}

export function createBom(payload: BomPayload, user: AuthUser) {
  return withTransaction((db) => {
    if (payload.inputs.length === 0 || payload.outputs.length === 0) {
      throw new BadRequestError('BOM must contain at least one input item and one output item');
    }

    const id = crypto.randomUUID();
    const bomType = payload.bomType === 'WIP' ? 'WIP' : 'FG';
    const bomCode = nextBomCode(db, bomType);
    const summary = computeBomSummary(payload);

    db.prepare(
      `INSERT INTO bom (id, bom_code, bom_type, bom_name, finished_item_id, output_quantity, total_input_cost, total_overhead_cost, total_actual_output_qty, total_output_value, notes, created_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).run(
      id,
      bomCode,
      bomType,
      payload.bomName,
      payload.finishedItemId,
      summary.primaryOutQty,
      summary.totalInputCost,
      summary.totalOverheadCost,
      summary.totalActualOutputQty,
      summary.totalOutputValue,
      payload.notes || null,
      user.id
    );

    insertBomLines(db, id, payload);

    logAudit(db, user.id, user.username, 'CREATE_BOM', 'PRODUCTION', id, `Created ${bomType} BOM ${bomCode}: ${payload.bomName}`);
    return { id, bomCode, bomType, ...summary };
  });
}

export function updateBom(bomId: string, payload: BomPayload, user: AuthUser) {
  return withTransaction((db) => {
    const existing = db.prepare('SELECT id, bom_code FROM bom WHERE id = ?').get(bomId) as
      | { id: string; bom_code: string }
      | undefined;
    if (!existing) throw new NotFoundError('BOM not found');

    if (payload.inputs.length === 0 || payload.outputs.length === 0) {
      throw new BadRequestError('BOM must contain at least one input item and one output item');
    }

    const bomType = payload.bomType === 'WIP' ? 'WIP' : 'FG';
    const summary = computeBomSummary(payload);

    db.prepare(
      `UPDATE bom
       SET bom_type = ?,
           bom_name = ?,
           finished_item_id = ?,
           output_quantity = ?,
           total_input_cost = ?,
           total_overhead_cost = ?,
           total_actual_output_qty = ?,
           total_output_value = ?,
           notes = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      bomType,
      payload.bomName,
      payload.finishedItemId,
      summary.primaryOutQty,
      summary.totalInputCost,
      summary.totalOverheadCost,
      summary.totalActualOutputQty,
      summary.totalOutputValue,
      payload.notes || null,
      bomId
    );

    db.prepare('DELETE FROM bom_items WHERE bom_id = ?').run(bomId);
    insertBomLines(db, bomId, payload);

    logAudit(db, user.id, user.username, 'UPDATE_BOM', 'PRODUCTION', bomId, `Updated ${bomType} BOM ${existing.bom_code}: ${payload.bomName}`);
    return { id: bomId, bomCode: existing.bom_code, bomType, ...summary };
  });
}

// ======================== PRODUCTION PLANNING & EXECUTION ========================

export function listProductionOrders() {
  const db = getDb();
  const orders = db
    .prepare(
      `SELECT po.*, b.bom_code, b.bom_name, b.output_quantity AS bom_output_qty,
              i.item_code, i.item_name, u.symbol AS unit_symbol, w.name AS warehouse_name
       FROM production_orders po
       JOIN bom b ON b.id = po.bom_id
       JOIN items i ON i.id = po.finished_item_id
       JOIN units u ON u.id = i.unit_id
       JOIN warehouses w ON w.id = po.warehouse_id
       ORDER BY po.planned_date DESC, po.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const reqStmt = db.prepare(
    `SELECT bi.item_id, it.item_code, it.item_name, un.symbol AS unit_symbol, bi.quantity AS bom_qty, bi.rate
     FROM bom_items bi
     JOIN items it ON it.id = bi.item_id
     JOIN units un ON un.id = it.unit_id
     WHERE bi.bom_id = ? AND bi.side = 'INPUT'`
  );

  const issueStmt = db.prepare(
    `SELECT pi.*, it.item_code, it.item_name, w.name AS warehouse_name
     FROM production_issues pi
     JOIN items it ON it.id = pi.item_id
     JOIN warehouses w ON w.id = pi.warehouse_id
     WHERE pi.production_order_id = ?`
  );

  const receiptStmt = db.prepare(
    `SELECT pr.*, it.item_code, it.item_name, w.name AS warehouse_name
     FROM production_receipts pr
     JOIN items it ON it.id = pr.item_id
     JOIN warehouses w ON w.id = pr.warehouse_id
     WHERE pr.production_order_id = ?`
  );

  const outOverheadStmt = db.prepare(
    `SELECT COALESCE(overhead_per_unit, 0) AS overhead_per_unit
     FROM bom_items
     WHERE bom_id = ? AND side = 'OUTPUT'
     ORDER BY rowid ASC LIMIT 1`
  );

  return orders.map((o) => {
    const scale = Number(o.planned_qty) / Math.max(1, Number(o.bom_output_qty));
    const bomInputs = (reqStmt.all(o.bom_id) as Array<Record<string, unknown>>).map((inp) => ({
      ...inp,
      required_qty: Number((Number(inp.bom_qty) * scale).toFixed(4)),
    }));
    const outOh = outOverheadStmt.get(o.bom_id) as { overhead_per_unit?: number } | undefined;
    return {
      ...o,
      bom_overhead_per_unit: Number(outOh?.overhead_per_unit || 0),
      material_requirements: bomInputs,
      issues: issueStmt.all(o.id),
      receipts: receiptStmt.all(o.id),
    };
  });
}

export function createProductionOrder(
  payload: {
    bomId: string;
    warehouseId: string;
    plannedDate: string;
    plannedQty: number;
    batchNumber: string;
    remarks?: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const bom = db.prepare('SELECT id, finished_item_id FROM bom WHERE id = ?').get(payload.bomId) as
      | { id: string; finished_item_id: string }
      | undefined;
    if (!bom) throw new NotFoundError('Selected BOM not found');

    const id = crypto.randomUUID();
    const prodOrderNumber = nextDocNumber(db, 'production_orders', 'prod_order_number', 'PRO');

    db.prepare(
      `INSERT INTO production_orders
       (id, prod_order_number, bom_id, finished_item_id, warehouse_id, planned_date, planned_qty, batch_number, status, remarks, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Planned', ?, ?)`
    ).run(
      id,
      prodOrderNumber,
      payload.bomId,
      bom.finished_item_id,
      payload.warehouseId,
      payload.plannedDate,
      payload.plannedQty,
      payload.batchNumber,
      payload.remarks || null,
      user.id
    );

    logAudit(db, user.id, user.username, 'CREATE_PRODUCTION_ORDER', 'PRODUCTION', id, `Planned ${prodOrderNumber} (${payload.plannedQty} units)`);
    return { id, prodOrderNumber };
  });
}

export function issueProductionMaterials(
  orderId: string,
  payload: {
    issueDate: string;
    sourceWarehouseId: string;
    items: Array<{
      itemId: string;
      quantity: number;
      wastageQty?: number;
      batchNumber?: string;
      unitRate?: number;
      rateSource?: 'FIFO' | 'MANUAL';
    }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const order = db.prepare('SELECT * FROM production_orders WHERE id = ?').get(orderId) as
      | { id: string; prod_order_number: string; status: string }
      | undefined;
    if (!order) throw new NotFoundError('Production order not found');
    if (order.status === 'Completed' || order.status === 'Cancelled') {
      throw new ConflictError(`Cannot issue materials for a ${order.status} production order`);
    }

    let totalIssueCost = 0;
    let totalWastage = 0;

    for (const item of payload.items) {
      const issueNo = nextDocNumber(db, 'production_issues', 'issue_number', 'PIP');
      const issueId = crypto.randomUUID();
      const isManualRate = item.rateSource === 'MANUAL' && item.unitRate !== undefined && item.unitRate >= 0;

      // Deduct consumed raw/packing material stock atomically; honor manual rate override when specified
      const mov = postInventoryMovement(db, {
        txnDate: payload.issueDate,
        txnType: 'PROD_ISSUE',
        itemId: item.itemId,
        warehouseId: payload.sourceWarehouseId,
        referenceType: 'PRODUCTION',
        referenceId: orderId,
        referenceNumber: order.prod_order_number,
        batchNumber: item.batchNumber || null,
        outQty: item.quantity,
        unitRate: isManualRate ? Number(item.unitRate) : undefined,
        costBasis: isManualRate ? 'MANUAL' : 'FIFO',
        remarks: `Material issued for ${order.prod_order_number}`,
        userId: user.id,
      });

      const rate = mov.unitRateUsed;
      const cost = mov.totalValueNpr;
      totalIssueCost += cost;
      totalWastage += Number(item.wastageQty || 0);

      db.prepare(
        `INSERT INTO production_issues
         (id, issue_number, production_order_id, issue_date, item_id, warehouse_id, quantity, unit_rate, total_cost, wastage_qty, batch_number, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        issueId,
        issueNo,
        orderId,
        payload.issueDate,
        item.itemId,
        payload.sourceWarehouseId,
        item.quantity,
        rate,
        cost,
        item.wastageQty || 0,
        item.batchNumber || null,
        user.id
      );
    }

    db.prepare(
      `UPDATE production_orders
       SET status = 'Materials Issued',
           total_production_cost = total_production_cost + ?,
           wastage_qty = wastage_qty + ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(Number(totalIssueCost.toFixed(4)), totalWastage, orderId);

    logAudit(db, user.id, user.username, 'PRODUCTION_ISSUE', 'PRODUCTION', orderId, `Issued materials for ${order.prod_order_number} (FIFO Cost: ${totalIssueCost.toFixed(2)})`);
    return { orderId, totalIssueCost: Number(totalIssueCost.toFixed(4)) };
  });
}

export function completeProductionReceipt(
  orderId: string,
  payload: {
    receiptDate: string;
    targetWarehouseId: string;
    producedQty: number;
    rejectedQty: number;
    wastageQty: number;
    batchNumber?: string;
    packingCostPerUnit?: number;
    electricityCostPerUnit?: number;
    transportCostPerUnit?: number;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const order = db.prepare('SELECT * FROM production_orders WHERE id = ?').get(orderId) as
      | {
          id: string;
          prod_order_number: string;
          finished_item_id: string;
          planned_qty: number;
          total_production_cost: number;
          batch_number: string;
          status: string;
        }
      | undefined;
    if (!order) throw new NotFoundError('Production order not found');
    if (order.status === 'Completed' || order.status === 'Cancelled') {
      throw new ConflictError(`Production order ${order.prod_order_number} is already ${order.status}`);
    }

    const materialIssueCost = Number((order.total_production_cost || 0).toFixed(4));
    const materialCostPerUnit = payload.producedQty > 0 ? materialIssueCost / payload.producedQty : 0;
    const packingCostPerUnit = Number(payload.packingCostPerUnit || 0);
    const electricityCostPerUnit = Number(payload.electricityCostPerUnit || 0);
    const transportCostPerUnit = Number(payload.transportCostPerUnit || 0);
    const overheadCostPerUnit = Number((packingCostPerUnit + electricityCostPerUnit + transportCostPerUnit).toFixed(4));
    const unitCost = Number((materialCostPerUnit + overheadCostPerUnit).toFixed(4));
    const totalCost = Number((unitCost * payload.producedQty).toFixed(4));
    const efficiency = order.planned_qty > 0 ? Number(((payload.producedQty / order.planned_qty) * 100).toFixed(2)) : 100;
    const receiptNo = nextDocNumber(db, 'production_receipts', 'receipt_number', 'PRP');
    const batchNo = payload.batchNumber || order.batch_number;
    const overheadDetails = `Mat/u: ${materialCostPerUnit.toFixed(2)}, Pack/u: ${packingCostPerUnit.toFixed(2)}, Elec/u: ${electricityCostPerUnit.toFixed(2)}, Trans/u: ${transportCostPerUnit.toFixed(2)}`;

    db.prepare(
      `INSERT INTO production_receipts
       (id, receipt_number, production_order_id, receipt_date, item_id, warehouse_id, produced_qty, rejected_qty, wastage_qty, unit_cost, total_cost, batch_number, created_by, material_issue_cost, packing_cost_per_unit, electricity_cost_per_unit, transport_cost_per_unit, overhead_cost_per_unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      receiptNo,
      orderId,
      payload.receiptDate,
      order.finished_item_id,
      payload.targetWarehouseId,
      payload.producedQty,
      payload.rejectedQty,
      payload.wastageQty,
      unitCost,
      totalCost,
      batchNo,
      user.id,
      materialIssueCost,
      packingCostPerUnit,
      electricityCostPerUnit,
      transportCostPerUnit,
      overheadCostPerUnit
    );

    // Increase finished goods inventory atomically
    postInventoryMovement(db, {
      txnDate: payload.receiptDate,
      txnType: 'PROD_RECEIPT',
      itemId: order.finished_item_id,
      warehouseId: payload.targetWarehouseId,
      referenceType: 'PRODUCTION',
      referenceId: orderId,
      referenceNumber: order.prod_order_number,
      batchNumber: batchNo,
      inQty: payload.producedQty,
      unitRate: unitCost,
      costBasis: 'ISSUE_PLUS_OVERHEAD',
      overheadDetails,
      remarks: `FG received from ${order.prod_order_number} (Eff: ${efficiency}%, ${overheadDetails})`,
      userId: user.id,
    });

    db.prepare(
      `UPDATE production_orders
       SET produced_qty = ?, rejected_qty = ?, wastage_qty = wastage_qty + ?,
           efficiency_pct = ?, total_production_cost = ?, status = 'Completed', updated_at = datetime('now')
       WHERE id = ?`
    ).run(payload.producedQty, payload.rejectedQty, payload.wastageQty, efficiency, totalCost, orderId);

    logAudit(db, user.id, user.username, 'PRODUCTION_RECEIPT', 'PRODUCTION', orderId, `Completed ${order.prod_order_number}: ${payload.producedQty} produced @ ${unitCost}/u`);
    return { orderId, receiptNo, efficiency, unitCost, totalCost, overheadDetails };
  });
}

// ======================== GOODS RECEIPT NOTE (GRN) ========================

export function listGrns() {
  const db = getDb();
  const grns = db
    .prepare(
      `SELECT g.*, po.po_number, s.name AS supplier_name, w.name AS warehouse_name, u.full_name AS created_by_name
       FROM grn g
       JOIN purchase_orders po ON po.id = g.po_id
       JOIN suppliers s ON s.id = g.supplier_id
       JOIN warehouses w ON w.id = g.warehouse_id
       LEFT JOIN users u ON u.id = g.created_by
       ORDER BY g.grn_date DESC, g.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(
    `SELECT gi.*, it.item_code, it.item_name, un.symbol AS unit_symbol
     FROM grn_items gi
     JOIN items it ON it.id = gi.item_id
     JOIN units un ON un.id = gi.unit_id
     WHERE gi.grn_id = ?`
  );

  return grns.map((g) => ({ ...g, items: itemStmt.all(g.id) }));
}

export function createAndPostGrn(
  payload: {
    grnDate: string;
    poId: string;
    warehouseId: string;
    invoiceNumber: string;
    invoiceDate: string;
    remarks?: string;
    items: Array<{
      poItemId: string;
      quantity: number;
      batchNumber: string;
      storageLocation: string;
      manufacturingDate?: string;
      expiryDate?: string;
    }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(payload.poId) as
      | {
          id: string;
          po_number: string;
          supplier_id: string;
          currency: string;
          exchange_rate_npr: number;
          subtotal_amount: number;
          freight_charges: number;
          other_charges: number;
          status: string;
        }
      | undefined;

    if (!po) throw new NotFoundError('Referenced Purchase Order not found');
    if (po.status !== 'Approved' && po.status !== 'Partially Received') {
      throw new ConflictError(`Purchase Order ${po.po_number} must be Approved or Partially Received (current: ${po.status})`);
    }

    // Prevent duplicate receipt transactions for same PO + Invoice
    const dup = db
      .prepare('SELECT id FROM grn WHERE po_id = ? AND invoice_number = ?')
      .get(payload.poId, payload.invoiceNumber.trim());
    if (dup) {
      throw new ConflictError(`Duplicate GRN prevented: Invoice ${payload.invoiceNumber} is already posted for ${po.po_number}`);
    }

    const grnId = crypto.randomUUID();
    const grnNumber = nextDocNumber(db, 'grn', 'grn_number', 'GRN');
    const rateNpr = po.exchange_rate_npr || getExchangeRateToNpr(db, po.currency, payload.grnDate);
    let totalValueNpr = 0;

    // Calculate landed cost multiplier from linked PO charges + Shipment freight/customs/landing charges
    const shipAgg = db
      .prepare(
        `SELECT COALESCE(SUM(approx_freight_npr + customs_duty_npr + other_landing_cost_npr), 0) AS ship_landing_npr
         FROM shipments WHERE po_id = ?`
      )
      .get(po.id) as { ship_landing_npr: number };
    const poChargesNpr = (Number(po.freight_charges || 0) + Number(po.other_charges || 0)) * rateNpr;
    const poSubtotalNpr = Number(po.subtotal_amount || 0) * rateNpr;
    const totalLandingNpr = Number(shipAgg.ship_landing_npr || 0) + poChargesNpr;
    const landingMultiplier = poSubtotalNpr > 0 ? 1 + totalLandingNpr / poSubtotalNpr : 1;

    db.prepare(
      `INSERT INTO grn
       (id, grn_number, grn_date, po_id, supplier_id, warehouse_id, invoice_number, invoice_date, currency, exchange_rate_npr, total_value_npr, status, remarks, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Posted', ?, ?)`
    ).run(
      grnId,
      grnNumber,
      payload.grnDate,
      po.id,
      po.supplier_id,
      payload.warehouseId,
      payload.invoiceNumber.trim(),
      payload.invoiceDate,
      po.currency,
      rateNpr,
      payload.remarks || null,
      user.id
    );

    const insertGrnItem = db.prepare(
      `INSERT INTO grn_items
       (id, grn_id, po_item_id, item_id, quantity, unit_id, unit_price, value_npr, batch_number, storage_location, manufacturing_date, expiry_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const line of payload.items) {
      const poItem = db.prepare('SELECT * FROM purchase_order_items WHERE id = ? AND po_id = ?').get(line.poItemId, po.id) as
        | { id: string; item_id: string; ordered_qty: number; received_qty: number; unit_id: string; unit_price: number }
        | undefined;
      if (!poItem) throw new NotFoundError('Referenced PO line item not found');

      const remaining = Number((poItem.ordered_qty - poItem.received_qty).toFixed(4));
      if (line.quantity > remaining) {
        throw new ConflictError(`Receipt quantity (${line.quantity}) exceeds outstanding PO quantity (${remaining})`);
      }

      const baseUnitPriceNpr = poItem.unit_price * rateNpr;
      const landedRateNpr = Number((baseUnitPriceNpr * landingMultiplier).toFixed(4));
      const valueNpr = Number((line.quantity * landedRateNpr).toFixed(4));
      totalValueNpr += valueNpr;

      insertGrnItem.run(
        crypto.randomUUID(),
        grnId,
        poItem.id,
        poItem.item_id,
        line.quantity,
        poItem.unit_id,
        poItem.unit_price,
        valueNpr,
        line.batchNumber,
        line.storageLocation,
        line.manufacturingDate || null,
        line.expiryDate || null
      );

      // Update PO line received qty
      db.prepare('UPDATE purchase_order_items SET received_qty = received_qty + ? WHERE id = ?').run(line.quantity, poItem.id);

      // Automatically post inventory receipt with Landed Rate per item
      postInventoryMovement(db, {
        txnDate: payload.grnDate,
        txnType: 'GRN_RECEIPT',
        itemId: poItem.item_id,
        warehouseId: payload.warehouseId,
        referenceType: 'GRN',
        referenceId: grnId,
        referenceNumber: grnNumber,
        batchNumber: line.batchNumber,
        inQty: line.quantity,
        unitRate: landedRateNpr,
        costBasis: 'GRN_LANDED',
        overheadDetails: `Base: ${baseUnitPriceNpr.toFixed(2)} NPR × ${landingMultiplier.toFixed(4)} landed factor`,
        remarks: `GRN ${grnNumber} against ${po.po_number} (Inv: ${payload.invoiceNumber}, Landed Rate: ${landedRateNpr.toFixed(2)})`,
        userId: user.id,
      });
    }

    db.prepare('UPDATE grn SET total_value_npr = ? WHERE id = ?').run(Number(totalValueNpr.toFixed(4)), grnId);

    // Recalculate overall PO status
    const poTotals = db
      .prepare('SELECT SUM(ordered_qty) AS ord, SUM(received_qty) AS rec FROM purchase_order_items WHERE po_id = ?')
      .get(po.id) as { ord: number; rec: number };
    const newPoStatus = poTotals.rec >= poTotals.ord ? 'Completed' : 'Partially Received';
    db.prepare(`UPDATE purchase_orders SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(newPoStatus, po.id);

    logAudit(db, user.id, user.username, 'POST_GRN', 'INVENTORY', grnId, `Posted ${grnNumber} against ${po.po_number} (${newPoStatus})`);
    return { id: grnId, grnNumber, totalValueNpr, poStatus: newPoStatus };
  });
}

// ======================== DISPATCH MANAGEMENT ========================

export function listDispatches() {
  const db = getDb();
  const dispatches = db
    .prepare(
      `SELECT d.*, c.name AS customer_name, w.name AS warehouse_name, u.full_name AS created_by_name
       FROM dispatch d
       JOIN customers c ON c.id = d.customer_id
       JOIN warehouses w ON w.id = d.warehouse_id
       LEFT JOIN users u ON u.id = d.created_by
       ORDER BY d.dispatch_date DESC, d.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(
    `SELECT di.*, it.item_code, it.item_name, un.symbol AS unit_symbol
     FROM dispatch_items di
     JOIN items it ON it.id = di.item_id
     JOIN units un ON un.id = it.unit_id
     WHERE di.dispatch_id = ?`
  );

  return dispatches.map((d) => ({ ...d, items: itemStmt.all(d.id) }));
}

export function createAndConfirmDispatch(
  payload: {
    dispatchDate: string;
    customerId: string;
    warehouseId: string;
    vehicleNumber: string;
    driverName: string;
    driverPhone: string;
    deliveryChallanNumber?: string;
    remarks?: string;
    items: Array<{ itemId: string; quantity: number; unitRate?: number; batchNumber?: string }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const id = crypto.randomUUID();
    const dispatchNumber = nextDocNumber(db, 'dispatch', 'dispatch_number', 'DSP');
    const challanNo = payload.deliveryChallanNumber?.trim() || nextDocNumber(db, 'dispatch', 'delivery_challan_number', 'DC');

    let totalQty = 0;
    let totalValueNpr = 0;

    db.prepare(
      `INSERT INTO dispatch
       (id, dispatch_number, dispatch_date, customer_id, warehouse_id, vehicle_number, driver_name, driver_phone, delivery_challan_number, status, total_qty, total_value_npr, remarks, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Confirmed', 0, 0, ?, ?)`
    ).run(
      id,
      dispatchNumber,
      payload.dispatchDate,
      payload.customerId,
      payload.warehouseId,
      payload.vehicleNumber,
      payload.driverName,
      payload.driverPhone,
      challanNo,
      payload.remarks || null,
      user.id
    );

    const insertItem = db.prepare(
      'INSERT INTO dispatch_items (id, dispatch_id, item_id, quantity, unit_rate, total_value_npr, batch_number) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );

    for (const line of payload.items) {
      const itemRow = db.prepare('SELECT standard_rate FROM items WHERE id = ?').get(line.itemId) as
        | { standard_rate: number }
        | undefined;
      if (!itemRow) throw new NotFoundError('Item not found for dispatch');
      const rate = line.unitRate && line.unitRate > 0 ? line.unitRate : itemRow.standard_rate;
      const lineValue = Number((line.quantity * rate).toFixed(4));

      totalQty += line.quantity;
      totalValueNpr += lineValue;

      insertItem.run(
        crypto.randomUUID(),
        id,
        line.itemId,
        line.quantity,
        rate,
        lineValue,
        line.batchNumber || null
      );

      // Deduct finished goods stock atomically (will throw ConflictError if insufficient stock)
      postInventoryMovement(db, {
        txnDate: payload.dispatchDate,
        txnType: 'DISPATCH',
        itemId: line.itemId,
        warehouseId: payload.warehouseId,
        referenceType: 'DISPATCH',
        referenceId: id,
        referenceNumber: dispatchNumber,
        batchNumber: line.batchNumber || null,
        outQty: line.quantity,
        unitRate: rate,
        remarks: `Dispatched under challan ${challanNo} (${payload.vehicleNumber})`,
        userId: user.id,
      });
    }

    db.prepare('UPDATE dispatch SET total_qty = ?, total_value_npr = ? WHERE id = ?').run(totalQty, totalValueNpr, id);

    logAudit(db, user.id, user.username, 'CONFIRM_DISPATCH', 'DISPATCH', id, `Confirmed ${dispatchNumber} (${totalQty} units, ${challanNo})`);
    return { id, dispatchNumber, challanNo, totalQty, totalValueNpr };
  });
}
