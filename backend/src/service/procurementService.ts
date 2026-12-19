import crypto from 'crypto';
import { getDb, withTransaction } from '../../../database/db.ts';
import { BadRequestError, ConflictError, NotFoundError } from '../exception/AppError.ts';
import { getExchangeRateToNpr, logAudit, nextDocNumber } from '../util/sequence.ts';
import type { AuthUser } from '../security/auth.ts';

// ======================== PURCHASE INDENTS ========================

export function listIndents() {
  const db = getDb();
  const indents = db
    .prepare(
      `SELECT i.*, d.name AS department_name, u.full_name AS requester_name,
              ap.full_name AS approved_by_name
       FROM indents i
       JOIN departments d ON d.id = i.department_id
       JOIN users u ON u.id = i.requester_id
       LEFT JOIN users ap ON ap.id = i.approved_by
       ORDER BY i.indent_date DESC, i.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(
    `SELECT ii.*, it.item_code, it.item_name, un.symbol AS unit_symbol
     FROM indent_items ii
     JOIN items it ON it.id = ii.item_id
     JOIN units un ON un.id = ii.unit_id
     WHERE ii.indent_id = ?`
  );

  return indents.map((ind) => ({
    ...ind,
    items: itemStmt.all(ind.id),
  }));
}

export function createIndent(
  payload: {
    indentDate: string;
    departmentId: string;
    requiredDeliveryDate: string;
    priority: 'Low' | 'Medium' | 'High' | 'Urgent';
    remarks?: string;
    items: Array<{ itemId: string; requiredQty: number; unitId: string; specification?: string }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const id = crypto.randomUUID();
    const indentNumber = nextDocNumber(db, 'indents', 'indent_number', 'PI');

    db.prepare(
      `INSERT INTO indents (id, indent_number, indent_date, department_id, requester_id, required_delivery_date, priority, status, remarks, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?)`
    ).run(
      id,
      indentNumber,
      payload.indentDate,
      payload.departmentId,
      user.id,
      payload.requiredDeliveryDate,
      payload.priority,
      payload.remarks || null,
      user.id,
      user.id
    );

    const insertItem = db.prepare(
      'INSERT INTO indent_items (id, indent_id, item_id, required_qty, unit_id, specification) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const item of payload.items) {
      insertItem.run(crypto.randomUUID(), id, item.itemId, item.requiredQty, item.unitId, item.specification || null);
    }

    logAudit(db, user.id, user.username, 'CREATE_INDENT', 'PROCUREMENT', id, `Created indent ${indentNumber}`);
    return { id, indentNumber };
  });
}

export function approveOrRejectIndent(
  indentId: string,
  action: 'APPROVED' | 'REJECTED',
  remarks: string | undefined,
  user: AuthUser
) {
  return withTransaction((db) => {
    const indent = db.prepare('SELECT * FROM indents WHERE id = ?').get(indentId) as
      | { id: string; indent_number: string; status: string }
      | undefined;
    if (!indent) throw new NotFoundError('Purchase indent not found');
    if (indent.status !== 'Pending') {
      throw new ConflictError(`Indent ${indent.indent_number} is already ${indent.status}`);
    }

    const nextStatus = action === 'APPROVED' ? 'Approved' : 'Rejected';
    db.prepare(
      `UPDATE indents SET status = ?, approved_by = ?, approved_at = datetime('now'), remarks = COALESCE(?, remarks), updated_by = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(nextStatus, user.id, remarks || null, user.id, indentId);

    db.prepare(
      'INSERT INTO approvals (id, entity_type, entity_id, action, remarks, acted_by) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), 'INDENT', indentId, action, remarks || null, user.id);

    logAudit(db, user.id, user.username, `INDENT_${action}`, 'PROCUREMENT', indentId, `${nextStatus} indent ${indent.indent_number}`);
    return { id: indentId, status: nextStatus };
  });
}

// ======================== QUOTATIONS ========================

export function listQuotations(indentId?: string) {
  const db = getDb();
  const where = indentId ? 'WHERE q.indent_id = ?' : '';
  const rows = (indentId
    ? db
        .prepare(
          `SELECT q.*, ind.indent_number, s.name AS supplier_name, s.country AS supplier_country,
                  ap.full_name AS approved_by_name
           FROM quotations q
           JOIN indents ind ON ind.id = q.indent_id
           JOIN suppliers s ON s.id = q.supplier_id
           LEFT JOIN users ap ON ap.id = q.approved_by
           ${where}
           ORDER BY q.quotation_date DESC, q.created_at DESC`
        )
        .all(indentId)
    : db
        .prepare(
          `SELECT q.*, ind.indent_number, s.name AS supplier_name, s.country AS supplier_country,
                  ap.full_name AS approved_by_name
           FROM quotations q
           JOIN indents ind ON ind.id = q.indent_id
           JOIN suppliers s ON s.id = q.supplier_id
           LEFT JOIN users ap ON ap.id = q.approved_by
           ORDER BY q.quotation_date DESC, q.created_at DESC`
        )
        .all()) as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(
    `SELECT qi.*, it.item_code, it.item_name, un.symbol AS unit_symbol
     FROM quotation_items qi
     JOIN items it ON it.id = qi.item_id
     JOIN units un ON un.id = qi.unit_id
     WHERE qi.quotation_id = ?`
  );
  const attachStmt = db.prepare(
    'SELECT id, file_name, mime_type, file_size, created_at FROM attachments WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC'
  );

  return rows.map((q) => {
    const rate = getExchangeRateToNpr(
      db,
      String(q.currency || 'NPR'),
      q.quotation_date ? String(q.quotation_date) : undefined
    );
    return {
      ...q,
      exchange_rate_npr: rate,
      total_amount_npr: Number((Number(q.total_amount || 0) * rate).toFixed(2)),
      items: itemStmt.all(q.id),
      attachments: attachStmt.all('QUOTATION', q.id),
    };
  });
}

export function createQuotation(
  payload: {
    quotationDate: string;
    indentId: string;
    supplierId: string;
    currency: string;
    incoterms: string;
    freightCharges: number;
    otherCharges: number;
    validityDate: string;
    mdRemarks?: string;
    items: Array<{ itemId: string; quantity: number; unitId: string; unitPrice: number; remarks?: string }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const indent = db.prepare('SELECT id, status FROM indents WHERE id = ?').get(payload.indentId) as
      | { id: string; status: string }
      | undefined;
    if (!indent) throw new NotFoundError('Linked Purchase Indent not found');
    if (indent.status === 'Rejected') {
      throw new BadRequestError('Cannot create quotation for a rejected indent');
    }

    const id = crypto.randomUUID();
    const quotationNumber = nextDocNumber(db, 'quotations', 'quotation_number', 'QTN');
    const itemsTotal = payload.items.reduce((acc, it) => acc + it.quantity * it.unitPrice, 0);
    const totalAmount = Number((itemsTotal + payload.freightCharges + payload.otherCharges).toFixed(4));

    db.prepare(
      `INSERT INTO quotations
       (id, quotation_number, quotation_date, indent_id, supplier_id, currency, incoterms, freight_charges, other_charges, total_amount, validity_date, status, md_remarks, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?)`
    ).run(
      id,
      quotationNumber,
      payload.quotationDate,
      payload.indentId,
      payload.supplierId,
      payload.currency,
      payload.incoterms,
      payload.freightCharges,
      payload.otherCharges,
      totalAmount,
      payload.validityDate,
      payload.mdRemarks || null,
      user.id,
      user.id
    );

    const insertItem = db.prepare(
      'INSERT INTO quotation_items (id, quotation_id, item_id, quantity, unit_id, unit_price, line_total, remarks) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const item of payload.items) {
      const lineTotal = Number((item.quantity * item.unitPrice).toFixed(4));
      insertItem.run(
        crypto.randomUUID(),
        id,
        item.itemId,
        item.quantity,
        item.unitId,
        item.unitPrice,
        lineTotal,
        item.remarks || null
      );
    }

    logAudit(db, user.id, user.username, 'CREATE_QUOTATION', 'PROCUREMENT', id, `Created quotation ${quotationNumber}`);
    return { id, quotationNumber, totalAmount };
  });
}

export function mdApproveOrRejectQuotation(
  quotationId: string,
  action: 'APPROVED' | 'REJECTED',
  remarks: string | undefined,
  user: AuthUser
) {
  return withTransaction((db) => {
    const quote = db.prepare('SELECT * FROM quotations WHERE id = ?').get(quotationId) as
      | { id: string; quotation_number: string; status: string }
      | undefined;
    if (!quote) throw new NotFoundError('Quotation not found');
    if (quote.status === 'PO Created') {
      throw new ConflictError('A Purchase Order has already been created from this quotation');
    }

    const nextStatus = action === 'APPROVED' ? 'MD Approved' : 'Rejected';
    db.prepare(
      `UPDATE quotations SET status = ?, md_remarks = COALESCE(?, md_remarks), approved_by = ?, approved_at = datetime('now'), updated_by = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(nextStatus, remarks || null, user.id, user.id, quotationId);

    db.prepare(
      'INSERT INTO approvals (id, entity_type, entity_id, action, remarks, acted_by) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), 'QUOTATION', quotationId, action, remarks || null, user.id);

    logAudit(db, user.id, user.username, `QUOTATION_${action}`, 'PROCUREMENT', quotationId, `${nextStatus} quotation ${quote.quotation_number}`);
    return { id: quotationId, status: nextStatus };
  });
}

export function attachDocumentToQuotation(
  quotationId: string,
  file: { originalname: string; filename: string; mimetype: string; size: number },
  replaceExisting: boolean,
  user: AuthUser
) {
  return withTransaction((db) => {
    const quote = db.prepare('SELECT id, quotation_number FROM quotations WHERE id = ?').get(quotationId) as
      | { id: string; quotation_number: string }
      | undefined;
    if (!quote) throw new NotFoundError('Quotation not found');

    if (replaceExisting) {
      db.prepare('DELETE FROM attachments WHERE entity_type = ? AND entity_id = ?').run('QUOTATION', quotationId);
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO attachments (id, entity_type, entity_id, file_name, stored_name, mime_type, file_size, uploaded_by)
       VALUES (?, 'QUOTATION', ?, ?, ?, ?, ?, ?)`
    ).run(id, quotationId, file.originalname, file.filename, file.mimetype, file.size, user.id);

    logAudit(db, user.id, user.username, 'UPLOAD_QUOTATION_DOC', 'PROCUREMENT', quotationId, `Uploaded ${file.originalname} to ${quote.quotation_number}`);
    return { id, fileName: file.originalname };
  });
}

// ======================== PURCHASE ORDERS ========================

export function listPurchaseOrders() {
  const db = getDb();
  const orders = db
    .prepare(
      `SELECT po.*, s.name AS supplier_name, s.country AS supplier_country,
              q.quotation_number, ind.indent_number, ap.full_name AS approved_by_name
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN quotations q ON q.id = po.quotation_id
       LEFT JOIN indents ind ON ind.id = po.indent_id
       LEFT JOIN users ap ON ap.id = po.approved_by
       ORDER BY po.po_date DESC, po.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(
    `SELECT poi.*, it.item_code, it.item_name, un.symbol AS unit_symbol,
            (poi.ordered_qty - poi.received_qty) AS outstanding_qty
     FROM purchase_order_items poi
     JOIN items it ON it.id = poi.item_id
     JOIN units un ON un.id = poi.unit_id
     WHERE poi.po_id = ?`
  );

  return orders.map((po) => ({
    ...po,
    items: itemStmt.all(po.id),
  }));
}

export function getPurchaseOrderDetail(poId: string) {
  const db = getDb();
  const po = db
    .prepare(
      `SELECT po.*, s.name AS supplier_name, s.country AS supplier_country, s.contact_person AS supplier_contact,
              s.phone AS supplier_phone, s.email AS supplier_email, q.quotation_number, ind.indent_number
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN quotations q ON q.id = po.quotation_id
       LEFT JOIN indents ind ON ind.id = po.indent_id
       WHERE po.id = ?`
    )
    .get(poId) as Record<string, unknown> | undefined;

  if (!po) throw new NotFoundError('Purchase order not found');

  const items = db
    .prepare(
      `SELECT poi.*, it.item_code, it.item_name, un.symbol AS unit_symbol,
              (poi.ordered_qty - poi.received_qty) AS outstanding_qty
       FROM purchase_order_items poi
       JOIN items it ON it.id = poi.item_id
       JOIN units un ON un.id = poi.unit_id
       WHERE poi.po_id = ?`
    )
    .all(poId);

  const payments = db
    .prepare(
      `SELECT p.*, b.name AS bank_name FROM payments p LEFT JOIN banks b ON b.id = p.bank_id WHERE p.po_id = ? ORDER BY p.payment_date DESC`
    )
    .all(poId);

  const shipments = db
    .prepare(
      `SELECT sh.*, ff.name AS forwarder_name FROM shipments sh JOIN freight_forwarders ff ON ff.id = sh.freight_forwarder_id WHERE sh.po_id = ?`
    )
    .all(poId);

  const grns = db
    .prepare(
      `SELECT g.*, w.name AS warehouse_name FROM grn g JOIN warehouses w ON w.id = g.warehouse_id WHERE g.po_id = ? ORDER BY g.grn_date DESC`
    )
    .all(poId);

  return { ...po, items, payments, shipments, grns };
}

export function createPurchaseOrder(
  payload: {
    poDate: string;
    quotationId?: string;
    indentId?: string;
    supplierId: string;
    currency: string;
    incoterms: string;
    deliveryTerms: string;
    paymentTerms: string;
    expectedDeliveryDate: string;
    freightCharges: number;
    otherCharges: number;
    remarks?: string;
    items: Array<{ itemId: string; orderedQty: number; unitId: string; unitPrice: number }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    let supplierId = payload.supplierId;
    let indentId = payload.indentId || null;

    if (payload.quotationId) {
      const quote = db.prepare('SELECT * FROM quotations WHERE id = ?').get(payload.quotationId) as
        | { id: string; status: string; supplier_id: string; indent_id: string }
        | undefined;
      if (!quote) throw new NotFoundError('Referenced quotation not found');
      if (quote.status !== 'MD Approved') {
        throw new BadRequestError('Only MD Approved quotations can be converted to a Purchase Order');
      }
      supplierId = quote.supplier_id;
      indentId = quote.indent_id;
      db.prepare("UPDATE quotations SET status = 'PO Created', updated_at = datetime('now') WHERE id = ?").run(quote.id);
      db.prepare("UPDATE indents SET status = 'Converted', updated_at = datetime('now') WHERE id = ?").run(quote.indent_id);
    }

    const id = crypto.randomUUID();
    const poNumber = nextDocNumber(db, 'purchase_orders', 'po_number', 'PO');
    const exchangeRate = getExchangeRateToNpr(db, payload.currency, payload.poDate);
    const subtotal = Number(payload.items.reduce((acc, i) => acc + i.orderedQty * i.unitPrice, 0).toFixed(4));
    const totalAmount = Number((subtotal + payload.freightCharges + payload.otherCharges).toFixed(4));
    const totalAmountNpr = Number((totalAmount * exchangeRate).toFixed(4));

    // If generated from an MD Approved quotation, PO starts Approved; otherwise Pending Approval
    const initialStatus = payload.quotationId ? 'Approved' : 'Pending Approval';

    db.prepare(
      `INSERT INTO purchase_orders
       (id, po_number, po_date, quotation_id, indent_id, supplier_id, currency, exchange_rate_npr, incoterms, delivery_terms, payment_terms, expected_delivery_date, subtotal_amount, freight_charges, other_charges, total_amount, total_amount_npr, status, approved_by, approved_at, remarks, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      poNumber,
      payload.poDate,
      payload.quotationId || null,
      indentId,
      supplierId,
      payload.currency,
      exchangeRate,
      payload.incoterms,
      payload.deliveryTerms,
      payload.paymentTerms,
      payload.expectedDeliveryDate,
      subtotal,
      payload.freightCharges,
      payload.otherCharges,
      totalAmount,
      totalAmountNpr,
      initialStatus,
      payload.quotationId ? user.id : null,
      payload.quotationId ? new Date().toISOString() : null,
      payload.remarks || null,
      user.id,
      user.id
    );

    const insertItem = db.prepare(
      'INSERT INTO purchase_order_items (id, po_id, item_id, ordered_qty, received_qty, unit_id, unit_price, line_total) VALUES (?, ?, ?, ?, 0, ?, ?, ?)'
    );
    for (const item of payload.items) {
      insertItem.run(
        crypto.randomUUID(),
        id,
        item.itemId,
        item.orderedQty,
        item.unitId,
        item.unitPrice,
        Number((item.orderedQty * item.unitPrice).toFixed(4))
      );
    }

    logAudit(db, user.id, user.username, 'CREATE_PO', 'PROCUREMENT', id, `Created PO ${poNumber} (${totalAmount} ${payload.currency})`);
    return { id, poNumber, totalAmount, totalAmountNpr, status: initialStatus };
  });
}

export function approvePurchaseOrder(poId: string, action: 'APPROVED' | 'CANCELLED', remarks: string | undefined, user: AuthUser) {
  return withTransaction((db) => {
    const po = db.prepare('SELECT id, po_number, status FROM purchase_orders WHERE id = ?').get(poId) as
      | { id: string; po_number: string; status: string }
      | undefined;
    if (!po) throw new NotFoundError('Purchase order not found');
    if (po.status !== 'Pending Approval') {
      throw new ConflictError(`Purchase order ${po.po_number} is already ${po.status}`);
    }

    const nextStatus = action === 'APPROVED' ? 'Approved' : 'Cancelled';
    db.prepare(
      `UPDATE purchase_orders SET status = ?, approved_by = ?, approved_at = datetime('now'), remarks = COALESCE(?, remarks), updated_by = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(nextStatus, user.id, remarks || null, user.id, poId);

    db.prepare(
      'INSERT INTO approvals (id, entity_type, entity_id, action, remarks, acted_by) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), 'PURCHASE_ORDER', poId, action === 'APPROVED' ? 'APPROVED' : 'REJECTED', remarks || null, user.id);

    logAudit(db, user.id, user.username, `PO_${action}`, 'PROCUREMENT', poId, `${nextStatus} PO ${po.po_number}`);
    return { id: poId, status: nextStatus };
  });
}

// ======================== PAYMENTS (LC / TT & CUSTOMER RECEIVABLES) ========================

export function listPayments() {
  const db = getDb();
  return db
    .prepare(
      `SELECT p.*, po.po_number, s.name AS supplier_name, c.name AS customer_name, b.name AS bank_name
       FROM payments p
       LEFT JOIN purchase_orders po ON po.id = p.po_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       LEFT JOIN customers c ON c.id = p.customer_id
       LEFT JOIN banks b ON b.id = p.bank_id
       ORDER BY p.payment_date DESC, p.created_at DESC`
    )
    .all();
}

export function createPayment(
  payload: {
    paymentDirection: 'SUPPLIER' | 'CUSTOMER';
    poId?: string;
    supplierId?: string;
    customerId?: string;
    bankId?: string;
    paymentType: 'LC' | 'TT' | 'Advance' | 'Balance' | 'Customer Receipt' | 'Others';
    currency: string;
    amount: number;
    lcNumber?: string;
    lcOpeningDate?: string;
    maturityDate?: string;
    paymentDate: string;
    isAdvance?: boolean;
    status: 'Pending' | 'In Progress' | 'Completed';
    remarks?: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    let supplierId = payload.supplierId || null;
    if (payload.poId) {
      const po = db.prepare('SELECT id, supplier_id FROM purchase_orders WHERE id = ?').get(payload.poId) as
        | { id: string; supplier_id: string }
        | undefined;
      if (!po) throw new NotFoundError('Linked Purchase Order not found');
      supplierId = po.supplier_id;
    }

    const id = crypto.randomUUID();
    const prefix = payload.paymentDirection === 'CUSTOMER' ? 'REC' : 'PAY';
    const paymentNumber = nextDocNumber(db, 'payments', 'payment_number', prefix);
    const rate = getExchangeRateToNpr(db, payload.currency, payload.paymentDate);
    const amountNpr = Number((payload.amount * rate).toFixed(4));

    db.prepare(
      `INSERT INTO payments
       (id, payment_number, payment_direction, po_id, supplier_id, customer_id, bank_id, payment_type, currency, exchange_rate_npr, amount, amount_npr, lc_number, lc_opening_date, maturity_date, payment_date, is_advance, status, remarks, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      paymentNumber,
      payload.paymentDirection,
      payload.poId || null,
      supplierId,
      payload.customerId || null,
      payload.bankId || null,
      payload.paymentType,
      payload.currency,
      rate,
      payload.amount,
      amountNpr,
      payload.lcNumber || null,
      payload.lcOpeningDate || null,
      payload.maturityDate || null,
      payload.paymentDate,
      payload.isAdvance ? 1 : 0,
      payload.status,
      payload.remarks || null,
      user.id
    );

    logAudit(db, user.id, user.username, 'CREATE_PAYMENT', 'FINANCE', id, `Recorded ${paymentNumber} (${amountNpr} NPR)`);
    return { id, paymentNumber, amountNpr };
  });
}

export function updatePaymentStatus(
  paymentId: string,
  status: 'Pending' | 'In Progress' | 'Completed',
  user: AuthUser
) {
  return withTransaction((db) => {
    const res = db
      .prepare(`UPDATE payments SET status = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(status, paymentId);
    if (res.changes === 0) throw new NotFoundError('Payment record not found');
    logAudit(db, user.id, user.username, 'UPDATE_PAYMENT_STATUS', 'FINANCE', paymentId, `Updated payment status to ${status}`);
    return { id: paymentId, status };
  });
}

// ======================== FREIGHT FORWARDER QUOTATIONS ========================

export function listFreightQuotations(paymentId?: string) {
  const db = getDb();
  const baseQuery = `
    SELECT fq.*,
           p.payment_number, p.lc_number, p.payment_type, p.amount AS payment_amount, p.currency AS payment_currency,
           po.po_number,
           s.name AS supplier_name,
           ff.code AS forwarder_code, ff.name AS forwarder_name,
           ap.full_name AS approved_by_name
    FROM freight_quotations fq
    JOIN payments p ON p.id = fq.payment_id
    LEFT JOIN purchase_orders po ON po.id = COALESCE(fq.po_id, p.po_id)
    LEFT JOIN suppliers s ON s.id = COALESCE(p.supplier_id, po.supplier_id)
    JOIN freight_forwarders ff ON ff.id = fq.freight_forwarder_id
    LEFT JOIN users ap ON ap.id = fq.approved_by
    ${paymentId ? 'WHERE fq.payment_id = ?' : ''}
    ORDER BY fq.quotation_date DESC, fq.created_at DESC
  `;

  const rows = (paymentId ? db.prepare(baseQuery).all(paymentId) : db.prepare(baseQuery).all()) as Array<Record<string, unknown>>;

  const attachStmt = db.prepare(
    'SELECT id, file_name, mime_type, file_size, created_at FROM attachments WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC'
  );

  return rows.map((row) => ({
    ...row,
    attachments: attachStmt.all('FREIGHT_QUOTATION', row.id),
  }));
}

export function createFreightQuotation(
  payload: {
    quotationDate: string;
    etdDate?: string;
    paymentId: string;
    freightForwarderId: string;
    dealingPersonName: string;
    contactNumber: string;
    originLabel?: string;
    containerInfo?: string;
    seaFreightUsd: number;
    lorryFreightInr: number;
    shippingLine?: string;
    freeTimeDays: number;
    remarks?: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const payment = db
      .prepare('SELECT id, po_id, lc_number, payment_number FROM payments WHERE id = ?')
      .get(payload.paymentId) as { id: string; po_id: string | null; lc_number: string | null; payment_number: string } | undefined;
    if (!payment) throw new NotFoundError('Linked LC/TT Payment record not found');

    const forwarder = db
      .prepare('SELECT id, code, name FROM freight_forwarders WHERE id = ?')
      .get(payload.freightForwarderId) as { id: string; code: string; name: string } | undefined;
    if (!forwarder) throw new NotFoundError('Selected Freight Forwarder not found');

    const id = crypto.randomUUID();
    // Exact voucher format requested by user: Frieght-83/84-0001
    const quotationNumber = nextDocNumber(db, 'freight_quotations', 'quotation_number', 'Frieght');

    const usdRate = getExchangeRateToNpr(db, 'USD', payload.quotationDate);
    const inrRate = getExchangeRateToNpr(db, 'INR', payload.quotationDate);
    const seaFreightNpr = Number((payload.seaFreightUsd * usdRate).toFixed(2));
    const lorryFreightNpr = Number((payload.lorryFreightInr * inrRate).toFixed(2));
    const totalCostNpr = Number((seaFreightNpr + lorryFreightNpr).toFixed(2));

    db.prepare(
      `INSERT INTO freight_quotations
       (id, quotation_number, quotation_date, etd_date, payment_id, po_id, freight_forwarder_id, dealing_person_name, contact_number, origin_label, container_info, sea_freight_usd, lorry_freight_inr, usd_rate_npr, inr_rate_npr, sea_freight_npr, lorry_freight_npr, total_cost_npr, shipping_line, free_time_days, remarks, approval_status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)`
    ).run(
      id,
      quotationNumber,
      payload.quotationDate,
      payload.etdDate || null,
      payload.paymentId,
      payment.po_id || null,
      payload.freightForwarderId,
      payload.dealingPersonName,
      payload.contactNumber,
      payload.originLabel?.trim() || 'Supplier Port to Kolkata',
      payload.containerInfo?.trim() || null,
      payload.seaFreightUsd,
      payload.lorryFreightInr,
      usdRate,
      inrRate,
      seaFreightNpr,
      lorryFreightNpr,
      totalCostNpr,
      payload.shippingLine?.trim() || null,
      payload.freeTimeDays,
      payload.remarks?.trim() || null,
      user.id
    );

    logAudit(
      db,
      user.id,
      user.username,
      'CREATE_FREIGHT_QUOTATION',
      'PROCUREMENT',
      id,
      `Created freight quote ${quotationNumber} for ${forwarder.name} (Total NPR ${totalCostNpr})`
    );
    return { id, quotationNumber, totalCostNpr, usdRate, inrRate };
  });
}

export function decideFreightQuotation(
  id: string,
  action: 'APPROVED' | 'REJECTED',
  remarks: string | undefined,
  user: AuthUser
) {
  return withTransaction((db) => {
    const fq = db
      .prepare('SELECT id, quotation_number, approval_status FROM freight_quotations WHERE id = ?')
      .get(id) as { id: string; quotation_number: string; approval_status: string } | undefined;
    if (!fq) throw new NotFoundError('Freight quotation not found');

    const nextStatus = action === 'APPROVED' ? 'Approved' : 'Rejected';
    db.prepare(
      `UPDATE freight_quotations
       SET approval_status = ?, approved_by = ?, approved_at = datetime('now'),
           remarks = COALESCE(?, remarks), updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextStatus, user.id, remarks || null, id);

    db.prepare(
      'INSERT INTO approvals (id, entity_type, entity_id, action, remarks, acted_by) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), 'FREIGHT_QUOTATION', id, action, remarks || null, user.id);

    logAudit(db, user.id, user.username, `FREIGHT_QUOTATION_${action}`, 'PROCUREMENT', id, `${nextStatus} freight quotation ${fq.quotation_number}`);
    return { id, approvalStatus: nextStatus };
  });
}

export function attachDocumentToFreightQuotation(
  quotationId: string,
  file: { originalname: string; filename: string; mimetype: string; size: number },
  replaceExisting: boolean,
  user: AuthUser
) {
  return withTransaction((db) => {
    const fq = db
      .prepare('SELECT id, quotation_number FROM freight_quotations WHERE id = ?')
      .get(quotationId) as { id: string; quotation_number: string } | undefined;
    if (!fq) throw new NotFoundError('Freight quotation not found');

    if (replaceExisting) {
      db.prepare('DELETE FROM attachments WHERE entity_type = ? AND entity_id = ?').run('FREIGHT_QUOTATION', quotationId);
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO attachments (id, entity_type, entity_id, file_name, stored_name, mime_type, file_size, uploaded_by)
       VALUES (?, 'FREIGHT_QUOTATION', ?, ?, ?, ?, ?, ?)`
    ).run(id, quotationId, file.originalname, file.filename, file.mimetype, file.size, user.id);

    logAudit(db, user.id, user.username, 'UPLOAD_FREIGHT_DOC', 'PROCUREMENT', quotationId, `Uploaded ${file.originalname} to ${fq.quotation_number}`);
    return { id, fileName: file.originalname };
  });
}

// ======================== IMPORT SHIPMENTS ========================

export function listShipments() {
  const db = getDb();
  return db
    .prepare(
      `SELECT sh.*, po.po_number, po.total_amount_npr AS po_value_npr,
              s.name AS supplier_name, s.country AS supplier_country,
              ff.name AS forwarder_name,
              fq.quotation_number AS freight_quotation_number,
              (po.total_amount_npr + sh.approx_freight_npr + sh.customs_duty_npr + sh.other_landing_cost_npr) AS landed_cost_npr
       FROM shipments sh
       JOIN purchase_orders po ON po.id = sh.po_id
       JOIN suppliers s ON s.id = sh.supplier_id
       JOIN freight_forwarders ff ON ff.id = sh.freight_forwarder_id
       LEFT JOIN freight_quotations fq ON fq.id = sh.freight_quotation_id
       ORDER BY sh.etd DESC, sh.created_at DESC`
    )
    .all();
}

export function createShipment(
  payload: {
    poId: string;
    freightForwarderId: string;
    freightQuotationId?: string;
    originRegion: 'India' | 'Third Country';
    shippingLine: string;
    pol: string;
    pod: string;
    containerNumber?: string;
    blAwbNumber: string;
    etd: string;
    eta: string;
    actualDepartureDate?: string;
    actualArrivalDate?: string;
    customsClearanceStatus: 'Pending' | 'In Process' | 'Cleared';
    customsClearanceDate?: string;
    approxFreightNpr: number;
    customsDutyNpr?: number;
    otherLandingCostNpr?: number;
    shipmentStatus: 'Booked' | 'In Transit' | 'Arrived at Port' | 'Customs Clearance' | 'Delivered';
    remarks?: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const po = db.prepare('SELECT id, supplier_id FROM purchase_orders WHERE id = ?').get(payload.poId) as
      | { id: string; supplier_id: string }
      | undefined;
    if (!po) throw new NotFoundError('Referenced Purchase Order not found');

    const id = crypto.randomUUID();
    const shipmentNumber = nextDocNumber(db, 'shipments', 'shipment_number', 'SHP');

    db.prepare(
      `INSERT INTO shipments
       (id, shipment_number, po_id, supplier_id, freight_forwarder_id, freight_quotation_id, origin_region, shipping_line, pol, pod, container_number, bl_awb_number, etd, eta, actual_departure_date, actual_arrival_date, customs_clearance_status, customs_clearance_date, approx_freight_npr, customs_duty_npr, other_landing_cost_npr, shipment_status, remarks, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      shipmentNumber,
      payload.poId,
      po.supplier_id,
      payload.freightForwarderId,
      payload.freightQuotationId || null,
      payload.originRegion,
      payload.shippingLine,
      payload.pol,
      payload.pod,
      payload.containerNumber || null,
      payload.blAwbNumber,
      payload.etd,
      payload.eta,
      payload.actualDepartureDate || null,
      payload.actualArrivalDate || null,
      payload.customsClearanceStatus,
      payload.customsClearanceDate || null,
      payload.approxFreightNpr,
      payload.customsDutyNpr || 0,
      payload.otherLandingCostNpr || 0,
      payload.shipmentStatus,
      payload.remarks || null,
      user.id
    );

    logAudit(db, user.id, user.username, 'CREATE_SHIPMENT', 'LOGISTICS', id, `Created shipment ${shipmentNumber}`);
    return { id, shipmentNumber };
  });
}

export function updateShipment(
  shipmentId: string,
  payload: Partial<{
    actualDepartureDate: string;
    actualArrivalDate: string;
    customsClearanceStatus: 'Pending' | 'In Process' | 'Cleared';
    customsClearanceDate: string;
    approxFreightNpr: number;
    customsDutyNpr: number;
    otherLandingCostNpr: number;
    shipmentStatus: 'Booked' | 'In Transit' | 'Arrived at Port' | 'Customs Clearance' | 'Delivered';
    remarks: string;
  }>,
  user: AuthUser
) {
  return withTransaction((db) => {
    const existing = db.prepare('SELECT * FROM shipments WHERE id = ?').get(shipmentId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new NotFoundError('Shipment not found');

    db.prepare(
      `UPDATE shipments SET
        actual_departure_date = COALESCE(?, actual_departure_date),
        actual_arrival_date = COALESCE(?, actual_arrival_date),
        customs_clearance_status = COALESCE(?, customs_clearance_status),
        customs_clearance_date = COALESCE(?, customs_clearance_date),
        approx_freight_npr = COALESCE(?, approx_freight_npr),
        customs_duty_npr = COALESCE(?, customs_duty_npr),
        other_landing_cost_npr = COALESCE(?, other_landing_cost_npr),
        shipment_status = COALESCE(?, shipment_status),
        remarks = COALESCE(?, remarks),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      payload.actualDepartureDate ?? null,
      payload.actualArrivalDate ?? null,
      payload.customsClearanceStatus ?? null,
      payload.customsClearanceDate ?? null,
      payload.approxFreightNpr ?? null,
      payload.customsDutyNpr ?? null,
      payload.otherLandingCostNpr ?? null,
      payload.shipmentStatus ?? null,
      payload.remarks ?? null,
      shipmentId
    );

    logAudit(db, user.id, user.username, 'UPDATE_SHIPMENT', 'LOGISTICS', shipmentId, `Updated shipment ${existing.shipment_number}`);
    return { id: shipmentId };
  });
}
