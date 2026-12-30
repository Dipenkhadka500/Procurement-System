import type Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

function uid(): string {
  return crypto.randomUUID();
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function daysAhead(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

export function seedInitialData(db: Database.Database): void {
  const existingRoles = db.prepare('SELECT COUNT(*) AS cnt FROM roles').get() as { cnt: number };
  if (existingRoles.cnt > 0) {
    // Never overwrite existing business records during startup
    return;
  }

  const seedTx = db.transaction(() => {
    const defaultPasswordHash = bcrypt.hashSync('Dipen@2026', 10);

    // 1. Departments (deterministic IDs keep references identical across computers/instances)
    const deptIds = {
      proc: 'dept-seed-proc',
      store: 'dept-seed-store',
      prod: 'dept-seed-prod',
      disp: 'dept-seed-disp',
      exec: 'dept-seed-exec',
    };
    const insertDept = db.prepare(
      'INSERT INTO departments (id, code, name, head_name) VALUES (?, ?, ?, ?)'
    );
    insertDept.run(deptIds.exec, 'DEPT-EXEC', 'Executive & Management', 'Dipen Khadka');
    insertDept.run(deptIds.proc, 'DEPT-PROC', 'Procurement & Imports', 'Suman Adhikari');
    insertDept.run(deptIds.store, 'DEPT-STORE', 'Central Stores & Inventory', 'Ramesh Shrestha');
    insertDept.run(deptIds.prod, 'DEPT-PROD', 'Manufacturing & Production', 'Prakash Thapa');
    insertDept.run(deptIds.disp, 'DEPT-DISP', 'Logistics & Dispatch', 'Anil Gurung');

    // 2. Roles (5 required ERP roles with deterministic IDs)
    const roleIds = {
      superAdmin: 'role-seed-superadmin',
      procurement: 'role-seed-procurement',
      store: 'role-seed-store',
      production: 'role-seed-production',
      dispatch: 'role-seed-dispatch',
    };
    const insertRole = db.prepare(
      'INSERT INTO roles (id, code, name, description) VALUES (?, ?, ?, ?)'
    );
    insertRole.run(roleIds.superAdmin, 'SUPER_ADMIN', 'Super Admin', 'Full access to all ERP modules, MD approvals, security, and settings');
    insertRole.run(roleIds.procurement, 'PROCUREMENT_OFFICER', 'Procurement Officer', 'Manage indents, suppliers, freight forwarders, quotations, POs, LC/TT, shipments, and tenders');
    insertRole.run(roleIds.store, 'STORE_OFFICER', 'Store Officer', 'Manage item master, warehouses, GRN posting, and inventory ledger');
    insertRole.run(roleIds.production, 'PRODUCTION_OFFICER', 'Production Officer', 'Manage BOM, production orders, material issues, and finished goods receipts');
    insertRole.run(roleIds.dispatch, 'DISPATCH_OFFICER', 'Dispatch Officer', 'Manage customers, delivery challans, and finished goods dispatch');

    // 3. Permissions
    const permCodes = [
      ['DASHBOARD_VIEW', 'dashboard', 'view', 'View dashboard KPIs and analytics'],
      ['INDENT_MANAGE', 'procurement', 'indent', 'Create and manage purchase indents'],
      ['INDENT_APPROVE', 'procurement', 'indent_approve', 'Approve or reject purchase indents'],
      ['SUPPLIER_MANAGE', 'suppliers', 'manage', 'Create and update suppliers and forwarders'],
      ['QUOTATION_MANAGE', 'quotations', 'manage', 'Create quotations and upload attachments'],
      ['QUOTATION_MD_APPROVE', 'quotations', 'approve', 'MD approval/rejection for quotations'],
      ['PO_MANAGE', 'purchase-orders', 'manage', 'Create and manage purchase orders'],
      ['PO_APPROVE', 'purchase-orders', 'approve', 'Approve purchase orders'],
      ['PAYMENT_MANAGE', 'payments', 'manage', 'Manage LC/TT and customer payments'],
      ['SHIPMENT_MANAGE', 'shipments', 'manage', 'Track import shipments and customs clearance'],
      ['TENDER_MANAGE', 'tenders', 'manage', 'Manage tenders and tender tracking'],
      ['ITEM_MANAGE', 'items', 'manage', 'Manage item master, categories, UOM, warehouses'],
      ['INVENTORY_VIEW', 'inventory', 'view', 'View stock balances and inventory ledger'],
      ['GRN_POST', 'grn', 'post', 'Post GRN against approved purchase orders'],
      ['BOM_MANAGE', 'bom', 'manage', 'Create and edit Bill of Materials'],
      ['PRODUCTION_MANAGE', 'production', 'manage', 'Plan and execute production orders, issue & receipt'],
      ['DISPATCH_MANAGE', 'dispatch', 'manage', 'Create and confirm customer dispatches'],
      ['REPORT_VIEW', 'reports', 'view', 'View and export ERP reports'],
      ['USER_ADMIN', 'users', 'admin', 'Manage users, roles, permissions, settings, audit logs'],
    ] as const;

    const permMap: Record<string, string> = {};
    const insertPerm = db.prepare(
      'INSERT INTO permissions (id, code, module, action, description) VALUES (?, ?, ?, ?, ?)'
    );
    for (const [code, module, action, desc] of permCodes) {
      const id = `perm-seed-${code.toLowerCase()}`;
      permMap[code] = id;
      insertPerm.run(id, code, module, action, desc);
    }

    const insertRolePerm = db.prepare(
      'INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)'
    );
    // Super Admin gets all permissions
    for (const pid of Object.values(permMap)) {
      insertRolePerm.run(roleIds.superAdmin, pid);
    }
    const assignPerms = (roleId: string, codes: string[]) => {
      for (const c of codes) {
        insertRolePerm.run(roleId, permMap[c]);
      }
    };
    assignPerms(roleIds.procurement, [
      'DASHBOARD_VIEW', 'INDENT_MANAGE', 'INDENT_APPROVE', 'SUPPLIER_MANAGE',
      'QUOTATION_MANAGE', 'PO_MANAGE', 'PAYMENT_MANAGE', 'SHIPMENT_MANAGE',
      'TENDER_MANAGE', 'INVENTORY_VIEW', 'REPORT_VIEW',
    ]);
    assignPerms(roleIds.store, [
      'DASHBOARD_VIEW', 'INDENT_MANAGE', 'ITEM_MANAGE', 'INVENTORY_VIEW',
      'GRN_POST', 'REPORT_VIEW',
    ]);
    assignPerms(roleIds.production, [
      'DASHBOARD_VIEW', 'INDENT_MANAGE', 'ITEM_MANAGE', 'INVENTORY_VIEW',
      'BOM_MANAGE', 'PRODUCTION_MANAGE', 'REPORT_VIEW',
    ]);
    assignPerms(roleIds.dispatch, [
      'DASHBOARD_VIEW', 'INVENTORY_VIEW', 'DISPATCH_MANAGE', 'TENDER_MANAGE', 'REPORT_VIEW',
    ]);

    // 4. Users (10 multi-user accounts with deterministic IDs)
    const userIds = {
      admin: 'usr-seed-admin',
      proc: 'usr-seed-procurement',
      store: 'usr-seed-store',
      prod: 'usr-seed-production',
      disp: 'usr-seed-dispatch',
      tender: 'usr-seed-tender',
      inventory: 'usr-seed-inventory',
      qc: 'usr-seed-qc',
      logistics: 'usr-seed-logistics',
      manager: 'usr-seed-manager',
    };
    const insertUser = db.prepare(
      'INSERT INTO users (id, username, email, full_name, password_hash, department_id, phone) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertUser.run(userIds.admin, 'admin', 'admin@dipensystem.com', 'Dipen Khadka (MD / Super Admin)', defaultPasswordHash, deptIds.exec, '+977-9801000001');
    insertUser.run(userIds.proc, 'procurement', 'procurement@dipensystem.com', 'Suman Adhikari', defaultPasswordHash, deptIds.proc, '+977-9801000002');
    insertUser.run(userIds.store, 'store', 'store@dipensystem.com', 'Ramesh Shrestha', defaultPasswordHash, deptIds.store, '+977-9801000003');
    insertUser.run(userIds.prod, 'production', 'production@dipensystem.com', 'Prakash Thapa', defaultPasswordHash, deptIds.prod, '+977-9801000004');
    insertUser.run(userIds.disp, 'dispatch', 'dispatch@dipensystem.com', 'Anil Gurung', defaultPasswordHash, deptIds.disp, '+977-9801000005');
    insertUser.run(userIds.tender, 'tender', 'tender@dipensystem.com', 'Bikash Karki', defaultPasswordHash, deptIds.proc, '+977-9801000006');
    insertUser.run(userIds.inventory, 'inventory', 'inventory@dipensystem.com', 'Sunita Pokharel', defaultPasswordHash, deptIds.store, '+977-9801000007');
    insertUser.run(userIds.qc, 'qc', 'qc@dipensystem.com', 'Dr. Meera Dahal', defaultPasswordHash, deptIds.prod, '+977-9801000008');
    insertUser.run(userIds.logistics, 'logistics', 'logistics@dipensystem.com', 'Rajesh Mandal', defaultPasswordHash, deptIds.disp, '+977-9801000009');
    insertUser.run(userIds.manager, 'manager', 'manager@dipensystem.com', 'Kabita Bhattarai', defaultPasswordHash, deptIds.exec, '+977-9801000010');

    const insertUserRole = db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)');
    insertUserRole.run(userIds.admin, roleIds.superAdmin);
    insertUserRole.run(userIds.proc, roleIds.procurement);
    insertUserRole.run(userIds.store, roleIds.store);
    insertUserRole.run(userIds.prod, roleIds.production);
    insertUserRole.run(userIds.disp, roleIds.dispatch);
    insertUserRole.run(userIds.tender, roleIds.procurement);
    insertUserRole.run(userIds.inventory, roleIds.store);
    insertUserRole.run(userIds.qc, roleIds.production);
    insertUserRole.run(userIds.logistics, roleIds.dispatch);
    insertUserRole.run(userIds.manager, roleIds.superAdmin);

    // 5. Exchange Rates
    const insertRate = db.prepare(
      'INSERT INTO exchange_rates (id, currency_code, currency_name, rate_to_npr, effective_date, updated_by) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insertRate.run(uid(), 'NPR', 'Nepalese Rupee', 1.0, daysAgo(30), userIds.admin);
    insertRate.run(uid(), 'INR', 'Indian Rupee', 1.6015, daysAgo(5), userIds.admin);
    insertRate.run(uid(), 'USD', 'US Dollar', 135.40, daysAgo(1), userIds.admin);
    insertRate.run(uid(), 'EUR', 'Euro', 146.85, daysAgo(1), userIds.admin);
    insertRate.run(uid(), 'CNY', 'Chinese Yuan', 18.75, daysAgo(1), userIds.admin);

    // 6. Settings
    const insertSetting = db.prepare(
      'INSERT INTO settings (id, setting_key, setting_value, category, description, updated_by) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insertSetting.run(uid(), 'COMPANY_NAME', 'DIPEN MANUFACTURING INDUSTRIES PVT. LTD.', 'COMPANY', 'Registered legal entity name', userIds.admin);
    insertSetting.run(uid(), 'COMPANY_ADDRESS', 'Biratnagar Industrial Corridor, Morang, Nepal', 'COMPANY', 'Factory & corporate address', userIds.admin);
    insertSetting.run(uid(), 'BASE_CURRENCY', 'NPR', 'FINANCE', 'Reporting currency code', userIds.admin);
    insertSetting.run(uid(), 'VAT_RATE_PCT', '13', 'FINANCE', 'Standard Nepal VAT rate (%)', userIds.admin);

    // 7. Categories (6 required categories with deterministic IDs across computers/instances)
    const catIds = {
      rm: 'cat-seed-rm',
      pm: 'cat-seed-pm',
      sfg: 'cat-seed-sfg',
      fg: 'cat-seed-fg',
      spares: 'cat-seed-ss',
      wastage: 'cat-seed-wst',
    };
    const insertCat = db.prepare(
      'INSERT INTO categories (id, code, name, category_type, description) VALUES (?, ?, ?, ?, ?)'
    );
    insertCat.run(catIds.rm, 'CAT-RM', 'Raw Materials', 'Raw Materials', 'Primary polymers, active chemicals, metals, and base materials');
    insertCat.run(catIds.pm, 'CAT-PM', 'Packing Materials', 'Packing Materials', 'Corrugated cartons, labels, pouches, and shrink wraps');
    insertCat.run(catIds.sfg, 'CAT-SFG', 'Semi-finished Goods', 'Semi-finished Goods', 'Work-in-progress sub-assemblies and intermediates');
    insertCat.run(catIds.fg, 'CAT-FG', 'Finished Goods', 'Finished Goods', 'Quality-checked salable finished products');
    insertCat.run(catIds.spares, 'CAT-SS', 'Store and Spares', 'Store and Spares', 'Maintenance tools, bearings, belts, and spare parts');
    insertCat.run(catIds.wastage, 'CAT-WST', 'Wastage', 'Wastage', 'Production scrap and recoverable trimmings');

    // 8. Units (deterministic IDs across computers/instances)
    const unitIds = {
      pcs: 'unit-seed-pcs',
      kg: 'unit-seed-kg',
      pkt: 'unit-seed-pkt',
      ctn: 'unit-seed-ctn',
      ltr: 'unit-seed-ltr',
      nos: 'unit-seed-nos',
      roll: 'unit-seed-roll',
    };
    const insertUnit = db.prepare('INSERT INTO units (id, code, name, symbol) VALUES (?, ?, ?, ?)');
    insertUnit.run(unitIds.pcs, 'PCS', 'Pieces', 'PCS');
    insertUnit.run(unitIds.kg, 'KG', 'Kilogram', 'KG');
    insertUnit.run(unitIds.pkt, 'PKT', 'Packet', 'PKT');
    insertUnit.run(unitIds.ctn, 'CTN', 'Carton', 'CTN');
    insertUnit.run(unitIds.ltr, 'LTR', 'Litre', 'LTR');
    insertUnit.run(unitIds.nos, 'NOS', 'Numbers', 'NOS');
    insertUnit.run(unitIds.roll, 'ROLL', 'Roll', 'ROLL');

    // 9. Warehouses (deterministic IDs across computers/instances)
    const whIds = {
      mainRm: 'wh-seed-rm-01',
      fgHub: 'wh-seed-fg-01',
      spareStore: 'wh-seed-ss-01',
    };
    const insertWh = db.prepare(
      'INSERT INTO warehouses (id, code, name, location, manager_name) VALUES (?, ?, ?, ?, ?)'
    );
    insertWh.run(whIds.mainRm, 'WH-RM-01', 'Central Raw Material Warehouse', 'Block A, Biratnagar Plant', 'Ramesh Shrestha');
    insertWh.run(whIds.fgHub, 'WH-FG-01', 'Finished Goods Dispatch Hub', 'Block C, Biratnagar Plant', 'Anil Gurung');
    insertWh.run(whIds.spareStore, 'WH-SS-01', 'Engineering & Spares Vault', 'Block B, Maintenance Bay', 'Bikash Rai');

    // 10. Items (deterministic IDs across computers/instances)
    const itemIds = {
      hdpe: 'item-seed-rm-1001',
      ppGranules: 'item-seed-rm-1002',
      masterbatch: 'item-seed-rm-1003',
      cartonBox: 'item-seed-pm-2001',
      innerPouch: 'item-seed-pm-2002',
      medicalSyringe: 'item-seed-fg-3001',
      ivSet: 'item-seed-fg-3002',
      surgicalGloves: 'item-seed-fg-3003',
      bearingSpare: 'item-seed-ss-4001',
      polymerScrap: 'item-seed-ws-5001',
    };
    const insertItem = db.prepare(
      'INSERT INTO items (id, item_code, item_name, category_id, unit_id, hsn_code, reorder_level, standard_rate, description, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertItem.run(itemIds.hdpe, 'RM-1001', 'Medical Grade HDPE Resin', catIds.rm, unitIds.kg, '39012000', 1200, 245, 'Virgin high-density polyethylene for medical molding', userIds.store);
    insertItem.run(itemIds.ppGranules, 'RM-1002', 'Polypropylene Homopolymer Granules', catIds.rm, unitIds.kg, '39021000', 1500, 228, 'Injection grade PP granules', userIds.store);
    insertItem.run(itemIds.masterbatch, 'RM-1003', 'Sterile Blue Color Masterbatch', catIds.rm, unitIds.kg, '32064990', 250, 680, 'FDA compliant pigment masterbatch', userIds.store);
    insertItem.run(itemIds.cartonBox, 'PM-2001', '5-Ply Master Corrugated Carton', catIds.pm, unitIds.ctn, '48191010', 400, 115, 'Export quality printed master carton', userIds.store);
    insertItem.run(itemIds.innerPouch, 'PM-2002', 'Sterile Blister Peel Pouch', catIds.pm, unitIds.pkt, '39232990', 5000, 4.5, 'Medical grade tyvek/film peel pouch', userIds.store);
    insertItem.run(itemIds.medicalSyringe, 'FG-3001', 'Disposable Sterile Syringe 5ml', catIds.fg, unitIds.pcs, '90183100', 10000, 14.5, '3-part luer lock sterile syringe with needle', userIds.prod);
    insertItem.run(itemIds.ivSet, 'FG-3002', 'Sterile IV Infusion Set (Vented)', catIds.fg, unitIds.pcs, '90183990', 5000, 38.0, 'DEHP-free medical infusion administration set', userIds.prod);
    insertItem.run(itemIds.surgicalGloves, 'FG-3003', 'Powder-Free Latex Surgical Gloves (Pair)', catIds.fg, unitIds.pcs, '40151100', 8000, 42.0, 'Sterile micro-textured surgical gloves', userIds.prod);
    insertItem.run(itemIds.bearingSpare, 'SS-4001', 'SKF High-Speed Mold Bearing 6204', catIds.spares, unitIds.nos, '84821090', 25, 1450, 'Precision ball bearing for injection line', userIds.store);
    insertItem.run(itemIds.polymerScrap, 'WS-5001', 'Recyclable Polymer Runner Scrap', catIds.wastage, unitIds.kg, '39159090', 0, 45, 'Regrindable clean runner wastage', userIds.prod);

    // UOM Conversions (e.g., 1 CTN = 60 PKT)
    const insertConv = db.prepare(
      'INSERT INTO uom_conversions (id, item_id, from_unit_id, to_unit_id, conversion_factor, description) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insertConv.run(uid(), itemIds.medicalSyringe, unitIds.ctn, unitIds.pcs, 1200, '1 Master Carton = 1200 PCS');
    insertConv.run(uid(), itemIds.innerPouch, unitIds.ctn, unitIds.pkt, 60, '1 CTN = 60 PKT');

    // 11. Suppliers
    const supIds = {
      reliance: uid(),
      bayer: uid(),
      shanghai: uid(),
      nepalPack: uid(),
    };
    const insertSup = db.prepare(
      'INSERT INTO suppliers (id, supplier_code, name, pan_number, gst_number, contact_person, phone, email, country, address, payment_terms, currency, lead_time_days, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertSup.run(supIds.reliance, 'SUP-IND-01', 'Reliance Polymers & Petrochem Ltd.', 'AAACR5055K', '27AAACR5055K1Z5', 'Rajesh Mehta', '+91-22-40901122', 'exports@reliancepolymers.in', 'India', 'Nariman Point, Mumbai, Maharashtra, India', '30 Days TT / LC at Sight', 'INR', 12, userIds.proc);
    insertSup.run(supIds.bayer, 'SUP-DEU-01', 'MedTech Elastomers GmbH', 'DE811234901', 'EU-DE811234901', 'Lukas Weber', '+49-89-7201940', 'orders@medtechelastomers.de', 'Germany', 'Industriestrasse 44, Munich, Germany', 'Irrevocable LC 60 Days', 'EUR', 35, userIds.proc);
    insertSup.run(supIds.shanghai, 'SUP-CHN-01', 'Shanghai Precision Medical Components Co.', '91310000MA1K', 'CN-SH31009912', 'Li Wei', '+86-21-58994120', 'sales@shprecisionmed.cn', 'China', 'Pudong New Area, Shanghai, China', '30% Advance, 70% Against BL', 'USD', 28, userIds.proc);
    insertSup.run(supIds.nepalPack, 'SUP-NPL-01', 'Koshi Corrugated Packaging Pvt. Ltd.', '602348912', 'VAT-602348912', 'Binod Koirala', '+977-21-540981', 'dispatch@koshipack.com.np', 'Nepal', 'Duhabi Industrial Area, Sunsari, Nepal', 'Net 30 Days', 'NPR', 5, userIds.proc);

    // 12. Freight Forwarders
    const ffIds = {
      himalayan: uid(),
      maritime: uid(),
    };
    const insertFf = db.prepare(
      'INSERT INTO freight_forwarders (id, code, name, address, contact_person, phone, email, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertFf.run(ffIds.himalayan, 'FF-01', 'Himalayan Multimodal Logistics Pvt. Ltd.', 'Birgunj Dry Port Road, Parsa, Nepal', 'Sanjay Agrawal', '+977-51-528811', 'ops@himalayanlogistics.com.np', userIds.proc);
    insertFf.run(ffIds.maritime, 'FF-02', 'Bay of Bengal Maritime Forwarding', 'Netaji Subhas Road, Kolkata, India', 'Arjun Chatterjee', '+91-33-22487790', 'imports@bobmaritime.in', userIds.proc);

    // 13. Banks
    const bankIds = {
      nabil: uid(),
      global: uid(),
    };
    const insertBank = db.prepare(
      'INSERT INTO banks (id, code, name, branch, swift_code, account_number) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insertBank.run(bankIds.nabil, 'NABIL', 'Nabil Bank Limited', 'Biratnagar Corporate Branch', 'NARBNPKA', '00201017500912');
    insertBank.run(bankIds.global, 'GBIME', 'Global IME Bank Limited', 'Kamaladi Trade Finance', 'GLBBNPKA', '01901010044210');

    // 14. Customers
    const custIds = {
      biratHospital: uid(),
      bpkiHs: uid(),
      kathmanduMed: uid(),
    };
    const insertCust = db.prepare(
      'INSERT INTO customers (id, code, name, pan_vat_number, contact_person, phone, email, address, outstanding_receivable_npr) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertCust.run(custIds.biratHospital, 'CUST-01', 'Birat Medical College & Teaching Hospital', '301928441', 'Dr. Suresh Bhattarai', '+977-21-421122', 'pharmacy@biratmedical.edu.np', 'Tankisinuwari, Morang, Nepal', 485000);
    insertCust.run(custIds.bpkiHs, 'CUST-02', 'B.P. Koirala Institute of Health Sciences', '300112299', 'Nabina Tamang', '+977-25-525555', 'procurement@bpkihs.edu', 'Ghopa, Dharan, Sunsari, Nepal', 1240000);
    insertCust.run(custIds.kathmanduMed, 'CUST-03', 'Valley Medisupply Distributors Pvt. Ltd.', '604918223', 'Pradip Joshi', '+977-1-4228810', 'orders@valleymedi.com.np', 'Tripureshwor, Kathmandu, Nepal', 310000);

    // 15. Initial Opening Stock Balances & Ledger Transactions (Real Ledger-Backed Stock)
    const openingStock: Array<{ itemId: string; whId: string; qty: number; rate: number; batch: string }> = [
      { itemId: itemIds.hdpe, whId: whIds.mainRm, qty: 4200, rate: 245, batch: 'OP-HDPE-2026' },
      { itemId: itemIds.ppGranules, whId: whIds.mainRm, qty: 3600, rate: 228, batch: 'OP-PP-2026' },
      { itemId: itemIds.masterbatch, whId: whIds.mainRm, qty: 180, rate: 680, batch: 'OP-MB-2026' }, // Below 250 reorder level -> triggers low stock!
      { itemId: itemIds.cartonBox, whId: whIds.mainRm, qty: 320, rate: 115, batch: 'OP-CTN-2026' }, // Below 400 reorder level -> triggers low stock!
      { itemId: itemIds.innerPouch, whId: whIds.mainRm, qty: 18000, rate: 4.5, batch: 'OP-PKT-2026' },
      { itemId: itemIds.medicalSyringe, whId: whIds.fgHub, qty: 45000, rate: 11.2, batch: 'BATCH-SYR-001' },
      { itemId: itemIds.ivSet, whId: whIds.fgHub, qty: 16500, rate: 29.5, batch: 'BATCH-IV-001' },
      { itemId: itemIds.surgicalGloves, whId: whIds.fgHub, qty: 6200, rate: 34.0, batch: 'BATCH-GLV-001' }, // Below 8000 reorder -> low stock!
      { itemId: itemIds.bearingSpare, whId: whIds.spareStore, qty: 42, rate: 1450, batch: 'OP-SKF-2026' },
    ];

    const insertBal = db.prepare(
      'INSERT INTO inventory_balances (id, item_id, warehouse_id, opening_qty, received_qty, issued_qty, closing_qty, weighted_avg_rate, stock_value_npr) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertInvTxn = db.prepare(
      'INSERT INTO inventory_transactions (id, txn_number, txn_date, txn_type, item_id, warehouse_id, reference_type, reference_id, reference_number, batch_number, in_qty, out_qty, unit_rate, total_value_npr, balance_after, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );

    openingStock.forEach((row, idx) => {
      const val = Number((row.qty * row.rate).toFixed(4));
      insertBal.run(uid(), row.itemId, row.whId, row.qty, 0, 0, row.qty, row.rate, val);
      insertInvTxn.run(
        uid(),
        `TXN-OP-${String(idx + 1).padStart(4, '0')}`,
        daysAgo(25),
        'OPENING',
        row.itemId,
        row.whId,
        'OPENING_BALANCE',
        row.itemId,
        'OPEN-2026',
        row.batch,
        row.qty,
        0,
        row.rate,
        val,
        row.qty,
        'Initial verified opening warehouse balance',
        userIds.store
      );
    });

    // 16. BOMs (Input left / Output right table-based BOM)
    const bom1Id = uid();
    const bom2Id = uid();
    const insertBom = db.prepare(
      'INSERT INTO bom (id, bom_code, bom_name, finished_item_id, output_quantity, total_input_cost, total_output_value, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertBomItem = db.prepare(
      'INSERT INTO bom_items (id, bom_id, side, item_id, quantity, rate, amount) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );

    // BOM 1: 1000 PCS Disposable Sterile Syringe 5ml
    const bom1InCost = 8.5 * 228 + 1.2 * 680 + 1000 * 4.5 + 1 * 115; // 1938 + 816 + 4500 + 115 = 7369
    const bom1OutVal = 1000 * 14.5 + 0.4 * 45; // 14518
    insertBom.run(bom1Id, 'BOM-SYR-5ML', 'Disposable Sterile Syringe 5ml — Standard 1000 PCS Batch', itemIds.medicalSyringe, 1000, bom1InCost, bom1OutVal, 'Standard cleanroom molding + blister packing recipe', userIds.prod);
    insertBomItem.run(uid(), bom1Id, 'INPUT', itemIds.ppGranules, 8.5, 228, 1938);
    insertBomItem.run(uid(), bom1Id, 'INPUT', itemIds.masterbatch, 1.2, 680, 816);
    insertBomItem.run(uid(), bom1Id, 'INPUT', itemIds.innerPouch, 1000, 4.5, 4500);
    insertBomItem.run(uid(), bom1Id, 'INPUT', itemIds.cartonBox, 1, 115, 115);
    insertBomItem.run(uid(), bom1Id, 'OUTPUT', itemIds.medicalSyringe, 1000, 14.5, 14500);
    insertBomItem.run(uid(), bom1Id, 'OUTPUT', itemIds.polymerScrap, 0.4, 45, 18);

    // BOM 2: 500 PCS Sterile IV Infusion Set
    const bom2InCost = 14 * 245 + 500 * 4.5 + 1 * 115; // 3430 + 2250 + 115 = 5795
    const bom2OutVal = 500 * 38;
    insertBom.run(bom2Id, 'BOM-IV-SET', 'Sterile IV Infusion Set — Standard 500 PCS Batch', itemIds.ivSet, 500, bom2InCost, bom2OutVal, 'Cleanroom extrusion & assembly', userIds.prod);
    insertBomItem.run(uid(), bom2Id, 'INPUT', itemIds.hdpe, 14, 245, 3430);
    insertBomItem.run(uid(), bom2Id, 'INPUT', itemIds.innerPouch, 500, 4.5, 2250);
    insertBomItem.run(uid(), bom2Id, 'INPUT', itemIds.cartonBox, 1, 115, 115);
    insertBomItem.run(uid(), bom2Id, 'OUTPUT', itemIds.ivSet, 500, 38, 19000);

    // 17. Integrated Procurement Chain: Indents -> Quotations -> POs -> Payments -> Shipments -> GRN
    const ind1Id = uid();
    const ind2Id = uid();
    const insertIndent = db.prepare(
      'INSERT INTO indents (id, indent_number, indent_date, department_id, requester_id, required_delivery_date, priority, status, remarks, approved_by, approved_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertIndentItem = db.prepare(
      'INSERT INTO indent_items (id, indent_id, item_id, required_qty, unit_id, specification) VALUES (?, ?, ?, ?, ?, ?)'
    );

    insertIndent.run(ind1Id, 'IND-2026-0001', daysAgo(20), deptIds.prod, userIds.prod, daysAhead(10), 'High', 'Converted', 'Q4 Polymer replenishment for syringe & IV production', userIds.proc, daysAgo(19), userIds.prod);
    insertIndentItem.run(uid(), ind1Id, itemIds.hdpe, 5000, unitIds.kg, 'Virgin medical grade MFI 2.0');
    insertIndentItem.run(uid(), ind1Id, itemIds.ppGranules, 4000, unitIds.kg, 'Transparent injection grade');

    insertIndent.run(ind2Id, 'IND-2026-0002', daysAgo(8), deptIds.store, userIds.store, daysAhead(15), 'Urgent', 'Approved', 'Urgent masterbatch & packing carton restock', userIds.proc, daysAgo(7), userIds.store);
    insertIndentItem.run(uid(), ind2Id, itemIds.masterbatch, 500, unitIds.kg, 'Medical blue USP Class VI');
    insertIndentItem.run(uid(), ind2Id, itemIds.cartonBox, 1000, unitIds.ctn, '5-ply printed export grade');

    // Quotations for IND-2026-0001 (2 competing suppliers + 1 for IND-2026-0002)
    const q1Id = uid();
    const q2Id = uid();
    const q3Id = uid();
    const insertQuote = db.prepare(
      'INSERT INTO quotations (id, quotation_number, quotation_date, indent_id, supplier_id, currency, incoterms, freight_charges, other_charges, total_amount, validity_date, status, md_remarks, approved_by, approved_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertQuoteItem = db.prepare(
      'INSERT INTO quotation_items (id, quotation_id, item_id, quantity, unit_id, unit_price, line_total, remarks) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );

    // Reliance INR Quote (MD Approved & PO Created)
    const q1Total = 5000 * 148 + 4000 * 138 + 32000 + 8000; // INR 1,332,000
    insertQuote.run(q1Id, 'QTN-2026-0001', daysAgo(18), ind1Id, supIds.reliance, 'INR', 'CIF Raxaul', 32000, 8000, q1Total, daysAhead(20), 'PO Created', 'Lowest landed cost & fastest lead time from Mumbai', userIds.admin, daysAgo(17), userIds.proc);
    insertQuoteItem.run(uid(), q1Id, itemIds.hdpe, 5000, unitIds.kg, 148, 740000, 'Ex-Hazira plant batch');
    insertQuoteItem.run(uid(), q1Id, itemIds.ppGranules, 4000, unitIds.kg, 138, 552000, 'Injection grade');

    // Shanghai USD Quote (Rejected comparison quote)
    const q2Total = 5000 * 1.92 + 4000 * 1.81 + 1450 + 350; // USD 18,640
    insertQuote.run(q2Id, 'QTN-2026-0002', daysAgo(18), ind1Id, supIds.shanghai, 'USD', 'CIF Kolkata', 1450, 350, q2Total, daysAhead(25), 'Rejected', 'Higher sea transit lead time (28 days)', userIds.admin, daysAgo(17), userIds.proc);
    insertQuoteItem.run(uid(), q2Id, itemIds.hdpe, 5000, unitIds.kg, 1.92, 9600, '20ft FCL');
    insertQuoteItem.run(uid(), q2Id, itemIds.ppGranules, 4000, unitIds.kg, 1.81, 7240, '20ft FCL');

    // MedTech Germany EUR Quote (MD Approved & ready for PO or active)
    const q3Total = 500 * 4.45 + 180; // EUR 2,405
    insertQuote.run(q3Id, 'QTN-2026-0003', daysAgo(6), ind2Id, supIds.bayer, 'EUR', 'CIF Kathmandu Air', 180, 0, q3Total, daysAhead(30), 'MD Approved', 'Approved for urgent sterile masterbatch import', userIds.admin, daysAgo(5), userIds.proc);
    insertQuoteItem.run(uid(), q3Id, itemIds.masterbatch, 500, unitIds.kg, 4.45, 2225, 'Air cargo express');

    // Purchase Orders
    const po1Id = uid();
    const po2Id = uid();
    const po3Id = uid();
    const insertPo = db.prepare(
      'INSERT INTO purchase_orders (id, po_number, po_date, quotation_id, indent_id, supplier_id, currency, exchange_rate_npr, incoterms, delivery_terms, payment_terms, expected_delivery_date, subtotal_amount, freight_charges, other_charges, total_amount, total_amount_npr, status, approved_by, approved_at, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertPoItem = db.prepare(
      'INSERT INTO purchase_order_items (id, po_id, item_id, ordered_qty, received_qty, unit_id, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );

    // PO 1: Completed partial/received INR PO from Reliance
    const po1Item1Id = uid();
    const po1Item2Id = uid();
    insertPo.run(po1Id, 'PO-2026-0001', daysAgo(16), q1Id, ind1Id, supIds.reliance, 'INR', 1.6015, 'CIF Raxaul', 'Road transport to Biratnagar Plant', '30 Days TT', daysAgo(2), 1292000, 32000, 8000, 1332000, 1332000 * 1.6015, 'Partially Received', userIds.admin, daysAgo(16), 'First lot received via Birgunj', userIds.proc);
    insertPoItem.run(po1Item1Id, po1Id, itemIds.hdpe, 5000, 2500, unitIds.kg, 148, 740000);
    insertPoItem.run(po1Item2Id, po1Id, itemIds.ppGranules, 4000, 2000, unitIds.kg, 138, 552000);

    // PO 2: Approved Third-Country USD PO (In Transit from China)
    const po2Item1Id = uid();
    insertPo.run(po2Id, 'PO-2026-0002', daysAgo(11), null, null, supIds.shanghai, 'USD', 135.40, 'CIF Kolkata', 'Sea freight via Haldia/Kolkata to Birgunj ICD', 'LC at Sight', daysAhead(9), 16500, 1200, 300, 18000, 18000 * 135.40, 'Approved', userIds.admin, daysAgo(10), 'Medical blister pouches & film', userIds.proc);
    insertPoItem.run(po2Item1Id, po2Id, itemIds.innerPouch, 500000, 0, unitIds.pkt, 0.033, 16500);

    // PO 3: Pending Approval Local Packaging PO
    insertPo.run(po3Id, 'PO-2026-0003', daysAgo(2), null, ind2Id, supIds.nepalPack, 'NPR', 1.0, 'Ex-Factory', 'Direct truck delivery to Biratnagar', 'Net 30 Days', daysAhead(6), 115000, 3500, 0, 118500, 118500, 'Pending Approval', null, null, 'Corrugated master cartons', userIds.proc);
    insertPoItem.run(uid(), po3Id, itemIds.cartonBox, 1000, 0, unitIds.ctn, 115, 115000);

    // 18. Payments (LC/TT Supplier Payments + Customer Receivables)
    const insertPay = db.prepare(
      'INSERT INTO payments (id, payment_number, payment_direction, po_id, supplier_id, customer_id, bank_id, payment_type, currency, exchange_rate_npr, amount, amount_npr, lc_number, lc_opening_date, maturity_date, payment_date, is_advance, status, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertPay.run(uid(), 'PAY-2026-0001', 'SUPPLIER', po1Id, supIds.reliance, null, bankIds.nabil, 'TT', 'INR', 1.6015, 600000, 600000 * 1.6015, null, null, daysAhead(12), daysAgo(12), 1, 'Completed', 'Advance 45% TT remitted via Nabil Bank', userIds.proc);
    insertPay.run(uid(), 'PAY-2026-0002', 'SUPPLIER', po1Id, supIds.reliance, null, bankIds.nabil, 'Balance', 'INR', 1.6015, 732000, 732000 * 1.6015, null, null, daysAhead(14), daysAgo(1), 0, 'Pending', 'Balance payable upon final lot GRN', userIds.proc);
    insertPay.run(uid(), 'PAY-2026-0003', 'SUPPLIER', po2Id, supIds.shanghai, null, bankIds.global, 'LC', 'USD', 135.40, 18000, 18000 * 135.40, 'LC-GBIME-26-0891', daysAgo(10), daysAhead(20), daysAgo(10), 0, 'In Progress', 'Irrevocable Sight LC opened for Shanghai Medical', userIds.proc);
    insertPay.run(uid(), 'REC-2026-0001', 'CUSTOMER', null, null, custIds.bpkiHs, bankIds.nabil, 'Customer Receipt', 'NPR', 1.0, 1240000, 1240000, null, null, daysAhead(15), daysAgo(3), 0, 'Pending', 'BPKIHS surgical tender supply invoice receivable', userIds.disp);
    insertPay.run(uid(), 'REC-2026-0002', 'CUSTOMER', null, null, custIds.biratHospital, bankIds.nabil, 'Customer Receipt', 'NPR', 1.0, 485000, 485000, null, null, daysAhead(7), daysAgo(2), 0, 'In Progress', 'Birat Medical College syringe supply credit note', userIds.disp);

    // 19. Import Shipments (India + Third Country in transit)
    const insertShip = db.prepare(
      'INSERT INTO shipments (id, shipment_number, po_id, supplier_id, freight_forwarder_id, origin_region, shipping_line, pol, pod, container_number, bl_awb_number, etd, eta, actual_departure_date, actual_arrival_date, customs_clearance_status, customs_clearance_date, approx_freight_npr, customs_duty_npr, other_landing_cost_npr, shipment_status, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertShip.run(uid(), 'SHP-2026-0001', po1Id, supIds.reliance, ffIds.himalayan, 'India', 'CONCOR Rail / Road Express', 'Hazira / Nhava Sheva', 'Birgunj ICD, Nepal', 'TRIU-4829104', 'RR-IND-991827', daysAgo(10), daysAhead(2), daysAgo(9), null, 'In Process', null, 51248, 128000, 14500, 'In Transit', 'Balance 2nd trucklot crossing Raxaul customs', userIds.proc);
    insertShip.run(uid(), 'SHP-2026-0002', po2Id, supIds.shanghai, ffIds.maritime, 'Third Country', 'COSCO Shipping Lines', 'Port of Shanghai, China', 'Kolkata Port / Birgunj ICD', 'CSLU-7719205', 'BL-COSU-6291804', daysAgo(8), daysAhead(12), daysAgo(7), null, 'Pending', null, 185000, 310000, 28000, 'In Transit', 'Vessel currently en-route Singapore transshipment', userIds.proc);

    // 20. GRN (Partial receipt posted for PO-2026-0001)
    const grn1Id = uid();
    db.prepare(
      'INSERT INTO grn (id, grn_number, grn_date, po_id, supplier_id, warehouse_id, invoice_number, invoice_date, currency, exchange_rate_npr, total_value_npr, status, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(grn1Id, 'GRN-2026-0001', daysAgo(5), po1Id, supIds.reliance, whIds.mainRm, 'REL-INV-2026-8841', daysAgo(7), 'INR', 1.6015, (2500 * 148 + 2000 * 138) * 1.6015, 'Posted', 'Lot 1 QC verified & received in Central RM Warehouse', userIds.store);

    const insertGrnItem = db.prepare(
      'INSERT INTO grn_items (id, grn_id, po_item_id, item_id, quantity, unit_id, unit_price, value_npr, batch_number, storage_location, manufacturing_date, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertGrnItem.run(uid(), grn1Id, po1Item1Id, itemIds.hdpe, 2500, unitIds.kg, 148, 2500 * 148 * 1.6015, 'HDPE-LOT-2601', 'Rack A-04', daysAgo(20), daysAhead(700));
    insertGrnItem.run(uid(), grn1Id, po1Item2Id, itemIds.ppGranules, 2000, unitIds.kg, 138, 2000 * 138 * 1.6015, 'PP-LOT-2601', 'Rack A-07', daysAgo(18), daysAhead(700));

    // Update inventory balances & transactions for GRN-2026-0001
    db.prepare('UPDATE inventory_balances SET received_qty = received_qty + 2500, closing_qty = closing_qty + 2500, stock_value_npr = (closing_qty + 2500) * weighted_avg_rate WHERE item_id = ? AND warehouse_id = ?').run(itemIds.hdpe, whIds.mainRm);
    db.prepare('UPDATE inventory_balances SET received_qty = received_qty + 2000, closing_qty = closing_qty + 2000, stock_value_npr = (closing_qty + 2000) * weighted_avg_rate WHERE item_id = ? AND warehouse_id = ?').run(itemIds.ppGranules, whIds.mainRm);
    insertInvTxn.run(uid(), 'TXN-GRN-0001', daysAgo(5), 'GRN_RECEIPT', itemIds.hdpe, whIds.mainRm, 'GRN', grn1Id, 'GRN-2026-0001', 'HDPE-LOT-2601', 2500, 0, 148 * 1.6015, 2500 * 148 * 1.6015, 6700, 'GRN Lot 1 from Reliance Polymers', userIds.store);
    insertInvTxn.run(uid(), 'TXN-GRN-0002', daysAgo(5), 'GRN_RECEIPT', itemIds.ppGranules, whIds.mainRm, 'GRN', grn1Id, 'GRN-2026-0001', 'PP-LOT-2601', 2000, 0, 138 * 1.6015, 2000 * 138 * 1.6015, 5600, 'GRN Lot 1 from Reliance Polymers', userIds.store);

    // 21. Production Order (Completed batch of Syringes so Production KPIs & Charts are live)
    const prodOrder1Id = uid();
    db.prepare(
      'INSERT INTO production_orders (id, prod_order_number, bom_id, finished_item_id, warehouse_id, planned_date, planned_qty, produced_qty, rejected_qty, wastage_qty, efficiency_pct, total_production_cost, batch_number, status, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(prodOrder1Id, 'PRO-2026-0001', bom1Id, itemIds.medicalSyringe, whIds.fgHub, daysAgo(4), 10000, 9850, 150, 4.2, 98.5, 73690, 'BATCH-SYR-2602', 'Completed', 'Cleanroom Shift A production completed', userIds.prod);

    db.prepare(
      'INSERT INTO production_issues (id, issue_number, production_order_id, issue_date, item_id, warehouse_id, quantity, unit_rate, total_cost, wastage_qty, batch_number, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(uid(), 'PIS-2026-0001', prodOrder1Id, daysAgo(4), itemIds.ppGranules, whIds.mainRm, 85, 228, 19380, 4.2, 'OP-PP-2026', userIds.prod);

    db.prepare(
      'INSERT INTO production_receipts (id, receipt_number, production_order_id, receipt_date, item_id, warehouse_id, produced_qty, rejected_qty, wastage_qty, unit_cost, total_cost, batch_number, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(uid(), 'PRC-2026-0001', prodOrder1Id, daysAgo(3), itemIds.medicalSyringe, whIds.fgHub, 9850, 150, 4.2, 7.48, 73690, 'BATCH-SYR-2602', userIds.prod);

    // Sync inventory balances & transactions for Production Issue + Receipt
    db.prepare('UPDATE inventory_balances SET issued_qty = issued_qty + 85, closing_qty = closing_qty - 85, stock_value_npr = (closing_qty - 85) * weighted_avg_rate WHERE item_id = ? AND warehouse_id = ?').run(itemIds.ppGranules, whIds.mainRm);
    db.prepare('UPDATE inventory_balances SET received_qty = received_qty + 9850, closing_qty = closing_qty + 9850, stock_value_npr = (closing_qty + 9850) * weighted_avg_rate WHERE item_id = ? AND warehouse_id = ?').run(itemIds.medicalSyringe, whIds.fgHub);
    insertInvTxn.run(uid(), 'TXN-PIS-0001', daysAgo(4), 'PROD_ISSUE', itemIds.ppGranules, whIds.mainRm, 'PRODUCTION', prodOrder1Id, 'PRO-2026-0001', 'OP-PP-2026', 0, 85, 228, 19380, 5515, 'Material issued for PRO-2026-0001', userIds.prod);
    insertInvTxn.run(uid(), 'TXN-PRC-0001', daysAgo(3), 'PROD_RECEIPT', itemIds.medicalSyringe, whIds.fgHub, 'PRODUCTION', prodOrder1Id, 'PRO-2026-0001', 'BATCH-SYR-2602', 9850, 0, 7.48, 73690, 54850, 'Finished goods received from PRO-2026-0001', userIds.prod);

    // 22. Dispatch (Confirmed dispatch so Dispatch KPIs & Charts are live)
    const disp1Id = uid();
    db.prepare(
      'INSERT INTO dispatch (id, dispatch_number, dispatch_date, customer_id, warehouse_id, vehicle_number, driver_name, driver_phone, delivery_challan_number, status, total_qty, total_value_npr, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(disp1Id, 'DSP-2026-0001', daysAgo(2), custIds.bpkiHs, whIds.fgHub, 'KO 1 KHA 4492', 'Hari Narayan Chaudhary', '+977-9812345678', 'DC-2026-0001', 'Confirmed', 12000, 12000 * 14.5, 'Delivered to BPKIHS Central Pharmacy', userIds.disp);
    db.prepare(
      'INSERT INTO dispatch_items (id, dispatch_id, item_id, quantity, unit_rate, total_value_npr, batch_number) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(uid(), disp1Id, itemIds.medicalSyringe, 12000, 14.5, 174000, 'BATCH-SYR-2602');

    db.prepare('UPDATE inventory_balances SET issued_qty = issued_qty + 12000, closing_qty = closing_qty - 12000, stock_value_npr = (closing_qty - 12000) * weighted_avg_rate WHERE item_id = ? AND warehouse_id = ?').run(itemIds.medicalSyringe, whIds.fgHub);
    insertInvTxn.run(uid(), 'TXN-DSP-0001', daysAgo(2), 'DISPATCH', itemIds.medicalSyringe, whIds.fgHub, 'DISPATCH', disp1Id, 'DSP-2026-0001', 'BATCH-SYR-2602', 0, 12000, 14.5, 174000, 42850, 'Dispatched against DC-2026-0001', userIds.disp);

    // 23. Tenders & Auto-provisioned Tender Tracking for Won Tender
    const t1Id = uid();
    const t2Id = uid();
    const insertTender = db.prepare(
      'INSERT INTO tenders (id, tender_number, tender_name, organization_name, address, contact_info, publication_date, submission_deadline, bid_security_amount, bid_security_status, tender_result, remarks, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertTenderItem = db.prepare(
      'INSERT INTO tender_items (id, tender_id, item_id, item_name, unit_name, quantity, rate, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );

    insertTender.run(t1Id, 'TND-MOHP-2026-14', 'Annual Supply of Sterile 5ml Syringes (Provincial Health)', 'Ministry of Health & Population, Koshi Province', 'Biratnagar-10, Morang', '+977-21-521900 / tenders@mohpkoshi.gov.np', daysAgo(35), daysAgo(15), 250000, 'Submitted', 'Win', 'Awarded lowest evaluated responsive bidder', userIds.proc);
    insertTenderItem.run(uid(), t1Id, itemIds.medicalSyringe, 'Disposable Sterile Syringe 5ml', 'PCS', 150000, 14.2, 2130000);

    insertTender.run(t2Id, 'TND-BPKIHS-2026-09', 'Supply of Vented IV Infusion Sets', 'B.P. Koirala Institute of Health Sciences', 'Dharan, Sunsari', '+977-25-525555 / proc@bpkihs.edu', daysAgo(12), daysAhead(8), 180000, 'Submitted', 'Pending', 'Technical evaluation in progress', userIds.proc);
    insertTenderItem.run(uid(), t2Id, itemIds.ivSet, 'Sterile IV Infusion Set (Vented)', 'PCS', 40000, 36.5, 1460000);

    db.prepare(
      `INSERT INTO tender_tracking (
        id, tender_id, tender_number, tender_name, address, contact_info, last_submission_date,
        item_name, unit, quantity, rate_incl_vat, amount,
        muchulka_status, muchulka_date, loi_status, loi_date, loa_status, loa_date,
        pg_status, pg_date, sample_submission_status, sample_submission_date,
        production_status, dispatch_status, dispatch_date, remarks, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid(), t1Id, 'TND-MOHP-2026-14', 'Annual Supply of Sterile 5ml Syringes (Provincial Health)',
      'Biratnagar-10, Morang', '+977-21-521900 / tenders@mohpkoshi.gov.np', daysAgo(15),
      'Disposable Sterile Syringe 5ml', 'PCS', 150000, 16.046, 2406900,
      'Completed', daysAgo(12), 'Received', daysAgo(9), 'Signed', daysAgo(6),
      'Submitted', daysAgo(4), 'Approved', daysAgo(14),
      'In Progress', 'Scheduled', daysAhead(10),
      'First tranche 50,000 PCS queued in Cleanroom Line 1', userIds.proc
    );

    // 24. Initial Audit Log
    db.prepare(
      'INSERT INTO audit_logs (id, user_id, username, action, module, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(uid(), userIds.admin, 'admin', 'SYSTEM_INIT', 'SYSTEM', null, 'Initialized DIPEN SYSTEM relational database with master data and opening balances');
  });

  seedTx();
}
