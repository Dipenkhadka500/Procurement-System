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

export interface VoucherField {
  label: string;
  value: string | number | null | undefined;
}

export function exportVoucherToExcel(
  title: string,
  headerFields: VoucherField[],
  lineItems: Array<Record<string, unknown>>,
  fileName: string,
  subtitle = 'Birat Healthcare Industries Pvt. Ltd — DIPEN SYSTEM ERP'
): void {
  const sheetRows: Array<Array<string | number>> = [
    [subtitle],
    [title],
    [],
    ['FIELD', 'VALUE'],
    ...headerFields.map((f) => [f.label, f.value === null || f.value === undefined ? '—' : String(f.value)]),
  ];

  if (lineItems.length > 0) {
    const cols = Object.keys(lineItems[0]);
    sheetRows.push([]);
    sheetRows.push(cols.map((c) => c.replace(/_/g, ' ').toUpperCase()));
    for (const item of lineItems) {
      sheetRows.push(
        cols.map((c) => {
          const val = item[c];
          if (val === null || val === undefined) return '';
          if (typeof val === 'number') return Number(val.toFixed(4));
          return String(val);
        })
      );
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Voucher');
  XLSX.writeFile(wb, `${fileName}.xlsx`);
}

export function exportVoucherToPdf(
  title: string,
  headerFields: VoucherField[],
  lineItems: Array<Record<string, unknown>>,
  fileName: string,
  subtitle = 'Birat Healthcare Industries Pvt. Ltd — DIPEN SYSTEM ERP'
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  doc.setFillColor(11, 25, 44);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 68, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(11);
  doc.text(subtitle, 36, 26);
  doc.setFontSize(15);
  doc.text(title, 36, 48);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(8.5);
  doc.text(`Generated: ${new Date().toLocaleString()}`, 36, 86);

  // Pair header metadata cleanly into 2-column grid table
  const metaBody: Array<[string, string, string, string]> = [];
  for (let i = 0; i < headerFields.length; i += 2) {
    const left = headerFields[i];
    const right = headerFields[i + 1];
    metaBody.push([
      left.label,
      left.value === null || left.value === undefined ? '—' : String(left.value),
      right ? right.label : '',
      right ? (right.value === null || right.value === undefined ? '—' : String(right.value)) : '',
    ]);
  }

  autoTable(doc, {
    startY: 98,
    body: metaBody,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 5, textColor: [30, 41, 59] },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 115 },
      1: { cellWidth: 145 },
      2: { fontStyle: 'bold', fillColor: [241, 245, 249], cellWidth: 115 },
      3: { cellWidth: 145 },
    },
  });

  if (lineItems.length > 0) {
    const startY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 200;
    const cols = Object.keys(lineItems[0]);
    autoTable(doc, {
      startY: startY + 18,
      head: [cols.map((c) => c.replace(/_/g, ' ').toUpperCase())],
      body: lineItems.map((row) =>
        cols.map((c) => {
          const v = row[c];
          if (v === null || v === undefined) return '';
          if (typeof v === 'number') return formatNumber(v, 2);
          return String(v);
        })
      ),
      styles: { fontSize: 8, cellPadding: 4.5 },
      headStyles: { fillColor: [11, 25, 44], textColor: [255, 255, 255] },
    });
  }

  doc.save(`${fileName}.pdf`);
}

