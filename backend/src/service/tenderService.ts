import crypto from 'crypto';
import { getDb, withTransaction } from '../../../database/db.ts';
import { NotFoundError } from '../exception/AppError.ts';
import { logAudit, nextDocNumber } from '../util/sequence.ts';
import type { AuthUser } from '../security/auth.ts';

export function listTenders() {
  const db = getDb();
  const tenders = db
    .prepare('SELECT * FROM tenders ORDER BY publication_date DESC, created_at DESC')
    .all() as Array<Record<string, unknown>>;

  const itemStmt = db.prepare('SELECT * FROM tender_items WHERE tender_id = ?');
  return tenders.map((t) => ({
    ...t,
    items: itemStmt.all(t.id),
  }));
}

export function createTender(
  payload: {
    tenderNumber?: string;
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
    items: Array<{ itemId?: string; itemName: string; unitName: string; quantity: number; rate: number }>;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const id = crypto.randomUUID();
    const tenderNumber = payload.tenderNumber?.trim() || nextDocNumber(db, 'tenders', 'tender_number', 'TND');
    db.prepare(
      `INSERT INTO tenders
       (id, tender_number, tender_name, organization_name, address, contact_info, publication_date, submission_deadline, bid_security_amount, bid_security_status, tender_result, remarks, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      tenderNumber,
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
      user.id
    );

    const insertItem = db.prepare(
      'INSERT INTO tender_items (id, tender_id, item_id, item_name, unit_name, quantity, rate, amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const item of payload.items) {
      const amount = Number((item.quantity * item.rate).toFixed(4));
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

    if (payload.tenderResult === 'Win') {
      ensureTenderTrackingExists(db, id, user.id);
    }

    logAudit(db, user.id, user.username, 'CREATE_TENDER', 'TENDER', id, `Registered tender ${tenderNumber}`);
    return { id, tenderNumber };
  });
}

export function updateTenderResult(
  tenderId: string,
  payload: {
    tenderResult: 'Pending' | 'Win' | 'Lose';
    bidSecurityStatus?: 'Pending' | 'Submitted' | 'Released' | 'Forfeited';
    remarks?: string;
  },
  user: AuthUser
) {
  return withTransaction((db) => {
    const tender = db.prepare('SELECT id, tender_number FROM tenders WHERE id = ?').get(tenderId) as
      | { id: string; tender_number: string }
      | undefined;
    if (!tender) throw new NotFoundError('Tender not found');

    db.prepare(
      `UPDATE tenders SET
        tender_result = ?,
        bid_security_status = COALESCE(?, bid_security_status),
        remarks = COALESCE(?, remarks),
        updated_at = datetime('now')
       WHERE id = ?`
    ).run(payload.tenderResult, payload.bidSecurityStatus ?? null, payload.remarks ?? null, tenderId);

    if (payload.tenderResult === 'Win') {
      ensureTenderTrackingExists(db, tenderId, user.id);
    }

    logAudit(db, user.id, user.username, 'UPDATE_TENDER_RESULT', 'TENDER', tenderId, `Set tender ${tender.tender_number} result to ${payload.tenderResult}`);
    return { id: tenderId, tenderResult: payload.tenderResult };
  });
}

function ensureTenderTrackingExists(db: ReturnType<typeof getDb>, tenderId: string, userId: string): void {
  const existing = db.prepare('SELECT id FROM tender_tracking WHERE tender_id = ?').get(tenderId);
  if (existing) return;

  const tender = db.prepare('SELECT * FROM tenders WHERE id = ?').get(tenderId) as Record<string, unknown>;
  const items = db.prepare('SELECT * FROM tender_items WHERE tender_id = ?').all(tenderId) as Array<{
    item_name: string;
    unit_name: string;
    quantity: number;
    rate: number;
    amount: number;
  }>;

  const primaryItem = items[0] || { item_name: String(tender.tender_name), unit_name: 'PCS', quantity: 1, rate: 0, amount: 0 };
  const totalQty = items.reduce((acc, i) => acc + i.quantity, 0) || primaryItem.quantity;
  const totalAmountExclVat = items.reduce((acc, i) => acc + i.amount, 0) || primaryItem.amount;
  const rateInclVat = Number((primaryItem.rate * 1.13).toFixed(4));
  const amountInclVat = Number((totalAmountExclVat * 1.13).toFixed(4));

  db.prepare(
    `INSERT INTO tender_tracking
     (id, tender_id, tender_number, tender_name, address, contact_info, last_submission_date, item_name, unit, quantity, rate_incl_vat, amount, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    tenderId,
    tender.tender_number,
    tender.tender_name,
    tender.address,
    tender.contact_info,
    tender.submission_deadline,
    items.map((i) => i.item_name).join(', ') || primaryItem.item_name,
    primaryItem.unit_name,
    totalQty,
    rateInclVat,
    amountInclVat,
    userId
  );
}

export function listTenderTracking() {
  const db = getDb();
  return db.prepare('SELECT * FROM tender_tracking ORDER BY last_submission_date DESC, created_at DESC').all();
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
