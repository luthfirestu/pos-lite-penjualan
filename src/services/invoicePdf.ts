import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import {
  INVOICE_COMPANY,
  formatCurrency,
  formatInvoiceDate,
  invoiceFileName,
  paymentMethodLabel,
  formatPaidDate,
  showsQrisPayment,
  type InvoiceData,
} from './invoice';

type Rgb = [number, number, number];

const COLOR_TEXT: Rgb = [15, 23, 42];
const COLOR_MUTED: Rgb = [100, 116, 139];
const COLOR_BORDER: Rgb = [226, 232, 240];
const COLOR_ACCENT: Rgb = [4, 120, 87];
const COLOR_DISCOUNT: Rgb = [225, 29, 72];
const COLOR_WARNING: Rgb = [180, 83, 9];

const STATUS_COLORS: Record<InvoiceData['status'], Rgb> = {
  paid: COLOR_ACCENT,
  partial: [3, 105, 161],
  unpaid: COLOR_WARNING,
  refunded: COLOR_DISCOUNT,
  cancelled: COLOR_MUTED,
};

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
  doc.text(`${invoice.kindLabel} Penjualan`, companyX, y + 7);

  // Status pembayaran di kanan atas (PAID / NOT PAID / ...)
  const statusLabel = invoice.statusLabel.toUpperCase();
  const statusColor = STATUS_COLORS[invoice.status];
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

  // ===== Pelanggan (kanan, seperti alamat customer di Odoo) =====
  if (invoice.customerName) {
    const customerX = pageWidth - marginX - 70;
    y += 9;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOR_MUTED);
    doc.text('Pelanggan', customerX, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...COLOR_TEXT);
    const nameLines = doc.splitTextToSize(invoice.customerName, 70);
    doc.text(nameLines, customerX, y + 5.5);
    y += 5.5 + (nameLines.length - 1) * 5;
  }

  // ===== Judul invoice =====
  y += 11;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(...COLOR_ACCENT);
  doc.text(`${invoice.kindLabel} ${invoice.number}`, marginX, y);

  // ===== Info ringkas =====
  y += 9;
  const infoColumns: { label: string; value: string }[] = [
    { label: `Tanggal ${invoice.kindLabel}`, value: formatInvoiceDate(invoice.date) },
    { label: 'Sales', value: invoice.salesName },
    {
      label: 'Metode Pembayaran',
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
    head: [['Deskripsi', 'Jumlah', 'Harga Satuan', 'Jumlah']],
    body: invoice.lines.map((line) => {
      const extra: string[] = [...line.details];
      if (line.isBonus) extra.push(line.freeLabel ?? 'Item bonus');
      if (line.discountAmount > 0) {
        extra.push(`Diskon item: -${money(line.discountAmount)}`);
      }
      const description = [line.description, ...extra].join('\n');
      return [
        description,
        line.qtyLabel,
        `${money(line.unitPrice)}${line.priceUnit === 'kg' ? '/kg' : ''}`,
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

  // ===== Info pembayaran QRIS (kiri, sejajar ringkasan total) =====
  const qrisBottom = showsQrisPayment(invoice)
    ? await drawQrisBlock(doc, invoice, {
        x: marginX,
        width: summaryLabelX - 8 - marginX,
        reserve: (height) => {
          ensureSpace(height);
          return y - 4;
        },
      })
    : null;

  summaryRow('Subtotal', money(invoice.subtotal));
  if (invoice.productDiscount > 0) {
    summaryRow('Diskon produk', `-${money(invoice.productDiscount)}`, {
      color: COLOR_DISCOUNT,
    });
  }
  if (invoice.orderDiscount > 0) {
    summaryRow('Diskon', `-${money(invoice.orderDiscount)}`, {
      color: COLOR_DISCOUNT,
    });
  }
  if (invoice.taxAmount > 0) {
    summaryRow('Pajak', money(invoice.taxAmount));
  }
  y += 1.5;
  summaryRow('Total', money(invoice.total), {
    bold: true,
    size: 12,
    lineAbove: true,
  });

  y += 1;
  for (const payment of invoice.payments) {
    summaryRow(
      `Dibayar ${formatPaidDate(payment.paidAt, invoice.date)} via ${paymentMethodLabel(payment.method)}`,
      money(payment.amount),
      { color: COLOR_MUTED, size: 9 }
    );
    if (payment.referenceNo) {
      summaryRow(`Ref: ${payment.referenceNo}`, '', { color: COLOR_MUTED, size: 8.5 });
    }
    if (payment.tenderedAmount !== undefined && payment.tenderedAmount > 0) {
      summaryRow('Uang diterima', money(payment.tenderedAmount), {
        color: COLOR_MUTED,
        size: 9,
      });
    }
  }
  if (invoice.totalChange > 0) {
    summaryRow('Kembalian', money(invoice.totalChange), {
      color: COLOR_ACCENT,
      size: 9,
    });
  }
  if (invoice.status === 'refunded') {
    summaryRow('Refund', `-${money(invoice.refundedAmount)}`, {
      color: COLOR_DISCOUNT,
      size: 9,
    });
  }
  y += 1.5;
  summaryRow('Sisa Tagihan', money(invoice.amountDue), {
    bold: true,
    lineAbove: true,
    color: invoice.amountDue > 0 ? COLOR_WARNING : COLOR_TEXT,
  });
  if (qrisBottom && doc.getNumberOfPages() === qrisBottom.page) {
    y = Math.max(y, qrisBottom.y + 4);
  }

  // ===== Catatan & footer =====
  if (invoice.note) {
    y += 4;
    ensureSpace(14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...COLOR_MUTED);
    doc.text('Catatan', marginX, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLOR_TEXT);
    const noteLines = doc.splitTextToSize(invoice.note, rightX - marginX);
    doc.text(noteLines, marginX, y + 5);
    y += 5 + noteLines.length * 4.5;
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
    doc.text(`Halaman ${page} / ${pageCount}`, rightX, pageHeight - 10, {
      align: 'right',
    });
  }

  return doc;
}

const QRIS_IMAGE_WIDTH = 40;

/** Kotak "Pembayaran QRIS" untuk invoice yang belum lunas: gambar QRIS + sisa tagihan. */
async function drawQrisBlock(
  doc: jsPDF,
  invoice: InvoiceData,
  opts: { x: number; width: number; reserve: (height: number) => number }
): Promise<{ page: number; y: number }> {
  const qrisImage = await loadImageAsDataUrl(INVOICE_COMPANY.qrisCodeImageUrl);
  let imageW = 0;
  let imageH = 0;
  if (qrisImage) {
    try {
      const props = doc.getImageProperties(qrisImage);
      imageW = QRIS_IMAGE_WIDTH;
      imageH = (props.height / props.width) * imageW;
    } catch {
      imageW = 0;
    }
  }

  const amount = invoice.amountDue;

  const pad = 3.5;
  const textX = imageW > 0 ? opts.x + pad + imageW + 4 : opts.x + pad;
  const textWidth = opts.x + opts.width - pad - textX;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const instructionLines: string[] = doc.splitTextToSize(
    INVOICE_COMPANY.qrisInstruction,
    textWidth
  );
  const paymentLines: string[] = doc.splitTextToSize(
    `Referensi pembayaran: ${invoice.number}`,
    textWidth
  );
  const textH = 5 + 8 + instructionLines.length * 3.6 + 9 + paymentLines.length * 4;
  const boxH = Math.max(imageH, textH) + pad * 2;

  const top = opts.reserve(boxH);
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.3);
  doc.roundedRect(opts.x, top, opts.width, boxH, 2, 2, 'S');

  if (qrisImage && imageW > 0) {
    try {
      doc.addImage(qrisImage, 'JPEG', opts.x + pad, top + pad, imageW, imageH);
    } catch {
      // Gambar QRIS gagal dimuat: tetap tampilkan teks.
    }
  }

  let ty = top + pad + 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...COLOR_TEXT);
  doc.text('Pembayaran QRIS', textX, ty);
  ty += 4.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...COLOR_MUTED);
  doc.text('a.n. ', textX, ty);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLOR_TEXT);
  doc.text(INVOICE_COMPANY.qrisMerchantName, textX + doc.getTextWidth('a.n. '), ty);
  ty += 3.6;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLOR_MUTED);
  doc.text(`NMID: ${INVOICE_COMPANY.qrisNmid}`, textX, ty);
  ty += 4.4;
  doc.text(instructionLines, textX, ty);
  ty += instructionLines.length * 3.6 + 2.5;
  doc.setFontSize(8.5);
  doc.text('Jumlah yang harus dibayar', textX, ty);
  ty += 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...COLOR_TEXT);
  doc.text(money(amount), textX, ty);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...COLOR_MUTED);
  ty += 1;
  for (const line of paymentLines) {
    ty += 4;
    doc.text(line, textX, ty);
  }

  return { page: doc.getNumberOfPages(), y: top + boxH };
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
