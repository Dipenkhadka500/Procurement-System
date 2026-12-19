import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { getDb, withTransaction } from '../../../database/db.ts';
import { ConflictError, NotFoundError } from '../exception/AppError.ts';
import { logAudit } from '../util/sequence.ts';
import type { AuthUser } from '../security/auth.ts';

export function getMasterBundle() {
  const db = getDb();
  return {
    departments: db.prepare('SELECT * FROM departments ORDER BY name').all(),
    categories: db.prepare('SELECT * FROM categories ORDER BY name').all(),
    units: db.prepare('SELECT * FROM units ORDER BY name').all(),
    warehouses: db.prepare('SELECT * FROM warehouses ORDER BY name').all(),
    banks: db.prepare('SELECT * FROM banks ORDER BY name').all(),
    customers: db.prepare('SELECT * FROM customers ORDER BY name').all(),
    exchangeRates: db.prepare('SELECT * FROM exchange_rates ORDER BY currency_code').all(),
    suppliers: db.prepare('SELECT * FROM suppliers ORDER BY name').all(),
    freightForwarders: db.prepare('SELECT * FROM freight_forwarders ORDER BY name').all(),
    items: db
      .prepare(
        `SELECT i.*, c.name AS category_name, c.category_type, u.code AS unit_code, u.symbol AS unit_symbol
         FROM items i
         JOIN categories c ON c.id = i.category_id
         JOIN units u ON u.id = i.unit_id
         ORDER BY i.item_code`
      )
      .all(),
  };
}

// ======================== SUPPLIERS ========================

export function listSuppliersWithStats() {
  const db = getDb();
  return db
    .prepare(
      `SELECT s.*,
              COUNT(DISTINCT po.id) AS total_orders,
              COALESCE(SUM(po.total_amount_npr), 0) AS total_business_npr,
              SUM(CASE WHEN po.status = 'Completed' THEN 1 ELSE 0 END) AS completed_orders
       FROM suppliers s
       LEFT JOIN purchase_orders po ON po.supplier_id = s.id AND po.status != 'Cancelled'
       GROUP BY s.id
       ORDER BY s.name ASC`
    )
    .all();
}

export function getSupplierPerformance(supplierId: string) {
  const db = getDb();
  const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
  if (!supplier) throw new NotFoundError('Supplier not found');

  const orders = db
    .prepare(
      `SELECT po_number, po_date, expected_delivery_date, currency, total_amount, total_amount_npr, status
       FROM purchase_orders WHERE supplier_id = ? ORDER BY po_date DESC`
    )
    .all(supplierId);

  const grns = db
    .prepare(
      `SELECT g.grn_number, g.grn_date, g.invoice_number, g.total_value_npr, po.po_number
       FROM grn g JOIN purchase_orders po ON po.id = g.po_id
       WHERE g.supplier_id = ? ORDER BY g.grn_date DESC`
    )
    .all(supplierId);

  return { supplier, orders, grns };
}

export function upsertSupplier(
  payload: {
    id?: string;
    supplierCode: string;
    name: string;
    panNumber?: string;
    gstNumber?: string;
    contactPerson: string;
    phone: string;
    email?: string;
    country: string;
    address: string;
    paymentTerms: string;
    currency: string;
    leadTimeDays: number;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    if (payload.id) {
      db.prepare(
        `UPDATE suppliers SET
          supplier_code = ?, name = ?, pan_number = ?, gst_number = ?, contact_person = ?,
          phone = ?, email = ?, country = ?, address = ?, payment_terms = ?, currency = ?,
          lead_time_days = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        payload.supplierCode,
        payload.name,
        payload.panNumber || null,
        payload.gstNumber || null,
        payload.contactPerson,
        payload.phone,
        payload.email || null,
        payload.country,
        payload.address,
        payload.paymentTerms,
        payload.currency,
        payload.leadTimeDays,
        payload.id
      );
      logAudit(db, user.id, user.username, 'UPDATE_SUPPLIER', 'MASTER', payload.id, `Updated supplier ${payload.name}`);
      return { id: payload.id };
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO suppliers
       (id, supplier_code, name, pan_number, gst_number, contact_person, phone, email, country, address, payment_terms, currency, lead_time_days, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      payload.supplierCode,
      payload.name,
      payload.panNumber || null,
      payload.gstNumber || null,
      payload.contactPerson,
      payload.phone,
      payload.email || null,
      payload.country,
      payload.address,
      payload.paymentTerms,
      payload.currency,
      payload.leadTimeDays,
      user.id
    );
    logAudit(db, user.id, user.username, 'CREATE_SUPPLIER', 'MASTER', id, `Created supplier ${payload.name}`);
    return { id };
  });
}

// ======================== FREIGHT FORWARDERS ========================

export function upsertFreightForwarder(
  payload: {
    id?: string;
    code: string;
    name: string;
    address: string;
    contactPerson: string;
    phone: string;
    email: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    if (payload.id) {
      db.prepare(
        `UPDATE freight_forwarders SET code = ?, name = ?, address = ?, contact_person = ?, phone = ?, email = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(payload.code, payload.name, payload.address, payload.contactPerson, payload.phone, payload.email, payload.id);
      logAudit(db, user.id, user.username, 'UPDATE_FORWARDER', 'MASTER', payload.id, `Updated forwarder ${payload.name}`);
      return { id: payload.id };
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO freight_forwarders (id, code, name, address, contact_person, phone, email, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, payload.code, payload.name, payload.address, payload.contactPerson, payload.phone, payload.email, user.id);
    logAudit(db, user.id, user.username, 'CREATE_FORWARDER', 'MASTER', id, `Created forwarder ${payload.name}`);
    return { id };
  });
}

// ======================== ITEMS & UOM CONVERSIONS ========================

export function listItemsWithConversions() {
  const db = getDb();
  const items = db
    .prepare(
      `SELECT i.*, c.name AS category_name, c.category_type, u.code AS unit_code, u.symbol AS unit_symbol,
              COALESCE((SELECT SUM(closing_qty) FROM inventory_balances ib WHERE ib.item_id = i.id), 0) AS current_stock
       FROM items i
       JOIN categories c ON c.id = i.category_id
       JOIN units u ON u.id = i.unit_id
       ORDER BY i.item_code ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const convStmt = db.prepare(
    `SELECT uc.*, fu.symbol AS from_unit, tu.symbol AS to_unit
     FROM uom_conversions uc
     JOIN units fu ON fu.id = uc.from_unit_id
     JOIN units tu ON tu.id = uc.to_unit_id
     WHERE uc.item_id = ?`
  );

  return items.map((it) => ({ ...it, conversions: convStmt.all(it.id) }));
}

export function upsertItem(
  payload: {
    id?: string;
    itemCode: string;
    itemName: string;
    categoryId: string;
    unitId: string;
    hsnCode?: string;
    reorderLevel: number;
    standardRate: number;
    description?: string;
    conversion?: { fromUnitId: string; toUnitId: string; factor: number; description?: string };
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    let itemId = payload.id;
    if (itemId) {
      db.prepare(
        `UPDATE items SET item_code = ?, item_name = ?, category_id = ?, unit_id = ?, hsn_code = ?, reorder_level = ?, standard_rate = ?, description = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(
        payload.itemCode,
        payload.itemName,
        payload.categoryId,
        payload.unitId,
        payload.hsnCode || null,
        payload.reorderLevel,
        payload.standardRate,
        payload.description || null,
        user.id,
        itemId
      );
      logAudit(db, user.id, user.username, 'UPDATE_ITEM', 'MASTER', itemId, `Updated item ${payload.itemCode}`);
    } else {
      itemId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO items (id, item_code, item_name, category_id, unit_id, hsn_code, reorder_level, standard_rate, description, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        itemId,
        payload.itemCode,
        payload.itemName,
        payload.categoryId,
        payload.unitId,
        payload.hsnCode || null,
        payload.reorderLevel,
        payload.standardRate,
        payload.description || null,
        user.id,
        user.id
      );
      logAudit(db, user.id, user.username, 'CREATE_ITEM', 'MASTER', itemId, `Created item ${payload.itemCode}`);
    }

    if (payload.conversion && payload.conversion.factor > 0) {
      db.prepare(
        `INSERT OR REPLACE INTO uom_conversions (id, item_id, from_unit_id, to_unit_id, conversion_factor, description)
         VALUES (COALESCE((SELECT id FROM uom_conversions WHERE item_id = ? AND from_unit_id = ? AND to_unit_id = ?), ?), ?, ?, ?, ?, ?)`
      ).run(
        itemId,
        payload.conversion.fromUnitId,
        payload.conversion.toUnitId,
        crypto.randomUUID(),
        itemId,
        payload.conversion.fromUnitId,
        payload.conversion.toUnitId,
        payload.conversion.factor,
        payload.conversion.description || `1 ${payload.conversion.fromUnitId} = ${payload.conversion.factor}`
      );
    }

    return { id: itemId };
  });
}

// ======================== BULK EXCEL ITEM IMPORT ========================

export interface BulkItemRowInput {
  itemCode: string;
  hsnCode?: string;
  itemName: string;
  category: string;
  baseUnit: string;
  conversionUnit?: string;
  conversionQty?: number | string;
  reorderLevel?: number | string;
}

export function bulkImportItems(rows: BulkItemRowInput[], user: AuthUser) {
  return withTransaction((db) => {
    let importedCount = 0;
    let updatedCount = 0;
    const errors: string[] = [];

    const categories = db.prepare('SELECT id, code, name, category_type FROM categories').all() as Array<{
      id: string;
      code: string;
      name: string;
      category_type: string;
    }>;
    const units = db.prepare('SELECT id, code, name, symbol FROM units').all() as Array<{
      id: string;
      code: string;
      name: string;
      symbol: string;
    }>;

    const findCategory = (raw: string) => {
      const q = raw.trim().toLowerCase();
      return categories.find(
        (c) =>
          c.category_type.toLowerCase() === q ||
          c.name.toLowerCase() === q ||
          c.code.toLowerCase() === q
      );
    };

    const findOrCreateUnit = (raw: string) => {
      const clean = raw.trim();
      const q = clean.toLowerCase();
      const found = units.find(
        (u) => u.symbol.toLowerCase() === q || u.code.toLowerCase() === q || u.name.toLowerCase() === q
      );
      if (found) return found;
      // Auto-register new unit code safely if valid alphanumeric symbol
      const code = clean.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      if (!code) return null;
      const id = crypto.randomUUID();
      db.prepare('INSERT INTO units (id, code, name, symbol) VALUES (?, ?, ?, ?)').run(id, code, clean, code);
      const created = { id, code, name: clean, symbol: code };
      units.push(created);
      return created;
    };

    rows.forEach((row, index) => {
      const rowNum = index + 2; // Excel row index (header = 1)
      const itemCode = String(row.itemCode || '').trim();
      const itemName = String(row.itemName || '').trim();
      const hsnCode = String(row.hsnCode || '').trim();
      const categoryRaw = String(row.category || '').trim();
      const baseUnitRaw = String(row.baseUnit || '').trim();
      const convUnitRaw = String(row.conversionUnit || '').trim();
      const convQty = row.conversionQty !== undefined && row.conversionQty !== '' ? Number(row.conversionQty) : 0;
      const reorderLevel = row.reorderLevel !== undefined && row.reorderLevel !== '' ? Number(row.reorderLevel) : 0;

      if (!itemCode || !itemName || !categoryRaw || !baseUnitRaw) {
        errors.push(`Row ${rowNum}: Item code, Item name, Category, and Base unit are required.`);
        return;
      }

      const cat = findCategory(categoryRaw);
      if (!cat) {
        errors.push(`Row ${rowNum} (${itemCode}): Unknown category "${categoryRaw}". Use one of: ${categories.map((c) => c.category_type).join(', ')}`);
        return;
      }

      const baseUnit = findOrCreateUnit(baseUnitRaw);
      if (!baseUnit) {
        errors.push(`Row ${rowNum} (${itemCode}): Invalid base unit "${baseUnitRaw}".`);
        return;
      }

      if (Number.isNaN(reorderLevel) || reorderLevel < 0) {
        errors.push(`Row ${rowNum} (${itemCode}): Invalid stock/reorder level "${row.reorderLevel}".`);
        return;
      }

      const existing = db.prepare('SELECT id FROM items WHERE item_code = ?').get(itemCode) as { id: string } | undefined;
      let itemId: string;

      if (existing) {
        itemId = existing.id;
        db.prepare(
          `UPDATE items SET item_name = ?, hsn_code = ?, category_id = ?, unit_id = ?, reorder_level = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`
        ).run(itemName, hsnCode || null, cat.id, baseUnit.id, reorderLevel, user.id, itemId);
        updatedCount += 1;
      } else {
        itemId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO items (id, item_code, item_name, category_id, unit_id, hsn_code, reorder_level, standard_rate, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        ).run(itemId, itemCode, itemName, cat.id, baseUnit.id, hsnCode || null, reorderLevel, user.id, user.id);
        importedCount += 1;
      }

      if (convUnitRaw && convQty > 0) {
        const convUnit = findOrCreateUnit(convUnitRaw);
        if (convUnit) {
          db.prepare(
            `INSERT OR REPLACE INTO uom_conversions (id, item_id, from_unit_id, to_unit_id, conversion_factor, description)
             VALUES (COALESCE((SELECT id FROM uom_conversions WHERE item_id = ? AND from_unit_id = ? AND to_unit_id = ?), ?), ?, ?, ?, ?, ?)`
          ).run(
            itemId,
            convUnit.id,
            baseUnit.id,
            crypto.randomUUID(),
            itemId,
            convUnit.id,
            baseUnit.id,
            convQty,
            `1 ${convUnit.symbol} = ${convQty} ${baseUnit.symbol}`
          );
        }
      }
    });

    if (errors.length > 0 && importedCount === 0 && updatedCount === 0) {
      throw new ConflictError(`Bulk import failed validation (${errors.length} errors)`, errors);
    }

    logAudit(
      db,
      user.id,
      user.username,
      'BULK_IMPORT_ITEMS',
      'MASTER',
      null,
      `Excel bulk import: ${importedCount} created, ${updatedCount} updated, ${errors.length} skipped`
    );

    return { importedCount, updatedCount, errors };
  });
}

// ======================== WAREHOUSES & CUSTOMERS ========================

export function listWarehousesWithStats() {
  const db = getDb();
  return db
    .prepare(
      `SELECT w.*,
              COUNT(DISTINCT ib.item_id) AS item_count,
              COALESCE(SUM(ib.closing_qty), 0) AS total_units,
              COALESCE(SUM(ib.stock_value_npr), 0) AS total_value_npr
       FROM warehouses w
       LEFT JOIN inventory_balances ib ON ib.warehouse_id = w.id
       GROUP BY w.id
       ORDER BY w.code ASC`
    )
    .all();
}

export function createWarehouse(
  payload: { id?: string; code: string; name: string; location: string; managerName?: string },
  user: AuthUser
) {
  return withTransaction((db) => {
    if (payload.id) {
      db.prepare(
        `UPDATE warehouses SET code = ?, name = ?, location = ?, manager_name = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(payload.code, payload.name, payload.location, payload.managerName || null, payload.id);
      logAudit(db, user.id, user.username, 'UPDATE_WAREHOUSE', 'MASTER', payload.id, `Updated warehouse ${payload.name}`);
      return { id: payload.id };
    }
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO warehouses (id, code, name, location, manager_name) VALUES (?, ?, ?, ?, ?)').run(
      id,
      payload.code,
      payload.name,
      payload.location,
      payload.managerName || null
    );
    logAudit(db, user.id, user.username, 'CREATE_WAREHOUSE', 'MASTER', id, `Created warehouse ${payload.name}`);
    return { id };
  });
}

export function createCustomer(
  payload: { code: string; name: string; panVatNumber?: string; contactPerson: string; phone: string; email?: string; address: string },
  user: AuthUser
) {
  return withTransaction((db) => {
    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO customers (id, code, name, pan_vat_number, contact_person, phone, email, address) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      payload.code,
      payload.name,
      payload.panVatNumber || null,
      payload.contactPerson,
      payload.phone,
      payload.email || null,
      payload.address
    );
    logAudit(db, user.id, user.username, 'CREATE_CUSTOMER', 'MASTER', id, `Created customer ${payload.name}`);
    return { id };
  });
}

// ======================== USERS, ROLES, SETTINGS & AUDIT ========================

export function listUsersAndRoles() {
  const db = getDb();
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.email, u.full_name, u.phone, u.is_active, u.last_login_at,
              d.name AS department_name, u.department_id,
              GROUP_CONCAT(r.name, ', ') AS roles,
              GROUP_CONCAT(r.id, ',') AS role_ids
       FROM users u
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
       GROUP BY u.id
       ORDER BY u.created_at ASC`
    )
    .all();

  const roles = db.prepare('SELECT * FROM roles ORDER BY name').all() as Array<Record<string, unknown>>;
  const perms = db.prepare('SELECT * FROM permissions ORDER BY module, code').all();
  const rolePermStmt = db.prepare('SELECT permission_id FROM role_permissions WHERE role_id = ?');

  return {
    users,
    roles: roles.map((r) => ({
      ...r,
      permissionIds: (rolePermStmt.all(r.id) as Array<{ permission_id: string }>).map((p) => p.permission_id),
    })),
    permissions: perms,
  };
}

export function createUser(
  payload: {
    username: string;
    email: string;
    fullName: string;
    password: string;
    departmentId?: string;
    phone?: string;
    roleId: string;
  },
  actor: AuthUser
) {
  return withTransaction((db) => {
    const exists = db.prepare('SELECT id FROM users WHERE username = ? OR email = ?').get(payload.username, payload.email);
    if (exists) throw new ConflictError('Username or email already exists');

    const id = crypto.randomUUID();
    const hash = bcrypt.hashSync(payload.password, 10);
    db.prepare(
      'INSERT INTO users (id, username, email, full_name, password_hash, department_id, phone) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, payload.username, payload.email, payload.fullName, hash, payload.departmentId || null, payload.phone || null);

    db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(id, payload.roleId);
    logAudit(db, actor.id, actor.username, 'CREATE_USER', 'SECURITY', id, `Created user ${payload.username}`);
    return { id };
  });
}

export function toggleUserActive(userId: string, isActive: boolean, actor: AuthUser) {
  return withTransaction((db) => {
    if (userId === actor.id) {
      throw new ConflictError('You cannot deactivate your own active session account');
    }
    db.prepare('UPDATE users SET is_active = ?, updated_at = datetime(\'now\') WHERE id = ?').run(isActive ? 1 : 0, userId);
    logAudit(db, actor.id, actor.username, 'TOGGLE_USER_STATUS', 'SECURITY', userId, `Set user active=${isActive}`);
    return { id: userId, isActive };
  });
}

export function updateExchangeRate(currencyCode: string, rateToNpr: number, actor: AuthUser) {
  return withTransaction((db) => {
    db.prepare(
      `UPDATE exchange_rates SET rate_to_npr = ?, effective_date = ?, updated_by = ?, updated_at = datetime('now') WHERE currency_code = ?`
    ).run(rateToNpr, new Date().toISOString().slice(0, 10), actor.id, currencyCode);
    logAudit(db, actor.id, actor.username, 'UPDATE_FX_RATE', 'SETTINGS', currencyCode, `Set ${currencyCode} -> NPR = ${rateToNpr}`);
    return { currencyCode, rateToNpr };
  });
}

export function listAuditLogs() {
  const db = getDb();
  return db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all();
}
