import crypto from 'crypto';
import fs from 'fs';
import { getDb, withTransaction } from '../../../database/db.ts';
import { BadRequestError, NotFoundError } from '../exception/AppError.ts';
import { getUploadFilePath } from '../config/upload.ts';
import { logAudit, nextDocNumber } from '../util/sequence.ts';
import type { AuthUser } from '../security/auth.ts';
import {
  deriveNepalFiscalYear,
  detectTenderItemCategory,
  evaluateTenderEligibility,
  loadCompanyProfile,
  normalizeTenderType,
  resolveConnectorStatus,
  sanitizeExternalUrl,
  startPpmoSyncScheduler,
  validateAuthorizedFeedUrl,
  type CompanyDocChecklistItem,
  type ConnectorMode,
  type EligibilityStatus,
} from './ppmoSyncService.ts';

function parseJsonArray<T = string>(raw: unknown): T[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function listTenders(filters?: {
  search?: string;
  sourceType?: string;
  lifecycleStatus?: string;
  eligibilityStatus?: string;
  province?: string;
  district?: string;
  productCategory?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  const db = getDb();
  const conds: string[] = ['1=1'];
  const args: unknown[] = [];

  if (filters?.sourceType) {
    conds.push('t.source_type = ?');
    args.push(filters.sourceType);
  }
  if (filters?.lifecycleStatus) {
    conds.push('COALESCE(tb.lifecycle_status, t.lifecycle_status) = ?');
    args.push(filters.lifecycleStatus);
  }
  if (filters?.eligibilityStatus) {
    conds.push('te.eligibility_status = ?');
    args.push(filters.eligibilityStatus);
  }
  if (filters?.province) {
    conds.push('COALESCE(t.province, gr.province) = ?');
    args.push(filters.province);
  }
  if (filters?.district) {
    conds.push('COALESCE(t.district, gr.district) = ?');
    args.push(filters.district);
  }
  if (filters?.productCategory) {
    conds.push('COALESCE(t.product_category, gr.product_category) = ?');
    args.push(filters.productCategory);
  }
  if (filters?.dateFrom) {
    conds.push('t.publication_date >= ?');
    args.push(filters.dateFrom);
  }
  if (filters?.dateTo) {
    conds.push('t.publication_date <= ?');
    args.push(filters.dateTo);
  }
  if (filters?.search?.trim()) {
    const like = `%${filters.search.trim()}%`;
    conds.push('(t.tender_number LIKE ? OR t.tender_name LIKE ? OR t.organization_name LIKE ? OR COALESCE(t.govt_tender_id, \'\') LIKE ?)');
    args.push(like, like, like, like);
  }

  const tenders = db
    .prepare(
      `SELECT
        t.*,
        COALESCE(NULLIF(t.ifb_number, ''), COALESCE(NULLIF(gr.ifb_number, ''), COALESCE(NULLIF(t.govt_tender_id, ''), t.tender_number))) AS ifb_number,
        COALESCE(NULLIF(t.tender_type, ''), COALESCE(NULLIF(gr.tender_type, ''), 'BOQ')) AS tender_type,
        COALESCE(t.province, gr.province) AS province,
        COALESCE(t.district, gr.district) AS district,
        COALESCE(t.municipality, gr.municipality) AS municipality,
        COALESCE(NULLIF(t.product_category, ''), gr.product_category) AS product_category,
        gr.product_details,
        gr.procurement_category,
        gr.notice_status,
        gr.last_synced_at,
        COALESCE(t.estimated_budget, gr.estimated_budget) AS estimated_budget,
        COALESCE(t.source_url, gr.source_url) AS source_url,
        te.auto_recommendation,
        te.eligibility_status,
        te.matched_products_json,
        te.required_docs_json,
        te.matched_docs_json,
        te.missing_docs_json,
        te.confidence_note,
        te.review_notes AS eligibility_review_notes,
        te.non_participation_reason AS eligibility_non_participation_reason,
        te.reviewed_by_name,
        te.reviewed_at,
        COALESCE(tb.lifecycle_status, t.lifecycle_status) AS lifecycle_status,
        tb.responsible_employee_id,
        tb.responsible_employee_name,
        tb.bid_prep_status,
        tb.bid_submission_status,
        tb.submission_date,
        tb.quoted_bid_amount,
        tb.bid_item_id,
        tb.bid_item_name,
        tb.bid_unit_name,
        COALESCE(tb.bid_quantity, 0) AS bid_quantity,
        COALESCE(tb.bid_rate_excl_vat, 0) AS bid_rate_excl_vat,
        COALESCE(tb.bid_status, 'Pending') AS bid_status,
        tr.result_status,
        tr.winning_bidder,
        tr.contract_award_amount,
        tr.award_date,
        tr.is_publicly_disclosed,
        tr.loss_reason,
        tr.evaluation_summary,
        tr.data_source AS result_data_source,
        tr.data_source_file_name,
        tr.data_source_mime_type,
        CASE WHEN tr.data_source_stored_name IS NOT NULL AND TRIM(tr.data_source_stored_name) != '' THEN 1 ELSE 0 END AS has_result_attachment,
        (SELECT COUNT(*) FROM tender_amendments ta WHERE ta.tender_id = t.id) AS amendment_count,
        (SELECT COUNT(*) FROM tender_documents td WHERE td.tender_id = t.id) AS document_count
       FROM tenders t
       LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id
       LEFT JOIN tender_eligibility te ON te.tender_id = t.id
       LEFT JOIN tender_bids tb ON tb.tender_id = t.id
       LEFT JOIN tender_results tr ON tr.tender_id = t.id
       WHERE ${conds.join(' AND ')}
       ORDER BY t.publication_date DESC, t.created_at DESC`
    )
    .all(...args) as Array<Record<string, unknown>>;

  const itemStmt = db.prepare('SELECT * FROM tender_items WHERE tender_id = ?');
  return tenders.map((t) => {
    const items = itemStmt.all(t.id) as Array<Record<string, unknown>>;
    const rawCat = typeof t.product_category === 'string' ? t.product_category.trim() : '';
    const resolvedCategory = rawCat
      ? rawCat
      : detectTenderItemCategory(`${String(t.tender_name || '')} ${items.map((i) => String(i.item_name || '')).join(' ')} ${String(t.product_details || '')}`);
    return {
      ...t,
      id: String(t.id),
      tender_number: String(t.tender_number || ''),
      product_category: resolvedCategory,
      tender_type: normalizeTenderType(String(t.tender_type || 'BOQ')),
      matched_products: parseJsonArray<string>(t.matched_products_json),
      required_docs: parseJsonArray<string>(t.required_docs_json),
      matched_docs: parseJsonArray<string>(t.matched_docs_json),
      missing_docs: parseJsonArray<string>(t.missing_docs_json),
      items,
    };
  });
}

export function getTenderDetail(tenderId: string) {
  const db = getDb();
  const list = listTenders();
  const base = list.find((t) => t.id === tenderId) || list.find((t) => t.tender_number === tenderId);
  if (!base) throw new NotFoundError('Tender not found');

  const resolvedId = base.id;
  const govtRecord = db.prepare('SELECT * FROM tender_govt_records WHERE linked_tender_id = ?').get(resolvedId) || null;
  const amendments = db
    .prepare('SELECT * FROM tender_amendments WHERE tender_id = ? ORDER BY created_at DESC')
    .all(resolvedId);
  const documents = db
    .prepare('SELECT * FROM tender_documents WHERE tender_id = ? ORDER BY created_at DESC')
    .all(resolvedId);
  const tracking = db.prepare('SELECT * FROM tender_tracking WHERE tender_id = ?').get(resolvedId) || null;
  const auditLogs = db
    .prepare(
      `SELECT id, username, action, module AS entity_type, entity_id, details AS description, created_at
       FROM audit_logs
       WHERE module = 'TENDER' AND entity_id = ?
       ORDER BY created_at DESC
       LIMIT 50`
    )
    .all(resolvedId);

  return {
    ...base,
    govtRecord,
    amendments,
    documents,
    tracking,
    auditLogs,
  };
}

export function createTender(
  payload: {
    tenderNumber?: string;
    ifbNumber?: string;
    tenderType?: 'BOQ' | 'SOR';
    tenderName: string;
    organizationName: string;
    address: string;
    contactInfo: string;
    publicationDate: string;
    submissionDeadline: string;
    bidSecurityAmount: number;
    bidSecurityStatus: 'Pending' | 'Submitted' | 'Released' | 'Forfeited';
    tenderResult: 'Pending' | 'Win' | 'Lose';
    remarks?: string;
    province?: string;
    district?: string;
    municipality?: string;
    productCategory?: string;
    fiscalYear?: string;
    estimatedBudget?: number;
    sourceUrl?: string;
    items: Array<{ itemId?: string; itemName: string; unitName: string; quantity: number; rate: number }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const id = crypto.randomUUID();
    const tenderNumber = payload.tenderNumber?.trim() || nextDocNumber(db, 'tenders', 'tender_number', 'TND');
    const ifbNumber = payload.ifbNumber?.trim() || tenderNumber;
    const tenderType = normalizeTenderType(payload.tenderType || 'BOQ');
    const fy = payload.fiscalYear?.trim() || deriveNepalFiscalYear(payload.publicationDate);
    const safeUrl = sanitizeExternalUrl(payload.sourceUrl);
    const resolvedCategory =
      payload.productCategory?.trim() ||
      detectTenderItemCategory(`${payload.tenderName} ${payload.items.map((i) => i.itemName).join(' ')} ${payload.remarks || ''}`);
    const lifecycle =
      payload.tenderResult === 'Win'
        ? 'Won'
        : payload.tenderResult === 'Lose'
          ? 'Lost'
          : payload.bidSecurityStatus === 'Submitted'
            ? 'Submitted'
            : 'Identified';

    db.prepare(
      `INSERT INTO tenders
       (id, tender_number, ifb_number, tender_type, tender_name, organization_name, address, contact_info, publication_date, submission_deadline, bid_security_amount, bid_security_status, tender_result, remarks, created_by, source_type, lifecycle_status, province, district, municipality, product_category, fiscal_year, estimated_budget, source_url, is_cancelled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    ).run(
      id,
      tenderNumber,
      ifbNumber,
      tenderType,
      payload.tenderName,
      payload.organizationName,
      payload.address,
      payload.contactInfo,
      payload.publicationDate,
      payload.submissionDeadline,
      payload.bidSecurityAmount,
      payload.bidSecurityStatus,
      payload.tenderResult,
      payload.remarks || null,
      user.id,
      lifecycle,
      payload.province || null,
      payload.district || null,
      payload.municipality || null,
      resolvedCategory,
      fy,
      payload.estimatedBudget ?? null,
      safeUrl
    );

    const insertItem = db.prepare(
      'INSERT INTO tender_items (id, tender_id, item_id, item_name, unit_name, quantity, rate, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    let quotedTotal = 0;
    for (const item of payload.items) {
      const amount = Number((item.quantity * item.rate).toFixed(4));
      quotedTotal += amount;
      insertItem.run(
        crypto.randomUUID(),
        id,
        item.itemId || null,
        item.itemName,
        item.unitName,
        item.quantity,
        item.rate,
        amount
      );
    }

    const profile = loadCompanyProfile(db);
    const ev = evaluateTenderEligibility(
      {
        title: payload.tenderName,
        productCategory: payload.productCategory,
        productDetails: payload.items.map((i) => i.itemName).join(', '),
      },
      profile
    );

    const eligStatus: EligibilityStatus =
      payload.tenderResult === 'Win' || payload.tenderResult === 'Lose'
        ? 'Approved for Participation'
        : ev.autoRecommendation;

    db.prepare(
      `INSERT INTO tender_eligibility
       (id, tender_id, matched_products_json, required_docs_json, matched_docs_json, missing_docs_json, auto_recommendation, eligibility_status, confidence_note)
       VALUES (?, ?, ?, '[]', '[]', '[]', ?, ?, ?)`
    ).run(
      `elg-${id}`,
      id,
      JSON.stringify(ev.matchedProducts),
      ev.autoRecommendation,
      eligStatus,
      ev.confidenceNote
    );

    const firstItem = payload.items[0];
    const totalQty = payload.items.reduce((s, i) => s + Number(i.quantity || 0), 0);
    const avgRate = totalQty > 0 ? Number((quotedTotal / totalQty).toFixed(4)) : Number(firstItem?.rate || 0);
    const initialBidStatus = totalQty > 0 && avgRate > 0 && payload.tenderResult !== 'Pending' ? 'Bided' : 'Pending';
    db.prepare(
      `INSERT INTO tender_bids
       (id, tender_id, lifecycle_status, responsible_employee_id, responsible_employee_name, bid_prep_status, bid_submission_status, submission_date, quoted_bid_amount, bid_security_amount, bid_security_status, bid_item_id, bid_item_name, bid_unit_name, bid_quantity, bid_rate_excl_vat, bid_status, remarks, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `bid-${id}`,
      id,
      lifecycle,
      user.id,
      user.fullName || user.username,
      payload.tenderResult === 'Pending' && payload.bidSecurityStatus === 'Pending' ? 'Not Started' : 'Ready',
      payload.tenderResult === 'Pending' && payload.bidSecurityStatus === 'Pending' ? 'Pending' : 'Submitted',
      payload.bidSecurityStatus === 'Submitted' ? payload.submissionDeadline : null,
      quotedTotal,
      payload.bidSecurityAmount,
      payload.bidSecurityStatus,
      firstItem?.itemId || null,
      payload.items.map((i) => i.itemName).join(', '),
      firstItem?.unitName || 'PCS',
      totalQty,
      avgRate,
      initialBidStatus,
      payload.remarks || null,
      user.id
    );

    const resStatus = payload.tenderResult === 'Win' ? 'Won' : payload.tenderResult === 'Lose' ? 'Lost' : 'Pending';
    db.prepare(
      `INSERT INTO tender_results
       (id, tender_id, result_status, winning_bidder, contract_award_amount, is_publicly_disclosed, data_source, updated_by)
       VALUES (?, ?, ?, ?, ?, 0, 'MANUAL', ?)`
    ).run(
      `res-${id}`,
      id,
      resStatus,
      payload.tenderResult === 'Win' ? 'Birat Healthcare Industries Pvt. Ltd.' : null,
      payload.tenderResult === 'Win' ? quotedTotal : null,
      user.id
    );

    if (payload.tenderResult === 'Win') {
      ensureTenderTrackingExists(db, id, user.id);
    }

    logAudit(db, user.id, user.username, 'CREATE_TENDER', 'TENDER', id, `Registered tender ${tenderNumber} (${tenderType}, ${resolvedCategory})`);
    return { id, tenderNumber, ifbNumber, productCategory: resolvedCategory, tenderType };
  });
}

export function updateTender(
  tenderId: string,
  payload: {
    tenderNumber?: string;
    ifbNumber?: string;
    tenderType?: 'BOQ' | 'SOR';
    tenderName: string;
    organizationName: string;
    address: string;
    contactInfo: string;
    province?: string | null;
    district?: string | null;
    municipality?: string | null;
    productCategory?: string | null;
    fiscalYear?: string | null;
    publicationDate: string;
    submissionDeadline: string;
    estimatedBudget?: number | null;
    bidSecurityAmount?: number;
    bidSecurityStatus?: 'Pending' | 'Submitted' | 'Released' | 'Forfeited';
    sourceUrl?: string | null;
    remarks?: string | null;
    items?: Array<{ itemId?: string; itemName: string; unitName: string; quantity: number; rate: number }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const existing = db.prepare('SELECT id, tender_number, govt_tender_id FROM tenders WHERE id = ?').get(tenderId) as
      | { id: string; tender_number: string; govt_tender_id: string | null }
      | undefined;
    if (!existing) throw new NotFoundError('Tender not found');

    const safeUrl = sanitizeExternalUrl(payload.sourceUrl ?? undefined);
    const tenderNumber = payload.tenderNumber?.trim() || existing.tender_number;
    const ifbNumber = payload.ifbNumber?.trim() || existing.govt_tender_id || tenderNumber;
    const tenderType = normalizeTenderType(payload.tenderType || 'BOQ');
    const fy = payload.fiscalYear?.trim() || deriveNepalFiscalYear(payload.publicationDate);
    const itemText = payload.items ? payload.items.map((i) => i.itemName).join(' ') : '';
    const resolvedCategory =
      payload.productCategory && payload.productCategory.trim()
        ? payload.productCategory.trim()
        : detectTenderItemCategory(`${payload.tenderName} ${itemText} ${payload.remarks || ''}`);

    if (tenderNumber !== existing.tender_number) {
      const dup = db.prepare('SELECT id FROM tenders WHERE tender_number = ? AND id != ?').get(tenderNumber, tenderId);
      if (dup) throw new BadRequestError(`Tender number "${tenderNumber}" is already in use.`);
    }

    db.prepare(
      `UPDATE tenders SET
        tender_number = ?,
        ifb_number = ?,
        tender_type = ?,
        tender_name = ?,
        organization_name = ?,
        address = ?,
        contact_info = ?,
        province = ?,
        district = ?,
        municipality = ?,
        product_category = ?,
        fiscal_year = ?,
        publication_date = ?,
        submission_deadline = ?,
        estimated_budget = ?,
        bid_security_amount = COALESCE(?, bid_security_amount),
        bid_security_status = COALESCE(?, bid_security_status),
        source_url = ?,
        remarks = ?,
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      tenderNumber,
      ifbNumber,
      tenderType,
      payload.tenderName.trim(),
      payload.organizationName.trim(),
      payload.address.trim(),
      payload.contactInfo.trim(),
      payload.province?.trim() || null,
      payload.district?.trim() || null,
      payload.municipality?.trim() || null,
      resolvedCategory,
      fy,
      payload.publicationDate,
      payload.submissionDeadline,
      payload.estimatedBudget ?? null,
      payload.bidSecurityAmount ?? null,
      payload.bidSecurityStatus ?? null,
      safeUrl,
      payload.remarks?.trim() || null,
      tenderId
    );

    db.prepare(
      `UPDATE tender_govt_records SET
        ifb_number = ?,
        title = ?,
        procuring_entity = ?,
        province = ?,
        district = ?,
        municipality = ?,
        address = ?,
        contact_info = ?,
        product_category = ?,
        tender_type = ?,
        publication_date = ?,
        submission_deadline = ?,
        estimated_budget = ?,
        source_url = ?,
        fiscal_year = ?,
        updated_at = datetime('now')
       WHERE linked_tender_id = ?`
    ).run(
      ifbNumber,
      payload.tenderName.trim(),
      payload.organizationName.trim(),
      payload.province?.trim() || null,
      payload.district?.trim() || null,
      payload.municipality?.trim() || null,
      payload.address.trim(),
      payload.contactInfo.trim(),
      resolvedCategory,
      tenderType,
      payload.publicationDate,
      payload.submissionDeadline,
      payload.estimatedBudget ?? null,
      safeUrl,
      fy,
      tenderId
    );

    if (payload.items && payload.items.length > 0) {
      db.prepare('DELETE FROM tender_items WHERE tender_id = ?').run(tenderId);
      const insertItem = db.prepare(
        'INSERT INTO tender_items (id, tender_id, item_id, item_name, unit_name, quantity, rate, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      let quotedTotal = 0;
      for (const item of payload.items) {
        const amt = Number((item.quantity * item.rate).toFixed(4));
        quotedTotal += amt;
        insertItem.run(crypto.randomUUID(), tenderId, item.itemId || null, item.itemName.trim(), item.unitName.trim() || 'PCS', item.quantity, item.rate, amt);
      }
      db.prepare(
        `UPDATE tender_bids SET
          quoted_bid_amount = ?,
          bid_security_amount = COALESCE(?, bid_security_amount),
          bid_security_status = COALESCE(?, bid_security_status),
          updated_at = datetime('now')
         WHERE tender_id = ?`
      ).run(quotedTotal, payload.bidSecurityAmount ?? null, payload.bidSecurityStatus ?? null, tenderId);
    }

    db.prepare(
      `UPDATE tender_tracking SET
        tender_number = ?,
        tender_name = ?,
        address = ?,
        contact_info = ?,
        last_submission_date = ?,
        item_category = ?,
        updated_at = datetime('now')
       WHERE tender_id = ?`
    ).run(tenderNumber, payload.tenderName.trim(), payload.address.trim(), payload.contactInfo.trim(), payload.submissionDeadline, resolvedCategory, tenderId);

    logAudit(db, user.id, user.username, 'UPDATE_TENDER', 'TENDER', tenderId, `Manually updated tender ${tenderNumber} (${tenderType}, ${resolvedCategory})`);
    return { id: tenderId, tenderNumber, ifbNumber, productCategory: resolvedCategory, tenderType };
  });
}

export function updateTenderResult(
  tenderId: string,
  payload: {
    tenderResult: 'Pending' | 'Win' | 'Lose';
    bidSecurityStatus?: 'Pending' | 'Submitted' | 'Released' | 'Forfeited';
    remarks?: string;
    winningBidder?: string;
    contractAwardAmount?: number | null;
    awardDate?: string;
    isPubliclyDisclosed?: boolean;
    lossReason?: string;
    evaluationSummary?: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const tender = db.prepare('SELECT id, tender_number FROM tenders WHERE id = ?').get(tenderId) as
      | { id: string; tender_number: string }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    const lifecycle = payload.tenderResult === 'Win' ? 'Won' : payload.tenderResult === 'Lose' ? 'Lost' : 'Under Evaluation';
    const resultStatus = payload.tenderResult === 'Win' ? 'Won' : payload.tenderResult === 'Lose' ? 'Lost' : 'Pending';

    db.prepare(
      `UPDATE tenders SET
        tender_result = ?,
        lifecycle_status = ?,
        bid_security_status = COALESCE(?, bid_security_status),
        remarks = COALESCE(?, remarks),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(payload.tenderResult, lifecycle, payload.bidSecurityStatus ?? null, payload.remarks ?? null, tenderId);

    db.prepare(
      `INSERT OR IGNORE INTO tender_bids (id, tender_id, lifecycle_status, bid_security_amount, bid_security_status)
       VALUES (?, ?, ?, 0, 'Pending')`
    ).run(`bid-${tenderId}`, tenderId, lifecycle);
    db.prepare(
      `UPDATE tender_bids SET
        lifecycle_status = ?,
        bid_security_status = COALESCE(?, bid_security_status),
        updated_by = ?,
        updated_at = datetime('now')
       WHERE tender_id = ?`
    ).run(lifecycle, payload.bidSecurityStatus ?? null, user.id, tenderId);

    db.prepare(
      `INSERT OR IGNORE INTO tender_results (id, tender_id, result_status, data_source)
       VALUES (?, ?, 'Pending', 'MANUAL')`
    ).run(`res-${tenderId}`, tenderId);
    db.prepare(
      `UPDATE tender_results SET
        result_status = ?,
        winning_bidder = COALESCE(?, winning_bidder),
        contract_award_amount = COALESCE(?, contract_award_amount),
        award_date = COALESCE(?, award_date),
        is_publicly_disclosed = COALESCE(?, is_publicly_disclosed),
        loss_reason = COALESCE(?, loss_reason),
        evaluation_summary = COALESCE(?, evaluation_summary),
        updated_by = ?,
        updated_at = datetime('now')
       WHERE tender_id = ?`
    ).run(
      resultStatus,
      payload.winningBidder ?? (payload.tenderResult === 'Win' ? 'Birat Healthcare Industries Pvt. Ltd.' : null),
      payload.contractAwardAmount ?? null,
      payload.awardDate ?? null,
      payload.isPubliclyDisclosed !== undefined ? (payload.isPubliclyDisclosed ? 1 : 0) : null,
      payload.lossReason ?? null,
      payload.evaluationSummary ?? null,
      user.id,
      tenderId
    );

    if (payload.tenderResult === 'Win') {
      ensureTenderTrackingExists(db, tenderId, user.id);
    }

    logAudit(
      db,
      user.id,
      user.username,
      'UPDATE_TENDER_RESULT',
      'TENDER',
      tenderId,
      `Set tender ${tender.tender_number} result to ${payload.tenderResult}`
    );
    return { id: tenderId, tenderResult: payload.tenderResult };
  });
}

export function updateTenderEligibility(
  tenderId: string,
  payload: {
    eligibilityStatus: EligibilityStatus;
    reviewNotes?: string;
    nonParticipationReason?: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const tender = db.prepare('SELECT id, tender_number FROM tenders WHERE id = ?').get(tenderId) as
      | { id: string; tender_number: string }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    db.prepare(
      `INSERT OR IGNORE INTO tender_eligibility (id, tender_id, eligibility_status, auto_recommendation)
       VALUES (?, ?, 'Manual Verification Required', 'Manual Verification Required')`
    ).run(`elg-${tenderId}`, tenderId);

    db.prepare(
      `UPDATE tender_eligibility SET
        eligibility_status = ?,
        review_notes = COALESCE(?, review_notes),
        non_participation_reason = COALESCE(?, non_participation_reason),
        reviewed_by = ?,
        reviewed_by_name = ?,
        reviewed_at = datetime('now'),
        updated_at = datetime('now')
       WHERE tender_id = ?`
    ).run(
      payload.eligibilityStatus,
      payload.reviewNotes ?? null,
      payload.nonParticipationReason ?? null,
      user.id,
      user.fullName || user.username,
      tenderId
    );

    // Sync lifecycle cleanly
    if (payload.eligibilityStatus === 'Approved for Participation') {
      db.prepare("UPDATE tenders SET lifecycle_status = CASE WHEN lifecycle_status IN ('Published', 'Identified', 'Eligibility Review') THEN 'Approved' ELSE lifecycle_status END, updated_at = datetime('now') WHERE id = ?").run(tenderId);
      db.prepare(
        `UPDATE tender_bids SET
          lifecycle_status = CASE WHEN lifecycle_status IN ('Published', 'Identified', 'Eligibility Review') THEN 'Approved' ELSE lifecycle_status END,
          bid_prep_status = CASE WHEN bid_prep_status IN ('Not Started', 'Not Participating') THEN 'In Progress' ELSE bid_prep_status END,
          bid_submission_status = CASE WHEN bid_submission_status = 'Not Participated' THEN 'Pending' ELSE bid_submission_status END,
          updated_at = datetime('now')
         WHERE tender_id = ?`
      ).run(tenderId);
    } else if (payload.eligibilityStatus === 'Not Selected') {
      const skipReason = payload.nonParticipationReason?.trim() || 'Skipped from Eligible Tenders queue';
      db.prepare("UPDATE tender_bids SET bid_prep_status = 'Not Participating', bid_submission_status = 'Not Participated', bid_status = 'Pending', non_participation_reason = ?, updated_at = datetime('now') WHERE tender_id = ?").run(
        skipReason,
        tenderId
      );
    }

    logAudit(
      db,
      user.id,
      user.username,
      'REVIEW_TENDER_ELIGIBILITY',
      'TENDER',
      tenderId,
      `Set eligibility for ${tender.tender_number} to ${payload.eligibilityStatus}`
    );
    return { id: tenderId, eligibilityStatus: payload.eligibilityStatus };
  });
}

export function updateTenderBid(
  tenderId: string,
  payload: {
    lifecycleStatus:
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
    responsibleEmployeeId?: string | null;
    bidPrepStatus?: 'Not Started' | 'In Progress' | 'Ready' | 'Not Participating';
    bidSubmissionStatus?: 'Pending' | 'Submitted' | 'Withdrawn' | 'Not Participated';
    submissionDate?: string | null;
    quotedBidAmount?: number;
    bidSecurityAmount?: number;
    bidSecurityStatus?: 'Pending' | 'Submitted' | 'Released' | 'Forfeited';
    nonParticipationReason?: string | null;
    remarks?: string | null;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const tender = db.prepare('SELECT id, tender_number FROM tenders WHERE id = ?').get(tenderId) as
      | { id: string; tender_number: string }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    let employeeName: string | null = null;
    if (payload.responsibleEmployeeId) {
      const u = db.prepare('SELECT full_name, username FROM users WHERE id = ?').get(payload.responsibleEmployeeId) as
        | { full_name: string; username: string }
        | undefined;
      employeeName = u ? u.full_name || u.username : null;
    }

    db.prepare(
      `INSERT OR IGNORE INTO tender_bids (id, tender_id, lifecycle_status)
       VALUES (?, ?, ?)`
    ).run(`bid-${tenderId}`, tenderId, payload.lifecycleStatus);

    db.prepare(
      `UPDATE tender_bids SET
        lifecycle_status = ?,
        responsible_employee_id = COALESCE(?, responsible_employee_id),
        responsible_employee_name = COALESCE(?, responsible_employee_name),
        bid_prep_status = COALESCE(?, bid_prep_status),
        bid_submission_status = COALESCE(?, bid_submission_status),
        submission_date = COALESCE(?, submission_date),
        quoted_bid_amount = COALESCE(?, quoted_bid_amount),
        bid_security_amount = COALESCE(?, bid_security_amount),
        bid_security_status = COALESCE(?, bid_security_status),
        non_participation_reason = COALESCE(?, non_participation_reason),
        remarks = COALESCE(?, remarks),
        updated_by = ?,
        updated_at = datetime('now')
       WHERE tender_id = ?`
    ).run(
      payload.lifecycleStatus,
      payload.responsibleEmployeeId ?? null,
      employeeName,
      payload.bidPrepStatus ?? null,
      payload.bidSubmissionStatus ?? null,
      payload.submissionDate ?? null,
      payload.quotedBidAmount ?? null,
      payload.bidSecurityAmount ?? null,
      payload.bidSecurityStatus ?? null,
      payload.nonParticipationReason ?? null,
      payload.remarks ?? null,
      user.id,
      tenderId
    );

    const syncedTenderResult =
      payload.lifecycleStatus === 'Won' ? 'Win' : payload.lifecycleStatus === 'Lost' ? 'Lose' : null;
    db.prepare(
      `UPDATE tenders SET
        lifecycle_status = ?,
        bid_security_amount = COALESCE(?, bid_security_amount),
        bid_security_status = COALESCE(?, bid_security_status),
        tender_result = COALESCE(?, tender_result),
        is_cancelled = CASE WHEN ? = 'Cancelled' THEN 1 ELSE is_cancelled END,
        remarks = COALESCE(?, remarks),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      payload.lifecycleStatus,
      payload.bidSecurityAmount ?? null,
      payload.bidSecurityStatus ?? null,
      syncedTenderResult,
      payload.lifecycleStatus,
      payload.remarks ?? null,
      tenderId
    );

    if (payload.lifecycleStatus === 'Won') {
      ensureTenderTrackingExists(db, tenderId, user.id);
      db.prepare("UPDATE tender_results SET result_status = 'Won', updated_at = datetime('now') WHERE tender_id = ?").run(tenderId);
    } else if (payload.lifecycleStatus === 'Lost') {
      db.prepare("UPDATE tender_results SET result_status = 'Lost', updated_at = datetime('now') WHERE tender_id = ?").run(tenderId);
    } else if (payload.lifecycleStatus === 'Cancelled') {
      db.prepare("UPDATE tender_results SET result_status = 'Cancelled', updated_at = datetime('now') WHERE tender_id = ?").run(tenderId);
    } else if (payload.lifecycleStatus === 'Under Evaluation') {
      db.prepare("UPDATE tender_results SET result_status = 'Under Evaluation', updated_at = datetime('now') WHERE tender_id = ?").run(tenderId);
    }

    logAudit(
      db,
      user.id,
      user.username,
      'UPDATE_TENDER_BID',
      'TENDER',
      tenderId,
      `Updated bid/lifecycle for ${tender.tender_number} to ${payload.lifecycleStatus}`
    );
    return { id: tenderId, lifecycleStatus: payload.lifecycleStatus };
  });
}

export function saveTenderBidLine(
  tenderId: string,
  payload: {
    bidItemId?: string | null;
    bidItemName: string;
    bidUnitName: string;
    bidQuantity: number;
    bidRateExclVat: number;
    bidStatus?: 'Pending' | 'Bided';
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const tender = db.prepare('SELECT id, tender_number, lifecycle_status FROM tenders WHERE id = ?').get(tenderId) as
      | { id: string; tender_number: string; lifecycle_status: string }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    const qty = Number(payload.bidQuantity || 0);
    const rate = Number(payload.bidRateExclVat || 0);
    if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(rate) || rate < 0) {
      throw new BadRequestError('Quantity and rate must be non-negative numbers.');
    }

    const canBeBided = qty > 0 && rate > 0;
    if (payload.bidStatus === 'Bided' && !canBeBided) {
      throw new BadRequestError('Enter both quantity and bid rate (without VAT) before marking this tender as Bided.');
    }
    const nextBidStatus: 'Pending' | 'Bided' = payload.bidStatus === 'Bided' && canBeBided ? 'Bided' : 'Pending';
    const amountExclVat = Number((qty * rate).toFixed(4));
    const itemName = payload.bidItemName.trim();
    const unitName = payload.bidUnitName.trim() || 'PCS';

    db.prepare(
      `INSERT OR IGNORE INTO tender_bids (id, tender_id, lifecycle_status, bid_security_amount, bid_security_status)
       VALUES (?, ?, 'Approved', 0, 'Pending')`
    ).run(`bid-${tenderId}`, tenderId);

    const nextSubStatus = nextBidStatus === 'Bided' ? 'Submitted' : 'Pending';
    const nextPrepStatus = nextBidStatus === 'Bided' ? 'Ready' : 'In Progress';
    const preserveLifecycle = ['Won', 'Lost', 'Cancelled', 'Under Evaluation'].includes(tender.lifecycle_status);
    const nextLifecycle = preserveLifecycle ? tender.lifecycle_status : nextBidStatus === 'Bided' ? 'Submitted' : 'Bid Preparation';

    db.prepare(
      `UPDATE tender_bids SET
        bid_item_id = ?,
        bid_item_name = ?,
        bid_unit_name = ?,
        bid_quantity = ?,
        bid_rate_excl_vat = ?,
        quoted_bid_amount = ?,
        bid_status = ?,
        bid_prep_status = ?,
        bid_submission_status = ?,
        submission_date = CASE WHEN ? = 'Bided' THEN COALESCE(submission_date, date('now')) ELSE submission_date END,
        lifecycle_status = ?,
        updated_by = ?,
        updated_at = datetime('now')
       WHERE tender_id = ?`
    ).run(
      payload.bidItemId || null,
      itemName || null,
      unitName,
      qty,
      rate,
      amountExclVat,
      nextBidStatus,
      nextPrepStatus,
      nextSubStatus,
      nextBidStatus,
      nextLifecycle,
      user.id,
      tenderId
    );

    db.prepare(
      `UPDATE tenders SET lifecycle_status = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(nextLifecycle, tenderId);

    // Sync won tracking row amount if already won
    const rateInclVat = Number((rate * 1.13).toFixed(4));
    const amountInclVat = Number((amountExclVat * 1.13).toFixed(4));
    db.prepare(
      `UPDATE tender_tracking SET
        item_name = COALESCE(NULLIF(?, ''), item_name),
        unit = ?,
        quantity = CASE WHEN ? > 0 THEN ? ELSE quantity END,
        rate_incl_vat = CASE WHEN ? > 0 THEN ? ELSE rate_incl_vat END,
        amount = CASE WHEN ? > 0 THEN ? ELSE amount END,
        updated_at = datetime('now')
       WHERE tender_id = ?`
    ).run(itemName, unitName, qty, qty, rate, rateInclVat, amountExclVat, amountInclVat, tenderId);

    logAudit(
      db,
      user.id,
      user.username,
      'UPDATE_TENDER_BID_LINE',
      'TENDER',
      tenderId,
      `${tender.tender_number}: ${itemName || 'Item'} (${qty} ${unitName} @ ${rate} excl. VAT = ${amountExclVat}) — ${nextBidStatus}`
    );

    return {
      id: tenderId,
      bidItemName: itemName,
      bidUnitName: unitName,
      bidQuantity: qty,
      bidRateExclVat: rate,
      quotedBidAmount: amountExclVat,
      bidStatus: nextBidStatus,
      lifecycleStatus: nextLifecycle,
    };
  });
}

export function addTenderAmendment(
  tenderId: string,
  payload: {
    amendmentNumber?: string;
    amendmentType: 'Deadline Extension' | 'Corrigendum' | 'Cancellation' | 'Clarification' | 'Other';
    newDeadline?: string;
    description: string;
    publishedDate?: string;
    sourceUrl?: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const tender = db
      .prepare('SELECT id, tender_number, govt_tender_id, submission_deadline FROM tenders WHERE id = ?')
      .get(tenderId) as
      | { id: string; tender_number: string; govt_tender_id: string | null; submission_deadline: string }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    const count = (db.prepare('SELECT COUNT(*) AS cnt FROM tender_amendments WHERE tender_id = ?').get(tenderId) as { cnt: number }).cnt;
    const amendNo = payload.amendmentNumber?.trim() || `AMD-${count + 1}`;
    const id = crypto.randomUUID();
    const safeUrl = sanitizeExternalUrl(payload.sourceUrl);

    db.prepare(
      `INSERT INTO tender_amendments
       (id, tender_id, govt_tender_id, amendment_number, amendment_type, previous_deadline, new_deadline, description, published_date, source_url, data_source, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?)`
    ).run(
      id,
      tenderId,
      tender.govt_tender_id,
      amendNo,
      payload.amendmentType,
      tender.submission_deadline,
      payload.newDeadline || tender.submission_deadline,
      payload.description,
      payload.publishedDate || new Date().toISOString().slice(0, 10),
      safeUrl,
      user.id
    );

    if (payload.amendmentType === 'Deadline Extension' && payload.newDeadline) {
      db.prepare("UPDATE tenders SET submission_deadline = ?, updated_at = datetime('now') WHERE id = ?").run(payload.newDeadline, tenderId);
      db.prepare("UPDATE tender_govt_records SET submission_deadline = ?, notice_status = 'Amended', updated_at = datetime('now') WHERE linked_tender_id = ?").run(payload.newDeadline, tenderId);
    } else if (payload.amendmentType === 'Cancellation') {
      db.prepare("UPDATE tenders SET is_cancelled = 1, lifecycle_status = 'Cancelled', updated_at = datetime('now') WHERE id = ?").run(tenderId);
      db.prepare("UPDATE tender_bids SET lifecycle_status = 'Cancelled', updated_at = datetime('now') WHERE tender_id = ?").run(tenderId);
      db.prepare("UPDATE tender_results SET result_status = 'Cancelled', updated_at = datetime('now') WHERE tender_id = ?").run(tenderId);
      db.prepare("UPDATE tender_govt_records SET notice_status = 'Cancelled', updated_at = datetime('now') WHERE linked_tender_id = ?").run(tenderId);
    }

    logAudit(
      db,
      user.id,
      user.username,
      'ADD_TENDER_AMENDMENT',
      'TENDER',
      tenderId,
      `Added ${payload.amendmentType} (${amendNo}) to ${tender.tender_number}`
    );
    return { id, amendmentNumber: amendNo };
  });
}

export function addTenderDocument(
  tenderId: string,
  payload: {
    docType: string;
    title: string;
    sourceUrl?: string;
    fileName?: string;
    storedName?: string;
    mimeType?: string;
    fileSize?: number;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const tender = db.prepare('SELECT id, tender_number, govt_tender_id FROM tenders WHERE id = ?').get(tenderId) as
      | { id: string; tender_number: string; govt_tender_id: string | null }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    const safeUrl = sanitizeExternalUrl(payload.sourceUrl);
    if (!safeUrl && !payload.storedName) {
      throw new BadRequestError('Provide either a valid http(s) document URL or upload a PDF/image file.');
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO tender_documents
       (id, tender_id, govt_tender_id, doc_type, title, source_url, file_name, stored_name, mime_type, file_size, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      tenderId,
      tender.govt_tender_id,
      payload.docType || 'Attachment',
      payload.title,
      safeUrl,
      payload.fileName || null,
      payload.storedName || null,
      payload.mimeType || null,
      payload.fileSize ?? null,
      user.id
    );

    logAudit(db, user.id, user.username, 'ADD_TENDER_DOCUMENT', 'TENDER', tenderId, `Added document "${payload.title}" to ${tender.tender_number}`);
    return { id };
  });
}

export function deleteTenderDocument(tenderId: string, docId: string, user: AuthUser) {
  return withTransaction((db) => {
    const doc = db
      .prepare('SELECT id, title, stored_name FROM tender_documents WHERE id = ? AND tender_id = ?')
      .get(docId, tenderId) as { id: string; title: string; stored_name: string | null } | undefined;
    if (!doc) throw new NotFoundError('Document not found');

    db.prepare('DELETE FROM tender_documents WHERE id = ?').run(docId);
    if (doc.stored_name) {
      const fp = getUploadFilePath(doc.stored_name);
      if (fs.existsSync(fp)) {
        try {
          fs.unlinkSync(fp);
        } catch {
          // ignore filesystem cleanup failure
        }
      }
    }
    logAudit(db, user.id, user.username, 'DELETE_TENDER_DOCUMENT', 'TENDER', tenderId, `Removed document "${doc.title}"`);
    return { deleted: true };
  });
}

export function getTenderDocumentAttachment(tenderId: string, docId: string) {
  const db = getDb();
  const doc = db
    .prepare('SELECT file_name, stored_name, mime_type FROM tender_documents WHERE id = ? AND tender_id = ?')
    .get(docId, tenderId) as { file_name: string | null; stored_name: string | null; mime_type: string | null } | undefined;
  if (!doc || !doc.stored_name) throw new NotFoundError('Document file not found');
  return {
    fileName: doc.file_name || 'document',
    storedName: doc.stored_name,
    mimeType: doc.mime_type || 'application/octet-stream',
  };
}

export function attachTenderResultFile(
  tenderId: string,
  file: Express.Multer.File,
  user: AuthUser
) {
  return withTransaction((db) => {
    const tender = db.prepare('SELECT id, tender_number FROM tenders WHERE id = ?').get(tenderId) as
      | { id: string; tender_number: string }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    const prev = db
      .prepare('SELECT data_source_stored_name FROM tender_results WHERE tender_id = ?')
      .get(tenderId) as { data_source_stored_name: string | null } | undefined;

    db.prepare(
      `INSERT OR IGNORE INTO tender_results (id, tender_id, result_status, data_source)
       VALUES (?, ?, 'Pending', 'MANUAL')`
    ).run(`res-${tenderId}`, tenderId);

    db.prepare(
      `UPDATE tender_results SET
        data_source_file_name = ?,
        data_source_stored_name = ?,
        data_source_mime_type = ?,
        updated_by = ?,
        updated_at = datetime('now')
       WHERE tender_id = ?`
    ).run(file.originalname, file.filename, file.mimetype, user.id, tenderId);

    if (prev?.data_source_stored_name && prev.data_source_stored_name !== file.filename) {
      const oldPath = getUploadFilePath(prev.data_source_stored_name);
      if (fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          // ignore cleanup failure
        }
      }
    }

    logAudit(
      db,
      user.id,
      user.username,
      'UPLOAD_TENDER_RESULT_SOURCE',
      'TENDER',
      tenderId,
      `Uploaded result source file "${file.originalname}" for ${tender.tender_number}`
    );
    return {
      id: tenderId,
      fileName: file.originalname,
      mimeType: file.mimetype,
    };
  });
}

export function getTenderResultAttachment(tenderId: string) {
  const db = getDb();
  const row = db
    .prepare('SELECT data_source_file_name, data_source_stored_name, data_source_mime_type FROM tender_results WHERE tender_id = ?')
    .get(tenderId) as
    | { data_source_file_name: string | null; data_source_stored_name: string | null; data_source_mime_type: string | null }
    | undefined;
  if (!row || !row.data_source_stored_name) throw new NotFoundError('Result data source file not found');
  return {
    fileName: row.data_source_file_name || 'result-source',
    storedName: row.data_source_stored_name,
    mimeType: row.data_source_mime_type || 'application/octet-stream',
  };
}

export function getCompanyTenderProfile() {
  return loadCompanyProfile(getDb());
}

export function updateCompanyTenderProfile(
  payload: {
    companyName: string;
    targetProducts: string[];
    documents: CompanyDocChecklistItem[];
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const cleanProducts = Array.from(new Set(payload.targetProducts.map((p) => p.trim()).filter(Boolean)));
    db.prepare(
      `UPDATE tender_company_profile SET
        company_name = ?,
        target_products_json = ?,
        documents_json = ?,
        updated_by = ?,
        updated_at = datetime('now')
       WHERE id = 1`
    ).run(payload.companyName.trim(), JSON.stringify(cleanProducts), JSON.stringify(payload.documents), user.username);

    // Re-evaluate pending/unfinalized tenders automatically against updated profile
    const profile = loadCompanyProfile(db);
    const pendingRows = db
      .prepare(
        `SELECT t.id, t.tender_name, t.product_category, gr.product_details, gr.required_documents_json, te.eligibility_status
         FROM tenders t
         LEFT JOIN tender_govt_records gr ON gr.linked_tender_id = t.id
         LEFT JOIN tender_eligibility te ON te.tender_id = t.id
         WHERE COALESCE(te.eligibility_status, '') NOT IN ('Approved for Participation', 'Not Selected')`
      )
      .all() as Array<{
        id: string;
        tender_name: string;
        product_category: string | null;
        product_details: string | null;
        required_documents_json: string | null;
      }>;

    let reevaluated = 0;
    for (const row of pendingRows) {
      const ev = evaluateTenderEligibility(
        {
          title: row.tender_name,
          productCategory: row.product_category,
          productDetails: row.product_details,
          requiredDocuments: parseJsonArray<string>(row.required_documents_json),
        },
        profile
      );
      db.prepare(
        `INSERT OR IGNORE INTO tender_eligibility (id, tender_id, auto_recommendation, eligibility_status)
         VALUES (?, ?, ?, ?)`
      ).run(`elg-${row.id}`, row.id, ev.autoRecommendation, ev.autoRecommendation);
      db.prepare(
        `UPDATE tender_eligibility SET
          matched_products_json = ?,
          required_docs_json = ?,
          matched_docs_json = ?,
          missing_docs_json = ?,
          auto_recommendation = ?,
          eligibility_status = ?,
          confidence_note = ?,
          updated_at = datetime('now')
         WHERE tender_id = ?`
      ).run(
        JSON.stringify(ev.matchedProducts),
        JSON.stringify(ev.requiredDocs),
        JSON.stringify(ev.matchedDocs),
        JSON.stringify(ev.missingDocs),
        ev.autoRecommendation,
        ev.autoRecommendation,
        ev.confidenceNote,
        row.id
      );
      reevaluated += 1;
    }

    logAudit(
      db,
      user.id,
      user.username,
      'UPDATE_TENDER_PROFILE',
      'TENDER',
      null,
      `Updated company tender profile (${cleanProducts.length} products, ${payload.documents.length} docs) & re-evaluated ${reevaluated} tender(s)`
    );
    return { ...profile, reevaluated };
  });
}

export function getSyncSettings() {
  const db = getDb();
  const s = db.prepare('SELECT * FROM tender_sync_settings WHERE id = 1').get() as Record<string, unknown>;
  const ppmoFeedUrl = String(s?.ppmo_feed_url || '');
  const ppmoResultsUrl = String(s?.ppmo_results_url || '');
  const connectorMode = (String(s?.connector_mode || 'AUTO').toUpperCase() as ConnectorMode) || 'AUTO';
  const resolved = resolveConnectorStatus({ ppmoFeedUrl, ppmoResultsUrl, connectorMode });
  const rawPortalStatus = String(s?.last_portal_status || 'PUBLIC ACCESS / NOT CONFIGURED');
  const displayStatus =
    !resolved.hasFeedUrl && (rawPortalStatus === 'Not Configured' || !rawPortalStatus)
      ? 'PUBLIC ACCESS / NOT CONFIGURED'
      : rawPortalStatus;

  return {
    ppmoFeedUrl,
    ppmoResultsUrl,
    connectorMode,
    connectorKind: resolved.connectorKind,
    connectorLabel: resolved.connectorLabel,
    authState: resolved.authState,
    requiresApiKey: resolved.requiresApiKey,
    apiKeyHeaderName: String(s?.api_key_header_name || 'Authorization'),
    apiKeyConfigured: resolved.apiKeyConfigured,
    authorizedFeedHosts: String(s?.authorized_feed_hosts || 'bolpatra.gov.np,ppmo.gov.np'),
    tenderSyncIntervalMin: Number(s?.tender_sync_interval_min || 15),
    resultSyncIntervalMin: Number(s?.result_sync_interval_min || 60),
    autoSyncEnabled: Boolean(s?.auto_sync_enabled),
    maxRetries: Number(s?.max_retries ?? 3),
    lastTenderSyncAt: (s?.last_tender_sync_at as string) || null,
    lastResultSyncAt: (s?.last_result_sync_at as string) || null,
    lastPortalStatus: displayStatus,
    portalNotice:
      'No PPMO API key is required to run Yantra ERP. Nepal PPMO / Bolpatra e-GP (bolpatra.gov.np / ppmo.gov.np) does not expose a free public REST API, live OCDS feed, or native RSS endpoint. Use an authorized public HTTPS feed (no key required), add an optional PPMO_API_KEY later if officially issued, or import official CSV / JSON / Excel notices directly.',
    updatedAt: (s?.updated_at as string) || null,
  };
}

export async function updateSyncSettings(
  payload: {
    ppmoFeedUrl?: string;
    ppmoResultsUrl?: string;
    apiKeyHeaderName?: string;
    authorizedFeedHosts?: string;
    connectorMode?: ConnectorMode;
    tenderSyncIntervalMin: number;
    resultSyncIntervalMin: number;
    autoSyncEnabled: boolean;
    maxRetries: number;
  },
  user: AuthUser
) {
  const hostsCsv = (payload.authorizedFeedHosts || 'bolpatra.gov.np,ppmo.gov.np').trim();
  if (payload.ppmoFeedUrl?.trim()) {
    await validateAuthorizedFeedUrl(payload.ppmoFeedUrl.trim(), hostsCsv);
  }
  if (payload.ppmoResultsUrl?.trim()) {
    await validateAuthorizedFeedUrl(payload.ppmoResultsUrl.trim(), hostsCsv);
  }

  const safeHeader =
    payload.apiKeyHeaderName && /^[A-Za-z0-9-]+$/.test(payload.apiKeyHeaderName.trim())
      ? payload.apiKeyHeaderName.trim()
      : 'Authorization';
  const mode: ConnectorMode = payload.connectorMode || 'AUTO';
  const resolved = resolveConnectorStatus({
    ppmoFeedUrl: payload.ppmoFeedUrl,
    ppmoResultsUrl: payload.ppmoResultsUrl,
    connectorMode: mode,
  });
  const nextStatus = !resolved.hasFeedUrl
    ? 'PUBLIC ACCESS / NOT CONFIGURED'
    : resolved.connectorKind === 'OFFICIAL_API'
      ? 'Official API Configured'
      : 'Public Feed Configured';

  withTransaction((db) => {
    db.prepare(
      `UPDATE tender_sync_settings SET
        ppmo_feed_url = ?,
        ppmo_results_url = ?,
        api_key_header_name = ?,
        authorized_feed_hosts = ?,
        connector_mode = ?,
        tender_sync_interval_min = ?,
        result_sync_interval_min = ?,
        auto_sync_enabled = ?,
        max_retries = ?,
        last_portal_status = ?,
        updated_by = ?,
        updated_at = datetime('now')
       WHERE id = 1`
    ).run(
      payload.ppmoFeedUrl?.trim() || null,
      payload.ppmoResultsUrl?.trim() || null,
      safeHeader,
      hostsCsv,
      mode,
      Math.max(5, Math.min(1440, payload.tenderSyncIntervalMin)),
      Math.max(15, Math.min(1440, payload.resultSyncIntervalMin)),
      payload.autoSyncEnabled ? 1 : 0,
      Math.max(0, Math.min(5, payload.maxRetries)),
      nextStatus,
      user.username
    );
    logAudit(
      db,
      user.id,
      user.username,
      'UPDATE_PPMO_SYNC_SETTINGS',
      'TENDER',
      null,
      `Updated PPMO sync configuration (mode: ${mode}, status: ${nextStatus})`
    );
  });

  startPpmoSyncScheduler();
  return getSyncSettings();
}

export function listSyncLogs(limit = 40) {
  const db = getDb();
  return db
    .prepare('SELECT * FROM tender_sync_logs ORDER BY started_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(200, limit)));
}

export function listEligibleAssignees() {
  const db = getDb();
  return db
    .prepare('SELECT id, username, full_name FROM users WHERE is_active = 1 ORDER BY full_name ASC')
    .all() as Array<{ id: string; username: string; full_name: string }>;
}

function ensureTenderTrackingExists(db: ReturnType<typeof getDb>, tenderId: string, userId: string): void {
  const existing = db.prepare('SELECT id FROM tender_tracking WHERE tender_id = ?').get(tenderId);
  if (existing) return;

  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(tenderId) as Record<string, unknown>;
  const bid = db.prepare('SELECT * FROM tender_bids WHERE tender_id = ?').get(tenderId) as Record<string, unknown> | undefined;
  const items = db.prepare('SELECT * FROM tender_items WHERE tender_id = ?').all(tenderId) as Array<{
    item_name: string;
    unit_name: string;
    quantity: number;
    rate: number;
    amount: number;
  }>;

  const primaryItem = items[0] || {
    item_name: String(tender.tender_name),
    unit_name: 'PCS',
    quantity: 1,
    rate: Number(tender.estimated_budget || 0),
    amount: Number(tender.estimated_budget || 0),
  };
  const hasBidLine = bid && Number(bid.bid_quantity || 0) > 0 && Number(bid.bid_rate_excl_vat || 0) > 0;
  const itemName = hasBidLine && bid.bid_item_name
    ? String(bid.bid_item_name)
    : items.map((i) => i.item_name).join(', ') || primaryItem.item_name;
  const unitName = hasBidLine && bid.bid_unit_name ? String(bid.bid_unit_name) : primaryItem.unit_name;
  const totalQty = hasBidLine ? Number(bid.bid_quantity) : items.reduce((acc, i) => acc + i.quantity, 0) || primaryItem.quantity;
  const totalAmountExclVat = hasBidLine
    ? Number(bid.bid_quantity) * Number(bid.bid_rate_excl_vat)
    : items.reduce((acc, i) => acc + i.amount, 0) || primaryItem.amount;
  const baseRateExclVat = hasBidLine ? Number(bid.bid_rate_excl_vat) : primaryItem.rate;
  const rateInclVat = Number((baseRateExclVat * 1.13).toFixed(4));
  const amountInclVat = Number((totalAmountExclVat * 1.13).toFixed(4));
  const itemCategory =
    (typeof tender.product_category === 'string' && tender.product_category.trim()) ||
    detectTenderItemCategory(`${String(tender.tender_name || '')} ${itemName}`);

  db.prepare(
    `INSERT INTO tender_tracking
     (id, tender_id, tender_number, tender_name, item_category, address, contact_info, last_submission_date, item_name, unit, quantity, rate_incl_vat, amount, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    tenderId,
    tender.tender_number,
    tender.tender_name,
    itemCategory,
    tender.address,
    tender.contact_info,
    tender.submission_deadline,
    itemName,
    unitName,
    totalQty,
    rateInclVat,
    amountInclVat,
    userId
  );
}

export function listTenderTracking() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT tt.*,
              COALESCE(NULLIF(tt.item_category, ''), COALESCE(NULLIF(t.product_category, ''), 'Others')) AS item_category
       FROM tender_tracking tt
       LEFT JOIN tenders t ON t.id = tt.tender_id
       ORDER BY tt.last_submission_date DESC, tt.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    ...r,
    item_category: r.item_category || detectTenderItemCategory(`${String(r.tender_name || '')} ${String(r.item_name || '')}`),
  }));
}

export function updateTenderTracking(
  trackingId: string,
  payload: Record<string, unknown>,
  user: AuthUser
) {
  return withTransaction((db) => {
    const existing = db.prepare('SELECT id, tender_number FROM tender_tracking WHERE id = ?').get(trackingId) as
      | { id: string; tender_number: string }
      | undefined;
    if (!existing) throw new NotFoundError('Tender tracking record not found');

    db.prepare(
      `UPDATE tender_tracking SET
        muchulka_status = COALESCE(?, muchulka_status),
        muchulka_date = COALESCE(?, muchulka_date),
        loi_status = COALESCE(?, loi_status),
        loi_date = COALESCE(?, loi_date),
        loa_status = COALESCE(?, loa_status),
        loa_date = COALESCE(?, loa_date),
        pg_status = COALESCE(?, pg_status),
        pg_date = COALESCE(?, pg_date),
        sample_submission_status = COALESCE(?, sample_submission_status),
        sample_submission_date = COALESCE(?, sample_submission_date),
        production_status = COALESCE(?, production_status),
        dispatch_status = COALESCE(?, dispatch_status),
        dispatch_date = COALESCE(?, dispatch_date),
        remarks = COALESCE(?, remarks),
        updated_by = ?,
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      payload.muchulkaStatus ?? null,
      payload.muchulkaDate ?? null,
      payload.loiStatus ?? null,
      payload.loiDate ?? null,
      payload.loaStatus ?? null,
      payload.loaDate ?? null,
      payload.pgStatus ?? null,
      payload.pgDate ?? null,
      payload.sampleSubmissionStatus ?? null,
      payload.sampleSubmissionDate ?? null,
      payload.productionStatus ?? null,
      payload.dispatchStatus ?? null,
      payload.dispatchDate ?? null,
      payload.remarks ?? null,
      user.id,
      trackingId
    );

    logAudit(db, user.id, user.username, 'UPDATE_TENDER_TRACKING', 'TENDER', trackingId, `Updated milestones for ${existing.tender_number}`);
    return { id: trackingId };
  });
}

const TRACKING_ATTACHMENT_COLS: Record<
  'loi' | 'loa' | 'pg' | 'sample' | 'dispatch',
  { name: string; stored: string; mime: string; label: string }
> = {
  loi: { name: 'loi_attachment_name', stored: 'loi_attachment_stored', mime: 'loi_attachment_mime', label: 'LOI' },
  loa: { name: 'loa_attachment_name', stored: 'loa_attachment_stored', mime: 'loa_attachment_mime', label: 'LOA' },
  pg: { name: 'pg_attachment_name', stored: 'pg_attachment_stored', mime: 'pg_attachment_mime', label: 'PG' },
  sample: { name: 'sample_attachment_name', stored: 'sample_attachment_stored', mime: 'sample_attachment_mime', label: 'Sample Submission' },
  dispatch: { name: 'dispatch_attachment_name', stored: 'dispatch_attachment_stored', mime: 'dispatch_attachment_mime', label: 'Dispatch' },
};

export type TrackingMilestoneKey = keyof typeof TRACKING_ATTACHMENT_COLS;

export function attachTrackingMilestoneFile(
  trackingId: string,
  milestone: TrackingMilestoneKey,
  file: Express.Multer.File,
  user: AuthUser
) {
  const cols = TRACKING_ATTACHMENT_COLS[milestone];
  if (!cols) throw new BadRequestError('Invalid milestone attachment key.');

  return withTransaction((db) => {
    const existing = db
      .prepare(`SELECT id, tender_number, ${cols.stored} AS prev_stored FROM tender_tracking WHERE id = ?`)
      .get(trackingId) as { id: string; tender_number: string; prev_stored: string | null } | undefined;
    if (!existing) throw new NotFoundError('Tender tracking record not found');

    db.prepare(
      `UPDATE tender_tracking SET
        ${cols.name} = ?,
        ${cols.stored} = ?,
        ${cols.mime} = ?,
        updated_by = ?,
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(file.originalname, file.filename, file.mimetype, user.id, trackingId);

    if (existing.prev_stored && existing.prev_stored !== file.filename) {
      const oldPath = getUploadFilePath(existing.prev_stored);
      if (fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          // ignore cleanup failure
        }
      }
    }

    logAudit(
      db,
      user.id,
      user.username,
      'UPLOAD_TRACKING_ATTACHMENT',
      'TENDER',
      trackingId,
      `Uploaded ${cols.label} attachment "${file.originalname}" for ${existing.tender_number}`
    );
    return { id: trackingId, milestone, fileName: file.originalname, mimeType: file.mimetype };
  });
}

export function getTrackingMilestoneAttachment(trackingId: string, milestone: TrackingMilestoneKey) {
  const cols = TRACKING_ATTACHMENT_COLS[milestone];
  if (!cols) throw new BadRequestError('Invalid milestone attachment key.');

  const db = getDb();
  const row = db
    .prepare(`SELECT ${cols.name} AS file_name, ${cols.stored} AS stored_name, ${cols.mime} AS mime_type FROM tender_tracking WHERE id = ?`)
    .get(trackingId) as { file_name: string | null; stored_name: string | null; mime_type: string | null } | undefined;
  if (!row || !row.stored_name) throw new NotFoundError(`${cols.label} attachment not found`);
  return {
    fileName: row.file_name || `${milestone}-attachment`,
    storedName: row.stored_name,
    mimeType: row.mime_type || 'application/octet-stream',
  };
}
