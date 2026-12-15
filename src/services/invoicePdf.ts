import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import {
  INVOICE_COMPANY,
  formatCurrency,
  formatInvoiceDate,
  invoiceFileName,
  paymentMethodLabel,
  type InvoiceData,
} from './invoice';

type Rgb = [number, number, number];

const COLOR_TEXT: Rgb = [15, 23, 42];
const COLOR_MUTED: Rgb = [100, 116, 139];
const COLOR_BORDER: Rgb = [226, 232, 240];
const COLOR_ACCENT: Rgb = [4, 120, 87];
const COLOR_DISCOUNT: Rgb = [225, 29, 72];

/** Font standar PDF tidak selalu aman dengan NBSP dari Intl; ganti jadi spasi biasa. */
function money(value: number): string {
  return formatCurrency(value).replace(/ /g, ' ');
}

async function loadImageAsDataUrl(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function buildInvoicePdf(invoice: InvoiceData): Promise<jsPDF> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const rightX = pageWidth - marginX;
  let y = 18;

  // ===== Header perusahaan =====
  const logo = await loadImageAsDataUrl(INVOICE_COMPANY.logoUrl);
  if (logo) {
    try {
      doc.addImage(logo, 'JPEG', marginX, y - 4, 16, 16);
    } catch {
      // Logo gagal dimuat: lanjut tanpa logo.
    }
  }
  const companyX = logo ? marginX + 20 : marginX;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...COLOR_TEXT);
  doc.text(INVOICE_COMPANY.name, companyX, y + 2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...COLOR_MUTED);
  doc.text('Sales Invoice', companyX, y + 7);

  // Status (PAID / REFUNDED) di kanan atas
  const statusLabel = invoice.status === 'refunded' ? 'REFUNDED' : 'PAID';
  const statusColor = invoice.status === 'refunded' ? COLOR_DISCOUNT : COLOR_ACCENT;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  const statusWidth = doc.getTextWidth(statusLabel) + 8;
  doc.setDrawColor(...statusColor);
  doc.setTextColor(...statusColor);
  doc.setLineWidth(0.5);
  doc.roundedRect(rightX - statusWidth, y - 3, statusWidth, 8, 1.5, 1.5, 'S');
  doc.text(statusLabel, rightX - statusWidth / 2, y + 2.4, { align: 'center' });

  y += 16;
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.3);
  doc.line(marginX, y, rightX, y);

  // ===== Judul invoice =====
  y += 11;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(...COLOR_ACCENT);
  doc.text(`Invoice ${invoice.number}`, marginX, y);

  // ===== Info ringkas =====
  y += 9;
  const infoColumns: { label: string; value: string }[] = [
    { label: 'Invoice Date', value: formatInvoiceDate(invoice.date) },
    { label: 'Salesperson', value: invoice.salesName },
    {
      label: 'Payment Method',
      value:
        invoice.payments.map((p) => paymentMethodLabel(p.method)).join(', ') ||
        '-',
    },
  ];
  const colWidth = (rightX - marginX) / infoColumns.length;
  infoColumns.forEach((col, index) => {
    const x = marginX + colWidth * index;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOR_MUTED);
    doc.text(col.label, x, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...COLOR_TEXT);
    doc.text(doc.splitTextToSize(col.value, colWidth - 4), x, y + 5);
  });

  y += 14;

  // ===== Tabel baris =====
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Description', 'Quantity', 'Unit Price', 'Amount']],
    body: invoice.lines.map((line) => {
      const extra: string[] = [...line.details];
      if (line.isBonus) extra.push('Bonus item');
      if (line.discountAmount > 0) {
        extra.push(`Item discount: -${money(line.discountAmount)}`);
      }
      const description = [line.description, ...extra].join('\n');
      return [
        description,
        String(line.qty),
        money(line.unitPrice),
        money(line.amount),
      ];
    }),
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: 9.5,
      textColor: COLOR_TEXT,
      cellPadding: { top: 2.6, bottom: 2.6, left: 2, right: 2 },
      lineColor: COLOR_BORDER,
    },
    headStyles: {
      fontStyle: 'bold',
      textColor: COLOR_TEXT,
      lineWidth: { bottom: 0.5 },
      lineColor: COLOR_TEXT,
    },
    bodyStyles: {
      lineWidth: { bottom: 0.2 },
    },
    columnStyles: {
      0: { cellWidth: 'auto' },
      1: { halign: 'right', cellWidth: 22 },
      2: { halign: 'right', cellWidth: 34 },
      3: { halign: 'right', cellWidth: 36 },
    },
    didParseCell: (data) => {
      if (data.section === 'head' && data.column.index > 0) {
        data.cell.styles.halign = 'right';
      }
    },
  });

  const tableEnd =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY ?? y + 20;
  y = tableEnd + 8;

  // ===== Ringkasan total =====
  const summaryLabelX = pageWidth - marginX - 80;
  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 20) {
      doc.addPage();
      y = 20;
    }
  };

  const summaryRow = (
    label: string,
    value: string,
    opts: { bold?: boolean; color?: Rgb; size?: number; lineAbove?: boolean } = {}
  ) => {
    ensureSpace(8);
    if (opts.lineAbove) {
      doc.setDrawColor(...COLOR_TEXT);
      doc.setLineWidth(0.4);
      doc.line(summaryLabelX, y - 4.2, rightX, y - 4.2);
    }
    doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
    doc.setFontSize(opts.size ?? 10);
    doc.setTextColor(...(opts.color ?? COLOR_TEXT));
    doc.text(label, summaryLabelX, y);
    doc.text(value, rightX, y, { align: 'right' });
    y += 6.5;
  };

  summaryRow('Subtotal', money(invoice.subtotal));
  if (invoice.productDiscount > 0) {
    summaryRow('Product discount', `-${money(invoice.productDiscount)}`, {
      color: COLOR_DISCOUNT,
    });
  }
  if (invoice.orderDiscount > 0) {
    summaryRow('Discount', `-${money(invoice.orderDiscount)}`, {
      color: COLOR_DISCOUNT,
    });
  }
  if (invoice.taxAmount > 0) {
    summaryRow('Tax', money(invoice.taxAmount));
  }
  y += 1.5;
  summaryRow('Total', money(invoice.total), {
    bold: true,
    size: 12,
    lineAbove: true,
  });

  y += 1;
  for (const payment of invoice.payments) {
    const ref = payment.referenceNo ? ` (Ref: ${payment.referenceNo})` : '';
    summaryRow(
      `Paid via ${paymentMethodLabel(payment.method)}${ref}`,
      money(payment.amount),
      { color: COLOR_MUTED, size: 9 }
    );
    if (payment.tenderedAmount !== undefined && payment.tenderedAmount > 0) {
      summaryRow('Cash tendered', money(payment.tenderedAmount), {
        color: COLOR_MUTED,
        size: 9,
      });
    }
  }
  if (invoice.totalChange > 0) {
    summaryRow('Change', money(invoice.totalChange), {
      color: COLOR_ACCENT,
      size: 9,
    });
  }
  if (invoice.status === 'refunded') {
    summaryRow('Refunded', `-${money(invoice.refundedAmount)}`, {
      color: COLOR_DISCOUNT,
      size: 9,
    });
  }
  y += 1.5;
  summaryRow('Amount Due', money(invoice.amountDue), {
    bold: true,
    lineAbove: true,
  });

  // ===== Catatan & footer =====
  if (invoice.note) {
    y += 4;
    ensureSpace(14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...COLOR_MUTED);
    doc.text('Note', marginX, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLOR_TEXT);
    doc.text(doc.splitTextToSize(invoice.note, rightX - marginX), marginX, y + 5);
  }

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.3);
    doc.line(marginX, pageHeight - 16, rightX, pageHeight - 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOR_MUTED);
    doc.text(INVOICE_COMPANY.footerNote, marginX, pageHeight - 10);
    doc.text(`Page ${page} / ${pageCount}`, rightX, pageHeight - 10, {
      align: 'right',
    });
  }

  return doc;
}

export async function downloadInvoicePdf(invoice: InvoiceData): Promise<void> {
  const doc = await buildInvoicePdf(invoice);
  doc.save(invoiceFileName(invoice));
}

export async function printInvoicePdf(invoice: InvoiceData): Promise<void> {
  const doc = await buildInvoicePdf(invoice);
  doc.autoPrint();
  const url = doc.output('bloburl');
  const win = window.open(url, '_blank');
  if (!win) {
    // Popup diblokir: jatuh ke unduhan biasa.
    doc.save(invoiceFileName(invoice));
  }
}
