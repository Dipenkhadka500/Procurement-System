import { getDb } from '../../../database/db.ts';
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
          `SELECT tender_number, tender_name, item_name, unit, quantity, rate_incl_vat, amount,
                  muchulka_status, loi_status, loa_status, pg_status, sample_submission_status,
                  production_status, dispatch_status, dispatch_date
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

    default:
      return [];
  }
}
