import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { formatCurrency, formatDate, todayIso } from '../../utils/formatters';

interface ShipmentRow {
  id: string;
  shipment_number: string;
  po_id: string;
  po_number: string;
  po_value_npr: number;
  supplier_name: string;
  forwarder_name: string;
  origin_region: 'India' | 'Third Country';
  shipping_line: string;
  pol: string;
  pod: string;
  container_number?: string;
  bl_awb_number: string;
  etd: string;
  eta: string;
  actual_departure_date?: string;
  actual_arrival_date?: string;
  customs_clearance_status: 'Pending' | 'In Process' | 'Cleared';
  approx_freight_npr: number;
  customs_duty_npr: number;
  other_landing_cost_npr: number;
  landed_cost_npr: number;
  shipment_status: 'Booked' | 'In Transit' | 'Arrived at Port' | 'Customs Clearance' | 'Delivered';
}

interface PoOption {
  id: string;
  po_number: string;
  supplier_name: string;
}

export const ShipmentsPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const navigate = useNavigate();

  const [rows, setRows] = useState<ShipmentRow[]>([]);
  const [pos, setPos] = useState<PoOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    poId: '',
    freightForwarderId: '',
    originRegion: 'India' as 'India' | 'Third Country',
    shippingLine: '',
    pol: '',
    pod: 'Birgunj ICD, Nepal',
    containerNumber: '',
    blAwbNumber: '',
    etd: todayIso(),
    eta: todayIso(),
    customsClearanceStatus: 'Pending' as 'Pending' | 'In Process' | 'Cleared',
    approxFreightNpr: 0,
    customsDutyNpr: 0,
    otherLandingCostNpr: 0,
    shipmentStatus: 'In Transit' as ShipmentRow['shipment_status'],
    remarks: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [sData, pData] = await Promise.all([
        apiGet<ShipmentRow[]>('/shipments'),
        apiGet<PoOption[]>('/purchase-orders'),
      ]);
      setRows(sData);
      setPos(pData);
    } catch (err) {
      notifyError('Failed to load shipments', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPost('/shipments', form);
      notifySuccess('Shipment Registered', 'Import logistics & landed cost tracking started');
      setModalOpen(false);
      loadData();
    } catch (err) {
      notifyError('Save failed', err instanceof Error ? err.message : '');
    }
  };

  const handleUpdate = async (
    id: string,
    patch: Partial<{ shipmentStatus: ShipmentRow['shipment_status']; customsClearanceStatus: ShipmentRow['customs_clearance_status'] }>
  ) => {
    try {
      await apiPatch(`/shipments/${id}`, patch);
      notifySuccess('Shipment Updated', 'Status synchronized');
      loadData();
    } catch (err) {
      notifyError('Update failed', err instanceof Error ? err.message : '');
    }
  };

  const columns: ColumnDef<ShipmentRow>[] = [
    {
      key: 'shipment_number',
      header: 'Shipment / PO Ref',
      sortable: true,
      sortValue: (s) => s.shipment_number,
      render: (s) => (
        <div>
          <span className="block font-mono text-xs font-semibold text-slate-900">{s.shipment_number}</span>
          {/* Clicking PO number navigates directly to that PO's detail view */}
          <button
            type="button"
            onClick={() => navigate(`/purchase-orders?poId=${s.po_id}`)}
            className="font-mono text-xs font-semibold text-cyan-700 hover:underline"
          >
            {s.po_number}
          </button>
        </div>
      ),
    },
    {
      key: 'route',
      header: 'Origin & Route',
      render: (s) => (
        <div className="text-xs">
          <span className="font-semibold text-slate-900">{s.origin_region}</span> · {s.pol} → {s.pod}
          <span className="block text-slate-500">
            {s.supplier_name} · Forwarder: {s.forwarder_name}
          </span>
        </div>
      ),
    },
    {
      key: 'vessel',
      header: 'Carrier / Container / BL',
      render: (s) => (
        <div className="text-xs">
          <span className="block font-medium text-slate-800">{s.shipping_line}</span>
          <span className="block font-mono text-slate-500">
            BL: {s.bl_awb_number} {s.container_number ? `· ${s.container_number}` : ''}
          </span>
        </div>
      ),
    },
    {
      key: 'dates',
      header: 'ETD / ETA',
      render: (s) => (
        <div className="font-mono text-xs">
          <span className="block text-slate-700">ETD: {formatDate(s.etd)}</span>
          <span className="block text-slate-900 font-semibold">ETA: {formatDate(s.eta)}</span>
        </div>
      ),
    },
    {
      key: 'landed',
      header: 'Freight / Landed Cost',
      align: 'right',
      render: (s) => (
        <div className="text-right font-mono text-xs">
          <span className="block text-slate-500">Frt: {formatCurrency(s.approx_freight_npr)}</span>
          <span className="block font-semibold text-slate-900">Landed: {formatCurrency(s.landed_cost_npr)}</span>
        </div>
      ),
    },
    {
      key: 'customs',
      header: 'Customs',
      render: (s) =>
        hasPermission('SHIPMENT_MANAGE') ? (
          <select
            value={s.customs_clearance_status}
            onChange={(e) =>
              handleUpdate(s.id, {
                customsClearanceStatus: e.target.value as ShipmentRow['customs_clearance_status'],
              })
            }
            className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
          >
            <option value="Pending">Pending</option>
            <option value="In Process">In Process</option>
            <option value="Cleared">Cleared</option>
          </select>
        ) : (
          <StatusBadge status={s.customs_clearance_status} />
        ),
    },
    {
      key: 'status',
      header: 'Shipment Status',
      render: (s) =>
        hasPermission('SHIPMENT_MANAGE') ? (
          <select
            value={s.shipment_status}
            onChange={(e) =>
              handleUpdate(s.id, {
                shipmentStatus: e.target.value as ShipmentRow['shipment_status'],
              })
            }
            className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium"
          >
            <option value="Booked">Booked</option>
            <option value="In Transit">In Transit</option>
            <option value="Arrived at Port">Arrived at Port</option>
            <option value="Customs Clearance">Customs Clearance</option>
            <option value="Delivered">Delivered</option>
          </select>
        ) : (
          <StatusBadge status={s.shipment_status} />
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Import Shipment Tracking"
        description="Monitor India & third-country consignments, container/BL tracking, customs clearance, and landed cost calculations."
        actions={
          hasPermission('SHIPMENT_MANAGE') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-700"
            >
              <Plus className="h-4 w-4" />
              New Shipment
            </button>
          )
        }
      />

      <DataTable
        data={rows}
        columns={columns}
        rowKey={(s) => s.id}
        loading={loading}
        searchPlaceholder="Search shipment #, PO #, BL, vessel..."
        dateFilter={{ getDate: (s) => s.etd, label: 'ETD' }}
        exportConfig={{
          fileName: 'import_shipments',
          title: 'Import Shipments',
          sheetName: 'Shipments',
          mapRow: (s) => ({
            'Shipment #': s.shipment_number,
            'PO #': s.po_number,
            Origin: s.origin_region,
            Supplier: s.supplier_name,
            Forwarder: s.forwarder_name,
            Carrier: s.shipping_line,
            'BL / AWB': s.bl_awb_number,
            POL: s.pol,
            POD: s.pod,
            ETD: formatDate(s.etd),
            ETA: formatDate(s.eta),
            'Freight (NPR)': s.approx_freight_npr,
            'Customs Duty (NPR)': s.customs_duty_npr,
            'Landed Cost (NPR)': s.landed_cost_npr,
            Customs: s.customs_clearance_status,
            Status: s.shipment_status,
          }),
        }}
      />

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Register Import Shipment">
        <form onSubmit={handleSave} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Purchase Order</label>
            <select required value={form.poId} onChange={(e) => setForm({ ...form, poId: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="">Select PO...</option>
              {pos.map((p) => (
                <option key={p.id} value={p.id}>{p.po_number} — {p.supplier_name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Freight Forwarder</label>
            <select required value={form.freightForwarderId} onChange={(e) => setForm({ ...form, freightForwarderId: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="">Select Forwarder...</option>
              {master?.freightForwarders.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Origin Classification</label>
            <select value={form.originRegion} onChange={(e) => setForm({ ...form, originRegion: e.target.value as 'India' | 'Third Country' })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <option value="India">India</option>
              <option value="Third Country">Third Country</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Shipping Line / Carrier</label>
            <input type="text" required value={form.shippingLine} onChange={(e) => setForm({ ...form, shippingLine: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Port of Loading (POL)</label>
            <input type="text" required value={form.pol} onChange={(e) => setForm({ ...form, pol: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Port of Discharge (POD)</label>
            <input type="text" required value={form.pod} onChange={(e) => setForm({ ...form, pod: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Container Number</label>
            <input type="text" value={form.containerNumber} onChange={(e) => setForm({ ...form, containerNumber: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">BL / AWB Number</label>
            <input type="text" required value={form.blAwbNumber} onChange={(e) => setForm({ ...form, blAwbNumber: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ETD</label>
            <input type="date" required value={form.etd} onChange={(e) => setForm({ ...form, etd: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">ETA</label>
            <input type="date" required value={form.eta} onChange={(e) => setForm({ ...form, eta: e.target.value })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Approx Freight (NPR)</label>
            <input type="number" min="0" step="any" required value={form.approxFreightNpr} onChange={(e) => setForm({ ...form, approxFreightNpr: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Customs Duty (NPR)</label>
            <input type="number" min="0" step="any" value={form.customsDutyNpr} onChange={(e) => setForm({ ...form, customsDutyNpr: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums" />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">Save Shipment</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
