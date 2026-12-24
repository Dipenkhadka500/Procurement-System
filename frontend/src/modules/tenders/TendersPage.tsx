import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiClient, apiGet, apiPatch, apiPost } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { PageHeader } from '../../components/ui/PageHeader';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { AttachmentPreviewModal, type PreviewAttachmentTarget } from '../../components/ui/AttachmentPreviewModal';
import {
  exportVoucherToExcel,
  exportVoucherToPdf,
  formatCurrency,
  formatDate,
  todayIso,
} from '../../utils/formatters';
import { TenderDetailModal, type DetailTab } from './TenderDetailModal';
import { BidItemCombobox } from './BidItemCombobox';
import {
  ELIGIBILITY_STATUSES,
  LIFECYCLE_STAGES,
  TENDER_ITEM_CATEGORIES,
  sourceLabel,
  type AssigneeUser,
  type CompanyDocItem,
  type CompanyTenderProfile,
  type SyncLogRow,
  type SyncSettings,
  type TenderRow,
  type TenderType,
} from './tenderTypes';

type ActiveTab = 'register' | 'eligible' | 'bided' | 'result' | 'profile' | 'sync';

interface BidDraft {
  bidItemId: string;
  bidItemName: string;
  bidUnitName: string;
  bidQuantity: string;
  bidRateExclVat: string;
  bidStatus: 'Pending' | 'Bided';
}

export const TendersPage: React.FC = () => {
  const { master, hasPermission } = useAuth();
  const { notifySuccess, notifyError } = useNotification();
  const isAdmin = hasPermission('USER_ADMIN');
  const canManage = hasPermission('TENDER_MANAGE');

  const [tab, setTab] = useState<ActiveTab>('register');
  const [rows, setRows] = useState<TenderRow[]>([]);
  const [assignees, setAssignees] = useState<AssigneeUser[]>([]);
  const [profile, setProfile] = useState<CompanyTenderProfile | null>(null);
  const [syncSettings, setSyncSettings] = useState<SyncSettings | null>(null);
  const [syncLogs, setSyncLogs] = useState<SyncLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Register Filters
  const [tenderTypeFilter, setTenderTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [lifecycleFilter, setLifecycleFilter] = useState('');
  const [eligFilter, setEligFilter] = useState('');
  const [provinceFilter, setProvinceFilter] = useState('');
  const [showSkipped, setShowSkipped] = useState(false);

  // Tender Bided inline drafts
  const [bidDrafts, setBidDrafts] = useState<Record<string, BidDraft>>({});
  const [savingBidId, setSavingBidId] = useState<string | null>(null);
  const [uploadingResultId, setUploadingResultId] = useState<string | null>(null);

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [selectedTenderId, setSelectedTenderId] = useState<string | null>(null);
  const [detailInitialTab, setDetailInitialTab] = useState<DetailTab>('overview');
  const [skipTarget, setSkipTarget] = useState<TenderRow | null>(null);
  const [skipReason, setSkipReason] = useState('');
  const [previewTarget, setPreviewTarget] = useState<PreviewAttachmentTarget | null>(null);

  // New Tender Form
  const [form, setForm] = useState({
    tenderNumber: '',
    ifbNumber: '',
    tenderType: 'BOQ' as TenderType,
    tenderName: '',
    organizationName: '',
    address: '',
    contactInfo: '',
    province: '',
    district: '',
    municipality: '',
    productCategory: '',
    estimatedBudget: '',
    sourceUrl: '',
    publicationDate: todayIso(),
    submissionDeadline: todayIso(),
    bidSecurityAmount: 0,
    bidSecurityStatus: 'Pending' as TenderRow['bid_security_status'],
    tenderResult: 'Pending' as TenderRow['tender_result'],
    remarks: '',
  });
  const [items, setItems] = useState<Array<{ itemId?: string; itemName: string; unitName: string; quantity: number; rate: number }>>([
    { itemName: '', unitName: 'PCS', quantity: 1000, rate: 0 },
  ]);

  // Import state
  const [importType, setImportType] = useState<'TENDERS_AMENDMENTS' | 'RESULTS'>('TENDERS_AMENDMENTS');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importRawText, setImportRawText] = useState('');
  const [importing, setImporting] = useState(false);

  // Company profile editing state
  const [newProductText, setNewProductText] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Sync settings editing state
  const [settingsForm, setSettingsForm] = useState({
    ppmoFeedUrl: '',
    ppmoResultsUrl: '',
    connectorMode: 'AUTO' as 'AUTO' | 'OFFICIAL_API' | 'PUBLIC_FEED',
    apiKeyHeaderName: 'Authorization',
    authorizedFeedHosts: 'bolpatra.gov.np,ppmo.gov.np',
    tenderSyncIntervalMin: 15,
    resultSyncIntervalMin: 60,
    autoSyncEnabled: false,
    maxRetries: 3,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [tendersData, assigneesData, profileData, settingsData, logsData] = await Promise.all([
        apiGet<TenderRow[]>('/tenders'),
        apiGet<AssigneeUser[]>('/tenders/assignees').catch(() => []),
        apiGet<CompanyTenderProfile>('/tenders/company-profile').catch(() => null),
        apiGet<SyncSettings>('/tenders/sync/settings').catch(() => null),
        apiGet<SyncLogRow[]>('/tenders/sync/logs', { limit: 40 }).catch(() => []),
      ]);
      setRows(tendersData);
      const nextDrafts: Record<string, BidDraft> = {};
      for (const t of tendersData) {
        const firstItem = t.items?.[0];
        nextDrafts[t.id] = {
          bidItemId: t.bid_item_id || firstItem?.item_id || '',
          bidItemName: t.bid_item_name || firstItem?.item_name || '',
          bidUnitName: t.bid_unit_name || firstItem?.unit_name || 'PCS',
          bidQuantity: Number(t.bid_quantity || 0) > 0 ? String(t.bid_quantity) : '',
          bidRateExclVat: Number(t.bid_rate_excl_vat || 0) > 0 ? String(t.bid_rate_excl_vat) : '',
          bidStatus: t.bid_status === 'Bided' ? 'Bided' : 'Pending',
        };
      }
      setBidDrafts(nextDrafts);
      setAssignees(assigneesData);
      if (profileData) setProfile(profileData);
      if (settingsData) {
        setSyncSettings(settingsData);
        setSettingsForm({
          ppmoFeedUrl: settingsData.ppmoFeedUrl || '',
          ppmoResultsUrl: settingsData.ppmoResultsUrl || '',
          connectorMode: settingsData.connectorMode || 'AUTO',
          apiKeyHeaderName: settingsData.apiKeyHeaderName || 'Authorization',
          authorizedFeedHosts: settingsData.authorizedFeedHosts || 'bolpatra.gov.np,ppmo.gov.np',
          tenderSyncIntervalMin: settingsData.tenderSyncIntervalMin || 15,
          resultSyncIntervalMin: settingsData.resultSyncIntervalMin || 60,
          autoSyncEnabled: Boolean(settingsData.autoSyncEnabled),
          maxRetries: settingsData.maxRetries ?? 3,
        });
      }
      setSyncLogs(logsData);
    } catch (err) {
      notifyError('Failed to load tenders', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [notifyError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openDetailModal = (id: string, initial: DetailTab = 'overview') => {
    setDetailInitialTab(initial);
    setSelectedTenderId(id);
  };

  const openCreateModal = async () => {
    try {
      const res = await apiGet<{ code: string }>('/next-code/tender');
      if (res?.code) setForm((prev) => ({ ...prev, tenderNumber: res.code }));
    } catch {
      // backend auto-generates
    }
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        ifbNumber: form.ifbNumber.trim() || undefined,
        province: form.province || undefined,
        district: form.district || undefined,
        municipality: form.municipality || undefined,
        productCategory: form.productCategory || undefined,
        estimatedBudget: form.estimatedBudget.trim() ? Number(form.estimatedBudget) : undefined,
        sourceUrl: form.sourceUrl || undefined,
        items,
      };
      const res = await apiPost<{ tenderNumber: string; productCategory: string }>('/tenders', payload);
      notifySuccess(
        'Tender Registered',
        form.tenderResult === 'Win'
          ? `${res.data.tenderNumber} won — synced to Tender Tracking`
          : `Voucher ${res.data.tenderNumber} saved (${res.data.productCategory})`
      );
      setModalOpen(false);
      setForm({
        tenderNumber: '',
        ifbNumber: '',
        tenderType: 'BOQ',
        tenderName: '',
        organizationName: '',
        address: '',
        contactInfo: '',
        province: '',
        district: '',
        municipality: '',
        productCategory: '',
        estimatedBudget: '',
        sourceUrl: '',
        publicationDate: todayIso(),
        submissionDeadline: todayIso(),
        bidSecurityAmount: 0,
        bidSecurityStatus: 'Pending',
        tenderResult: 'Pending',
        remarks: '',
      });
      setItems([{ itemName: '', unitName: 'PCS', quantity: 1000, rate: 0 }]);
      loadData();
    } catch (err) {
      notifyError('Save failed', err instanceof Error ? err.message : '');
    }
  };

  const handleApproveEligible = async (row: TenderRow) => {
    try {
      await apiPatch(`/tenders/${row.id}/eligibility`, {
        eligibilityStatus: 'Approved for Participation',
      });
      notifySuccess('Approved for Bidding', `${row.ifb_number || row.tender_number} moved to Tender Bided section.`);
      await loadData();
    } catch (err) {
      notifyError('Approval failed', err instanceof Error ? err.message : '');
    }
  };

  const handleConfirmSkip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skipTarget) return;
    try {
      await apiPatch(`/tenders/${skipTarget.id}/eligibility`, {
        eligibilityStatus: 'Not Selected',
        nonParticipationReason: skipReason.trim() || 'Skipped from Eligible Tenders (Non-Bid)',
      });
      notifySuccess('Marked as Non-Bid', `${skipTarget.ifb_number || skipTarget.tender_number} removed from Eligible Tenders.`);
      setSkipTarget(null);
      setSkipReason('');
      await loadData();
    } catch (err) {
      notifyError('Skip failed', err instanceof Error ? err.message : '');
    }
  };

  const updateBidDraft = (tenderId: string, patch: Partial<BidDraft>) => {
    setBidDrafts((prev) => {
      const current = prev[tenderId] || {
        bidItemId: '',
        bidItemName: '',
        bidUnitName: 'PCS',
        bidQuantity: '',
        bidRateExclVat: '',
        bidStatus: 'Pending' as const,
      };
      const next = { ...current, ...patch };
      const qtyNum = Number(next.bidQuantity || 0);
      const rateNum = Number(next.bidRateExclVat || 0);
      if (!(qtyNum > 0 && rateNum > 0)) {
        next.bidStatus = 'Pending';
      }
      return { ...prev, [tenderId]: next };
    });
  };

  const handleSaveBidLine = async (row: TenderRow, overrideStatus?: 'Pending' | 'Bided') => {
    const draft = bidDrafts[row.id];
    if (!draft) return;
    const qty = Number(draft.bidQuantity || 0);
    const rate = Number(draft.bidRateExclVat || 0);
    const targetStatus: 'Pending' | 'Bided' = overrideStatus ?? draft.bidStatus;

    if (targetStatus === 'Bided' && !(qty > 0 && rate > 0)) {
      notifyError('Quantity & Rate Required', 'Enter both quantity and bid rate (without VAT) before marking as Bided.');
      return;
    }

    setSavingBidId(row.id);
    try {
      await apiPatch(`/tenders/${row.id}/bid-line`, {
        bidItemId: draft.bidItemId || null,
        bidItemName: draft.bidItemName.trim(),
        bidUnitName: draft.bidUnitName.trim() || 'PCS',
        bidQuantity: Number.isFinite(qty) && qty >= 0 ? qty : 0,
        bidRateExclVat: Number.isFinite(rate) && rate >= 0 ? rate : 0,
        bidStatus: targetStatus,
      });
      notifySuccess(
        targetStatus === 'Bided' ? 'Bid Confirmed' : 'Bid Line Saved',
        `${row.tender_number} — ${targetStatus} (${formatCurrency(qty * rate)} excl. VAT)`
      );
      await loadData();
    } catch (err) {
      notifyError('Failed to save bid line', err instanceof Error ? err.message : '');
    } finally {
      setSavingBidId(null);
    }
  };

  const handleResultUpdate = async (row: TenderRow, tenderResult: 'Pending' | 'Win' | 'Lose') => {
    try {
      await apiPatch(`/tenders/${row.id}/result`, { tenderResult });
      notifySuccess(
        'Tender Result Updated',
        tenderResult === 'Win'
          ? `${row.tender_number} marked Won — directed to Tender Tracking module`
          : `${row.tender_number} marked ${tenderResult === 'Lose' ? 'Lose' : 'Pending'}`
      );
      await loadData();
    } catch (err) {
      notifyError('Update failed', err instanceof Error ? err.message : '');
    }
  };

  const handleUploadResultSource = async (row: TenderRow, file: File | null) => {
    if (!file) return;
    setUploadingResultId(row.id);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiClient.post(`/tenders/${row.id}/result-attachment`, fd);
      notifySuccess('Data Source Uploaded', `${file.name} attached to ${row.tender_number}`);
      await loadData();
    } catch (err) {
      notifyError('Upload failed', err instanceof Error ? err.message : 'Only PDF, JPEG, or PNG files are allowed.');
    } finally {
      setUploadingResultId(null);
    }
  };

  const handleManualSync = async (syncType: 'TENDERS_AMENDMENTS' | 'RESULTS') => {
    setSyncing(true);
    try {
      const res = await apiPost<{ status: string; message: string }>('/tenders/sync/run', { syncType });
      if (res.data.status === 'SUCCESS' || res.data.status === 'PARTIAL') {
        notifySuccess('Sync Complete', res.data.message);
      } else if (res.data.status === 'NOT_CONFIGURED') {
        notifySuccess('PUBLIC ACCESS / NOT CONFIGURED', res.data.message);
      } else {
        notifyError(`Portal Status: ${res.data.status}`, res.data.message);
      }
      await loadData();
    } catch (err) {
      notifyError('Sync failed', err instanceof Error ? err.message : '');
    } finally {
      setSyncing(false);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile && !importRawText.trim()) {
      notifyError('Nothing to import', 'Choose a .csv/.json/.xlsx file or paste notice data.');
      return;
    }
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('syncType', importType);
      if (importFile) fd.append('file', importFile);
      else fd.append('rawText', importRawText);
      const res = await apiClient.post('/tenders/import', fd);
      notifySuccess('Official Notices Imported', res.data?.message || 'Import complete');
      setImportFile(null);
      setImportRawText('');
      setImportModalOpen(false);
      await loadData();
    } catch (err) {
      notifyError('Import failed', err instanceof Error ? err.message : 'Check file format and column names.');
    } finally {
      setImporting(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSavingProfile(true);
    try {
      const res = await apiPatch<{ reevaluated: number }>('/tenders/company-profile', {
        companyName: profile.companyName,
        targetProducts: profile.targetProducts,
        documents: profile.documents,
      });
      notifySuccess('Profile Saved', `Pending tenders re-evaluated (${res.data.reevaluated ?? 0} checked).`);
      await loadData();
    } catch (err) {
      notifyError('Profile save failed', err instanceof Error ? err.message : '');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiPatch('/tenders/sync/settings', settingsForm);
      notifySuccess('PPMO Sync Settings Saved', 'Schedule and authorized feed configuration updated.');
      await loadData();
    } catch (err) {
      notifyError('Settings rejected', err instanceof Error ? err.message : '');
    }
  };

  const exportSingleTender = (t: TenderRow, format: 'excel' | 'pdf') => {
    const headers = [
      { label: 'Tender ID', value: t.tender_number },
      { label: 'IFB No.', value: t.ifb_number || t.govt_tender_id || '—' },
      { label: 'Tender Type', value: t.tender_type || 'BOQ' },
      { label: 'Item Category', value: t.product_category || 'Others' },
      { label: 'Source', value: sourceLabel(t.source_type) },
      { label: 'Project Title', value: t.tender_name },
      { label: 'Procuring Entity', value: t.organization_name },
      { label: 'Location', value: [t.province, t.district, t.municipality].filter(Boolean).join(', ') || t.address },
      { label: 'Publication Date', value: formatDate(t.publication_date) },
      { label: 'Submission Deadline', value: formatDate(t.submission_deadline) },
      { label: 'Eligibility Status', value: t.eligibility_status || '—' },
      { label: 'Lifecycle Stage', value: t.lifecycle_status || '—' },
      { label: 'Bid Security (NPR)', value: formatCurrency(t.bid_security_amount) },
      { label: 'Quoted Bid (excl. VAT)', value: formatCurrency(t.quoted_bid_amount || 0) },
      { label: 'Result', value: t.tender_result },
    ];
    const lines = t.items.map((it) => ({
      item_name: it.item_name,
      unit: it.unit_name,
      quantity: it.quantity,
      rate: it.rate,
      amount: it.amount,
    }));
    const file = `tender_voucher_${t.tender_number.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    if (format === 'excel') exportVoucherToExcel(`Tender Voucher — ${t.tender_number}`, headers, lines, file);
    else exportVoucherToPdf(`Tender Voucher — ${t.tender_number}`, headers, lines, file);
  };

  // ==================== DERIVED DATASETS & KPIS ====================
  const provinces = useMemo(
    () => Array.from(new Set(rows.map((r) => r.province).filter((p): p is string => Boolean(p)))).sort(),
    [rows]
  );

  const filteredRegisterRows = useMemo(
    () =>
      rows.filter((r) => {
        if (tenderTypeFilter && (r.tender_type || 'BOQ') !== tenderTypeFilter) return false;
        if (categoryFilter && (r.product_category || 'Others') !== categoryFilter) return false;
        if (sourceFilter && r.source_type !== sourceFilter) return false;
        if (lifecycleFilter && r.lifecycle_status !== lifecycleFilter) return false;
        if (eligFilter && r.eligibility_status !== eligFilter) return false;
        if (provinceFilter && r.province !== provinceFilter) return false;
        return true;
      }),
    [rows, tenderTypeFilter, categoryFilter, sourceFilter, lifecycleFilter, eligFilter, provinceFilter]
  );

  const eligibleQueueRows = useMemo(
    () =>
      rows.filter((r) => {
        const es = r.eligibility_status || 'Manual Verification Required';
        if (showSkipped) return es === 'Not Selected';
        return es !== 'Approved for Participation' && es !== 'Not Selected';
      }),
    [rows, showSkipped]
  );

  const bidedRows = useMemo(
    () => rows.filter((r) => r.eligibility_status === 'Approved for Participation'),
    [rows]
  );

  const resultRows = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.eligibility_status === 'Approved for Participation' ||
          r.bid_status === 'Bided' ||
          r.tender_result !== 'Pending'
      ),
    [rows]
  );

  const registerKpis = useMemo(() => {
    const total = rows.length;
    const eligible = rows.filter((r) =>
      ['Potentially Eligible', 'Approved for Participation'].includes(r.eligibility_status || '')
    ).length;
    const sanitaryPads = rows.filter((r) => r.product_category === 'Sanitary Pads').length;
    const diapers = rows.filter((r) => r.product_category === 'Diapers').length;
    const gloves = rows.filter((r) => r.product_category === 'Gloves and Surgical').length;
    const boq = rows.filter((r) => (r.tender_type || 'BOQ') === 'BOQ').length;
    const sor = rows.filter((r) => r.tender_type === 'SOR').length;
    return { total, eligible, sanitaryPads, diapers, gloves, boq, sor };
  }, [rows]);

  const eligibleKpis = useMemo(() => {
    const pending = rows.filter((r) => !['Approved for Participation', 'Not Selected'].includes(r.eligibility_status || '')).length;
    const approved = bidedRows.length;
    const skipped = rows.filter((r) => r.eligibility_status === 'Not Selected').length;
    const potentiallyEligible = rows.filter((r) => r.eligibility_status === 'Potentially Eligible').length;
    return { pending, approved, skipped, potentiallyEligible };
  }, [rows, bidedRows]);

  const bidedKpis = useMemo(() => {
    const total = bidedRows.length;
    const bidedCount = bidedRows.filter((r) => r.bid_status === 'Bided').length;
    const pendingCount = total - bidedCount;
    const totalAmount = bidedRows.reduce((s, r) => s + Number(r.quoted_bid_amount || 0), 0);
    return { total, bidedCount, pendingCount, totalAmount };
  }, [bidedRows]);

  const resultKpis = useMemo(() => {
    const total = resultRows.length;
    const wonList = resultRows.filter((r) => r.tender_result === 'Win' || r.result_status === 'Won');
    const lose = resultRows.filter((r) => r.tender_result === 'Lose' || r.result_status === 'Lost').length;
    const pending = total - wonList.length - lose;
    const wonValue = wonList.reduce((s, r) => s + Number(r.contract_award_amount ?? r.quoted_bid_amount ?? 0), 0);
    return { total, won: wonList.length, lose, pending, wonValue };
  }, [resultRows]);

  // ==================== REGISTER TABLE COLUMNS ====================
  const registerColumns: ColumnDef<TenderRow>[] = [
    {
      key: 'number',
      header: 'Tender ID',
      sortable: true,
      sortValue: (t) => t.tender_number,
      render: (t) => (
        <div>
          <button
            type="button"
            onClick={() => openDetailModal(t.id, 'overview')}
            className="font-mono text-xs font-semibold text-emerald-800 hover:underline dark:text-green-300"
          >
            {t.tender_number}
          </button>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <StatusBadge status={t.tender_type || 'BOQ'} />
            <span className="text-[10px] font-medium text-slate-500 dark:text-[#b4c7bd]">
              {sourceLabel(t.source_type)}
            </span>
          </div>
        </div>
      ),
    },
    {
      key: 'project',
      header: 'Project & Entity & Location',
      render: (t) => (
        <div className="max-w-xs">
          <span className="block font-medium text-slate-900 dark:text-white">{t.tender_name}</span>
          <span className="block text-[11px] font-medium text-slate-700 dark:text-[#d8e5de]">{t.organization_name}</span>
          <span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">
            {[t.municipality, t.district, t.province].filter(Boolean).join(', ') || t.address}
          </span>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Item Category',
      sortable: true,
      sortValue: (t) => t.product_category || 'Others',
      render: (t) => <StatusBadge status={t.product_category || 'Others'} />,
    },
    {
      key: 'dates',
      header: 'Published / Deadline Date',
      sortable: true,
      sortValue: (t) => t.publication_date,
      render: (t) => (
        <div className="font-mono text-xs whitespace-nowrap">
          <span className="block text-slate-500 dark:text-[#c7d6ce]">Pub: {formatDate(t.publication_date)}</span>
          <span className="block font-semibold text-slate-900 dark:text-white">Due: {formatDate(t.submission_deadline)}</span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={t.eligibility_status === 'Not Selected' ? 'Non-Bid' : t.lifecycle_status || 'Identified'} />
          <span className="text-[10px] text-slate-500 dark:text-[#b4c7bd]">{t.eligibility_status || 'Manual Verification Required'}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (t) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => openDetailModal(t.id, 'overview')}
            title="View full tender record"
            className="rounded border border-[#d8e2dc] p-1 text-slate-700 hover:bg-slate-100 dark:border-[#1f4236] dark:text-white dark:hover:bg-[#1a332a]"
          >
            <Eye className="h-3.5 w-3.5" />
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => openDetailModal(t.id, 'edit')}
              title="Edit tender record manually"
              className="rounded border border-[#d8e2dc] p-1 text-amber-700 hover:bg-amber-50 dark:border-[#1f4236] dark:text-orange-300 dark:hover:bg-orange-950/50"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => exportSingleTender(t, 'excel')}
            title="Export Tender Voucher Excel"
            className="rounded border border-[#d8e2dc] p-1 text-emerald-700 hover:bg-emerald-50 dark:border-[#1f4236] dark:text-green-300 dark:hover:bg-emerald-950/60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => exportSingleTender(t, 'pdf')}
            title="Export Tender Voucher PDF"
            className="rounded border border-[#d8e2dc] p-1 text-red-700 hover:bg-red-50 dark:border-[#1f4236] dark:text-red-300 dark:hover:bg-red-950/60"
          >
            <FileText className="h-3.5 w-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const updateProfileDoc = (idx: number, patch: Partial<CompanyDocItem>) => {
    if (!profile) return;
    const docs = [...profile.documents];
    docs[idx] = { ...docs[idx], ...patch };
    setProfile({ ...profile, documents: docs });
  };

  return (
    <div>
      <PageHeader
        title="Tender Management"
        description="Manage Tender Register, Eligible Bids, Tender Bided quotes (excl. VAT), Tender Results with attachments, and PPMO integration for Birat Healthcare Industries Pvt. Ltd."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/reports?type=tender-gov-publications"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-green-300 dark:hover:bg-[#1b3a2f]"
            >
              <BarChart3 className="h-4 w-4" /> Tender Reports
            </Link>
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-green-300"
                >
                  <Upload className="h-4 w-4" /> Import PPMO File
                </button>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleManualSync('TENDERS_AMENDMENTS')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white"
                >
                  <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} /> Sync Now
                </button>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Plus className="h-4 w-4" /> Register Tender
                </button>
              </>
            )}
          </div>
        }
      />

      {/* Primary Section Tabs */}
      <div className="mb-5 flex flex-wrap gap-1 border-b border-[#d8e2dc] dark:border-[#1f4236]">
        {[
          { id: 'register' as const, label: 'Tender Register (ALL)', count: rows.length },
          { id: 'eligible' as const, label: 'Eligible Tenders', count: eligibleKpis.pending },
          { id: 'bided' as const, label: 'Tender Bided', count: bidedRows.length },
          { id: 'result' as const, label: 'Tender Result', count: resultRows.length },
          { id: 'profile' as const, label: 'Company Profile', count: profile?.targetProducts?.length || 0 },
          { id: 'sync' as const, label: 'PPMO Sync & Logs', count: syncLogs.length },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-semibold transition-colors ${
              tab === t.id
                ? 'border-emerald-600 text-emerald-800 dark:border-green-400 dark:text-green-300'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-[#c7d6ce] dark:hover:text-white'
            }`}
          >
            {t.label}
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-[#142d24] dark:text-green-300">
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* SECTION 1: TENDER REGISTER (ALL) */}
      {tab === 'register' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: 'Total Tenders', value: registerKpis.total, sub: `BOQ: ${registerKpis.boq} · SOR: ${registerKpis.sor}`, cls: 'text-slate-900 dark:text-white' },
              { label: 'Total Eligible Tenders', value: registerKpis.eligible, sub: 'Potentially Eligible & Approved', cls: 'text-emerald-700 dark:text-green-300' },
              { label: 'Sanitary Pad Tenders', value: registerKpis.sanitaryPads, sub: 'Auto-detected category', cls: 'text-emerald-700 dark:text-green-300' },
              { label: 'Diapers Tenders', value: registerKpis.diapers, sub: 'Auto-detected category', cls: 'text-teal-700 dark:text-green-300' },
              { label: 'Gloves & Surgical Tenders', value: registerKpis.gloves, sub: 'Auto-detected category', cls: 'text-amber-700 dark:text-orange-300' },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-[#d8e2dc] bg-white p-3.5 dark:border-[#1f4236] dark:bg-[#0f221b]">
                <span className="block text-[11px] font-semibold text-slate-500 dark:text-[#b4c7bd]">{k.label}</span>
                <span className={`mt-1 block font-mono text-2xl font-bold tabular-nums ${k.cls}`}>{k.value}</span>
                <span className="mt-0.5 block text-[10px] text-slate-500 dark:text-[#b4c7bd]">{k.sub}</span>
              </div>
            ))}
          </div>

          <div className="grid gap-2.5 rounded-xl border border-[#d8e2dc] bg-white p-3.5 sm:grid-cols-3 lg:grid-cols-7 dark:border-[#1f4236] dark:bg-[#0f221b]">
            <select value={tenderTypeFilter} onChange={(e) => setTenderTypeFilter(e.target.value)} className="rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs font-semibold dark:border-[#1f4236]">
              <option value="">All Types (BOQ / SOR)</option>
              <option value="BOQ">BOQ Only</option>
              <option value="SOR">SOR Only</option>
            </select>
            <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
              <option value="">All Categories</option>
              {TENDER_ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
              <option value="">All Sources</option>
              <option value="PPMO_API">PPMO Sync</option>
              <option value="PPMO_FILE_IMPORT">PPMO Import</option>
              <option value="MANUAL">Manual</option>
            </select>
            <select value={lifecycleFilter} onChange={(e) => setLifecycleFilter(e.target.value)} className="rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
              <option value="">All Lifecycle</option>
              {LIFECYCLE_STAGES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select value={eligFilter} onChange={(e) => setEligFilter(e.target.value)} className="rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
              <option value="">All Eligibility</option>
              {ELIGIBILITY_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select value={provinceFilter} onChange={(e) => setProvinceFilter(e.target.value)} className="rounded-lg border border-[#d8e2dc] px-2.5 py-2 text-xs dark:border-[#1f4236]">
              <option value="">All Provinces</option>
              {provinces.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <button
              type="button"
              onClick={() => {
                setTenderTypeFilter('');
                setCategoryFilter('');
                setSourceFilter('');
                setLifecycleFilter('');
                setEligFilter('');
                setProvinceFilter('');
              }}
              className="rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:text-[#e2ebe6] dark:hover:bg-[#142d24]"
            >
              Reset
            </button>
          </div>

          <DataTable
            data={filteredRegisterRows}
            columns={registerColumns}
            rowKey={(t) => t.id}
            loading={loading}
            searchPlaceholder="Search Tender ID, IFB No., project, entity, location..."
            dateFilter={{ getDate: (t) => t.publication_date, label: 'Published' }}
            exportConfig={{
              fileName: 'tenders_register',
              title: 'Tender Register (ALL)',
              sheetName: 'Tender Register',
              mapRow: (t) => ({
                'Tender ID': t.tender_number,
                'IFB No.': t.ifb_number || t.govt_tender_id || '—',
                'BOQ / SOR': t.tender_type || 'BOQ',
                Project: t.tender_name,
                Entity: t.organization_name,
                Location: [t.municipality, t.district, t.province].filter(Boolean).join(', ') || t.address,
                'Item Category': t.product_category || 'Others',
                Published: formatDate(t.publication_date),
                Deadline: formatDate(t.submission_deadline),
                Status: t.eligibility_status === 'Not Selected' ? 'Non-Bid' : t.lifecycle_status || '',
                Eligibility: t.eligibility_status || '',
              }),
            }}
          />
        </div>
      )}

      {/* SECTION 2: ELIGIBLE TENDERS */}
      {tab === 'eligible' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Pending Review', value: eligibleKpis.pending, sub: 'Awaiting Approve / Skip', cls: 'text-amber-700 dark:text-orange-300' },
              { label: 'Potentially Eligible', value: eligibleKpis.potentiallyEligible, sub: 'Matched product lines', cls: 'text-emerald-700 dark:text-green-300' },
              { label: 'Approved → Tender Bided', value: eligibleKpis.approved, sub: 'Moved to bidding queue', cls: 'text-emerald-700 dark:text-green-300' },
              { label: 'Skipped / Non-Bid', value: eligibleKpis.skipped, sub: 'Removed from eligible queue', cls: 'text-red-700 dark:text-red-300' },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-[#d8e2dc] bg-white p-3.5 dark:border-[#1f4236] dark:bg-[#0f221b]">
                <span className="block text-[11px] font-semibold text-slate-500 dark:text-[#b4c7bd]">{k.label}</span>
                <span className={`mt-1 block font-mono text-2xl font-bold tabular-nums ${k.cls}`}>{k.value}</span>
                <span className="mt-0.5 block text-[10px] text-slate-500 dark:text-[#b4c7bd]">{k.sub}</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:border-orange-800/70 dark:bg-orange-950/40 dark:text-orange-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                <strong>Approve</strong> moves a tender directly into <strong>Tender Bided</strong>. <strong>Skip</strong> marks it as a <strong>Non-Bid</strong> tender and removes it from this queue.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowSkipped((v) => !v)}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-orange-700 dark:bg-[#1a2c24] dark:text-orange-200"
            >
              {showSkipped ? 'Show Active Queue' : `View Non-Bid / Skipped (${eligibleKpis.skipped})`}
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#d8e2dc] bg-white dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#d8e2dc] bg-slate-50 text-[11px] uppercase text-slate-600 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#b4c7bd]">
                  <tr>
                    <th className="px-4 py-2.5">IFB No.</th>
                    <th className="px-4 py-2.5">Project & Entity & Location</th>
                    <th className="px-4 py-2.5">Item Category</th>
                    <th className="px-4 py-2.5">Published Date / Deadline Date</th>
                    <th className="px-4 py-2.5 text-right">Decision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d8e2dc] dark:divide-[#1f4236]">
                  {eligibleQueueRows.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-[#142d24]/50">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDetailModal(r.id, 'overview')}
                          className="font-mono text-xs font-semibold text-emerald-800 hover:underline dark:text-green-300"
                        >
                          {r.ifb_number || r.govt_tender_id || r.tender_number}
                        </button>
                        <div className="mt-0.5 text-[10px] font-mono text-slate-500 dark:text-[#b4c7bd]">
                          {r.tender_number} · {r.tender_type || 'BOQ'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-white">{r.tender_name}</div>
                        <div className="text-[11px] font-medium text-slate-700 dark:text-[#d8e5de]">{r.organization_name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-[#b4c7bd]">
                          {[r.municipality, r.district, r.province].filter(Boolean).join(', ') || r.address}
                        </div>
                        {showSkipped && r.eligibility_non_participation_reason && (
                          <div className="mt-1 text-[11px] text-red-700 dark:text-red-300">
                            Reason: {r.eligibility_non_participation_reason}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusBadge status={r.product_category || 'Others'} />
                        <div className="mt-1 text-[10px] text-slate-500 dark:text-[#b4c7bd]">
                          {r.eligibility_status || 'Manual Verification Required'}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        <div className="text-slate-600 dark:text-[#c7d6ce]">Pub: {formatDate(r.publication_date)}</div>
                        <div className="font-semibold text-slate-900 dark:text-white">Due: {formatDate(r.submission_deadline)}</div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {canManage ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleApproveEligible(r)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-green-300 dark:hover:bg-emerald-900/60"
                            >
                              <Check className="h-3.5 w-3.5" /> Approve
                            </button>
                            {!showSkipped && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSkipTarget(r);
                                  setSkipReason('');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-900/50"
                              >
                                <X className="h-3.5 w-3.5" /> Skip
                              </button>
                            )}
                          </div>
                        ) : (
                          <StatusBadge status={r.eligibility_status || 'Pending'} />
                        )}
                      </td>
                    </tr>
                  ))}
                  {eligibleQueueRows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-slate-500 dark:text-[#b4c7bd]">
                        {showSkipped
                          ? 'No skipped / non-bid tenders recorded.'
                          : 'No pending tenders in the Eligible Tenders queue.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: TENDER BIDED */}
      {tab === 'bided' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Total Approved', value: bidedKpis.total, sub: 'Selected from Eligible Tenders', cls: 'text-slate-900 dark:text-white' },
              { label: 'Pending Entry', value: bidedKpis.pendingCount, sub: 'Requires qty & rate', cls: 'text-amber-700 dark:text-orange-300' },
              { label: 'Bided Tenders', value: bidedKpis.bidedCount, sub: 'Confirmed bids', cls: 'text-emerald-700 dark:text-green-300' },
              { label: 'Total Bided Value (excl. VAT)', value: formatCurrency(bidedKpis.totalAmount), sub: 'Sum of Qty × Rate', cls: 'text-emerald-700 dark:text-green-300' },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-[#d8e2dc] bg-white p-3.5 dark:border-[#1f4236] dark:bg-[#0f221b]">
                <span className="block text-[11px] font-semibold text-slate-500 dark:text-[#b4c7bd]">{k.label}</span>
                <span className={`mt-1 block font-mono text-xl font-bold tabular-nums ${k.cls}`}>{k.value}</span>
                <span className="mt-0.5 block text-[10px] text-slate-500 dark:text-[#b4c7bd]">{k.sub}</span>
              </div>
            ))}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#d8e2dc] bg-white dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="border-b border-[#d8e2dc] bg-slate-50 px-4 py-2 text-[11px] text-slate-600 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#c7d6ce]">
              Enter <strong>Item Name</strong> (search from ERP master or type manually), <strong>Quantity</strong>, and <strong>Bided Rate (without VAT)</strong>. The <strong>Bided</strong> status button unlocks only when both Quantity and Rate are greater than 0.
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#d8e2dc] bg-slate-50 text-[11px] uppercase text-slate-600 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#b4c7bd]">
                  <tr>
                    <th className="px-3 py-2.5">Tender No.</th>
                    <th className="px-3 py-2.5">IFB No.</th>
                    <th className="px-3 py-2.5">Project & Entity & Location</th>
                    <th className="px-3 py-2.5">Item Name (Search / Manual)</th>
                    <th className="px-3 py-2.5">Unit</th>
                    <th className="px-3 py-2.5 text-right">Quantity</th>
                    <th className="px-3 py-2.5 text-right">Bided Rate (excl. VAT)</th>
                    <th className="px-3 py-2.5 text-right">Amount</th>
                    <th className="px-3 py-2.5 text-center">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d8e2dc] dark:divide-[#1f4236]">
                  {bidedRows.map((r) => {
                    const draft = bidDrafts[r.id] || {
                      bidItemId: '',
                      bidItemName: '',
                      bidUnitName: 'PCS',
                      bidQuantity: '',
                      bidRateExclVat: '',
                      bidStatus: 'Pending' as const,
                    };
                    const qty = Number(draft.bidQuantity || 0);
                    const rate = Number(draft.bidRateExclVat || 0);
                    const amount = Number.isFinite(qty * rate) ? qty * rate : 0;
                    const canBid = qty > 0 && rate > 0;
                    const isSaving = savingBidId === r.id;

                    return (
                      <tr key={r.id} className="align-top hover:bg-slate-50/60 dark:hover:bg-[#142d24]/40">
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openDetailModal(r.id, 'overview')}
                            className="font-mono font-semibold text-emerald-800 hover:underline dark:text-green-300"
                          >
                            {r.tender_number}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap text-slate-700 dark:text-[#d8e5de]">
                          {r.ifb_number || r.govt_tender_id || r.tender_number}
                        </td>
                        <td className="px-3 py-2.5 min-w-[200px]">
                          <div className="font-medium text-slate-900 dark:text-white">{r.tender_name}</div>
                          <div className="text-[11px] text-slate-700 dark:text-[#d8e5de]">{r.organization_name}</div>
                          <div className="text-[10px] text-slate-500 dark:text-[#b4c7bd]">
                            {[r.municipality, r.district, r.province].filter(Boolean).join(', ') || r.address}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <BidItemCombobox
                            items={master?.items || []}
                            itemId={draft.bidItemId}
                            itemName={draft.bidItemName}
                            onChange={(next) =>
                              updateBidDraft(r.id, {
                                bidItemId: next.itemId,
                                bidItemName: next.itemName,
                                ...(next.unitName ? { bidUnitName: next.unitName } : {}),
                              })
                            }
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="text"
                            value={draft.bidUnitName}
                            onChange={(e) => updateBidDraft(r.id, { bidUnitName: e.target.value })}
                            placeholder="Unit"
                            className="w-16 rounded border border-[#d8e2dc] bg-white px-2 py-1 text-center font-mono text-xs dark:border-[#1f4236] dark:bg-[#0b1b15] dark:text-white"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={draft.bidQuantity}
                            onChange={(e) => updateBidDraft(r.id, { bidQuantity: e.target.value })}
                            placeholder="0"
                            className="w-24 rounded border border-[#d8e2dc] bg-white px-2 py-1 text-right font-mono text-xs tabular-nums dark:border-[#1f4236] dark:bg-[#0b1b15] dark:text-white"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={draft.bidRateExclVat}
                            onChange={(e) => updateBidDraft(r.id, { bidRateExclVat: e.target.value })}
                            placeholder="0.00"
                            className="w-24 rounded border border-[#d8e2dc] bg-white px-2 py-1 text-right font-mono text-xs tabular-nums dark:border-[#1f4236] dark:bg-[#0b1b15] dark:text-white"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-green-300">
                          {formatCurrency(amount)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              disabled={!canBid || isSaving}
                              onClick={() => handleSaveBidLine(r, draft.bidStatus === 'Bided' ? 'Pending' : 'Bided')}
                              title={
                                canBid
                                  ? 'Toggle Bided / Pending status and save'
                                  : 'Enter both Quantity and Rate (> 0) to enable Bided'
                              }
                              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                                draft.bidStatus === 'Bided' && canBid
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-green-300'
                                  : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                              }`}
                            >
                              {draft.bidStatus === 'Bided' && canBid ? 'Bided' : 'Pending'}
                            </button>
                            {canManage && (
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => handleSaveBidLine(r, canBid ? draft.bidStatus : 'Pending')}
                                title="Save line entry"
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0d2b22] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#143c30] disabled:opacity-50 dark:bg-emerald-700 dark:hover:bg-emerald-600"
                              >
                                <Save className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {bidedRows.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-slate-500 dark:text-[#b4c7bd]">
                        No approved tenders yet. Go to <strong>Eligible Tenders</strong> and click <strong>Approve</strong> to move tenders here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 4: TENDER RESULT */}
      {tab === 'result' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: 'Total Bided Ref.', value: resultKpis.total, sub: 'From Tender Bided', cls: 'text-slate-900 dark:text-white' },
              { label: 'Won Tenders', value: resultKpis.won, sub: 'Synced to Tender Tracking', cls: 'text-emerald-700 dark:text-green-300' },
              { label: 'Lost Tenders', value: resultKpis.lose, sub: 'Result status: Lose', cls: 'text-red-700 dark:text-red-300' },
              { label: 'Pending Results', value: resultKpis.pending, sub: 'Awaiting evaluation', cls: 'text-amber-700 dark:text-orange-300' },
              { label: 'Total Won Value', value: formatCurrency(resultKpis.wonValue), sub: 'Awarded / Quoted NPR', cls: 'text-emerald-700 dark:text-green-300' },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-[#d8e2dc] bg-white p-3.5 dark:border-[#1f4236] dark:bg-[#0f221b]">
                <span className="block text-[11px] font-semibold text-slate-500 dark:text-[#b4c7bd]">{k.label}</span>
                <span className={`mt-1 block font-mono text-xl font-bold tabular-nums ${k.cls}`}>{k.value}</span>
                <span className="mt-0.5 block text-[10px] text-slate-500 dark:text-[#b4c7bd]">{k.sub}</span>
              </div>
            ))}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#d8e2dc] bg-white dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#d8e2dc] bg-slate-50 text-[11px] uppercase text-slate-600 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-[#b4c7bd]">
                  <tr>
                    <th className="px-4 py-2.5">Tender No.</th>
                    <th className="px-4 py-2.5">Project & Entity & Location</th>
                    <th className="px-4 py-2.5">Item Name</th>
                    <th className="px-4 py-2.5 text-right">Quoted Bid Amount</th>
                    <th className="px-4 py-2.5">Result Status</th>
                    <th className="px-4 py-2.5">Data Source (PDF / JPEG / PNG)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d8e2dc] dark:divide-[#1f4236]">
                  {resultRows.map((r) => {
                    const displayItem = r.bid_item_name || r.items.map((i) => i.item_name).join(', ') || '—';
                    const isUploading = uploadingResultId === r.id;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-[#142d24]/40">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openDetailModal(r.id, 'result')}
                            className="font-mono font-semibold text-emerald-800 hover:underline dark:text-green-300"
                          >
                            {r.tender_number}
                          </button>
                          <div className="mt-0.5 text-[10px] text-slate-500 dark:text-[#b4c7bd]">
                            {r.product_category || 'Others'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900 dark:text-white">{r.tender_name}</div>
                          <div className="text-[11px] text-slate-700 dark:text-[#d8e5de]">{r.organization_name}</div>
                          <div className="text-[10px] text-slate-500 dark:text-[#b4c7bd]">
                            {[r.municipality, r.district, r.province].filter(Boolean).join(', ') || r.address}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-800 dark:text-white">{displayItem}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-green-300">
                          {formatCurrency(Number(r.quoted_bid_amount || 0))}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {canManage ? (
                            <select
                              value={r.tender_result}
                              onChange={(e) => handleResultUpdate(r, e.target.value as 'Pending' | 'Win' | 'Lose')}
                              className="rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-[#1f4236] dark:bg-[#0b1b15] dark:text-white"
                            >
                              <option value="Pending">Pending</option>
                              <option value="Win">Won (→ Tracking)</option>
                              <option value="Lose">Lose</option>
                            </select>
                          ) : (
                            <StatusBadge status={r.tender_result === 'Win' ? 'Won' : r.tender_result} />
                          )}
                          {r.tender_result === 'Win' && (
                            <Link
                              to="/tender-tracking"
                              className="mt-1 block text-[10px] font-semibold text-emerald-700 hover:underline dark:text-green-300"
                            >
                              Open in Tracking →
                            </Link>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {Boolean(r.has_result_attachment) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewTarget({
                                    apiPath: `/tenders/${r.id}/result-attachment`,
                                    fileName: r.data_source_file_name || 'result-source',
                                    mimeType: r.data_source_mime_type,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-green-300"
                              >
                                <Eye className="h-3 w-3" /> {r.data_source_file_name ? r.data_source_file_name.slice(0, 22) : 'View'}
                              </button>
                            )}
                            {canManage && (
                              <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#d8e2dc] bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#0b1b15] dark:text-white">
                                <Upload className="h-3 w-3" /> {isUploading ? 'Uploading...' : r.has_result_attachment ? 'Replace' : 'Upload File'}
                                <input
                                  type="file"
                                  accept=".pdf,.jpg,.jpeg,.png"
                                  disabled={isUploading}
                                  className="hidden"
                                  onChange={(e) => {
                                    handleUploadResultSource(r, e.target.files?.[0] || null);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            )}
                            {!r.has_result_attachment && !canManage && (
                              <span className="text-[11px] text-slate-400">No file</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {resultRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500 dark:text-[#b4c7bd]">
                        No bided tenders available yet. Approve tenders and enter bids in <strong>Tender Bided</strong>.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 5: COMPANY PROFILE (PRESERVED) */}
      {tab === 'profile' && (
        <div className="space-y-4">
          {profile && (
            <form onSubmit={handleSaveProfile} className="space-y-4 rounded-xl border border-[#d8e2dc] bg-white p-5 dark:border-[#1f4236] dark:bg-[#0f221b]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-green-400" />
                    Company Readiness Profile & Target Products
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#c7d6ce]">Saving updates automatically re-evaluates unfinalized tenders.</p>
                </div>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="rounded-lg bg-[#0d2b22] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143c30] disabled:opacity-60 dark:bg-emerald-700 dark:hover:bg-emerald-600"
                >
                  {savingProfile ? 'Saving...' : 'Save Profile & Re-Evaluate'}
                </button>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-white">Company Name</label>
                  <input
                    type="text"
                    value={profile.companyName}
                    onChange={(e) => setProfile({ ...profile, companyName: e.target.value })}
                    className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-white">Add Target Product Line</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newProductText}
                      onChange={(e) => setNewProductText(e.target.value)}
                      placeholder="e.g., Baby Diapers, Disposable Gowns"
                      className="flex-1 rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = newProductText.trim();
                        if (!clean) return;
                        setProfile({ ...profile, targetProducts: Array.from(new Set([...profile.targetProducts, clean])) });
                        setNewProductText('');
                      }}
                      className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {profile.targetProducts.map((p) => (
                  <span key={p} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-green-300">
                    {p}
                    <button
                      type="button"
                      onClick={() => setProfile({ ...profile, targetProducts: profile.targetProducts.filter((x) => x !== p) })}
                      className="text-emerald-700 hover:text-red-600 dark:text-green-300 dark:hover:text-red-300"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>

              <div className="overflow-x-auto rounded-lg border border-[#d8e2dc] dark:border-[#1f4236]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-600 dark:bg-[#142d24] dark:text-[#b4c7bd]">
                    <tr>
                      <th className="px-3 py-2">Available</th>
                      <th className="px-3 py-2">Compliance Document</th>
                      <th className="px-3 py-2">Reference No.</th>
                      <th className="px-3 py-2">Valid Until</th>
                      <th className="px-3 py-2">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#d8e2dc] dark:divide-[#1f4236]">
                    {profile.documents.map((doc, idx) => (
                      <tr key={doc.key}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={doc.available}
                            onChange={(e) => updateProfileDoc(idx, { available: e.target.checked })}
                            className="h-4 w-4 rounded border-[#d8e2dc] text-emerald-600"
                          />
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">{doc.label}</td>
                        <td className="px-3 py-2">
                          <input type="text" value={doc.refNo} onChange={(e) => updateProfileDoc(idx, { refNo: e.target.value })} className="w-full rounded border border-[#d8e2dc] px-2 py-1 text-xs dark:border-[#1f4236]" />
                        </td>
                        <td className="px-3 py-2">
                          <input type="date" value={doc.expiryDate} onChange={(e) => updateProfileDoc(idx, { expiryDate: e.target.value })} className="rounded border border-[#d8e2dc] px-2 py-1 text-xs dark:border-[#1f4236]" />
                        </td>
                        <td className="px-3 py-2">
                          <input type="text" value={doc.notes} onChange={(e) => updateProfileDoc(idx, { notes: e.target.value })} className="w-full rounded border border-[#d8e2dc] px-2 py-1 text-xs dark:border-[#1f4236]" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </form>
          )}
        </div>
      )}

      {/* SECTION 6: PPMO SYNC & LOGS (PRESERVED) */}
      {tab === 'sync' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-[#d8e2dc] bg-white p-4 text-xs dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-3xl">
                <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900 dark:text-white">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-green-400" />
                  Official PPMO / Bolpatra Connector:
                  <StatusBadge status={syncSettings?.connectorLabel || 'PUBLIC ACCESS / NOT CONFIGURED'} />
                  {syncSettings?.lastPortalStatus && syncSettings.lastPortalStatus !== syncSettings.connectorLabel && (
                    <StatusBadge status={syncSettings.lastPortalStatus} />
                  )}
                </div>
                <p className="mt-1.5 text-slate-600 dark:text-[#e2ebe6]">{syncSettings?.portalNotice}</p>
                <div className="mt-2 flex flex-wrap gap-4 font-mono text-[11px] text-slate-600 dark:text-[#c7d6ce]">
                  <span>Last Tender Sync: {syncSettings?.lastTenderSyncAt ? syncSettings.lastTenderSyncAt.replace('T', ' ').slice(0, 19) : 'Never'}</span>
                  <span>Last Results Sync: {syncSettings?.lastResultSyncAt ? syncSettings.lastResultSyncAt.replace('T', ' ').slice(0, 19) : 'Never'}</span>
                  <span>
                    Optional API Key: {syncSettings?.apiKeyConfigured ? 'Loaded from deployment secrets' : 'Not set — not required'}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleManualSync('TENDERS_AMENDMENTS')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} /> Sync Tenders & Amendments
                </button>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleManualSync('RESULTS')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} /> Sync Public Results
                </button>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-3 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700"
                >
                  <Upload className="h-3.5 w-3.5" /> Import CSV / JSON / Excel
                </button>
              </div>
            </div>
          </div>

          {isAdmin && (
            <form onSubmit={handleSaveSettings} className="grid gap-3 rounded-xl border border-[#d8e2dc] bg-white p-4 text-xs sm:grid-cols-2 lg:grid-cols-4 dark:border-[#1f4236] dark:bg-[#0f221b]">
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Authorized Tenders & Amendments Feed URL (HTTPS only)</label>
                <input type="url" value={settingsForm.ppmoFeedUrl} onChange={(e) => setSettingsForm({ ...settingsForm, ppmoFeedUrl: e.target.value })} placeholder="https://bolpatra.gov.np/..." className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Authorized Public Results Feed URL (HTTPS only)</label>
                <input type="url" value={settingsForm.ppmoResultsUrl} onChange={(e) => setSettingsForm({ ...settingsForm, ppmoResultsUrl: e.target.value })} placeholder="https://bolpatra.gov.np/..." className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Allowed Feed Hosts (comma-separated)</label>
                <input type="text" value={settingsForm.authorizedFeedHosts} onChange={(e) => setSettingsForm({ ...settingsForm, authorizedFeedHosts: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-xs dark:border-[#1f4236]" />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Connector Mode</label>
                <select
                  value={settingsForm.connectorMode}
                  onChange={(e) => setSettingsForm({ ...settingsForm, connectorMode: e.target.value as 'AUTO' | 'OFFICIAL_API' | 'PUBLIC_FEED' })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs font-semibold dark:border-[#1f4236]"
                >
                  <option value="AUTO">Auto (API key if set, else Public Feed)</option>
                  <option value="PUBLIC_FEED">Public Feed (No API Key)</option>
                  <option value="OFFICIAL_API">Official API (Optional Secret Key)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Tender Sync Interval (min)</label>
                <input type="number" min="5" max="1440" value={settingsForm.tenderSyncIntervalMin} onChange={(e) => setSettingsForm({ ...settingsForm, tenderSyncIntervalMin: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs tabular-nums dark:border-[#1f4236]" />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Results Sync Interval (min)</label>
                <input type="number" min="15" max="1440" value={settingsForm.resultSyncIntervalMin} onChange={(e) => setSettingsForm({ ...settingsForm, resultSyncIntervalMin: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs tabular-nums dark:border-[#1f4236]" />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Max Retries</label>
                <input type="number" min="0" max="5" value={settingsForm.maxRetries} onChange={(e) => setSettingsForm({ ...settingsForm, maxRetries: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs tabular-nums dark:border-[#1f4236]" />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">API Key Header Name</label>
                <input type="text" value={settingsForm.apiKeyHeaderName} onChange={(e) => setSettingsForm({ ...settingsForm, apiKeyHeaderName: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-xs dark:border-[#1f4236]" />
              </div>
              <div className="flex items-end pb-1.5">
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-800 dark:text-white">
                  <input type="checkbox" checked={settingsForm.autoSyncEnabled} onChange={(e) => setSettingsForm({ ...settingsForm, autoSyncEnabled: e.target.checked })} className="h-4 w-4 rounded border-[#d8e2dc] text-emerald-600" />
                  Enable Auto-Sync Scheduler
                </label>
              </div>
              <div className="flex items-end justify-end">
                <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700">
                  Save Sync Config
                </button>
              </div>
            </form>
          )}

          <div className="overflow-hidden rounded-xl border border-[#d8e2dc] bg-white dark:border-[#1f4236] dark:bg-[#0f221b]">
            <div className="border-b border-[#d8e2dc] bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-white">
              Synchronization & Import History Logs
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#d8e2dc] text-[11px] uppercase text-slate-500 dark:border-[#1f4236] dark:text-[#b4c7bd]">
                  <tr>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Fetched / New / Upd / Skip</th>
                    <th className="px-3 py-2">By</th>
                    <th className="px-3 py-2">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d8e2dc] dark:divide-[#1f4236]">
                  {syncLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">{l.started_at.replace('T', ' ').slice(0, 19)}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">{l.sync_type}</td>
                      <td className="px-3 py-2 text-slate-800 dark:text-white">{l.source_name}</td>
                      <td className="px-3 py-2"><StatusBadge status={l.status} /></td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {l.records_fetched} / <span className="text-emerald-700 dark:text-green-300">{l.records_inserted}</span> / {l.records_updated} / {l.duplicates_skipped}
                      </td>
                      <td className="px-3 py-2 text-[11px]">{l.triggered_by || 'system'}</td>
                      <td className="max-w-xs truncate px-3 py-2 text-[11px] text-slate-600 dark:text-[#c7d6ce]" title={l.error_message || ''}>
                        {l.error_message || '—'}
                      </td>
                    </tr>
                  ))}
                  {syncLogs.length === 0 && (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500 dark:text-[#b4c7bd]">No sync or import attempts recorded yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Detail / Edit Modal */}
      <TenderDetailModal
        tenderId={selectedTenderId}
        initialTab={detailInitialTab}
        assignees={assignees}
        onClose={() => setSelectedTenderId(null)}
        onUpdated={loadData}
      />

      {/* Skip / Non-Bid Reason Modal */}
      <Modal
        open={Boolean(skipTarget)}
        onClose={() => setSkipTarget(null)}
        title={skipTarget ? `Skip Tender (Non-Bid) — ${skipTarget.ifb_number || skipTarget.tender_number}` : ''}
      >
        <form onSubmit={handleConfirmSkip} className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-[#e2ebe6]">
            This will declare <strong>{skipTarget?.tender_name}</strong> as a <strong>Non-Bid</strong> tender and remove it from the Eligible Tenders queue.
          </p>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Reason for Skipping (optional)</label>
            <input
              type="text"
              value={skipReason}
              onChange={(e) => setSkipReason(e.target.value)}
              placeholder="e.g., Non-core category, low margin, capacity full"
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSkipTarget(null)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 font-medium text-slate-700 dark:border-[#1f4236] dark:text-white">
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700">
              Confirm Non-Bid & Remove
            </button>
          </div>
        </form>
      </Modal>

      {/* Attachment Preview Modal */}
      <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />

      {/* Import Official Notices Modal */}
      <Modal open={importModalOpen} onClose={() => setImportModalOpen(false)} title="Import Official PPMO / Bolpatra Notices">
        <form onSubmit={handleImportSubmit} className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-[#e2ebe6]">
            Upload an official <strong>.csv</strong>, <strong>.json</strong> (including OCDS releases), or <strong>.xlsx</strong> export containing tenders, amendments, or contract award results. Categories (<em>Sanitary Pads</em>, <em>Diapers</em>, <em>Gloves and Surgical</em>, <em>Others</em>) and duplicates are automatically detected.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Import Type</label>
              <select value={importType} onChange={(e) => setImportType(e.target.value as typeof importType)} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]">
                <option value="TENDERS_AMENDMENTS">Tenders & Amendments</option>
                <option value="RESULTS">Public Evaluation / Award Results</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Select File (.csv, .json, .xlsx)</label>
              <input type="file" accept=".csv,.json,.xlsx,.xls" onChange={(e) => setImportFile(e.target.files?.[0] || null)} className="w-full text-xs" />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Or Paste CSV / JSON / OCDS Text</label>
            <textarea
              rows={6}
              value={importRawText}
              onChange={(e) => setImportRawText(e.target.value)}
              placeholder='[{"ifb_number":"IFB-01-2083/84","title":"Supply of Sanitary Pads","procuring_entity":"...","province":"Koshi","district":"Morang","tender_type":"BOQ","publication_date":"2026-12-20","submission_deadline":"2027-01-19","estimated_budget":2500000}]'
              className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-[11px] dark:border-[#1f4236]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportModalOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 font-medium text-slate-700 dark:border-[#1f4236] dark:text-white">Cancel</button>
            <button type="submit" disabled={importing} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
              {importing ? 'Importing...' : 'Import & Analyze Eligibility'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Register New Manual Tender Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Register New Tender">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Tender ID (Auto)</label>
              <input type="text" value={form.tenderNumber} onChange={(e) => setForm({ ...form, tenderNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] bg-slate-50 px-3 py-2 font-mono text-sm font-semibold dark:border-[#1f4236] dark:bg-[#142d24]" placeholder="TND-83/84-0001" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">IFB No. (optional)</label>
              <input type="text" value={form.ifbNumber} onChange={(e) => setForm({ ...form, ifbNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono text-sm dark:border-[#1f4236]" placeholder="e.g., NCB-01-2083/84" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Tender Type (BOQ / SOR)</label>
              <select value={form.tenderType} onChange={(e) => setForm({ ...form, tenderType: e.target.value as TenderType })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm font-semibold dark:border-[#1f4236]">
                <option value="BOQ">BOQ</option>
                <option value="SOR">SOR</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Item Category</label>
              <select value={form.productCategory} onChange={(e) => setForm({ ...form, productCategory: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]">
                <option value="">Auto-Detect from Title / Items</option>
                {TENDER_ITEM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Project / Tender Title</label>
              <input type="text" required value={form.tenderName} onChange={(e) => setForm({ ...form, tenderName: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Procuring Entity / Organization</label>
              <input type="text" required value={form.organizationName} onChange={(e) => setForm({ ...form, organizationName: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Contact Info</label>
              <input type="text" required value={form.contactInfo} onChange={(e) => setForm({ ...form, contactInfo: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Location / Address</label>
              <input type="text" required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Province (optional)</label>
              <input type="text" value={form.province} onChange={(e) => setForm({ ...form, province: e.target.value })} placeholder="e.g., Koshi" className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">District (optional)</label>
              <input type="text" value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} placeholder="e.g., Morang" className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Municipality (optional)</label>
              <input type="text" value={form.municipality} onChange={(e) => setForm({ ...form, municipality: e.target.value })} placeholder="e.g., Biratnagar" className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Estimated Budget (NPR, optional)</label>
              <input type="number" min="0" step="any" value={form.estimatedBudget} onChange={(e) => setForm({ ...form, estimatedBudget: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Published Date</label>
              <input type="date" required value={form.publicationDate} onChange={(e) => setForm({ ...form, publicationDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Deadline Date</label>
              <input type="date" required value={form.submissionDeadline} onChange={(e) => setForm({ ...form, submissionDeadline: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Bid Security Amount (NPR)</label>
              <input type="number" min="0" step="any" value={form.bidSecurityAmount} onChange={(e) => setForm({ ...form, bidSecurityAmount: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm tabular-nums dark:border-[#1f4236]" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Bid Security & Result</label>
              <div className="grid grid-cols-2 gap-2">
                <select value={form.bidSecurityStatus} onChange={(e) => setForm({ ...form, bidSecurityStatus: e.target.value as TenderRow['bid_security_status'] })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                  <option value="Pending">Pending</option>
                  <option value="Submitted">Submitted</option>
                  <option value="Released">Released</option>
                </select>
                <select value={form.tenderResult} onChange={(e) => setForm({ ...form, tenderResult: e.target.value as TenderRow['tender_result'] })} className="rounded-lg border border-[#d8e2dc] px-2 py-2 text-sm dark:border-[#1f4236]">
                  <option value="Pending">Pending</option>
                  <option value="Win">Win</option>
                  <option value="Lose">Lose</option>
                </select>
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Official Source URL (optional)</label>
              <input type="url" value={form.sourceUrl} onChange={(e) => setForm({ ...form, sourceUrl: e.target.value })} placeholder="https://bolpatra.gov.np/..." className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-sm dark:border-[#1f4236]" />
            </div>
          </div>

          <div className="rounded-lg border border-[#d8e2dc] p-3.5 dark:border-[#1f4236]">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-[#f1f5f3]">Tender Items</span>
              <button
                type="button"
                onClick={() => setItems([...items, { itemName: '', unitName: 'PCS', quantity: 100, rate: 0 }])}
                className="text-xs font-semibold text-emerald-700 dark:text-green-300"
              >
                + Add Item
              </button>
            </div>
            <div className="space-y-2">
              {items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <select
                    value={it.itemId || ''}
                    onChange={(e) => {
                      const chosen = master?.items.find((m) => m.id === e.target.value);
                      const copy = [...items];
                      if (chosen) {
                        copy[idx] = {
                          ...copy[idx],
                          itemId: chosen.id,
                          itemName: chosen.item_name,
                          unitName: chosen.unit_symbol,
                          rate: chosen.standard_rate,
                        };
                      }
                      setItems(copy);
                    }}
                    className="col-span-4 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                  >
                    <option value="">Custom / Pick Item...</option>
                    {master?.items.map((m) => (
                      <option key={m.id} value={m.id}>{m.item_name}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Item Name"
                    value={it.itemName}
                    onChange={(e) => {
                      const copy = [...items];
                      copy[idx].itemName = e.target.value;
                      setItems(copy);
                    }}
                    className="col-span-3 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]"
                  />
                  <input
                    type="number"
                    min="1"
                    required
                    placeholder="Qty"
                    value={it.quantity}
                    onChange={(e) => {
                      const copy = [...items];
                      copy[idx].quantity = Number(e.target.value);
                      setItems(copy);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                  />
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    placeholder="Rate"
                    value={it.rate}
                    onChange={(e) => {
                      const copy = [...items];
                      copy[idx].rate = Number(e.target.value);
                      setItems(copy);
                    }}
                    className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]"
                  />
                  <button
                    type="button"
                    disabled={items.length === 1}
                    onClick={() => setItems(items.filter((_, i) => i !== idx))}
                    className="col-span-1 text-slate-400 hover:text-red-600 disabled:opacity-30 dark:text-orange-200"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-[#d8e2dc] px-4 py-2 text-sm font-medium text-slate-700 dark:border-[#1f4236] dark:text-[#f1f5f3]">Cancel</button>
            <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">Register Tender</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
