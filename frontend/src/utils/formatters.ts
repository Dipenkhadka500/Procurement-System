import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export function formatCurrency(amount: number | string | null | undefined, currency = 'NPR'): string {
  const num = Number(amount || 0);
  return `${currency} ${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatNumber(val: number | string | null | undefined, decimals = 2): string {
  const num = Number(val || 0);
  return num.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

export function formatDate(dateStr?: string | null): string {
  if (!dateStr) return '—';
  return dateStr.slice(0, 10);
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

export function exportRowsToExcel(rows: Array<Record<string, unknown>>, fileName: string, sheetName = 'Report'): void {
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, `${fileName}.xlsx`);
}

export function exportRowsToPdf(
  title: string,
  rows: Array<Record<string, unknown>>,
  fileName: string
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(14);
  doc.text(`DIPEN SYSTEM — ${title}`, 40, 40);
  doc.setFontSize(9);
  doc.text(`Generated: ${new Date().toLocaleString()}`, 40, 56);

  if (rows.length === 0) {
    doc.text('No records matched the selected filters.', 40, 85);
    doc.save(`${fileName}.pdf`);
    return;
  }

  const headers = Object.keys(rows[0]).filter((k) => k !== 'id');
  const body = rows.map((row) =>
    headers.map((h) => {
      const val = row[h];
      if (val === null || val === undefined) return '';
      if (typeof val === 'number') return formatNumber(val, 2);
      return String(val);
    })
  );

  autoTable(doc, {
    startY: 72,
    head: [headers.map((h) => h.replace(/_/g, ' ').toUpperCase())],
    body,
    styles: { fontSize: 7.5, cellPadding: 4 },
    headStyles: { fillColor: [11, 25, 44], textColor: [255, 255, 255] },
  });

  doc.save(`${fileName}.pdf`);
}
