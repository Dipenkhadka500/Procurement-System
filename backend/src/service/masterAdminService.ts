import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { getDb, withTransaction } from '../../../database/db.ts';
import { ConflictError, NotFoundError } from '../exception/AppError.ts';
import { logAudit, nextMasterCode } from '../util/sequence.ts';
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
      const info = db.prepare(
        `UPDATE suppliers SET
          supplier_code = ?, name = ?, pan_number = ?, gst_number = ?, contact_person = ?,
          phone = ?, email = ?, country = ?, address = ?, payment_terms = ?, currency = ?,
          lead_time_days = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        payload.supplierCode.trim(),
        payload.name.trim(),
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
      if (info.changes === 0) {
        throw new NotFoundError('Supplier not found. Refresh the page and try again.');
      }
      logAudit(db, user.id, user.username, 'UPDATE_SUPPLIER', 'MASTER', payload.id, `Updated supplier ${payload.name}`);
      return { id: payload.id };
    }

    const id = crypto.randomUUID();
    const supplierCode = payload.supplierCode?.trim() || nextMasterCode(db, 'suppliers', 'supplier_code', 'SUP', 4);
    db.prepare(
      `INSERT INTO suppliers
       (id, supplier_code, name, pan_number, gst_number, contact_person, phone, email, country, address, payment_terms, currency, lead_time_days, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      supplierCode,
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
    logAudit(db, user.id, user.username, 'CREATE_SUPPLIER', 'MASTER', id, `Created supplier ${supplierCode}: ${payload.name}`);
    return { id, supplierCode };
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
      const info = db.prepare(
        `UPDATE freight_forwarders SET code = ?, name = ?, address = ?, contact_person = ?, phone = ?, email = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(payload.code.trim(), payload.name.trim(), payload.address, payload.contactPerson, payload.phone, payload.email, payload.id);
      if (info.changes === 0) {
        throw new NotFoundError('Freight forwarder not found. Refresh the page and try again.');
      }
      logAudit(db, user.id, user.username, 'UPDATE_FORWARDER', 'MASTER', payload.id, `Updated forwarder ${payload.name}`);
      return { id: payload.id };
    }

    const id = crypto.randomUUID();
    const ffCode = payload.code?.trim() || nextMasterCode(db, 'freight_forwarders', 'code', 'FF', 4);
    db.prepare(
      `INSERT INTO freight_forwarders (id, code, name, address, contact_person, phone, email, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, ffCode, payload.name, payload.address, payload.contactPerson, payload.phone, payload.email, user.id);
    logAudit(db, user.id, user.username, 'CREATE_FORWARDER', 'MASTER', id, `Created forwarder ${ffCode}: ${payload.name}`);
    return { id, code: ffCode };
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

function resolveCategoryId(
  db: ReturnType<typeof getDb>,
  categoryId: string,
  fallbacks?: { categoryCode?: string; categoryType?: string; categoryName?: string }
): string | null {
  const byId = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId) as { id: string } | undefined;
  if (byId) return byId.id;
  const candidates = [fallbacks?.categoryCode, fallbacks?.categoryType, fallbacks?.categoryName]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));
  for (const val of candidates) {
    const match = db
      .prepare(
        'SELECT id FROM categories WHERE lower(code) = lower(?) OR lower(category_type) = lower(?) OR lower(name) = lower(?) LIMIT 1'
      )
      .get(val, val, val) as { id: string } | undefined;
    if (match) return match.id;
  }
  return null;
}

function resolveUnit(
  db: ReturnType<typeof getDb>,
  unitId: string,
  fallbackSymbol?: string
): { id: string; symbol: string } | null {
  const byId = db.prepare('SELECT id, symbol FROM units WHERE id = ?').get(unitId) as
    | { id: string; symbol: string }
    | undefined;
  if (byId) return byId;
  const sym = fallbackSymbol?.trim();
  if (sym) {
    const match = db
      .prepare(
        'SELECT id, symbol FROM units WHERE lower(symbol) = lower(?) OR lower(code) = lower(?) OR lower(name) = lower(?) LIMIT 1'
      )
      .get(sym, sym, sym) as { id: string; symbol: string } | undefined;
    if (match) return match;
  }
  return null;
}

export function upsertItem(
  payload: {
    id?: string;
    itemCode: string;
    itemName: string;
    categoryId: string;
    categoryCode?: string;
    categoryType?: string;
    categoryName?: string;
    unitId: string;
    unitSymbol?: string;
    hsnCode?: string;
    reorderLevel: number;
    standardRate: number;
    description?: string;
    conversion?: {
      fromUnitId: string;
      fromUnitSymbol?: string;
      toUnitId: string;
      toUnitSymbol?: string;
      factor: number;
      description?: string;
    } | null;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const cleanName = payload.itemName.trim();
    const resolvedCategoryId = resolveCategoryId(db, payload.categoryId, {
      categoryCode: payload.categoryCode,
      categoryType: payload.categoryType,
      categoryName: payload.categoryName,
    });
    if (!resolvedCategoryId) {
      throw new ConflictError('Selected category does not exist. Refresh master data and try again.');
    }
    const unitExists = resolveUnit(db, payload.unitId, payload.unitSymbol);
    if (!unitExists) {
      throw new ConflictError('Selected base unit does not exist. Refresh master data and try again.');
    }

    let itemId = payload.id?.trim() || undefined;
    let resolvedItemCode = payload.itemCode?.trim() || '';
    if (itemId) {
      const existing = db.prepare('SELECT id, item_code FROM items WHERE id = ?').get(itemId) as
        | { id: string; item_code: string }
        | undefined;
      if (!existing) {
        throw new NotFoundError('Item not found. Refresh the item list and try again.');
      }
      if (!resolvedItemCode) {
        resolvedItemCode = existing.item_code;
      }
      const dup = db
        .prepare('SELECT id FROM items WHERE item_code = ? AND id != ?')
        .get(resolvedItemCode, itemId) as { id: string } | undefined;
      if (dup) {
        throw new ConflictError(`Item code "${resolvedItemCode}" is already used by another item.`);
      }

      db.prepare(
        `UPDATE items SET item_code = ?, item_name = ?, category_id = ?, unit_id = ?, hsn_code = ?, reorder_level = ?, standard_rate = ?, description = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(
        resolvedItemCode,
        cleanName,
        resolvedCategoryId,
        unitExists.id,
        payload.hsnCode?.trim() || null,
        Number.isFinite(payload.reorderLevel) ? Math.max(0, payload.reorderLevel) : 0,
        Number.isFinite(payload.standardRate) ? Math.max(0, payload.standardRate) : 0,
        payload.description?.trim() || null,
        user.id,
        itemId
      );
      logAudit(db, user.id, user.username, 'UPDATE_ITEM', 'MASTER', itemId, `Updated item ${resolvedItemCode}`);
    } else {
      itemId = crypto.randomUUID();
      resolvedItemCode = resolvedItemCode || nextMasterCode(db, 'items', 'item_code', 'ITM', 4);
      const dup = db
        .prepare('SELECT id FROM items WHERE item_code = ?')
        .get(resolvedItemCode) as { id: string } | undefined;
      if (dup) {
        throw new ConflictError(`Item code "${resolvedItemCode}" already exists. Choose a unique code or leave it blank to auto-generate.`);
      }
      db.prepare(
        `INSERT INTO items (id, item_code, item_name, category_id, unit_id, hsn_code, reorder_level, standard_rate, description, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        itemId,
        resolvedItemCode,
        cleanName,
        resolvedCategoryId,
        unitExists.id,
        payload.hsnCode?.trim() || null,
        Number.isFinite(payload.reorderLevel) ? Math.max(0, payload.reorderLevel) : 0,
        Number.isFinite(payload.standardRate) ? Math.max(0, payload.standardRate) : 0,
        payload.description?.trim() || null,
        user.id,
        user.id
      );
      logAudit(db, user.id, user.username, 'CREATE_ITEM', 'MASTER', itemId, `Created item ${resolvedItemCode}`);
    }

    if (payload.conversion === null) {
      db.prepare('DELETE FROM uom_conversions WHERE item_id = ?').run(itemId);
    } else if (payload.conversion && payload.conversion.factor > 0) {
      const fromUnit = resolveUnit(db, payload.conversion.fromUnitId, payload.conversion.fromUnitSymbol);
      const toUnit = resolveUnit(db, payload.conversion.toUnitId, payload.conversion.toUnitSymbol);
      if (!fromUnit || !toUnit) {
        throw new ConflictError('Selected conversion unit does not exist. Refresh master data and try again.');
      }
      if (fromUnit.id === toUnit.id) {
        throw new ConflictError('Conversion "From" unit and "To" unit must be different.');
      }
      db.prepare(
        `INSERT OR REPLACE INTO uom_conversions (id, item_id, from_unit_id, to_unit_id, conversion_factor, description)
         VALUES (COALESCE((SELECT id FROM uom_conversions WHERE item_id = ? AND from_unit_id = ? AND to_unit_id = ?), ?), ?, ?, ?, ?, ?)`
      ).run(
        itemId,
        fromUnit.id,
        toUnit.id,
        crypto.randomUUID(),
        itemId,
        fromUnit.id,
        toUnit.id,
        payload.conversion.factor,
        payload.conversion.description?.trim() || `1 ${fromUnit.symbol} = ${payload.conversion.factor} ${toUnit.symbol}`
      );
    }

    return { id: itemId, itemCode: resolvedItemCode };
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
      const info = db.prepare(
        `UPDATE warehouses SET code = ?, name = ?, location = ?, manager_name = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(payload.code.trim(), payload.name.trim(), payload.location.trim(), payload.managerName?.trim() || null, payload.id);
      if (info.changes === 0) {
        throw new NotFoundError('Warehouse not found. Refresh the warehouse list and try again.');
      }
      logAudit(db, user.id, user.username, 'UPDATE_WAREHOUSE', 'MASTER', payload.id, `Updated warehouse ${payload.name}`);
      return { id: payload.id };
    }
    const id = crypto.randomUUID();
    const whCode = payload.code?.trim() || nextMasterCode(db, 'warehouses', 'code', 'WH', 4);
    db.prepare('INSERT INTO warehouses (id, code, name, location, manager_name) VALUES (?, ?, ?, ?, ?)').run(
      id,
      whCode,
      payload.name,
      payload.location,
      payload.managerName || null
    );
    logAudit(db, user.id, user.username, 'CREATE_WAREHOUSE', 'MASTER', id, `Created warehouse ${whCode}: ${payload.name}`);
    return { id, code: whCode };
  });
}

export function createCustomer(
  payload: { code: string; name: string; panVatNumber?: string; contactPerson: string; phone: string; email?: string; address: string },
  user: AuthUser
) {
  return withTransaction((db) => {
    const id = crypto.randomUUID();
    const custCode = payload.code?.trim() || nextMasterCode(db, 'customers', 'code', 'CUS', 4);
    db.prepare(
      'INSERT INTO customers (id, code, name, pan_vat_number, contact_person, phone, email, address) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      custCode,
      payload.name,
      payload.panVatNumber || null,
      payload.contactPerson,
      payload.phone,
      payload.email || null,
      payload.address
    );
    logAudit(db, user.id, user.username, 'CREATE_CUSTOMER', 'MASTER', id, `Created customer ${custCode}: ${payload.name}`);
    return { id, code: custCode };
  });
}

// ======================== USERS, ROLES, SETTINGS & AUDIT ========================

export function listUsersAndRoles() {
  const db = getDb();
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.email, u.full_name, u.phone, u.is_active, u.last_login_at,
              COALESCE(u.totp_enabled, 0) AS totp_enabled,
              COALESCE(u.totp_period, 30) AS totp_period,
              u.totp_verified_at,
              (SELECT COUNT(*) FROM user_backup_codes bc WHERE bc.user_id = u.id AND bc.used_at IS NULL) AS backup_codes_remaining,
              d.name AS department_name, u.department_id,
              GROUP_CONCAT(r.name, ', ') AS roles,
              GROUP_CONCAT(r.id, ',') AS role_ids,
              GROUP_CONCAT(r.code, ',') AS role_codes
       FROM users u
       LEFT JOIN departments d ON d.id = u.department_id
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
       GROUP BY u.id
       ORDER BY u.created_at ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const roles = db
    .prepare(
      `SELECT r.*,
              (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id = r.id) AS user_count
       FROM roles r
       ORDER BY CASE WHEN r.code = 'SUPER_ADMIN' THEN 0 ELSE 1 END, r.name ASC`
    )
    .all() as Array<Record<string, unknown>>;
  const perms = db.prepare('SELECT * FROM permissions ORDER BY module, code').all();
  const rolePermStmt = db.prepare('SELECT permission_id FROM role_permissions WHERE role_id = ?');

  return {
    users: users.map((u) => ({
      ...u,
      roleIds: u.role_ids ? String(u.role_ids).split(',').filter(Boolean) : [],
      roleCodes: u.role_codes ? String(u.role_codes).split(',').filter(Boolean) : [],
    })),
    roles: roles.map((r) => ({
      ...r,
      permissionIds: (rolePermStmt.all(r.id) as Array<{ permission_id: string }>).map((p) => p.permission_id),
    })),
    permissions: perms,
  };
}

function normalizeRoleCode(name: string, explicitCode?: string): string {
  const source = explicitCode?.trim() || name.trim();
  const cleaned = source
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || `ROLE_${Date.now()}`;
}

export function createRole(
  payload: {
    name: string;
    code?: string;
    description?: string;
    permissionIds: string[];
  },
  actor: AuthUser
) {
  return withTransaction((db) => {
    const code = normalizeRoleCode(payload.name, payload.code);
    const exists = db.prepare('SELECT id FROM roles WHERE UPPER(code) = UPPER(?) OR LOWER(name) = LOWER(?)').get(code, payload.name.trim());
    if (exists) {
      throw new ConflictError(`A role with name "${payload.name}" or code "${code}" already exists`);
    }

    const id = crypto.randomUUID();
    db.prepare('INSERT INTO roles (id, code, name, description) VALUES (?, ?, ?, ?)').run(
      id,
      code,
      payload.name.trim(),
      payload.description?.trim() || null
    );

    const uniquePermIds = Array.from(new Set(payload.permissionIds));
    const insertRp = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
    for (const permId of uniquePermIds) {
      const valid = db.prepare('SELECT id FROM permissions WHERE id = ?').get(permId);
      if (valid) insertRp.run(id, permId);
    }

    logAudit(
      db,
      actor.id,
      actor.username,
      'CREATE_ROLE',
      'SECURITY',
      id,
      `Created role ${code} (${payload.name.trim()}) with ${uniquePermIds.length} permissions`
    );
    return { id, code, name: payload.name.trim(), permissionCount: uniquePermIds.length };
  });
}

export function updateRole(
  roleId: string,
  payload: {
    name: string;
    description?: string;
    permissionIds: string[];
  },
  actor: AuthUser
) {
  return withTransaction((db) => {
    const role = db.prepare('SELECT id, code, name FROM roles WHERE id = ?').get(roleId) as
      | { id: string; code: string; name: string }
      | undefined;
    if (!role) throw new NotFoundError('Role not found');

    const dup = db
      .prepare('SELECT id FROM roles WHERE LOWER(name) = LOWER(?) AND id != ?')
      .get(payload.name.trim(), roleId);
    if (dup) {
      throw new ConflictError(`Another role named "${payload.name}" already exists`);
    }

    const uniquePermIds = Array.from(new Set(payload.permissionIds));
    if (role.code === 'SUPER_ADMIN') {
      const userAdminPerm = db.prepare("SELECT id FROM permissions WHERE code = 'USER_ADMIN'").get() as
        | { id: string }
        | undefined;
      if (userAdminPerm && !uniquePermIds.includes(userAdminPerm.id)) {
        uniquePermIds.push(userAdminPerm.id);
      }
    }

    db.prepare('UPDATE roles SET name = ?, description = ? WHERE id = ?').run(
      payload.name.trim(),
      payload.description?.trim() || null,
      roleId
    );

    db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
    const insertRp = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
    for (const permId of uniquePermIds) {
      const valid = db.prepare('SELECT id FROM permissions WHERE id = ?').get(permId);
      if (valid) insertRp.run(roleId, permId);
    }

    logAudit(
      db,
      actor.id,
      actor.username,
      'UPDATE_ROLE',
      'SECURITY',
      roleId,
      `Updated role ${role.code} (${payload.name.trim()}) with ${uniquePermIds.length} permissions`
    );
    return { id: roleId, code: role.code, permissionCount: uniquePermIds.length };
  });
}

export function deleteRole(roleId: string, actor: AuthUser) {
  return withTransaction((db) => {
    const role = db.prepare('SELECT id, code, name FROM roles WHERE id = ?').get(roleId) as
      | { id: string; code: string; name: string }
      | undefined;
    if (!role) throw new NotFoundError('Role not found');
    if (role.code === 'SUPER_ADMIN') {
      throw new ConflictError('The Super Admin system role cannot be deleted');
    }

    const assigned = db.prepare('SELECT COUNT(*) AS cnt FROM user_roles WHERE role_id = ?').get(roleId) as { cnt: number };
    if (assigned.cnt > 0) {
      throw new ConflictError(
        `Cannot delete "${role.name}" because ${assigned.cnt} user(s) are currently assigned to it. Reassign those users first.`
      );
    }

    db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
    db.prepare('DELETE FROM roles WHERE id = ?').run(roleId);
    logAudit(db, actor.id, actor.username, 'DELETE_ROLE', 'SECURITY', roleId, `Deleted role ${role.code} (${role.name})`);
    return { id: roleId, deleted: true };
  });
}

export function createUser(
  payload: {
    username: string;
    email: string;
    fullName: string;
    password: string;
    departmentId?: string;
    phone?: string;
    roleId?: string;
    roleIds?: string[];
  },
  actor: AuthUser
) {
  return withTransaction((db) => {
    const cleanUsername = payload.username.trim();
    const cleanEmail = payload.email.trim().toLowerCase();
    const exists = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)')
      .get(cleanUsername, cleanEmail);
    if (exists) throw new ConflictError('Username or email already exists');

    const resolvedRoleIds = Array.from(
      new Set([...(payload.roleIds || []), ...(payload.roleId ? [payload.roleId] : [])].filter(Boolean))
    );
    if (resolvedRoleIds.length === 0) {
      throw new ConflictError('At least one role must be assigned to the user');
    }

    const id = crypto.randomUUID();
    const hash = bcrypt.hashSync(payload.password, 10);
    db.prepare(
      'INSERT INTO users (id, username, email, full_name, password_hash, department_id, phone) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, cleanUsername, cleanEmail, payload.fullName.trim(), hash, payload.departmentId || null, payload.phone?.trim() || null);

    const insertUr = db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)');
    for (const rid of resolvedRoleIds) {
      const validRole = db.prepare('SELECT id FROM roles WHERE id = ?').get(rid);
      if (!validRole) throw new NotFoundError('Selected role was not found');
      insertUr.run(id, rid);
    }

    logAudit(
      db,
      actor.id,
      actor.username,
      'CREATE_USER',
      'SECURITY',
      id,
      `Created user ${cleanUsername} with ${resolvedRoleIds.length} role(s)`
    );
    return { id, username: cleanUsername };
  });
}

export function updateUser(
  userId: string,
  payload: {
    username: string;
    email: string;
    fullName: string;
    password?: string;
    departmentId?: string;
    phone?: string;
    roleIds: string[];
    isActive?: boolean;
  },
  actor: AuthUser
) {
  return withTransaction((db) => {
    const existing = db.prepare('SELECT id, username, is_active FROM users WHERE id = ?').get(userId) as
      | { id: string; username: string; is_active: number }
      | undefined;
    if (!existing) throw new NotFoundError('User not found');

    const cleanUsername = payload.username.trim();
    const cleanEmail = payload.email.trim().toLowerCase();
    const conflict = db
      .prepare('SELECT id FROM users WHERE (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)) AND id != ?')
      .get(cleanUsername, cleanEmail, userId);
    if (conflict) throw new ConflictError('Another user already uses that username or email');

    const resolvedRoleIds = Array.from(new Set(payload.roleIds.filter(Boolean)));
    if (resolvedRoleIds.length === 0) {
      throw new ConflictError('At least one role must remain assigned to the user');
    }

    if (userId === actor.id && payload.isActive === false) {
      throw new ConflictError('You cannot deactivate your own active session account');
    }

    if (payload.password && payload.password.trim().length > 0) {
      if (payload.password.trim().length < 6) {
        throw new ConflictError('Password must be at least 6 characters long');
      }
      const hash = bcrypt.hashSync(payload.password, 10);
      db.prepare(
        `UPDATE users
         SET username = ?, email = ?, full_name = ?, password_hash = ?, department_id = ?, phone = ?, is_active = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        cleanUsername,
        cleanEmail,
        payload.fullName.trim(),
        hash,
        payload.departmentId || null,
        payload.phone?.trim() || null,
        payload.isActive === undefined ? existing.is_active : payload.isActive ? 1 : 0,
        userId
      );
    } else {
      db.prepare(
        `UPDATE users
         SET username = ?, email = ?, full_name = ?, department_id = ?, phone = ?, is_active = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        cleanUsername,
        cleanEmail,
        payload.fullName.trim(),
        payload.departmentId || null,
        payload.phone?.trim() || null,
        payload.isActive === undefined ? existing.is_active : payload.isActive ? 1 : 0,
        userId
      );
    }

    // Protect current user from losing SUPER_ADMIN / USER_ADMIN access accidentally
    if (userId === actor.id && actor.roles.includes('SUPER_ADMIN')) {
      const superRole = db.prepare("SELECT id FROM roles WHERE code = 'SUPER_ADMIN'").get() as
        | { id: string }
        | undefined;
      if (superRole && !resolvedRoleIds.includes(superRole.id)) {
        resolvedRoleIds.push(superRole.id);
      }
    }

    db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(userId);
    const insertUr = db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)');
    for (const rid of resolvedRoleIds) {
      const validRole = db.prepare('SELECT id FROM roles WHERE id = ?').get(rid);
      if (!validRole) throw new NotFoundError('Selected role was not found');
      insertUr.run(userId, rid);
    }

    const passwordNote = payload.password?.trim() ? ' (password reset)' : '';
    logAudit(
      db,
      actor.id,
      actor.username,
      'UPDATE_USER',
      'SECURITY',
      userId,
      `Updated user ${cleanUsername}${passwordNote}`
    );
    return { id: userId, username: cleanUsername };
  });
}

export function toggleUserActive(userId: string, isActive: boolean, actor: AuthUser) {
  return withTransaction((db) => {
    if (userId === actor.id) {
      throw new ConflictError('You cannot deactivate your own active session account');
    }
    db.prepare("UPDATE users SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(isActive ? 1 : 0, userId);
    logAudit(db, actor.id, actor.username, 'TOGGLE_USER_STATUS', 'SECURITY', userId, `Set user active=${isActive}`);
    return { id: userId, isActive };
  });
}

// ======================== DATE-WISE EXCHANGE RATES ========================

interface ExchangeRateHistoryRow {
  id: string;
  effective_date: string;
  usd_rate: number;
  inr_rate: number;
  eur_rate: number;
  gbp_rate: number;
  cny_rate: number;
  remarks: string | null;
  updated_by: string | null;
  updated_by_name: string | null;
  created_at: string;
  updated_at: string;
}

function syncLatestLegacyExchangeRates(db: ReturnType<typeof getDb>, actorId: string | null): void {
  const latest = db
    .prepare('SELECT * FROM exchange_rate_history ORDER BY effective_date DESC LIMIT 1')
    .get() as ExchangeRateHistoryRow | undefined;
  if (!latest) return;

  const updates: Array<[string, string, number]> = [
    ['USD', 'US Dollar', latest.usd_rate],
    ['INR', 'Indian Rupee', latest.inr_rate],
    ['EUR', 'Euro', latest.eur_rate],
    ['GBP', 'British Pound Sterling', latest.gbp_rate],
    ['CNY', 'Chinese Yuan', latest.cny_rate],
    ['NPR', 'Nepalese Rupee', 1.0],
  ];
  for (const [code, name, rate] of updates) {
    db.prepare(
      `INSERT INTO exchange_rates (id, currency_code, currency_name, rate_to_npr, effective_date, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(currency_code) DO UPDATE SET
         rate_to_npr = excluded.rate_to_npr,
         effective_date = excluded.effective_date,
         updated_by = excluded.updated_by,
         updated_at = datetime('now')`
    ).run(crypto.randomUUID(), code, name, rate, latest.effective_date, actorId);
  }
}

export function listExchangeRateHistory(): ExchangeRateHistoryRow[] {
  const db = getDb();
  return db
    .prepare('SELECT * FROM exchange_rate_history ORDER BY effective_date DESC, updated_at DESC')
    .all() as ExchangeRateHistoryRow[];
}

export function getExchangeRateForDate(dateStr: string) {
  const db = getDb();
  const cleanDate = dateStr.slice(0, 10);
  const exact = db
    .prepare('SELECT * FROM exchange_rate_history WHERE effective_date = ?')
    .get(cleanDate) as ExchangeRateHistoryRow | undefined;
  if (exact) {
    return { effectiveDate: cleanDate, isExact: true, sourceDate: exact.effective_date, record: exact };
  }
  const prior = db
    .prepare('SELECT * FROM exchange_rate_history WHERE effective_date < ? ORDER BY effective_date DESC LIMIT 1')
    .get(cleanDate) as ExchangeRateHistoryRow | undefined;
  if (prior) {
    return { effectiveDate: cleanDate, isExact: false, sourceDate: prior.effective_date, record: prior };
  }
  const earliest = db
    .prepare('SELECT * FROM exchange_rate_history ORDER BY effective_date ASC LIMIT 1')
    .get() as ExchangeRateHistoryRow | undefined;
  return {
    effectiveDate: cleanDate,
    isExact: false,
    sourceDate: earliest?.effective_date || null,
    record: earliest || null,
  };
}

export function upsertExchangeRateHistory(
  payload: {
    effectiveDate: string;
    usdRate: number;
    inrRate: number;
    eurRate: number;
    gbpRate: number;
    cnyRate: number;
    remarks?: string;
    recalculateExisting?: boolean;
  },
  actor: AuthUser
) {
  return withTransaction((db) => {
    const cleanDate = payload.effectiveDate.slice(0, 10);
    const existing = db
      .prepare('SELECT id FROM exchange_rate_history WHERE effective_date = ?')
      .get(cleanDate) as { id: string } | undefined;

    const id = existing?.id || crypto.randomUUID();
    if (existing) {
      db.prepare(
        `UPDATE exchange_rate_history
         SET usd_rate = ?, inr_rate = ?, eur_rate = ?, gbp_rate = ?, cny_rate = ?,
             remarks = ?, updated_by = ?, updated_by_name = ?, updated_at = datetime('now')
         WHERE effective_date = ?`
      ).run(
        payload.usdRate,
        payload.inrRate,
        payload.eurRate,
        payload.gbpRate,
        payload.cnyRate,
        payload.remarks?.trim() || null,
        actor.id,
        actor.username,
        cleanDate
      );
    } else {
      db.prepare(
        `INSERT INTO exchange_rate_history
         (id, effective_date, usd_rate, inr_rate, eur_rate, gbp_rate, cny_rate, remarks, updated_by, updated_by_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        cleanDate,
        payload.usdRate,
        payload.inrRate,
        payload.eurRate,
        payload.gbpRate,
        payload.cnyRate,
        payload.remarks?.trim() || null,
        actor.id,
        actor.username
      );
    }

    // Keep legacy exchange_rates table synced to the latest effective date
    syncLatestLegacyExchangeRates(db, actor.id);

    const recalculated = { posUpdated: 0, paymentsUpdated: 0, freightQuotesUpdated: 0, grnsUpdated: 0 };
    if (payload.recalculateExisting) {
      const rateLookup: Record<string, number> = {
        NPR: 1,
        USD: payload.usdRate,
        INR: payload.inrRate,
        EUR: payload.eurRate,
        GBP: payload.gbpRate,
        CNY: payload.cnyRate,
      };

      const pos = db
        .prepare('SELECT id, currency, total_amount FROM purchase_orders WHERE po_date = ?')
        .all(cleanDate) as Array<{ id: string; currency: string; total_amount: number }>;
      for (const po of pos) {
        const r = rateLookup[String(po.currency || 'NPR').toUpperCase()];
        if (!r) continue;
        const newTotalNpr = Number((Number(po.total_amount || 0) * r).toFixed(4));
        db.prepare(
          "UPDATE purchase_orders SET exchange_rate_npr = ?, total_amount_npr = ?, updated_at = datetime('now') WHERE id = ?"
        ).run(r, newTotalNpr, po.id);
        recalculated.posUpdated += 1;
      }

      const payments = db
        .prepare('SELECT id, currency, amount FROM payments WHERE payment_date = ?')
        .all(cleanDate) as Array<{ id: string; currency: string; amount: number }>;
      for (const p of payments) {
        const r = rateLookup[String(p.currency || 'NPR').toUpperCase()];
        if (!r) continue;
        const newAmountNpr = Number((Number(p.amount || 0) * r).toFixed(4));
        db.prepare(
          "UPDATE payments SET exchange_rate_npr = ?, amount_npr = ?, updated_at = datetime('now') WHERE id = ?"
        ).run(r, newAmountNpr, p.id);
        recalculated.paymentsUpdated += 1;
      }

      const fqs = db
        .prepare('SELECT id, sea_freight_usd, lorry_freight_inr FROM freight_quotations WHERE quotation_date = ?')
        .all(cleanDate) as Array<{ id: string; sea_freight_usd: number; lorry_freight_inr: number }>;
      for (const fq of fqs) {
        const seaNpr = Number((Number(fq.sea_freight_usd || 0) * payload.usdRate).toFixed(2));
        const lorryNpr = Number((Number(fq.lorry_freight_inr || 0) * payload.inrRate).toFixed(2));
        const totalNpr = Number((seaNpr + lorryNpr).toFixed(2));
        db.prepare(
          `UPDATE freight_quotations
           SET usd_rate_npr = ?, inr_rate_npr = ?, sea_freight_npr = ?, lorry_freight_npr = ?, total_cost_npr = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(payload.usdRate, payload.inrRate, seaNpr, lorryNpr, totalNpr, fq.id);
        recalculated.freightQuotesUpdated += 1;
      }

      const grns = db
        .prepare('SELECT id, currency, exchange_rate_npr, total_value_npr FROM grn WHERE grn_date = ?')
        .all(cleanDate) as Array<{ id: string; currency: string; exchange_rate_npr: number; total_value_npr: number }>;
      for (const g of grns) {
        const newRate = rateLookup[String(g.currency || 'NPR').toUpperCase()];
        if (!newRate || !g.exchange_rate_npr || g.exchange_rate_npr <= 0) continue;
        const factor = newRate / g.exchange_rate_npr;
        const newVal = Number((Number(g.total_value_npr || 0) * factor).toFixed(4));
        db.prepare('UPDATE grn SET exchange_rate_npr = ?, total_value_npr = ? WHERE id = ?').run(newRate, newVal, g.id);
        recalculated.grnsUpdated += 1;
      }
    }

    logAudit(
      db,
      actor.id,
      actor.username,
      existing ? 'UPDATE_DATE_FX_RATE' : 'CREATE_DATE_FX_RATE',
      'SETTINGS',
      id,
      `Set FX rates for ${cleanDate}: USD=${payload.usdRate}, INR=${payload.inrRate}, EUR=${payload.eurRate}, GBP=${payload.gbpRate}, CNY=${payload.cnyRate}`
    );

    const saved = db.prepare('SELECT * FROM exchange_rate_history WHERE effective_date = ?').get(cleanDate);
    return { record: saved, recalculated };
  });
}

export function deleteExchangeRateHistory(effectiveDate: string, actor: AuthUser) {
  return withTransaction((db) => {
    const cleanDate = effectiveDate.slice(0, 10);
    const total = db.prepare('SELECT COUNT(*) AS cnt FROM exchange_rate_history').get() as { cnt: number };
    if (total.cnt <= 1) {
      throw new ConflictError('Cannot delete the only remaining baseline exchange rate entry.');
    }

    const res = db.prepare('DELETE FROM exchange_rate_history WHERE effective_date = ?').run(cleanDate);
    if (res.changes === 0) {
      throw new NotFoundError(`No exchange rate entry found for ${cleanDate}`);
    }

    syncLatestLegacyExchangeRates(db, actor.id);
    logAudit(db, actor.id, actor.username, 'DELETE_DATE_FX_RATE', 'SETTINGS', cleanDate, `Deleted FX rate entry for ${cleanDate}`);
    return { effectiveDate: cleanDate, deleted: true };
  });
}

export function updateExchangeRate(currencyCode: string, rateToNpr: number, actor: AuthUser) {
  return withTransaction((db) => {
    const today = new Date().toISOString().slice(0, 10);
    db.prepare(
      `UPDATE exchange_rates SET rate_to_npr = ?, effective_date = ?, updated_by = ?, updated_at = datetime('now') WHERE currency_code = ?`
    ).run(rateToNpr, today, actor.id, currencyCode);

    // Mirror into date-wise history for today if currency belongs to tracked set
    const colMap: Record<string, string> = {
      USD: 'usd_rate',
      INR: 'inr_rate',
      EUR: 'eur_rate',
      GBP: 'gbp_rate',
      CNY: 'cny_rate',
    };
    const col = colMap[currencyCode.toUpperCase()];
    if (col) {
      const existingToday = db
        .prepare('SELECT * FROM exchange_rate_history WHERE effective_date = ?')
        .get(today) as ExchangeRateHistoryRow | undefined;
      if (existingToday) {
        db.prepare(
          `UPDATE exchange_rate_history SET ${col} = ?, updated_by = ?, updated_by_name = ?, updated_at = datetime('now') WHERE effective_date = ?`
        ).run(rateToNpr, actor.id, actor.username, today);
      } else {
        const latest = db
          .prepare('SELECT * FROM exchange_rate_history ORDER BY effective_date DESC LIMIT 1')
          .get() as ExchangeRateHistoryRow | undefined;
        const vals = {
          usd_rate: latest?.usd_rate ?? 135.5,
          inr_rate: latest?.inr_rate ?? 1.6015,
          eur_rate: latest?.eur_rate ?? 146.2,
          gbp_rate: latest?.gbp_rate ?? 172.8,
          cny_rate: latest?.cny_rate ?? 18.6,
        };
        (vals as Record<string, number>)[col] = rateToNpr;
        db.prepare(
          `INSERT INTO exchange_rate_history
           (id, effective_date, usd_rate, inr_rate, eur_rate, gbp_rate, cny_rate, remarks, updated_by, updated_by_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          today,
          vals.usd_rate,
          vals.inr_rate,
          vals.eur_rate,
          vals.gbp_rate,
          vals.cny_rate,
          `Updated ${currencyCode.toUpperCase()} rate`,
          actor.id,
          actor.username
        );
      }
    }

    logAudit(db, actor.id, actor.username, 'UPDATE_FX_RATE', 'SETTINGS', currencyCode, `Set ${currencyCode} -> NPR = ${rateToNpr}`);
    return { currencyCode, rateToNpr };
  });
}

export function resetUserTwoFactor(userId: string, actor: AuthUser) {
  return withTransaction((db) => {
    const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(userId) as
      | { id: string; username: string }
      | undefined;
    if (!target) {
      throw new NotFoundError('User account not found');
    }
    db.prepare(
      `UPDATE users SET
        totp_enabled = 0,
        totp_secret_enc = NULL,
        totp_pending_secret_enc = NULL,
        totp_last_used_step = 0,
        totp_failed_attempts = 0,
        totp_locked_until = NULL,
        totp_verified_at = NULL,
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(userId);
    db.prepare('DELETE FROM user_backup_codes WHERE user_id = ?').run(userId);
    logAudit(
      db,
      actor.id,
      actor.username,
      'RESET_2FA',
      'AUTH',
      userId,
      `Reset authenticator app 2FA for user ${target.username}`
    );
    return { id: userId, username: target.username, totpEnabled: false };
  });
}

export function listAuditLogs() {
  const db = getDb();
  return db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all();
}

