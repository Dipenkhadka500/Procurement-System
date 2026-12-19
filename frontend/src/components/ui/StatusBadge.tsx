import React from 'react';

const STATUS_MAP: Record<string, string> = {
  Approved: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  'MD Approved': 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Completed: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Posted: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Confirmed: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Cleared: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Win: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Signed: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Received: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
  Submitted: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/70 dark:text-green-300 dark:border-teal-700/80',
  Converted: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/70 dark:text-green-300 dark:border-teal-700/80',
  'PO Created': 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/70 dark:text-green-300 dark:border-teal-700/80',
  'In Transit': 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/70 dark:text-green-300 dark:border-teal-700/80',
  'In Progress': 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/70 dark:text-green-300 dark:border-teal-700/80',
  'Materials Issued': 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/70 dark:text-green-300 dark:border-teal-700/80',
  'Partially Received': 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-700/80',
  Pending: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-700/80',
  'Pending Approval': 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-700/80',
  Planned: 'bg-stone-100 text-stone-700 border-stone-200 dark:bg-[#1a332a] dark:text-white dark:border-[#2e5a49]',
  Booked: 'bg-stone-100 text-stone-700 border-stone-200 dark:bg-[#1a332a] dark:text-white dark:border-[#2e5a49]',
  'In Process': 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-700/80',
  High: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-orange-950/70 dark:text-orange-300 dark:border-orange-700/80',
  Urgent: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/70 dark:text-red-300 dark:border-red-700/80',
  Rejected: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/70 dark:text-red-300 dark:border-red-700/80',
  Cancelled: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/70 dark:text-red-300 dark:border-red-700/80',
  Lose: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/70 dark:text-red-300 dark:border-red-700/80',
  'Low Stock': 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/70 dark:text-red-300 dark:border-red-700/80',
  Normal: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-green-300 dark:border-emerald-700/80',
};

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const cls =
    STATUS_MAP[status] ||
    'bg-slate-100 text-slate-700 border-[#d8e2dc] dark:bg-[#1a332a] dark:text-white dark:border-[#2e5a49]';
  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${cls}`}>
      {status}
    </span>
  );
};
