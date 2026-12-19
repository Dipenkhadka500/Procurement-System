import React from 'react';

const STATUS_MAP: Record<string, string> = {
  Approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'MD Approved': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Posted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Confirmed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Cleared: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Win: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Signed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Received: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Submitted: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  Converted: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  'PO Created': 'bg-cyan-50 text-cyan-700 border-cyan-200',
  'In Transit': 'bg-cyan-50 text-cyan-700 border-cyan-200',
  'In Progress': 'bg-cyan-50 text-cyan-700 border-cyan-200',
  'Materials Issued': 'bg-cyan-50 text-cyan-700 border-cyan-200',
  'Partially Received': 'bg-amber-50 text-amber-700 border-amber-200',
  Pending: 'bg-amber-50 text-amber-700 border-amber-200',
  'Pending Approval': 'bg-amber-50 text-amber-700 border-amber-200',
  Planned: 'bg-slate-100 text-slate-700 border-slate-200',
  Booked: 'bg-slate-100 text-slate-700 border-slate-200',
  'In Process': 'bg-amber-50 text-amber-700 border-amber-200',
  High: 'bg-amber-50 text-amber-700 border-amber-200',
  Urgent: 'bg-red-50 text-red-700 border-red-200',
  Rejected: 'bg-red-50 text-red-700 border-red-200',
  Cancelled: 'bg-red-50 text-red-700 border-red-200',
  Lose: 'bg-red-50 text-red-700 border-red-200',
  'Low Stock': 'bg-red-50 text-red-700 border-red-200',
  Normal: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const cls = STATUS_MAP[status] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${cls}`}>
      {status}
    </span>
  );
};
