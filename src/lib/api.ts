import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';

let authTokenMemory = '';

export function setAuthToken(token: string) {
  authTokenMemory = token;
}

export function getAuthToken(): string {
  return authTokenMemory;
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (authTokenMemory) {
    headers.set('Authorization', `Bearer ${authTokenMemory}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.method && options.method !== 'GET') {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  const contentType = resp.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await resp.json() : await resp.text();

  if (!resp.ok) {
    const errMsg = typeof data === 'object' && data !== null && 'error' in data ? String((data as { error: string }).error) : `Request failed (${resp.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export function formatINR(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (Number.isNaN(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function exportRowsToCSV(filename: string, rows: Array<Record<string, unknown>>) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const csv = [
    headers.join(','),
    ...rows.map((r) =>
      headers
        .map((h) => {
          const val = String(r[h] ?? '').replace(/"/g, '""');
          return `"${val}"`;
        })
        .join(',')
    ),
  ].join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportRowsToXLSX(filename: string, sheetName: string, rows: Array<Record<string, unknown>>) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename);
}

export function generateInvoicePDF(invoice: {
  invoice_number: string;
  customer_name: string;
  customer_city?: string;
  customer_gstin?: string;
  issue_date: string;
  due_date: string;
  subtotal: string;
  tax_amount: string;
  total_amount: string;
  paid_amount: string;
  outstanding_amount: string;
  status: string;
  items: Array<{ description: string; quantity: number; unit_price: string; tax_rate: string; line_total: string }>;
}) {
  const doc = new jsPDF();
  doc.setFontSize(18);
  doc.text('SHREE GANESH DISTRIBUTORS', 14, 20);
  doc.setFontSize(10);
  doc.text('VyaparFlow AI · Wholesale Tax Invoice (Demo)', 14, 26);
  doc.line(14, 30, 196, 30);

  doc.setFontSize(11);
  doc.text(`Invoice #: ${invoice.invoice_number}`, 14, 38);
  doc.text(`Issue Date: ${invoice.issue_date}`, 14, 44);
  doc.text(`Due Date: ${invoice.due_date}`, 14, 50);
  doc.text(`Status: ${invoice.status.toUpperCase()}`, 14, 56);

  doc.text(`Bill To: ${invoice.customer_name}`, 120, 38);
  if (invoice.customer_city) doc.text(`City: ${invoice.customer_city}`, 120, 44);
  if (invoice.customer_gstin) doc.text(`GSTIN: ${invoice.customer_gstin}`, 120, 50);

  let y = 68;
  doc.setFontSize(9);
  doc.text('Item', 14, y);
  doc.text('Qty', 110, y);
  doc.text('Rate (INR)', 130, y);
  doc.text('Tax %', 155, y);
  doc.text('Total (INR)', 174, y);
  doc.line(14, y + 2, 196, y + 2);
  y += 8;

  for (const it of invoice.items) {
    doc.text(it.description.slice(0, 48), 14, y);
    doc.text(String(it.quantity), 110, y);
    doc.text(it.unit_price, 130, y);
    doc.text(`${it.tax_rate}%`, 155, y);
    doc.text(it.line_total, 174, y);
    y += 7;
    if (y > 260) {
      doc.addPage();
      y = 20;
    }
  }

  y += 6;
  doc.line(120, y, 196, y);
  y += 7;
  doc.text(`Subtotal: INR ${invoice.subtotal}`, 130, y);
  y += 6;
  doc.text(`Tax: INR ${invoice.tax_amount}`, 130, y);
  y += 6;
  doc.setFontSize(11);
  doc.text(`Total: INR ${invoice.total_amount}`, 130, y);
  y += 6;
  doc.setFontSize(9);
  doc.text(`Paid: INR ${invoice.paid_amount} | Outstanding: INR ${invoice.outstanding_amount}`, 130, y);

  doc.save(`${invoice.invoice_number}.pdf`);
}

export function generateReceiptPDF(payment: {
  payment_number: string;
  customer_name: string;
  amount: string;
  payment_date: string;
  mode: string;
  reference: string;
  notes?: string;
}) {
  const doc = new jsPDF();
  doc.setFontSize(18);
  doc.text('SHREE GANESH DISTRIBUTORS', 14, 22);
  doc.setFontSize(10);
  doc.text('Payment Receipt (Demo Record)', 14, 28);
  doc.line(14, 32, 196, 32);

  doc.setFontSize(11);
  doc.text(`Receipt #: ${payment.payment_number}`, 14, 44);
  doc.text(`Date: ${payment.payment_date}`, 14, 52);
  doc.text(`Received From: ${payment.customer_name}`, 14, 60);
  doc.text(`Amount: INR ${payment.amount}`, 14, 68);
  doc.text(`Payment Mode: ${payment.mode}`, 14, 76);
  doc.text(`Reference / UTR: ${payment.reference}`, 14, 84);
  if (payment.notes) doc.text(`Notes: ${payment.notes}`, 14, 92);

  doc.save(`${payment.payment_number}_receipt.pdf`);
}
