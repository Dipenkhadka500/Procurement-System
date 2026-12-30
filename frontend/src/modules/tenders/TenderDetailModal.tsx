import React, { useEffect, useState } from 'react';
import {
  ExternalLink,
  Eye,
  FileText,
  History,
  Paperclip,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Trophy,
  AlertTriangle,
  Upload,
} from 'lucide-react';
import { apiClient, apiDelete, apiGet, apiPatch, apiPost } from '../../services/api';
import { useNotification } from '../../contexts/NotificationContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { AttachmentPreviewModal, type PreviewAttachmentTarget } from '../../components/ui/AttachmentPreviewModal';
import { formatCurrency, formatDate, todayIso } from '../../utils/formatters';
import {
  ELIGIBILITY_STATUSES,
  LIFECYCLE_STAGES,
  TENDER_ITEM_CATEGORIES,
  sourceLabel,
  type AssigneeUser,
  type EligibilityStatus,
  type LifecycleStatus,
  type TenderDetail,
  type TenderType,
} from './tenderTypes';

export type DetailTab = 'overview' | 'edit' | 'eligibility' | 'bid' | 'amendments' | 'documents' | 'result' | 'audit';

interface Props {
  tenderId: string | null;
  initialTab?: DetailTab;
  assignees: AssigneeUser[];
  onClose: () => void;
  onUpdated: () => void;
}

export const TenderDetailModal: React.FC<Props> = ({ tenderId, initialTab = 'overview', assignees, onClose, onUpdated }) => {
  const { notifyError, notifySuccess } = useNotification();
  const [detail, setDetail] = useState<TenderDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const [previewTarget, setPreviewTarget] = useState<PreviewAttachmentTarget | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [uploadingResultFile, setUploadingResultFile] = useState(false);
  const [updatingVerification, setUpdatingVerification] = useState(false);

  const [editForm, setEditForm] = useState({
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
    fiscalYear: '',
    publicationDate: todayIso(),
    submissionDeadline: todayIso(),
    estimatedBudget: '',
    bidSecurityAmount: 0,
    bidSecurityStatus: 'Pending' as 'Pending' | 'Submitted' | 'Released' | 'Forfeited',
    sourceUrl: '',
    remarks: '',
  });
  const [editItems, setEditItems] = useState<Array<{ itemId?: string; itemName: string; unitName: string; quantity: number; rate: number }>>([]);

  const [eligForm, setEligForm] = useState({
    eligibilityStatus: 'Manual Verification Required' as EligibilityStatus,
    reviewNotes: '',
    nonParticipationReason: '',
  });

  const [bidForm, setBidForm] = useState({
    lifecycleStatus: 'Identified' as LifecycleStatus,
    responsibleEmployeeId: '',
    bidPrepStatus: 'Not Started' as 'Not Started' | 'In Progress' | 'Ready' | 'Not Participating',
    bidSubmissionStatus: 'Pending' as 'Pending' | 'Submitted' | 'Withdrawn' | 'Not Participated',
    submissionDate: '',
    quotedBidAmount: 0,
    bidSecurityAmount: 0,
    bidSecurityStatus: 'Pending' as 'Pending' | 'Submitted' | 'Released' | 'Forfeited',
    nonParticipationReason: '',
    remarks: '',
  });

  const [resultForm, setResultForm] = useState({
    tenderResult: 'Pending' as 'Pending' | 'Win' | 'Lose',
    bidSecurityStatus: 'Pending' as 'Pending' | 'Submitted' | 'Released' | 'Forfeited',
    winningBidder: '',
    contractAwardAmount: '',
    awardDate: '',
    isPubliclyDisclosed: false,
    lossReason: '',
    evaluationSummary: '',
    remarks: '',
  });

  const [amendForm, setAmendForm] = useState({
    amendmentType: 'Deadline Extension' as 'Deadline Extension' | 'Corrigendum' | 'Cancellation' | 'Clarification' | 'Other',
    newDeadline: '',
    publishedDate: todayIso(),
    description: '',
    sourceUrl: '',
  });

  const [docForm, setDocForm] = useState({
    docType: 'Bid Document',
    title: '',
    sourceUrl: '',
  });
  const [docFile, setDocFile] = useState<File | null>(null);

  const loadDetail = async (id: string) => {
    setLoading(true);
    try {
      const data = await apiGet<TenderDetail>(`/tenders/detail/${id}`);
      setDetail(data);
      setEditForm({
        tenderNumber: data.tender_number || '',
        ifbNumber: data.ifb_number || data.govt_tender_id || data.tender_number || '',
        tenderType: (data.tender_type === 'SOR' ? 'SOR' : 'BOQ') as TenderType,
        tenderName: data.tender_name || '',
        organizationName: data.organization_name || '',
        address: data.address || '',
        contactInfo: data.contact_info || '',
        province: data.province || '',
        district: data.district || '',
        municipality: data.municipality || '',
        productCategory: data.product_category || '',
        fiscalYear: data.fiscal_year || '',
        publicationDate: data.publication_date || todayIso(),
        submissionDeadline: data.submission_deadline || todayIso(),
        estimatedBudget: data.estimated_budget !== null && data.estimated_budget !== undefined ? String(data.estimated_budget) : '',
        bidSecurityAmount: Number(data.bid_security_amount || 0),
        bidSecurityStatus: data.bid_security_status || 'Pending',
        sourceUrl: data.source_url || '',
        remarks: data.remarks || '',
      });
      setEditItems(
        (data.items || []).map((i) => ({
          itemId: i.item_id || undefined,
          itemName: i.item_name,
          unitName: i.unit_name,
          quantity: Number(i.quantity || 1),
          rate: Number(i.rate || 0),
        }))
      );
      setEligForm({
        eligibilityStatus: data.eligibility_status || 'Manual Verification Required',
        reviewNotes: data.eligibility_review_notes || '',
        nonParticipationReason: data.eligibility_non_participation_reason || data.remarks || '',
      });
      setBidForm({
        lifecycleStatus: data.lifecycle_status || 'Identified',
        responsibleEmployeeId: data.responsible_employee_id || '',
        bidPrepStatus: data.bid_prep_status || 'Not Started',
        bidSubmissionStatus: data.bid_submission_status || 'Pending',
        submissionDate: data.submission_date || '',
        quotedBidAmount: Number(data.quoted_bid_amount || 0),
        bidSecurityAmount: Number(data.bid_security_amount || 0),
        bidSecurityStatus: data.bid_security_status || 'Pending',
        nonParticipationReason: data.eligibility_non_participation_reason || '',
        remarks: data.remarks || '',
      });
      setResultForm({
        tenderResult: data.tender_result || 'Pending',
        bidSecurityStatus: data.bid_security_status || 'Pending',
        winningBidder: data.winning_bidder || '',
        contractAwardAmount: data.contract_award_amount !== null && data.contract_award_amount !== undefined ? String(data.contract_award_amount) : '',
        awardDate: data.award_date || '',
        isPubliclyDisclosed: Boolean(data.is_publicly_disclosed),
        lossReason: data.loss_reason || '',
        evaluationSummary: data.evaluation_summary || '',
        remarks: data.remarks || '',
      });
      setAmendForm((prev) => ({ ...prev, newDeadline: data.submission_deadline || '' }));
    } catch (err) {
      notifyError('Failed to load tender details', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (tenderId) {
      setTab(initialTab);
      loadDetail(tenderId);
    } else {
      setDetail(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenderId, initialTab]);

  const handleSaveManualEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSavingEdit(true);
    try {
      await apiPatch(`/tenders/${detail.id}`, {
        tenderNumber: editForm.tenderNumber.trim() || undefined,
        ifbNumber: editForm.ifbNumber.trim() || undefined,
        tenderType: editForm.tenderType,
        tenderName: editForm.tenderName.trim(),
        organizationName: editForm.organizationName.trim(),
        address: editForm.address.trim(),
        contactInfo: editForm.contactInfo.trim(),
        province: editForm.province.trim() || null,
        district: editForm.district.trim() || null,
        municipality: editForm.municipality.trim() || null,
        productCategory: editForm.productCategory.trim() || null,
        fiscalYear: editForm.fiscalYear.trim() || null,
        publicationDate: editForm.publicationDate,
        submissionDeadline: editForm.submissionDeadline,
        estimatedBudget: editForm.estimatedBudget.trim() ? Number(editForm.estimatedBudget) : null,
        bidSecurityAmount: Number(editForm.bidSecurityAmount || 0),
        bidSecurityStatus: editForm.bidSecurityStatus,
        sourceUrl: editForm.sourceUrl.trim() || null,
        remarks: editForm.remarks.trim() || null,
        items: editItems.filter((it) => it.itemName.trim() && it.quantity > 0),
      });
      notifySuccess('Tender Updated', `${editForm.tenderNumber || detail.tender_number} saved successfully`);
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Failed to update tender', err instanceof Error ? err.message : '');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleUploadResultAttachment = async (file: File | null) => {
    if (!detail || !file) return;
    setUploadingResultFile(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiClient.post(`/tenders/${detail.id}/result-attachment`, fd);
      notifySuccess('Data Source Uploaded', `${file.name} attached to ${detail.tender_number}`);
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Upload failed', err instanceof Error ? err.message : 'Only PDF, JPEG, or PNG files are allowed.');
    } finally {
      setUploadingResultFile(false);
    }
  };

  const handleUpdateVerification = async (verificationStatus: 'Unverified' | 'Verified' | 'Needs Review') => {
    if (!detail) return;
    setUpdatingVerification(true);
    try {
      await apiPatch(`/tenders/${detail.id}/verification`, { verificationStatus });
      notifySuccess('Verification Updated', `${detail.tender_number} marked as ${verificationStatus}`);
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Verification update failed', err instanceof Error ? err.message : '');
    } finally {
      setUpdatingVerification(false);
    }
  };

  const handleSaveEligibility = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiPatch(`/tenders/${detail.id}/eligibility`, eligForm);
      notifySuccess('Eligibility Updated', `${detail.tender_number} set to ${eligForm.eligibilityStatus}`);
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Eligibility update failed', err instanceof Error ? err.message : '');
    }
  };

  const handleSaveBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiPatch(`/tenders/${detail.id}/bid`, {
        ...bidForm,
        responsibleEmployeeId: bidForm.responsibleEmployeeId || null,
        submissionDate: bidForm.submissionDate || null,
        nonParticipationReason: bidForm.nonParticipationReason || null,
        remarks: bidForm.remarks || null,
      });
      notifySuccess('Bid & Lifecycle Saved', `${detail.tender_number} moved to ${bidForm.lifecycleStatus}`);
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Bid update failed', err instanceof Error ? err.message : '');
    }
  };

  const handleSaveResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiPatch(`/tenders/${detail.id}/result`, {
        tenderResult: resultForm.tenderResult,
        bidSecurityStatus: resultForm.bidSecurityStatus,
        winningBidder: resultForm.winningBidder || undefined,
        contractAwardAmount: resultForm.contractAwardAmount.trim() ? Number(resultForm.contractAwardAmount) : null,
        awardDate: resultForm.awardDate || undefined,
        isPubliclyDisclosed: resultForm.isPubliclyDisclosed,
        lossReason: resultForm.lossReason || undefined,
        evaluationSummary: resultForm.evaluationSummary || undefined,
        remarks: resultForm.remarks || undefined,
      });
      notifySuccess(
        'Result Updated',
        resultForm.tenderResult === 'Win'
          ? `${detail.tender_number} marked Won — synced to Tender Tracking`
          : `${detail.tender_number} result saved`
      );
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Result update failed', err instanceof Error ? err.message : '');
    }
  };

  const handleAddAmendment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiPost(`/tenders/${detail.id}/amendments`, {
        ...amendForm,
        newDeadline: amendForm.newDeadline || undefined,
        sourceUrl: amendForm.sourceUrl || undefined,
      });
      notifySuccess('Amendment Added', `${amendForm.amendmentType} recorded for ${detail.tender_number}`);
      setAmendForm({ ...amendForm, description: '', sourceUrl: '' });
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Amendment failed', err instanceof Error ? err.message : '');
    }
  };

  const handleAddDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      const fd = new FormData();
      fd.append('title', docForm.title);
      fd.append('docType', docForm.docType);
      if (docForm.sourceUrl.trim()) fd.append('sourceUrl', docForm.sourceUrl.trim());
      if (docFile) fd.append('file', docFile);
      await apiClient.post(`/tenders/${detail.id}/documents`, fd);
      notifySuccess('Document Attached', `"${docForm.title}" added`);
      setDocForm({ docType: 'Bid Document', title: '', sourceUrl: '' });
      setDocFile(null);
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Document upload failed', err instanceof Error ? err.message : 'Provide a valid URL or PDF/image file.');
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!detail) return;
    try {
      await apiDelete(`/tenders/${detail.id}/documents/${docId}`);
      notifySuccess('Document Removed', 'Attachment deleted from register');
      await loadDetail(detail.id);
      onUpdated();
    } catch (err) {
      notifyError('Delete failed', err instanceof Error ? err.message : '');
    }
  };

  const tabs: Array<{ id: DetailTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <FileText className="h-3.5 w-3.5" /> },
    { id: 'edit', label: 'Edit Tender', icon: <Pencil className="h-3.5 w-3.5" /> },
    { id: 'eligibility', label: 'Eligibility', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
    { id: 'bid', label: 'Bid & Lifecycle', icon: <Plus className="h-3.5 w-3.5" /> },
    { id: 'amendments', label: `Amendments (${detail?.amendments?.length || 0})`, icon: <AlertTriangle className="h-3.5 w-3.5" /> },
    { id: 'documents', label: `Docs (${detail?.documents?.length || 0})`, icon: <Paperclip className="h-3.5 w-3.5" /> },
    { id: 'result', label: 'Result & Award', icon: <Trophy className="h-3.5 w-3.5" /> },
    { id: 'audit', label: 'Audit Log', icon: <History className="h-3.5 w-3.5" /> },
  ];

  return (
    <>
    <Modal
      open={Boolean(tenderId)}
      onClose={onClose}
      title={detail ? `${detail.tender_number} — ${detail.tender_name}` : 'Tender Record'}
      maxWidthClass="max-w-5xl"
    >
      {loading && !detail ? (
        <div className="py-12 text-center text-sm text-slate-500 dark:text-[#c7d6ce]">Loading tender record...</div>
      ) : !detail ? null : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 border-b border-[#d8e2dc] pb-3 dark:border-[#1f4236]">
            <StatusBadge status={detail.tender_type || 'BOQ'} />
            <StatusBadge status={detail.product_category || 'Others'} />
            <StatusBadge status={detail.lifecycle_status || 'Identified'} />
            <StatusBadge status={detail.eligibility_status || 'Manual Verification Required'} />
            <span className="rounded border border-[#d8e2dc] bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-[#1f4236] dark:bg-[#142d24] dark:text-green-300">
              Source: {sourceLabel(detail.source_type)}
            </span>
            <label className="inline-flex items-center gap-1.5 rounded border border-[#d8e2dc] bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-[#1f4236] dark:bg-[#0f241c] dark:text-[#e2ebe6]">
              <span className="text-slate-500 dark:text-[#9cb3a8]">Verification:</span>
              <select
                value={detail.verification_status || 'Unverified'}
                disabled={updatingVerification}
                onChange={(e) =>
                  handleUpdateVerification(e.target.value as 'Unverified' | 'Verified' | 'Needs Review')
                }
                aria-label="Tender Verification Status"
                className="bg-transparent text-[11px] font-semibold outline-none disabled:opacity-60 dark:bg-[#0f241c] dark:text-green-300"
              >
                <option value="Unverified">Unverified</option>
                <option value="Verified">Verified</option>
                <option value="Needs Review">Needs Review</option>
              </select>
            </label>
            {detail.source_url && (
              <a
                href={detail.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-green-300"
              >
                <ExternalLink className="h-3 w-3" /> Official Notice Link
              </a>
            )}
          </div>

          {/* Inner tab bar */}
          <div className="flex flex-wrap gap-1 border-b border-[#d8e2dc] dark:border-[#1f4236]">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                  tab === t.id
                    ? 'border-emerald-600 text-emerald-800 dark:border-green-400 dark:text-green-300'
                    : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-[#c7d6ce] dark:hover:text-white'
                }`}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>

          {tab === 'overview' && (
            <div className="space-y-4 text-xs">
              <div className="grid gap-3 rounded-lg border border-[#d8e2dc] bg-slate-50/70 p-4 sm:grid-cols-2 lg:grid-cols-3 dark:border-[#1f4236] dark:bg-[#142d24]/60">
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Tender ID / IFB No.</span><span className="font-mono font-semibold text-slate-900 dark:text-white">{detail.tender_number} · {detail.ifb_number || detail.govt_tender_id || '—'}</span></div>
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Procuring Entity</span><span className="font-semibold text-slate-900 dark:text-white">{detail.organization_name}</span></div>
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Tender Type / Category</span><span className="font-semibold text-slate-900 dark:text-white">{detail.tender_type || 'BOQ'} · {detail.product_category || 'Others'}</span></div>
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Province / District / Municipality</span><span className="font-medium text-slate-900 dark:text-white">{[detail.province, detail.district, detail.municipality].filter(Boolean).join(' · ') || detail.address}</span></div>
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Publication / Deadline</span><span className="font-mono font-semibold text-slate-900 dark:text-white">{formatDate(detail.publication_date)} → {formatDate(detail.submission_deadline)}</span></div>
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Estimated Budget</span><span className="font-mono font-semibold text-slate-900 dark:text-white">{detail.estimated_budget ? formatCurrency(detail.estimated_budget) : 'Not Disclosed'}</span></div>
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Fiscal Year</span><span className="font-mono text-slate-900 dark:text-white">{detail.fiscal_year || '—'}</span></div>
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Quoted Bid Amount (excl. VAT)</span><span className="font-mono font-semibold text-slate-900 dark:text-white">{detail.quoted_bid_amount ? formatCurrency(detail.quoted_bid_amount) : '—'}</span></div>
                <div><span className="block text-[11px] text-slate-500 dark:text-[#b4c7bd]">Responsible Staff</span><span className="text-slate-900 dark:text-white">{detail.responsible_employee_name || 'Unassigned'}</span></div>
              </div>

              {(detail.product_details || detail.remarks) && (
                <div className="rounded-lg border border-[#d8e2dc] p-3 dark:border-[#1f4236]">
                  <span className="mb-1 block font-semibold text-slate-700 dark:text-green-300">Notice Details / Remarks</span>
                  <p className="whitespace-pre-wrap text-slate-700 dark:text-[#e2ebe6]">{detail.product_details || detail.remarks}</p>
                </div>
              )}

              {detail.items.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-[#d8e2dc] dark:border-[#1f4236]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-700 dark:bg-[#142d24] dark:text-green-300">
                      <tr>
                        <th className="px-3 py-2">Item</th>
                        <th className="px-3 py-2">Unit</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Rate</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#d8e2dc] dark:divide-[#1f4236]">
                      {detail.items.map((it) => (
                        <tr key={it.id}>
                          <td className="px-3 py-2 text-slate-900 dark:text-white">{it.item_name}</td>
                          <td className="px-3 py-2 text-slate-700 dark:text-[#e2ebe6]">{it.unit_name}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{it.quantity}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{formatCurrency(it.rate)}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">{formatCurrency(it.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setTab('edit')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d2b22] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600"
                >
                  <Pencil className="h-3.5 w-3.5" /> Edit Tender Record
                </button>
              </div>
            </div>
          )}

          {tab === 'edit' && (
            <form onSubmit={handleSaveManualEdit} className="space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Tender ID</label>
                  <input type="text" required value={editForm.tenderNumber} onChange={(e) => setEditForm({ ...editForm, tenderNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono font-semibold dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">IFB No.</label>
                  <input type="text" value={editForm.ifbNumber} onChange={(e) => setEditForm({ ...editForm, ifbNumber: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-mono dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Tender Type (BOQ / SOR)</label>
                  <select value={editForm.tenderType} onChange={(e) => setEditForm({ ...editForm, tenderType: e.target.value as TenderType })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-semibold dark:border-[#1f4236]">
                    <option value="BOQ">BOQ</option>
                    <option value="SOR">SOR</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Project / Tender Title</label>
                  <input type="text" required value={editForm.tenderName} onChange={(e) => setEditForm({ ...editForm, tenderName: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Item Category</label>
                  <select value={editForm.productCategory} onChange={(e) => setEditForm({ ...editForm, productCategory: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 font-semibold dark:border-[#1f4236]">
                    <option value="">Auto-Detect from Title/Items</option>
                    {TENDER_ITEM_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Procuring Entity</label>
                  <input type="text" required value={editForm.organizationName} onChange={(e) => setEditForm({ ...editForm, organizationName: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Location / Address</label>
                  <input type="text" required value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Contact Info</label>
                  <input type="text" required value={editForm.contactInfo} onChange={(e) => setEditForm({ ...editForm, contactInfo: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Province</label>
                  <input type="text" value={editForm.province} onChange={(e) => setEditForm({ ...editForm, province: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">District</label>
                  <input type="text" value={editForm.district} onChange={(e) => setEditForm({ ...editForm, district: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Municipality</label>
                  <input type="text" value={editForm.municipality} onChange={(e) => setEditForm({ ...editForm, municipality: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Published Date</label>
                  <input type="date" required value={editForm.publicationDate} onChange={(e) => setEditForm({ ...editForm, publicationDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Deadline Date</label>
                  <input type="date" required value={editForm.submissionDeadline} onChange={(e) => setEditForm({ ...editForm, submissionDeadline: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Estimated Budget (NPR)</label>
                  <input type="number" min="0" step="any" value={editForm.estimatedBudget} onChange={(e) => setEditForm({ ...editForm, estimatedBudget: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 tabular-nums dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Bid Security Amount (NPR)</label>
                  <input type="number" min="0" step="any" value={editForm.bidSecurityAmount} onChange={(e) => setEditForm({ ...editForm, bidSecurityAmount: Number(e.target.value) })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 tabular-nums dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Bid Security Status</label>
                  <select value={editForm.bidSecurityStatus} onChange={(e) => setEditForm({ ...editForm, bidSecurityStatus: e.target.value as typeof editForm.bidSecurityStatus })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]">
                    <option value="Pending">Pending</option>
                    <option value="Submitted">Submitted</option>
                    <option value="Released">Released</option>
                    <option value="Forfeited">Forfeited</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Official Source URL</label>
                  <input type="url" value={editForm.sourceUrl} onChange={(e) => setEditForm({ ...editForm, sourceUrl: e.target.value })} placeholder="https://bolpatra.gov.np/..." className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Remarks / Specification Summary</label>
                  <textarea rows={2} value={editForm.remarks} onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 dark:border-[#1f4236]" />
                </div>
              </div>

              <div className="rounded-lg border border-[#d8e2dc] p-3 dark:border-[#1f4236]">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-slate-700 dark:text-green-300">Tender Items</span>
                  <button
                    type="button"
                    onClick={() => setEditItems([...editItems, { itemName: '', unitName: 'PCS', quantity: 1, rate: 0 }])}
                    className="font-semibold text-emerald-700 hover:underline dark:text-green-300"
                  >
                    + Add Item Row
                  </button>
                </div>
                {editItems.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-[#b4c7bd]">No item rows yet. Click &ldquo;+ Add Item Row&rdquo; to enter line items.</p>
                ) : (
                  <div className="space-y-2">
                    {editItems.map((it, idx) => (
                      <div key={idx} className="grid grid-cols-12 items-center gap-2">
                        <input type="text" placeholder="Item Name" value={it.itemName} onChange={(e) => { const c = [...editItems]; c[idx].itemName = e.target.value; setEditItems(c); }} className="col-span-5 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]" />
                        <input type="text" placeholder="Unit" value={it.unitName} onChange={(e) => { const c = [...editItems]; c[idx].unitName = e.target.value; setEditItems(c); }} className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 dark:border-[#1f4236]" />
                        <input type="number" min="0.01" step="any" placeholder="Qty" value={it.quantity} onChange={(e) => { const c = [...editItems]; c[idx].quantity = Number(e.target.value); setEditItems(c); }} className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]" />
                        <input type="number" min="0" step="any" placeholder="Rate" value={it.rate} onChange={(e) => { const c = [...editItems]; c[idx].rate = Number(e.target.value); setEditItems(c); }} className="col-span-2 rounded border border-[#d8e2dc] px-2 py-1.5 tabular-nums dark:border-[#1f4236]" />
                        <button type="button" onClick={() => setEditItems(editItems.filter((_, i) => i !== idx))} className="col-span-1 text-red-600 hover:text-red-700 dark:text-red-300" title="Remove row">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setTab('overview')} className="rounded-lg border border-[#d8e2dc] px-4 py-2 font-medium text-slate-700 dark:border-[#1f4236] dark:text-white">
                  Cancel
                </button>
                <button type="submit" disabled={savingEdit} className="rounded-lg bg-[#0d2b22] px-4 py-2 font-semibold text-white hover:bg-[#143c30] disabled:opacity-60 dark:bg-emerald-700 dark:hover:bg-emerald-600">
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          )}

          {tab === 'eligibility' && (
            <form onSubmit={handleSaveEligibility} className="space-y-4 text-xs">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-orange-800/70 dark:bg-orange-950/40 dark:text-orange-200">
                <strong className="block">Advisory Recommendation: {detail.auto_recommendation || 'Manual Verification Required'}</strong>
                <p className="mt-1">{detail.confidence_note || 'Review official tender documents manually before participation approval.'}</p>
                <p className="mt-1 text-[11px] opacity-90">Automated eligibility checks are advisory only and must not be treated as verified legal or procurement decisions.</p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[#d8e2dc] p-3 dark:border-[#1f4236]">
                  <span className="mb-1 block font-semibold text-slate-700 dark:text-green-300">Matched Birat Healthcare Products</span>
                  <p className="text-slate-800 dark:text-white">{detail.matched_products?.length ? detail.matched_products.join(', ') : 'No automatic match'}</p>
                </div>
                <div className="rounded-lg border border-[#d8e2dc] p-3 dark:border-[#1f4236]">
                  <span className="mb-1 block font-semibold text-slate-700 dark:text-orange-300">Missing / Unverified Required Docs</span>
                  <p className="text-slate-800 dark:text-white">{detail.missing_docs?.length ? detail.missing_docs.join(', ') : 'None flagged'}</p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Eligibility Decision</label>
                  <select
                    value={eligForm.eligibilityStatus}
                    onChange={(e) => setEligForm({ ...eligForm, eligibilityStatus: e.target.value as EligibilityStatus })}
                    className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs font-semibold dark:border-[#1f4236]"
                  >
                    {ELIGIBILITY_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Non-Participation Reason (if not selected)</label>
                  <input
                    type="text"
                    value={eligForm.nonParticipationReason}
                    onChange={(e) => setEligForm({ ...eligForm, nonParticipationReason: e.target.value })}
                    placeholder="e.g., Margin too low, capacity booked, spec mismatch"
                    className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Staff Review Notes</label>
                  <textarea
                    rows={3}
                    value={eligForm.reviewNotes}
                    onChange={(e) => setEligForm({ ...eligForm, reviewNotes: e.target.value })}
                    className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                  />
                </div>
              </div>
              {detail.reviewed_by_name && (
                <div className="text-[11px] text-slate-500 dark:text-[#b4c7bd]">
                  Last reviewed by <span className="font-semibold text-slate-800 dark:text-white">{detail.reviewed_by_name}</span> on {formatDate(detail.reviewed_at)}
                </div>
              )}
              <div className="flex justify-end">
                <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">
                  Save Eligibility Decision
                </button>
              </div>
            </form>
          )}

          {tab === 'bid' && (
            <form onSubmit={handleSaveBid} className="grid gap-3 text-xs sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Tender Lifecycle Stage</label>
                <select
                  value={bidForm.lifecycleStatus}
                  onChange={(e) => setBidForm({ ...bidForm, lifecycleStatus: e.target.value as LifecycleStatus })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs font-semibold dark:border-[#1f4236]"
                >
                  {LIFECYCLE_STAGES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Responsible Employee</label>
                <select
                  value={bidForm.responsibleEmployeeId}
                  onChange={(e) => setBidForm({ ...bidForm, responsibleEmployeeId: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                >
                  <option value="">Unassigned</option>
                  {assignees.map((u) => (
                    <option key={u.id} value={u.id}>{u.full_name} ({u.username})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Bid Preparation Status</label>
                <select
                  value={bidForm.bidPrepStatus}
                  onChange={(e) => setBidForm({ ...bidForm, bidPrepStatus: e.target.value as typeof bidForm.bidPrepStatus })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                >
                  <option value="Not Started">Not Started</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Ready">Ready</option>
                  <option value="Not Participating">Not Participating</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Bid Submission Status</label>
                <select
                  value={bidForm.bidSubmissionStatus}
                  onChange={(e) => setBidForm({ ...bidForm, bidSubmissionStatus: e.target.value as typeof bidForm.bidSubmissionStatus })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Submitted">Submitted</option>
                  <option value="Withdrawn">Withdrawn</option>
                  <option value="Not Participated">Not Participated</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Submission Date</label>
                <input
                  type="date"
                  value={bidForm.submissionDate}
                  onChange={(e) => setBidForm({ ...bidForm, submissionDate: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Quoted Bid Amount (NPR)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={bidForm.quotedBidAmount}
                  onChange={(e) => setBidForm({ ...bidForm, quotedBidAmount: Number(e.target.value) })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs tabular-nums dark:border-[#1f4236]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Bid Security Amount (NPR)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={bidForm.bidSecurityAmount}
                  onChange={(e) => setBidForm({ ...bidForm, bidSecurityAmount: Number(e.target.value) })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs tabular-nums dark:border-[#1f4236]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Bid Security Status</label>
                <select
                  value={bidForm.bidSecurityStatus}
                  onChange={(e) => setBidForm({ ...bidForm, bidSecurityStatus: e.target.value as typeof bidForm.bidSecurityStatus })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                >
                  <option value="Pending">Pending</option>
                  <option value="Submitted">Submitted</option>
                  <option value="Released">Released</option>
                  <option value="Forfeited">Forfeited</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Non-Participation Reason (if applicable)</label>
                <input
                  type="text"
                  value={bidForm.nonParticipationReason}
                  onChange={(e) => setBidForm({ ...bidForm, nonParticipationReason: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Internal Remarks</label>
                <textarea
                  rows={2}
                  value={bidForm.remarks}
                  onChange={(e) => setBidForm({ ...bidForm, remarks: e.target.value })}
                  className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end">
                <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">
                  Update Bid & Lifecycle
                </button>
              </div>
            </form>
          )}

          {tab === 'amendments' && (
            <div className="space-y-4 text-xs">
              <form onSubmit={handleAddAmendment} className="grid gap-3 rounded-lg border border-[#d8e2dc] p-3 sm:grid-cols-3 dark:border-[#1f4236]">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Amendment Type</label>
                  <select
                    value={amendForm.amendmentType}
                    onChange={(e) => setAmendForm({ ...amendForm, amendmentType: e.target.value as typeof amendForm.amendmentType })}
                    className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]"
                  >
                    <option value="Deadline Extension">Deadline Extension</option>
                    <option value="Corrigendum">Corrigendum</option>
                    <option value="Cancellation">Cancellation</option>
                    <option value="Clarification">Clarification</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">New Deadline (if extended)</label>
                  <input type="date" value={amendForm.newDeadline} onChange={(e) => setAmendForm({ ...amendForm, newDeadline: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Published Date</label>
                  <input type="date" value={amendForm.publishedDate} onChange={(e) => setAmendForm({ ...amendForm, publishedDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]" />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Description</label>
                  <input type="text" required value={amendForm.description} onChange={(e) => setAmendForm({ ...amendForm, description: e.target.value })} placeholder="Amendment details..." className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]" />
                </div>
                <div className="flex items-end">
                  <button type="submit" className="w-full rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700">
                    Record Amendment
                  </button>
                </div>
              </form>

              <div className="divide-y divide-[#d8e2dc] rounded-lg border border-[#d8e2dc] dark:divide-[#1f4236] dark:border-[#1f4236]">
                {detail.amendments.length === 0 ? (
                  <div className="p-4 text-center text-slate-500 dark:text-[#b4c7bd]">No amendments or deadline extensions recorded.</div>
                ) : (
                  detail.amendments.map((a) => (
                    <div key={a.id} className="p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">{a.amendment_number} — {a.amendment_type}</span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-[#b4c7bd]">{formatDate(a.published_date)}</span>
                      </div>
                      <p className="mt-1 text-slate-700 dark:text-[#e2ebe6]">{a.description}</p>
                      {a.previous_deadline !== a.new_deadline && a.new_deadline && (
                        <div className="mt-1 font-mono text-[11px] text-orange-700 dark:text-orange-300">
                          Deadline: {formatDate(a.previous_deadline)} → {formatDate(a.new_deadline)}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'documents' && (
            <div className="space-y-4 text-xs">
              <form onSubmit={handleAddDocument} className="grid gap-3 rounded-lg border border-[#d8e2dc] p-3 sm:grid-cols-2 dark:border-[#1f4236]">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Document Title</label>
                  <input type="text" required value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} placeholder="e.g., Official Bid Document PDF" className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Document Type</label>
                  <select value={docForm.docType} onChange={(e) => setDocForm({ ...docForm, docType: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]">
                    <option value="Bid Document">Bid Document</option>
                    <option value="Notice Link">Notice Link</option>
                    <option value="Amendment">Amendment</option>
                    <option value="Technical Proposal">Technical Proposal</option>
                    <option value="Financial Proposal">Financial Proposal</option>
                    <option value="Award Notice">Award Notice</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Official Source URL (optional)</label>
                  <input type="url" value={docForm.sourceUrl} onChange={(e) => setDocForm({ ...docForm, sourceUrl: e.target.value })} placeholder="https://bolpatra.gov.np/..." className="w-full rounded-lg border border-[#d8e2dc] px-2.5 py-1.5 text-xs dark:border-[#1f4236]" />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Or Upload File (PDF / Image)</label>
                  <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setDocFile(e.target.files?.[0] || null)} className="w-full text-xs" />
                </div>
                <div className="sm:col-span-2 flex justify-end">
                  <button type="submit" className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700">
                    Attach Document
                  </button>
                </div>
              </form>

              <div className="divide-y divide-[#d8e2dc] rounded-lg border border-[#d8e2dc] dark:divide-[#1f4236] dark:border-[#1f4236]">
                {detail.documents.length === 0 ? (
                  <div className="p-4 text-center text-slate-500 dark:text-[#b4c7bd]">No documents attached yet.</div>
                ) : (
                  detail.documents.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-3 p-3">
                      <div>
                        <span className="font-semibold text-slate-900 dark:text-white">{d.title}</span>
                        <span className="ml-2 text-[11px] text-slate-500 dark:text-[#b4c7bd]">{d.doc_type}{d.file_name ? ` · ${d.file_name}` : ''}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {d.stored_name && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewTarget({
                                apiPath: `/tenders/${detail.id}/documents/${d.id}/download`,
                                fileName: d.file_name || d.title,
                                mimeType: d.mime_type,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-green-300"
                          >
                            <Eye className="h-3 w-3" /> View
                          </button>
                        )}
                        {d.source_url && (
                          <a href={d.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-green-300">
                            <ExternalLink className="h-3.5 w-3.5" /> Open
                          </a>
                        )}
                        <button type="button" onClick={() => handleDeleteDoc(d.id)} className="text-red-600 hover:text-red-700 dark:text-red-300" title="Remove document">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'result' && (
            <form onSubmit={handleSaveResult} className="grid gap-3 text-xs sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Final Result</label>
                <select value={resultForm.tenderResult} onChange={(e) => setResultForm({ ...resultForm, tenderResult: e.target.value as typeof resultForm.tenderResult })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs font-semibold dark:border-[#1f4236]">
                  <option value="Pending">Pending</option>
                  <option value="Win">Win (Sync Tender Tracking)</option>
                  <option value="Lose">Lose</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Bid Security Status</label>
                <select value={resultForm.bidSecurityStatus} onChange={(e) => setResultForm({ ...resultForm, bidSecurityStatus: e.target.value as typeof resultForm.bidSecurityStatus })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]">
                  <option value="Pending">Pending</option>
                  <option value="Submitted">Submitted</option>
                  <option value="Released">Released</option>
                  <option value="Forfeited">Forfeited</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Winning Bidder (leave blank if undisclosed)</label>
                <input type="text" value={resultForm.winningBidder} onChange={(e) => setResultForm({ ...resultForm, winningBidder: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]" />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Contract Award Amount (NPR, if disclosed)</label>
                <input type="number" min="0" step="any" value={resultForm.contractAwardAmount} onChange={(e) => setResultForm({ ...resultForm, contractAwardAmount: e.target.value })} placeholder="Undisclosed" className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs tabular-nums dark:border-[#1f4236]" />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Award Date</label>
                <input type="date" value={resultForm.awardDate} onChange={(e) => setResultForm({ ...resultForm, awardDate: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]" />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-800 dark:text-white">
                  <input type="checkbox" checked={resultForm.isPubliclyDisclosed} onChange={(e) => setResultForm({ ...resultForm, isPubliclyDisclosed: e.target.checked })} className="h-4 w-4 rounded border-[#d8e2dc] text-emerald-600" />
                  Publicly Disclosed Award (include in Competitor Report)
                </label>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Internal Reason for Loss (if unsuccessful)</label>
                <input type="text" value={resultForm.lossReason} onChange={(e) => setResultForm({ ...resultForm, lossReason: e.target.value })} placeholder="e.g., Price variance, technical specification gap" className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-semibold text-slate-700 dark:text-white">Evaluation Summary / Remarks</label>
                <textarea rows={2} value={resultForm.evaluationSummary} onChange={(e) => setResultForm({ ...resultForm, evaluationSummary: e.target.value })} className="w-full rounded-lg border border-[#d8e2dc] px-3 py-2 text-xs dark:border-[#1f4236]" />
              </div>
              <div className="sm:col-span-2 rounded-lg border border-[#d8e2dc] bg-slate-50/70 p-3 dark:border-[#1f4236] dark:bg-[#142d24]/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="block font-semibold text-slate-800 dark:text-white">Data Source Attachment (PDF / JPEG / PNG)</span>
                    <span className="text-[11px] text-slate-500 dark:text-[#b4c7bd]">
                      {detail.data_source_file_name || 'No file attached yet'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {Boolean(detail.has_result_attachment) && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewTarget({
                            apiPath: `/tenders/${detail.id}/result-attachment`,
                            fileName: detail.data_source_file_name || 'result-source',
                            mimeType: detail.data_source_mime_type,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-green-300"
                      >
                        <Eye className="h-3.5 w-3.5" /> View File
                      </button>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#d8e2dc] bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#1f4236] dark:bg-[#0b1b15] dark:text-white">
                      <Upload className="h-3.5 w-3.5" /> {uploadingResultFile ? 'Uploading...' : 'Upload Source'}
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        disabled={uploadingResultFile}
                        className="hidden"
                        onChange={(e) => {
                          handleUploadResultAttachment(e.target.files?.[0] || null);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>
              <div className="sm:col-span-2 flex justify-end">
                <button type="submit" className="rounded-lg bg-[#0d2b22] px-4 py-2 text-xs font-semibold text-white hover:bg-[#143c30] dark:bg-emerald-700 dark:hover:bg-emerald-600">
                  Save Final Result
                </button>
              </div>
            </form>
          )}

          {tab === 'audit' && (
            <div className="divide-y divide-[#d8e2dc] rounded-lg border border-[#d8e2dc] text-xs dark:divide-[#1f4236] dark:border-[#1f4236]">
              {detail.auditLogs.length === 0 ? (
                <div className="p-4 text-center text-slate-500 dark:text-[#b4c7bd]">No audit entries recorded for this tender yet.</div>
              ) : (
                detail.auditLogs.map((log) => (
                  <div key={log.id} className="flex flex-wrap items-start justify-between gap-2 p-3">
                    <div>
                      <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-green-300">{log.action}</span>
                      <p className="mt-0.5 text-slate-800 dark:text-white">{log.description}</p>
                    </div>
                    <div className="text-right text-[11px] text-slate-500 dark:text-[#b4c7bd]">
                      <div>{log.username}</div>
                      <div className="font-mono">{log.created_at}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
    <AttachmentPreviewModal target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </>
  );
};
