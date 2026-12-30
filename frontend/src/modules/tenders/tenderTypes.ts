export type EligibilityStatus =
  | 'Potentially Eligible'
  | 'Not Eligible'
  | 'Manual Verification Required'
  | 'Approved for Participation'
  | 'Not Selected';

export type LifecycleStatus =
  | 'Published'
  | 'Identified'
  | 'Eligibility Review'
  | 'Approved'
  | 'Bid Preparation'
  | 'Submitted'
  | 'Under Evaluation'
  | 'Won'
  | 'Lost'
  | 'Cancelled';

export const LIFECYCLE_STAGES: LifecycleStatus[] = [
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
];

export const ELIGIBILITY_STATUSES: EligibilityStatus[] = [
  'Potentially Eligible',
  'Manual Verification Required',
  'Not Eligible',
  'Approved for Participation',
  'Not Selected',
];

export const TENDER_ITEM_CATEGORIES = [
  'Sanitary Pads',
  'Diapers',
  'Gloves and Surgical',
  'Others',
] as const;

export type TenderItemCategory = (typeof TENDER_ITEM_CATEGORIES)[number];
export type TenderType = 'BOQ' | 'SOR';

export interface TenderRow {
  id: string;
  tender_number: string;
  ifb_number?: string | null;
  tender_type?: TenderType;
  govt_tender_id?: string | null;
  source_type?: 'MANUAL' | 'EXCEL_IMPORT' | 'PPMO_API' | 'PPMO_FILE_IMPORT';
  tender_name: string;
  organization_name: string;
  address: string;
  contact_info: string;
  province?: string | null;
  district?: string | null;
  municipality?: string | null;
  product_category?: string | null;
  product_details?: string | null;
  procurement_category?: string | null;
  fiscal_year?: string | null;
  estimated_budget?: number | null;
  source_url?: string | null;
  publication_date: string;
  submission_deadline: string;
  bid_security_amount: number;
  bid_security_status: 'Pending' | 'Submitted' | 'Released' | 'Forfeited';
  tender_result: 'Pending' | 'Win' | 'Lose';
  lifecycle_status?: LifecycleStatus;
  notice_status?: string | null;
  is_cancelled?: number;
  auto_recommendation?: string | null;
  eligibility_status?: EligibilityStatus;
  matched_products?: string[];
  required_docs?: string[];
  matched_docs?: string[];
  missing_docs?: string[];
  confidence_note?: string | null;
  eligibility_review_notes?: string | null;
  eligibility_non_participation_reason?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  responsible_employee_id?: string | null;
  responsible_employee_name?: string | null;
  bid_prep_status?: 'Not Started' | 'In Progress' | 'Ready' | 'Not Participating';
  bid_submission_status?: 'Pending' | 'Submitted' | 'Withdrawn' | 'Not Participated';
  submission_date?: string | null;
  quoted_bid_amount?: number;
  bid_item_id?: string | null;
  bid_item_name?: string | null;
  bid_unit_name?: string | null;
  bid_quantity?: number;
  bid_rate_excl_vat?: number;
  bid_status?: 'Pending' | 'Bided';
  result_status?: 'Pending' | 'Under Evaluation' | 'Won' | 'Lost' | 'Cancelled';
  winning_bidder?: string | null;
  contract_award_amount?: number | null;
  award_date?: string | null;
  is_publicly_disclosed?: number;
  loss_reason?: string | null;
  evaluation_summary?: string | null;
  result_data_source?: string | null;
  data_source_file_name?: string | null;
  data_source_mime_type?: string | null;
  has_result_attachment?: number;
  remarks?: string | null;
  quantity?: number | null;
  unit_name?: string | null;
  procurement_type?: string | null;
  sample_status?: string | null;
  delivery_location?: string | null;
  verification_status?: 'Unverified' | 'Verified' | 'Needs Review';
  import_batch_id?: string | null;
  amendment_count?: number;
  document_count?: number;
  items: Array<{ id: string; item_id?: string | null; item_name: string; unit_name: string; quantity: number; rate: number; amount: number }>;
}

export interface TenderDetail extends TenderRow {
  govtRecord: Record<string, unknown> | null;
  amendments: Array<{
    id: string;
    amendment_number: string;
    amendment_type: string;
    previous_deadline: string | null;
    new_deadline: string | null;
    description: string;
    published_date: string | null;
    source_url: string | null;
    data_source: string;
    created_at: string;
  }>;
  documents: Array<{
    id: string;
    doc_type: string;
    title: string;
    source_url: string | null;
    file_name: string | null;
    stored_name: string | null;
    mime_type: string | null;
    file_size: number | null;
    created_at: string;
  }>;
  auditLogs: Array<{
    id: string;
    username: string;
    action: string;
    description: string;
    created_at: string;
  }>;
}

export interface CompanyDocItem {
  key: string;
  label: string;
  available: boolean;
  refNo: string;
  expiryDate: string;
  notes: string;
}

export interface CompanyTenderProfile {
  companyName: string;
  targetProducts: string[];
  documents: CompanyDocItem[];
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface SyncSettings {
  ppmoFeedUrl: string;
  ppmoResultsUrl: string;
  connectorMode: 'AUTO' | 'OFFICIAL_API' | 'PUBLIC_FEED';
  connectorKind: 'OFFICIAL_API' | 'PUBLIC_FEED' | 'PUBLIC_ACCESS_NOT_CONFIGURED';
  connectorLabel: string;
  authState: 'API_KEY_CONFIGURED' | 'NO_API_KEY_REQUIRED' | 'OPTIONAL_API_KEY_NOT_SET';
  requiresApiKey: boolean;
  apiKeyHeaderName: string;
  apiKeyConfigured: boolean;
  authorizedFeedHosts: string;
  tenderSyncIntervalMin: number;
  resultSyncIntervalMin: number;
  autoSyncEnabled: boolean;
  maxRetries: number;
  lastTenderSyncAt: string | null;
  lastResultSyncAt: string | null;
  lastPortalStatus: string;
  portalNotice: string;
  updatedAt: string | null;
}

export interface SyncLogRow {
  id: string;
  sync_type: string;
  source_name: string;
  source_url: string | null;
  status: string;
  records_fetched: number;
  records_inserted: number;
  records_updated: number;
  duplicates_skipped: number;
  retry_count: number;
  error_message: string | null;
  started_at: string;
  finished_at: string;
  triggered_by: string | null;
}

export interface AssigneeUser {
  id: string;
  username: string;
  full_name: string;
}

export function sourceLabel(source?: string | null): string {
  if (source === 'PPMO_FILE_IMPORT' || source === 'EXCEL_IMPORT') return 'Excel Import';
  if (source === 'PPMO_API') return 'Legacy Import';
  return 'Manual';
}
