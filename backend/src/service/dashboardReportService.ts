import { getDb, TENDER_ITEM_CATEGORIES, detectTenderItemCategory } from '../../../database/db.ts';
import { getInventoryLedger, getStockBalances } from './inventoryService.ts';

export function getDashboardData(params: {
  dateFrom?: string;
  dateTo?: string;
  paymentPeriod?: 'daily' | 'monthly' | 'yearly';
}) {
  const db = getDb();
  const dateFrom = params.dateFrom || '2020-01-01';
  const dateTo = params.dateTo || '2099-12-31';
  const period = params.paymentPeriod || 'monthly';

  // 1. Total Purchase Order Value in NPR (dynamic currency conversion using live exchange rates)
  const poAgg = db
    .prepare(
      `SELECT
        COALESCE(SUM(po.total_amount * COALESCE(er.rate_to_npr, po.exchange_rate_npr)), 0) AS total_po_npr,
        SUM(CASE WHEN po.status IN ('Pending Approval', 'Approved', 'Partially Received') THEN 1 ELSE 0 END) AS pending_po_count
       FROM purchase_orders po
       LEFT JOIN exchange_rates er ON er.currency_code = po.currency
       WHERE po.status != 'Cancelled' AND po.po_date BETWEEN ? AND ?`
    )
    .get(dateFrom, dateTo) as { total_po_npr: number; pending_po_count: number };

  // 2. Outstanding Supplier & Customer Payments (with Daily / Monthly / Yearly window)
  const today = new Date().toISOString().slice(0, 10);
  let periodStart = dateFrom;
  if (period === 'daily') {
    periodStart = today;
  } else if (period === 'monthly') {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    periodStart = d.toISOString().slice(0, 10);
  } else if (period === 'yearly') {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 1);
    periodStart = d.toISOString().slice(0, 10);
  }

  const payAgg = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN payment_direction = 'SUPPLIER' AND status IN ('Pending', 'In Progress') THEN amount_npr ELSE 0 END), 0) AS outstanding_supplier_npr,
        COALESCE(SUM(CASE WHEN payment_direction = 'CUSTOMER' AND status IN ('Pending', 'In Progress') THEN amount_npr ELSE 0 END), 0) AS outstanding_customer_npr
       FROM payments
       WHERE payment_date >= ?`
    )
    .get(periodStart) as { outstanding_supplier_npr: number; outstanding_customer_npr: number };

  // 3. Import Shipments in Transit (India vs Third Country separately)
  const shipAgg = db
    .prepare(
      `SELECT
        SUM(CASE WHEN origin_region = 'India' AND shipment_status != 'Delivered' THEN 1 ELSE 0 END) AS india_in_transit,
        SUM(CASE WHEN origin_region = 'Third Country' AND shipment_status != 'Delivered' THEN 1 ELSE 0 END) AS third_country_in_transit
       FROM shipments`
    )
    .get() as { india_in_transit: number; third_country_in_transit: number };

  // 4. Total Inventory Value in NPR & Low-Stock Alerts
  const invAgg = db
    .prepare(
      `SELECT
        COALESCE(SUM(ib.stock_value_npr), 0) AS total_inventory_npr,
        SUM(CASE WHEN ib.closing_qty <= i.reorder_level AND i.reorder_level > 0 THEN 1 ELSE 0 END) AS low_stock_count
       FROM inventory_balances ib
       JOIN items i ON i.id = ib.item_id
       WHERE i.is_active = 1`
    )
    .get() as { total_inventory_npr: number; low_stock_count: number };

  // 5. Production Quantity in PCS & Dispatch Quantity in PCS
  const prodAgg = db
    .prepare(
      `SELECT COALESCE(SUM(produced_qty), 0) AS total_production_pcs
       FROM production_orders
       WHERE status = 'Completed' AND planned_date BETWEEN ? AND ?`
    )
    .get(dateFrom, dateTo) as { total_production_pcs: number };

  const dispAgg = db
    .prepare(
      `SELECT COALESCE(SUM(total_qty), 0) AS total_dispatch_pcs
       FROM dispatch
       WHERE status IN ('Confirmed', 'Delivered') AND dispatch_date BETWEEN ? AND ?`
    )
    .get(dateFrom, dateTo) as { total_dispatch_pcs: number };

  // Charts (All Date-Filtered from real DB records)
  const procurementChart = db
    .prepare(
      `SELECT po.po_date AS label,
              ROUND(SUM(po.total_amount * COALESCE(er.rate_to_npr, po.exchange_rate_npr)), 2) AS value_npr
       FROM purchase_orders po
       LEFT JOIN exchange_rates er ON er.currency_code = po.currency
       WHERE po.status != 'Cancelled' AND po.po_date BETWEEN ? AND ?
       GROUP BY po.po_date
       ORDER BY po.po_date ASC`
    )
    .all(dateFrom, dateTo);

  const dispatchChart = db
    .prepare(
      `SELECT dispatch_date AS label,
              ROUND(SUM(total_qty), 2) AS qty_pcs,
              ROUND(SUM(total_value_npr), 2) AS value_npr
       FROM dispatch
       WHERE dispatch_date BETWEEN ? AND ?
       GROUP BY dispatch_date
       ORDER BY dispatch_date ASC`
    )
    .all(dateFrom, dateTo);

  const productionByCategory = db
    .prepare(
      `SELECT c.category_type AS category,
              ROUND(SUM(pr.produced_qty), 2) AS qty_pcs
       FROM production_receipts pr
       JOIN items i ON i.id = pr.item_id
       JOIN categories c ON c.id = i.category_id
       WHERE pr.receipt_date BETWEEN ? AND ?
       GROUP BY c.category_type`
    )
    .all(dateFrom, dateTo);

  const tenderAnalysisByItem = db
    .prepare(
      `SELECT ti.item_name AS item_name,
              ROUND(SUM(ti.quantity), 2) AS total_qty,
              ROUND(SUM(ti.amount), 2) AS total_amount,
              SUM(CASE WHEN t.tender_result = 'Win' THEN ti.amount ELSE 0 END) AS won_amount
       FROM tender_items ti
       JOIN tenders t ON t.id = ti.tender_id
       WHERE t.publication_date BETWEEN ? AND ?
       GROUP BY ti.item_name
       ORDER BY total_amount DESC
       LIMIT 8`
    )
    .all(dateFrom, dateTo);

  const recentPurchaseItems = db
    .prepare(
      `SELECT po.po_number, po.po_date, s.name AS supplier_name,
              i.item_code, i.item_name, poi.ordered_qty, u.symbol AS unit_symbol,
              po.currency, poi.line_total,
              ROUND(poi.line_total * COALESCE(er.rate_to_npr, po.exchange_rate_npr), 2) AS line_total_npr
       FROM purchase_order_items poi
       JOIN purchase_orders po ON po.id = poi.po_id
       JOIN suppliers s ON s.id = po.supplier_id
       JOIN items i ON i.id = poi.item_id
       JOIN units u ON u.id = poi.unit_id
       LEFT JOIN exchange_rates er ON er.currency_code = po.currency
       WHERE po.po_date BETWEEN ? AND ?
       ORDER BY po.po_date DESC, po.created_at DESC
       LIMIT 8`
    )
    .all(dateFrom, dateTo);

  const lowStockItems = getStockBalances({ db, lowStockOnly: true });

  const recentTransactions = db
    .prepare(
      `SELECT t.txn_number, t.txn_date, t.txn_type, t.reference_number,
              i.item_code, i.item_name, w.name AS warehouse_name,
              t.in_qty, t.out_qty, t.total_value_npr
       FROM inventory_transactions t
       JOIN items i ON i.id = t.item_id
       JOIN warehouses w ON w.id = t.warehouse_id
       ORDER BY t.txn_date DESC, t.created_at DESC
       LIMIT 10`
    )
    .all();

  return {
    kpis: {
      totalPoValueNpr: Number((poAgg.total_po_npr || 0).toFixed(2)),
      pendingPoCount: poAgg.pending_po_count || 0,
      outstandingSupplierPaymentsNpr: Number((payAgg.outstanding_supplier_npr || 0).toFixed(2)),
      outstandingCustomerPaymentsNpr: Number((payAgg.outstanding_customer_npr || 0).toFixed(2)),
      indiaShipmentsInTransit: shipAgg.india_in_transit || 0,
      thirdCountryShipmentsInTransit: shipAgg.third_country_in_transit || 0,
      totalInventoryValueNpr: Number((invAgg.total_inventory_npr || 0).toFixed(2)),
      lowStockCount: invAgg.low_stock_count || 0,
      productionQtyPcs: Number((prodAgg.total_production_pcs || 0).toFixed(2)),
      dispatchQtyPcs: Number((dispAgg.total_dispatch_pcs || 0).toFixed(2)),
    },
    charts: {
      procurementChart,
      dispatchChart,
      productionByCategory,
      tenderAnalysisByItem,
    },
    recentPurchaseItems,
    lowStockItems,
    recentTransactions,
  };
}

export function generateReport(
  reportType: string,
  filters: {
    dateFrom?: string;
    dateTo?: string;
    itemId?: string;
    supplierId?: string;
    categoryType?: string;
    warehouseId?: string;
  }
) {
  const db = getDb();
  const dateFrom = filters.dateFrom || '2020-01-01';
  const dateTo = filters.dateTo || '2099-12-31';

  switch (reportType) {
    case 'purchase-orders': {
      const conds = ['po.po_date BETWEEN ? AND ?'];
      const args: unknown[] = [dateFrom, dateTo];
      if (filters.supplierId) {
        conds.push('po.supplier_id = ?');
        args.push(filters.supplierId);
      }
      return db
        .prepare(
          `SELECT po.po_number, po.po_date, s.name AS supplier_name, po.currency,
                  po.total_amount, ROUND(po.total_amount * COALESCE(er.rate_to_npr, po.exchange_rate_npr), 2) AS total_npr,
                  po.incoterms, po.expected_delivery_date, po.status
           FROM purchase_orders po
           JOIN suppliers s ON s.id = po.supplier_id
           LEFT JOIN exchange_rates er ON er.currency_code = po.currency
           WHERE ${conds.join(' AND ')}
           ORDER BY po.po_date DESC`
        )
        .all(...args);
    }

    case 'supplier-comparisons': {
      const conds = ['q.quotation_date BETWEEN ? AND ?'];
      const args: unknown[] = [dateFrom, dateTo];
      if (filters.supplierId) {
        conds.push('q.supplier_id = ?');
        args.push(filters.supplierId);
      }
      if (filters.itemId) {
        conds.push('qi.item_id = ?');
        args.push(filters.itemId);
      }
      return db
        .prepare(
          `SELECT ind.indent_number, q.quotation_number, q.quotation_date, s.name AS supplier_name,
                  i.item_code, i.item_name, qi.quantity, u.symbol AS unit, q.currency, qi.unit_price,
                  ROUND(qi.unit_price * COALESCE(er.rate_to_npr, 1), 2) AS unit_price_npr,
                  ROUND(qi.line_total * COALESCE(er.rate_to_npr, 1), 2) AS line_total_npr,
                  q.incoterms, q.status
           FROM quotation_items qi
           JOIN quotations q ON q.id = qi.quotation_id
           JOIN indents ind ON ind.id = q.indent_id
           JOIN suppliers s ON s.id = q.supplier_id
           JOIN items i ON i.id = qi.item_id
           JOIN units u ON u.id = qi.unit_id
           LEFT JOIN exchange_rates er ON er.currency_code = q.currency
           WHERE ${conds.join(' AND ')}
           ORDER BY ind.indent_number, unit_price_npr ASC`
        )
        .all(...args);
    }

    case 'import-shipments': {
      const conds = ['sh.etd BETWEEN ? AND ?'];
      const args: unknown[] = [dateFrom, dateTo];
      if (filters.supplierId) {
        conds.push('sh.supplier_id = ?');
        args.push(filters.supplierId);
      }
      return db
        .prepare(
          `SELECT sh.shipment_number, po.po_number, s.name AS supplier_name, sh.origin_region,
                  ff.name AS forwarder_name, sh.shipping_line, sh.pol, sh.pod, sh.bl_awb_number,
                  sh.etd, sh.eta, sh.customs_clearance_status, sh.approx_freight_npr,
                  (po.total_amount_npr + sh.approx_freight_npr + sh.customs_duty_npr + sh.other_landing_cost_npr) AS landed_cost_npr,
                  sh.shipment_status
           FROM shipments sh
           JOIN purchase_orders po ON po.id = sh.po_id
           JOIN suppliers s ON s.id = sh.supplier_id
           JOIN freight_forwarders ff ON ff.id = sh.freight_forwarder_id
           WHERE ${conds.join(' AND ')}
           ORDER BY sh.etd DESC`
        )
        .all(...args);
    }

    case 'lc-tt-payments': {
      const conds = ['p.payment_date BETWEEN ? AND ?'];
      const args: unknown[] = [dateFrom, dateTo];
      if (filters.supplierId) {
        conds.push('p.supplier_id = ?');
        args.push(filters.supplierId);
      }
      return db
        .prepare(
          `SELECT p.payment_number, p.payment_direction, po.po_number,
                  COALESCE(s.name, c.name) AS party_name, b.name AS bank_name,
                  p.payment_type, p.lc_number, p.currency, p.amount, p.amount_npr,
                  p.payment_date, p.maturity_date, p.status
           FROM payments p
           LEFT JOIN purchase_orders po ON po.id = p.po_id
           LEFT JOIN suppliers s ON s.id = p.supplier_id
           LEFT JOIN customers c ON c.id = p.customer_id
           LEFT JOIN banks b ON b.id = p.bank_id
           WHERE ${conds.join(' AND ')}
           ORDER BY p.payment_date DESC`
        )
        .all(...args);
    }

    case 'stock-balances':
      return getStockBalances({
        db,
        warehouseId: filters.warehouseId,
        categoryType: filters.categoryType,
      });

    case 'inventory-ledger':
      return getInventoryLedger({
        db,
        itemId: filters.itemId,
        warehouseId: filters.warehouseId,
        dateFrom,
        dateTo,
      });

    case 'production-reports': {
      const conds = ['po.planned_date BETWEEN ? AND ?'];
      const args: unknown[] = [dateFrom, dateTo];
      if (filters.itemId) {
        conds.push('po.finished_item_id = ?');
        args.push(filters.itemId);
      }
      if (filters.warehouseId) {
        conds.push('po.warehouse_id = ?');
        args.push(filters.warehouseId);
      }
      return db
        .prepare(
          `SELECT po.prod_order_number, po.planned_date, i.item_code, i.item_name,
                  w.name AS warehouse_name, po.batch_number, po.planned_qty, po.produced_qty,
                  po.rejected_qty, po.wastage_qty, po.efficiency_pct, po.total_production_cost, po.status
           FROM production_orders po
           JOIN items i ON i.id = po.finished_item_id
           JOIN warehouses w ON w.id = po.warehouse_id
           WHERE ${conds.join(' AND ')}
           ORDER BY po.planned_date DESC`
        )
        .all(...args);
    }

    case 'dispatch-reports': {
      const conds = ['d.dispatch_date BETWEEN ? AND ?'];
      const args: unknown[] = [dateFrom, dateTo];
      if (filters.itemId) {
        conds.push('di.item_id = ?');
        args.push(filters.itemId);
      }
      if (filters.warehouseId) {
        conds.push('d.warehouse_id = ?');
        args.push(filters.warehouseId);
      }
      return db
        .prepare(
          `SELECT d.dispatch_number, d.dispatch_date, d.delivery_challan_number,
                  c.name AS customer_name, w.name AS warehouse_name,
                  i.item_code, i.item_name, di.quantity, di.unit_rate, di.total_value_npr,
                  d.vehicle_number, d.driver_name, d.status
           FROM dispatch_items di
           JOIN dispatch d ON d.id = di.dispatch_id
           JOIN customers c ON c.id = d.customer_id
           JOIN warehouses w ON w.id = d.warehouse_id
           JOIN items i ON i.id = di.item_id
           WHERE ${conds.join(' AND ')}
           ORDER BY d.dispatch_date DESC`
        )
        .all(...args);
    }

    case 'tender-tracking':
      return db
        .prepare(
          `SELECT tender_number, tender_name,
                  COALESCE(NULLIF(item_category, ''), 'Others') AS item_category,
                  item_name, unit, quantity, rate_incl_vat, amount,
                  muchulka_status, loi_status, loi_attachment_name,
                  loa_status, loa_attachment_name,
                  pg_status, pg_attachment_name,
                  sample_submission_status, sample_attachment_name,
                  production_status, dispatch_status, dispatch_date, dispatch_attachment_name
           FROM tender_tracking
           WHERE last_submission_date BETWEEN ? AND ?
           ORDER BY last_submission_date DESC`
        )
        .all(dateFrom, dateTo);

    case 'monthly-procurement':
      return db
        .prepare(
          `SELECT strftime('%Y-%m', po.po_date) AS month,
                  COUNT(DISTINCT po.id) AS po_count,
                  s.name AS supplier_name,
                  ROUND(SUM(po.total_amount * COALESCE(er.rate_to_npr, po.exchange_rate_npr)), 2) AS total_npr
           FROM purchase_orders po
           JOIN suppliers s ON s.id = po.supplier_id
           LEFT JOIN exchange_rates er ON er.currency_code = po.currency
           WHERE po.status != 'Cancelled' AND po.po_date BETWEEN ? AND ?
           GROUP BY month, s.id
           ORDER BY month DESC, total_npr DESC`
        )
        .all(dateFrom, dateTo);

    case 'tender-gov-publications':
    case 'tender-eligibility-analysis':
    case 'tender-bid-participation':
    case 'tender-win-loss':
    case 'tender-performance':
    case 'tender-competitor-analysis':
      return generateTenderManagementReport(reportType, filters).rows;

    default:
      return [];
  }
}

export interface TenderReportFilters {
  dateFrom?: string;
  dateTo?: string;
  fiscalYear?: string;
  month?: string;
  productCategory?: string;
  tenderType?: string;
  province?: string;
  district?: string;
  municipality?: string;
  organizationName?: string;
  tenderStatus?: string;
  eligibilityStatus?: string;
  bidResult?: string;
}

export const TENDER_REPORT_TYPES = [
  'tender-gov-publications',
  'tender-eligibility-analysis',
  'tender-bid-participation',
  'tender-win-loss',
  'tender-performance',
  'tender-competitor-analysis',
] as const;

export function getTenderReportFilterOptions() {
  const db = getDb();
  const distinct = (sql: string) =>
    (db.prepare(sql).all() as Array<{ val: string | null }>).map((r) => r.val).filter((v): v is string => Boolean(v && v.trim()));

  const dbCategories = distinct(
    "SELECT DISTINCT COALESCE(NULLIF(t.product_category, ''), gr.product_category) AS val FROM tenders t LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id WHERE COALESCE(NULLIF(t.product_category, ''), gr.product_category) IS NOT NULL ORDER BY val ASC"
  );
  const mergedCategories = Array.from(new Set<string>([...TENDER_ITEM_CATEGORIES, ...dbCategories]));

  return {
    fiscalYears: distinct("SELECT DISTINCT fiscal_year AS val FROM tenders WHERE fiscal_year IS NOT NULL AND fiscal_year != '' ORDER BY val DESC"),
    productCategories: mergedCategories,
    tenderTypes: ['BOQ', 'SOR'],
    provinces: distinct(
      "SELECT DISTINCT COALESCE(NULLIF(t.province, ''), gr.province) AS val FROM tenders t LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id WHERE COALESCE(NULLIF(t.province, ''), gr.province) IS NOT NULL ORDER BY val ASC"
    ),
    districts: distinct(
      "SELECT DISTINCT COALESCE(NULLIF(t.district, ''), gr.district) AS val FROM tenders t LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id WHERE COALESCE(NULLIF(t.district, ''), gr.district) IS NOT NULL ORDER BY val ASC"
    ),
    municipalities: distinct(
      "SELECT DISTINCT COALESCE(NULLIF(t.municipality, ''), gr.municipality) AS val FROM tenders t LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id WHERE COALESCE(NULLIF(t.municipality, ''), gr.municipality) IS NOT NULL ORDER BY val ASC"
    ),
    organizations: distinct(
      "SELECT DISTINCT organization_name AS val FROM tenders WHERE organization_name IS NOT NULL AND organization_name != '' ORDER BY val ASC"
    ),
    tenderStatuses: [
      'Published',
      'Identified',
      'Eligibility Review',
      'Approved',
      'Bid Preparation',
      'Submitted',
      'Under Evaluation',
      'Won',
      'Lost',
      'Cancelled',
    ],
    eligibilityStatuses: [
      'Potentially Eligible',
      'Not Eligible',
      'Manual Verification Required',
      'Approved for Participation',
      'Not Selected',
    ],
    bidResults: ['Pending', 'Under Evaluation', 'Won', 'Lost', 'Cancelled'],
  };
}

interface JoinedTenderReportRow {
  id: string;
  tender_number: string;
  ifb_number: string | null;
  govt_tender_id: string | null;
  tender_type: string;
  tender_name: string;
  organization_name: string;
  source_type: string;
  publication_date: string;
  submission_deadline: string;
  fiscal_year: string | null;
  province: string | null;
  district: string | null;
  municipality: string | null;
  product_category: string | null;
  estimated_budget: number | null;
  lifecycle_status: string;
  notice_status: string | null;
  auto_recommendation: string | null;
  eligibility_status: string | null;
  matched_products_json: string | null;
  missing_docs_json: string | null;
  elig_non_part_reason: string | null;
  responsible_employee_name: string | null;
  bid_prep_status: string | null;
  bid_submission_status: string | null;
  bid_item_name: string | null;
  bid_unit_name: string | null;
  bid_quantity: number;
  bid_rate_excl_vat: number;
  bid_status: string;
  submission_date: string | null;
  quoted_bid_amount: number;
  bid_security_amount: number;
  bid_security_status: string;
  bid_non_part_reason: string | null;
  result_status: string;
  winning_bidder: string | null;
  contract_award_amount: number | null;
  award_date: string | null;
  is_publicly_disclosed: number;
  loss_reason: string | null;
  result_data_source: string | null;
  data_source_file_name: string | null;
  source_url: string | null;
}

function queryFilteredTendersForReport(filters: TenderReportFilters): JoinedTenderReportRow[] {
  const db = getDb();
  const conds: string[] = ['1=1'];
  const args: unknown[] = [];

  if (filters.dateFrom) {
    conds.push('t.publication_date >= ?');
    args.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    conds.push('t.publication_date <= ?');
    args.push(filters.dateTo);
  }
  if (filters.fiscalYear) {
    conds.push('t.fiscal_year = ?');
    args.push(filters.fiscalYear);
  }
  if (filters.month) {
    conds.push("strftime('%Y-%m', t.publication_date) = ?");
    args.push(filters.month);
  }
  if (filters.productCategory) {
    conds.push("COALESCE(NULLIF(t.product_category, ''), gr.product_category, 'Others') = ?");
    args.push(filters.productCategory);
  }
  if (filters.tenderType) {
    conds.push("UPPER(COALESCE(NULLIF(t.tender_type, ''), gr.tender_type, 'BOQ')) = UPPER(?)");
    args.push(filters.tenderType);
  }
  if (filters.province) {
    conds.push("COALESCE(NULLIF(t.province, ''), gr.province) = ?");
    args.push(filters.province);
  }
  if (filters.district) {
    conds.push("COALESCE(NULLIF(t.district, ''), gr.district) = ?");
    args.push(filters.district);
  }
  if (filters.municipality) {
    conds.push("COALESCE(NULLIF(t.municipality, ''), gr.municipality) = ?");
    args.push(filters.municipality);
  }
  if (filters.organizationName) {
    conds.push('t.organization_name = ?');
    args.push(filters.organizationName);
  }
  if (filters.tenderStatus) {
    conds.push('COALESCE(tb.lifecycle_status, t.lifecycle_status) = ?');
    args.push(filters.tenderStatus);
  }
  if (filters.eligibilityStatus) {
    conds.push("COALESCE(te.eligibility_status, 'Manual Verification Required') = ?");
    args.push(filters.eligibilityStatus);
  }
  if (filters.bidResult) {
    conds.push("COALESCE(tr.result_status, 'Pending') = ?");
    args.push(filters.bidResult);
  }

  const rows = db
    .prepare(
      `SELECT
        t.id,
        t.tender_number,
        COALESCE(NULLIF(t.ifb_number, ''), NULLIF(t.govt_tender_id, ''), gr.govt_tender_id) AS ifb_number,
        t.govt_tender_id,
        COALESCE(NULLIF(t.tender_type, ''), NULLIF(gr.tender_type, ''), 'BOQ') AS tender_type,
        t.tender_name,
        t.organization_name,
        t.source_type,
        t.publication_date,
        t.submission_deadline,
        t.fiscal_year,
        COALESCE(NULLIF(t.province, ''), gr.province) AS province,
        COALESCE(NULLIF(t.district, ''), gr.district) AS district,
        COALESCE(NULLIF(t.municipality, ''), gr.municipality) AS municipality,
        COALESCE(NULLIF(t.product_category, ''), gr.product_category) AS product_category,
        COALESCE(t.estimated_budget, gr.estimated_budget) AS estimated_budget,
        COALESCE(tb.lifecycle_status, t.lifecycle_status) AS lifecycle_status,
        gr.notice_status,
        te.auto_recommendation,
        COALESCE(te.eligibility_status, 'Manual Verification Required') AS eligibility_status,
        te.matched_products_json,
        te.missing_docs_json,
        te.non_participation_reason AS elig_non_part_reason,
        tb.responsible_employee_name,
        COALESCE(tb.bid_prep_status, 'Not Started') AS bid_prep_status,
        COALESCE(tb.bid_submission_status, 'Pending') AS bid_submission_status,
        tb.bid_item_name,
        tb.bid_unit_name,
        COALESCE(tb.bid_quantity, 0) AS bid_quantity,
        COALESCE(tb.bid_rate_excl_vat, 0) AS bid_rate_excl_vat,
        COALESCE(NULLIF(tb.bid_status, ''), CASE WHEN tb.bid_submission_status = 'Submitted' THEN 'Bided' ELSE 'Pending' END) AS bid_status,
        tb.submission_date,
        COALESCE(tb.quoted_bid_amount, 0) AS quoted_bid_amount,
        COALESCE(tb.bid_security_amount, t.bid_security_amount, 0) AS bid_security_amount,
        COALESCE(tb.bid_security_status, t.bid_security_status, 'Pending') AS bid_security_status,
        tb.non_participation_reason AS bid_non_part_reason,
        COALESCE(tr.result_status, CASE WHEN t.tender_result='Win' THEN 'Won' WHEN t.tender_result='Lose' THEN 'Lost' ELSE 'Pending' END) AS result_status,
        tr.winning_bidder,
        tr.contract_award_amount,
        tr.award_date,
        COALESCE(tr.is_publicly_disclosed, 0) AS is_publicly_disclosed,
        tr.loss_reason,
        tr.data_source AS result_data_source,
        tr.data_source_file_name,
        COALESCE(t.source_url, gr.source_url) AS source_url
       FROM tenders t
       LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id
       LEFT JOIN tender_eligibility te ON te.tender_id = t.id
       LEFT JOIN tender_bids tb ON tb.tender_id = t.id
       LEFT JOIN tender_results tr ON tr.tender_id = t.id
       WHERE ${conds.join(' AND ')}
       ORDER BY t.publication_date DESC, t.created_at DESC`
    )
    .all(...args) as JoinedTenderReportRow[];

  return rows.map((r) => ({
    ...r,
    product_category:
      r.product_category && (TENDER_ITEM_CATEGORIES as readonly string[]).includes(r.product_category)
        ? r.product_category
        : detectTenderItemCategory(`${r.tender_name} ${r.product_category || ''}`),
  }));
}

function groupCount(
  rows: JoinedTenderReportRow[],
  keyFn: (r: JoinedTenderReportRow) => string,
  extraFn?: (items: JoinedTenderReportRow[]) => Record<string, string | number>
): Array<Record<string, string | number>> {
  const map = new Map<string, JoinedTenderReportRow[]>();
  for (const r of rows) {
    const k = keyFn(r) || 'Unspecified';
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(r);
  }
  return Array.from(map.entries())
    .map(([label, items]) => ({
      group: label,
      count: items.length,
      ...(extraFn ? extraFn(items) : {}),
    }))
    .sort((a, b) => Number(b.count) - Number(a.count));
}

function parseMatchedList(raw: string | null): string {
  if (!raw) return '—';
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.length > 0 ? arr.join(', ') : '—';
  } catch {
    return '—';
  }
}

export function generateTenderManagementReport(
  reportType: string,
  filters: TenderReportFilters
): {
  reportType: string;
  title: string;
  summary: Array<{ label: string; value: string | number }>;
  breakdowns: Array<{ title: string; rows: Array<Record<string, string | number>> }>;
  rows: Array<Record<string, unknown>>;
} {
  const all = queryFilteredTendersForReport(filters);

  switch (reportType) {
    case 'tender-gov-publications': {
      const totalBudget = all.reduce((s, r) => s + Number(r.estimated_budget || 0), 0);
      const govtSynced = all.filter((r) => r.source_type !== 'MANUAL').length;
      const boqCount = all.filter((r) => r.tender_type === 'BOQ').length;
      const sorCount = all.filter((r) => r.tender_type === 'SOR').length;
      return {
        reportType,
        title: 'Government Tender Publication Report',
        summary: [
          { label: 'Total Published Tenders', value: all.length },
          { label: 'BOQ / SOR Tenders', value: `${boqCount} BOQ / ${sorCount} SOR` },
          { label: 'PPMO / Imported Notices', value: govtSynced },
          { label: 'Manual ERP Entries', value: all.length - govtSynced },
          { label: 'Disclosed Est. Budget (NPR)', value: Number(totalBudget.toFixed(2)) },
        ],
        breakdowns: [
          { title: 'Item Category-wise Summary', rows: groupCount(all, (r) => r.product_category || 'Others') },
          { title: 'Tender Type (BOQ / SOR) Summary', rows: groupCount(all, (r) => r.tender_type || 'BOQ') },
          { title: 'Month-wise Summary', rows: groupCount(all, (r) => r.publication_date?.slice(0, 7) || 'Unknown') },
          { title: 'Fiscal Year Summary', rows: groupCount(all, (r) => r.fiscal_year || r.publication_date?.slice(0, 4) || 'Unknown') },
          {
            title: 'Province / District / Municipality Summary',
            rows: groupCount(all, (r) => [r.province, r.district, r.municipality].filter(Boolean).join(' / ') || 'Unspecified'),
          },
          { title: 'Procuring Entity-wise Summary', rows: groupCount(all, (r) => r.organization_name) },
        ],
        rows: all.map((r) => ({
          tender_number: r.tender_number,
          ifb_number: r.ifb_number || '—',
          tender_type: r.tender_type || 'BOQ',
          title: r.tender_name,
          procuring_entity: r.organization_name,
          province: r.province || '—',
          district: r.district || '—',
          municipality: r.municipality || '—',
          item_category: r.product_category || 'Others',
          fiscal_year: r.fiscal_year || '—',
          publication_date: r.publication_date,
          submission_deadline: r.submission_deadline,
          estimated_budget_npr: r.estimated_budget ?? null,
          source: r.source_type,
          status: r.lifecycle_status,
        })),
      };
    }

    case 'tender-eligibility-analysis': {
      const pot = all.filter((r) => r.eligibility_status === 'Potentially Eligible').length;
      const approved = all.filter((r) => r.eligibility_status === 'Approved for Participation').length;
      const notElig = all.filter((r) => r.eligibility_status === 'Not Eligible').length;
      const manual = all.filter((r) => r.eligibility_status === 'Manual Verification Required').length;
      const skippedNonBid = all.filter(
        (r) => r.eligibility_status === 'Not Selected' || r.bid_submission_status === 'Not Participated'
      ).length;

      return {
        reportType,
        title: 'Eligibility Analysis Report',
        summary: [
          { label: 'Potentially Eligible', value: pot },
          { label: 'Approved for Participation', value: approved },
          { label: 'Manual Verification Pending', value: manual },
          { label: 'Not Eligible', value: notElig },
          { label: 'Skipped / Non-Bid Tenders', value: skippedNonBid },
        ],
        breakdowns: [
          { title: 'By Eligibility Status', rows: groupCount(all, (r) => r.eligibility_status || 'Manual Verification Required') },
          { title: 'By Item Category', rows: groupCount(all, (r) => r.product_category || 'Others') },
          { title: 'By Tender Type (BOQ / SOR)', rows: groupCount(all, (r) => r.tender_type || 'BOQ') },
        ],
        rows: all.map((r) => ({
          tender_number: r.tender_number,
          ifb_number: r.ifb_number || '—',
          tender_type: r.tender_type || 'BOQ',
          title: r.tender_name,
          procuring_entity: r.organization_name,
          item_category: r.product_category || 'Others',
          matched_products: parseMatchedList(r.matched_products_json),
          auto_recommendation: r.auto_recommendation || 'Manual Verification Required',
          eligibility_status: r.eligibility_status || 'Manual Verification Required',
          missing_documents: parseMatchedList(r.missing_docs_json),
          participation_status:
            r.bid_submission_status === 'Not Participated' || r.eligibility_status === 'Not Selected'
              ? 'Non-Bid (Skipped)'
              : r.bid_submission_status,
          non_participation_reason: r.bid_non_part_reason || r.elig_non_part_reason || '—',
        })),
      };
    }

    case 'tender-bid-participation': {
      const bidedRows = all.filter((r) => r.bid_status === 'Bided' || r.bid_submission_status === 'Submitted');
      const approvedQueue = all.filter(
        (r) =>
          r.eligibility_status === 'Approved for Participation' ||
          r.bid_status === 'Bided' ||
          r.bid_submission_status === 'Submitted' ||
          r.quoted_bid_amount > 0
      );
      const pendingCount = approvedQueue.filter((r) => r.bid_status !== 'Bided' && r.bid_submission_status !== 'Submitted').length;
      const withdrawnCount = all.filter((r) => r.bid_submission_status === 'Withdrawn').length;
      const totalQuoted = bidedRows.reduce((s, r) => s + Number(r.quoted_bid_amount || 0), 0);
      const totalSecurity = bidedRows.reduce((s, r) => s + Number(r.bid_security_amount || 0), 0);

      return {
        reportType,
        title: 'Company Bid Participation Report',
        summary: [
          { label: 'Bided Tenders', value: bidedRows.length },
          { label: 'Pending Bid Entry', value: pendingCount },
          { label: 'Withdrawn Bids', value: withdrawnCount },
          { label: 'Total Quoted Value excl. VAT (NPR)', value: Number(totalQuoted.toFixed(2)) },
          { label: 'Total Bid Security (NPR)', value: Number(totalSecurity.toFixed(2)) },
        ],
        breakdowns: [
          {
            title: 'Item Category-wise Participation',
            rows: groupCount(bidedRows, (r) => r.product_category || 'Others', (items) => ({
              quoted_npr: Number(items.reduce((s, x) => s + Number(x.quoted_bid_amount || 0), 0).toFixed(2)),
            })),
          },
          {
            title: 'Entity-wise Participation',
            rows: groupCount(bidedRows, (r) => r.organization_name, (items) => ({
              quoted_npr: Number(items.reduce((s, x) => s + Number(x.quoted_bid_amount || 0), 0).toFixed(2)),
            })),
          },
        ],
        rows: approvedQueue.map((r) => ({
          tender_number: r.tender_number,
          ifb_number: r.ifb_number || '—',
          tender_type: r.tender_type || 'BOQ',
          title: r.tender_name,
          procuring_entity: r.organization_name,
          item_category: r.product_category || 'Others',
          bid_item_name: r.bid_item_name || '—',
          bid_unit: r.bid_unit_name || '—',
          bid_quantity: Number(r.bid_quantity || 0),
          bid_rate_excl_vat_npr: Number(r.bid_rate_excl_vat || 0),
          quoted_bid_amount_excl_vat_npr: Number(r.quoted_bid_amount || 0),
          bid_status: r.bid_status || 'Pending',
          bid_security_amount_npr: Number(r.bid_security_amount || 0),
          result_status: r.result_status,
        })),
      };
    }

    case 'tender-win-loss': {
      const won = all.filter((r) => r.result_status === 'Won');
      const lost = all.filter((r) => r.result_status === 'Lost');
      const evalCount = all.filter((r) => r.result_status === 'Under Evaluation' || r.result_status === 'Pending').length;
      const cancelled = all.filter((r) => r.result_status === 'Cancelled').length;
      const awardedSum = won.reduce((s, r) => s + Number(r.contract_award_amount ?? r.quoted_bid_amount ?? 0), 0);

      return {
        reportType,
        title: 'Tender Winning & Losing Report',
        summary: [
          { label: 'Won Tenders', value: won.length },
          { label: 'Lost Tenders', value: lost.length },
          { label: 'Under Evaluation / Pending', value: evalCount },
          { label: 'Cancelled', value: cancelled },
          { label: 'Total Won Value (NPR)', value: Number(awardedSum.toFixed(2)) },
        ],
        breakdowns: [
          { title: 'Result Status Breakdown', rows: groupCount(all, (r) => r.result_status) },
          { title: 'Won Tenders by Category', rows: groupCount(won, (r) => r.product_category || 'Others') },
          {
            title: 'Recorded Loss Reasons',
            rows: groupCount(lost, (r) => r.loss_reason || 'Not recorded'),
          },
        ],
        rows: all.map((r) => ({
          tender_number: r.tender_number,
          ifb_number: r.ifb_number || '—',
          tender_type: r.tender_type || 'BOQ',
          title: r.tender_name,
          procuring_entity: r.organization_name,
          item_category: r.product_category || 'Others',
          item_name: r.bid_item_name || '—',
          quoted_bid_npr: Number(r.quoted_bid_amount || 0),
          result_status: r.result_status,
          winning_bidder: r.is_publicly_disclosed || r.result_status === 'Won' ? r.winning_bidder || 'Not Disclosed' : 'Not Disclosed',
          contract_award_npr:
            r.is_publicly_disclosed || r.result_status === 'Won'
              ? r.contract_award_amount ?? null
              : null,
          award_date: r.award_date || '—',
          loss_reason: r.loss_reason || '—',
          data_source_attachment: r.data_source_file_name || '—',
          data_source: r.result_data_source || r.source_type,
        })),
      };
    }

    case 'tender-performance': {
      const eligible = all.filter((r) =>
        ['Potentially Eligible', 'Approved for Participation'].includes(r.eligibility_status || '')
      );
      const submitted = all.filter((r) => r.bid_status === 'Bided' || r.bid_submission_status === 'Submitted');
      const won = all.filter((r) => r.result_status === 'Won');
      const decided = all.filter((r) => r.result_status === 'Won' || r.result_status === 'Lost');
      const participationPct = eligible.length > 0 ? Number(((submitted.length / eligible.length) * 100).toFixed(1)) : 0;
      const winPct = decided.length > 0 ? Number(((won.length / decided.length) * 100).toFixed(1)) : 0;
      const totalQuoted = submitted.reduce((s, r) => s + Number(r.quoted_bid_amount || 0), 0);
      const totalAwarded = won.reduce((s, r) => s + Number(r.contract_award_amount ?? r.quoted_bid_amount ?? 0), 0);

      const monthlyTrend = groupCount(all, (r) => r.publication_date?.slice(0, 7) || 'Unknown', (items) => {
        const sub = items.filter((x) => x.bid_status === 'Bided' || x.bid_submission_status === 'Submitted').length;
        const w = items.filter((x) => x.result_status === 'Won').length;
        const l = items.filter((x) => x.result_status === 'Lost').length;
        return {
          submitted: sub,
          won: w,
          lost: l,
          win_rate_pct: w + l > 0 ? Number(((w / (w + l)) * 100).toFixed(1)) : 0,
        };
      });

      const byProduct = groupCount(all, (r) => r.product_category || 'Others', (items) => {
        const sub = items.filter((x) => x.bid_status === 'Bided' || x.bid_submission_status === 'Submitted').length;
        const w = items.filter((x) => x.result_status === 'Won').length;
        const l = items.filter((x) => x.result_status === 'Lost').length;
        return {
          submitted: sub,
          won: w,
          lost: l,
          win_rate_pct: w + l > 0 ? Number(((w / (w + l)) * 100).toFixed(1)) : 0,
          awarded_npr: Number(
            items
              .filter((x) => x.result_status === 'Won')
              .reduce((s, x) => s + Number(x.contract_award_amount ?? x.quoted_bid_amount ?? 0), 0)
              .toFixed(2)
          ),
        };
      });

      const byType = groupCount(all, (r) => r.tender_type || 'BOQ', (items) => {
        const w = items.filter((x) => x.result_status === 'Won').length;
        return {
          bided: items.filter((x) => x.bid_status === 'Bided' || x.bid_submission_status === 'Submitted').length,
          won: w,
        };
      });

      return {
        reportType,
        title: 'Tender Performance Report',
        summary: [
          { label: 'Total Eligible Tenders', value: eligible.length },
          { label: 'Participation Rate (%)', value: `${participationPct}%` },
          { label: 'Bid Success Rate (%)', value: `${winPct}%` },
          { label: 'Total Quoted Value (NPR)', value: Number(totalQuoted.toFixed(2)) },
          { label: 'Total Awarded Value (NPR)', value: Number(totalAwarded.toFixed(2)) },
        ],
        breakdowns: [
          { title: 'Monthly Trend', rows: monthlyTrend },
          { title: 'Category-wise Success Rate', rows: byProduct },
          { title: 'BOQ / SOR Performance', rows: byType },
        ],
        rows: byProduct.map((p) => ({
          item_category: p.group,
          total_tenders: p.count,
          bids_submitted: p.submitted,
          won: p.won,
          lost: p.lost,
          success_rate_pct: p.win_rate_pct,
          awarded_value_npr: p.awarded_npr,
        })),
      };
    }

    case 'tender-competitor-analysis': {
      // Strictly ONLY publicly disclosed winning records — never fabricate competitor names or prices!
      const disclosed = all.filter(
        (r) =>
          Boolean(r.is_publicly_disclosed) &&
          Boolean(r.winning_bidder?.trim()) &&
          !r.winning_bidder!.toLowerCase().includes('birat healthcare')
      );
      const totalDisclosedAward = disclosed.reduce((s, r) => s + Number(r.contract_award_amount || 0), 0);

      return {
        reportType,
        title: 'Competitor Analysis Report (Publicly Disclosed Awards Only)',
        summary: [
          { label: 'Publicly Disclosed Competitor Awards', value: disclosed.length },
          { label: 'Unique Winning Competitors', value: new Set(disclosed.map((d) => d.winning_bidder!)).size },
          { label: 'Total Disclosed Award Value (NPR)', value: Number(totalDisclosedAward.toFixed(2)) },
          { label: 'Note', value: 'Undisclosed prices are never estimated' },
        ],
        breakdowns: [
          {
            title: 'Winning Competitors Summary',
            rows: groupCount(disclosed, (r) => r.winning_bidder || 'Not Disclosed', (items) => ({
              awarded_npr: Number(items.reduce((s, x) => s + Number(x.contract_award_amount || 0), 0).toFixed(2)),
            })),
          },
          {
            title: 'Procuring Entity-wise Competitor Awards',
            rows: groupCount(disclosed, (r) => r.organization_name, (items) => ({
              awarded_npr: Number(items.reduce((s, x) => s + Number(x.contract_award_amount || 0), 0).toFixed(2)),
            })),
          },
        ],
        rows: disclosed.map((r) => ({
          tender_number: r.tender_number,
          ifb_number: r.ifb_number || '—',
          tender_type: r.tender_type || 'BOQ',
          title: r.tender_name,
          procuring_entity: r.organization_name,
          item_category: r.product_category || 'Others',
          winning_competitor: r.winning_bidder || 'Not Disclosed',
          public_award_amount_npr: r.contract_award_amount ?? null,
          our_quoted_bid_npr: r.quoted_bid_amount > 0 ? Number(r.quoted_bid_amount) : null,
          price_difference_npr:
            r.contract_award_amount !== null && r.contract_award_amount !== undefined && r.quoted_bid_amount > 0
              ? Number((r.quoted_bid_amount - r.contract_award_amount).toFixed(2))
              : null,
          award_date: r.award_date || '—',
          data_source_attachment: r.data_source_file_name || '—',
          data_source: r.result_data_source || r.source_type,
        })),
      };
    }

    default:
      return {
        reportType,
        title: 'Tender Report',
        summary: [],
        breakdowns: [],
        rows: [],
      };
  }
}

