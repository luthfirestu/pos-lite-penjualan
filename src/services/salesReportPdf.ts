import { jsPDF } from 'jspdf';
import { autoTable, type RowInput } from 'jspdf-autotable';
import type { FreeItemType } from '../db/schema';
import { INVOICE_COMPANY } from './invoice';
import { FREE_ITEM_LABELS } from './freeItem';
import { formatKg } from './lineAmount';
import { paymentStateLabel } from './payment';
import type { SalesReportData } from './salesReport';

type Rgb = [number, number, number];

const COLOR_TEXT: Rgb = [15, 23, 42];
const COLOR_MUTED: Rgb = [100, 116, 139];
const COLOR_BORDER: Rgb = [226, 232, 240];
const COLOR_ACCENT: Rgb = [4, 120, 87];
const COLOR_HEAD_BG: Rgb = [241, 245, 249];

export interface SalesReportPdfOptions {
  data: SalesReportData;
  /** Bagian yang dicetak. */
  includeSales: boolean;
  includeFreeGoods: boolean;
  /** Jenis barang gratis yang dipilih (urut tampil di kolom berita acara). */
  freeTypes: FreeItemType[];
  periodLabel: string;
  productLabel: string;
  salesLabel: string;
  channelLabel?: string;
  /** Nama akun yang mengunduh, untuk kolom "Dibuat oleh". */
  preparedBy: string;
  generatedAt?: Date;
}

/** Font standar PDF tidak aman dengan NBSP dari Intl; ganti jadi spasi biasa. */
function money(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  })
    .format(value)
    .replace(/[  ]/g, ' ');
}

function num(value: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(value);
}

function qtyText(qty: number, weightKg: number): string {
  return weightKg > 0 ? `${num(qty)} (${formatKg(weightKg)})` : num(qty);
}

function dateTime(iso: string): string {
  return new Date(iso)
    .toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
    .replace(/[  ]/g, ' ');
}

function longDate(date: Date): string {
  return date.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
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

export async function buildSalesReportPdf(
  options: SalesReportPdfOptions
): Promise<jsPDF> {
  const { data } = options;
  const generatedAt = options.generatedAt ?? new Date();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const rightX = pageWidth - marginX;
  const contentWidth = rightX - marginX;
  const logo = await loadImageAsDataUrl(INVOICE_COMPANY.logoUrl);
  let y = 16;

  const lastTableY = () =>
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY ?? y;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 22) {
      doc.addPage();
      y = 18;
    }
  };

  const tableDefaults = {
    margin: { left: marginX, right: marginX, bottom: 22 },
    theme: 'grid' as const,
    rowPageBreak: 'avoid' as const,
    styles: {
      font: 'helvetica',
      fontSize: 8,
      textColor: COLOR_TEXT,
      lineColor: COLOR_BORDER,
      lineWidth: 0.2,
      cellPadding: 1.8,
    },
    headStyles: {
      fillColor: COLOR_HEAD_BG,
      textColor: COLOR_TEXT,
      fontStyle: 'bold' as const,
    },
    footStyles: {
      fillColor: COLOR_HEAD_BG,
      textColor: COLOR_TEXT,
      fontStyle: 'bold' as const,
    },
  };

  const drawHeader = (title: string, subtitle: string) => {
    if (logo) {
      try {
        doc.addImage(logo, 'JPEG', marginX, y - 4, 14, 14);
      } catch {
        // Logo gagal dimuat: lanjut tanpa logo.
      }
    }
    const textX = logo ? marginX + 18 : marginX;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...COLOR_TEXT);
    doc.text(INVOICE_COMPANY.name, textX, y + 1);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOR_MUTED);
    doc.text(subtitle, textX, y + 6);
    y += 14;
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.3);
    doc.line(marginX, y, rightX, y);
    y += 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...COLOR_ACCENT);
    doc.text(title, pageWidth / 2, y, { align: 'center' });
    y += 6;
  };

  const drawFilterInfo = () => {
    const rows: [string, string][] = [
      ['Periode', options.periodLabel],
      ['Produk', options.productLabel],
      ['Sales', options.salesLabel],
    ];
    if (options.channelLabel) rows.push(['Channel', options.channelLabel]);
    rows.push(['Dicetak', `${dateTime(generatedAt.toISOString())} oleh ${options.preparedBy}`]);
    autoTable(doc, {
      ...tableDefaults,
      startY: y,
      theme: 'plain',
      body: rows,
      styles: { ...tableDefaults.styles, cellPadding: 1, fontSize: 8.5 },
      columnStyles: {
        0: { cellWidth: 24, textColor: COLOR_MUTED, fontStyle: 'bold' },
        1: { cellWidth: 'auto' },
      },
    });
    y = lastTableY() + 6;
  };

  const sectionTitle = (text: string) => {
    ensureSpace(16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...COLOR_TEXT);
    doc.text(text, marginX, y);
    y += 3;
  };

  const emptyNote = (text: string) => {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOR_MUTED);
    doc.text(text, marginX, y + 4);
    y += 10;
  };

  // ======================= LAPORAN PENJUALAN =======================
  if (options.includeSales) {
    drawHeader('LAPORAN PENJUALAN', 'Laporan penjualan per periode');
    drawFilterInfo();

    const s = data.summary;
    sectionTitle('1. Ringkasan');
    const summaryRows: [string, string][] = [
      ['Jumlah transaksi', num(s.trxCount)],
      ['Qty terjual', num(s.qtySold)],
    ];
    if (data.allProducts) {
      summaryRows.push(
        ['Penjualan kotor', money(s.grossSales)],
        ['Diskon', `-${money(s.discounts)}`],
        ['Refund', `-${money(s.refunds)} (${s.refundCount} trx)`],
        ['Penjualan bersih', money(s.netSales)],
        ['Belum dibayar', `${money(s.unpaid)} (${s.unpaidCount} trx)`]
      );
    } else {
      summaryRows.push([
        'Pendapatan produk (setelah diskon item)',
        money(s.productRevenue),
      ]);
    }
    summaryRows.push(['Barang gratis keluar (tester/gift/bonus)', num(data.freeTotals.all)]);
    autoTable(doc, {
      ...tableDefaults,
      startY: y,
      body: summaryRows,
      tableWidth: 120,
      columnStyles: {
        0: { cellWidth: 75, fontStyle: 'bold' },
        1: { halign: 'right' },
      },
    });
    y = lastTableY() + 8;

    sectionTitle('2. Penjualan per Produk');
    if (data.productRows.length === 0) {
      emptyNote('Tidak ada penjualan pada periode ini.');
    } else {
      autoTable(doc, {
        ...tableDefaults,
        startY: y,
        head: [['No', 'Produk', 'Transaksi', 'Qty', 'Pendapatan']],
        body: data.productRows.map((row, i) => [
          String(i + 1),
          row.name,
          num(row.trxCount),
          qtyText(row.qty, row.weightKg),
          money(row.revenue),
        ]),
        foot: [
          [
            '',
            'Total',
            '',
            num(data.productRows.reduce((sum, r) => sum + r.qty, 0)),
            money(data.productRows.reduce((sum, r) => sum + r.revenue, 0)),
          ],
        ],
        columnStyles: {
          0: { cellWidth: 10, halign: 'center' },
          2: { cellWidth: 22, halign: 'right' },
          3: { cellWidth: 32, halign: 'right' },
          4: { cellWidth: 36, halign: 'right' },
        },
        didParseCell: (cell) => {
          if (cell.section !== 'body' && cell.column.index >= 2) {
            cell.cell.styles.halign = 'right';
          }
        },
      });
      y = lastTableY() + 8;
    }

    sectionTitle('3. Rincian Transaksi');
    if (data.transactionRows.length === 0) {
      emptyNote('Tidak ada transaksi pada periode ini.');
    } else {
      autoTable(doc, {
        ...tableDefaults,
        startY: y,
        head: [
          [
            'No',
            'Tanggal',
            'No. Struk',
            'Sales',
            'Pelanggan',
            'Item',
            data.allProducts ? 'Total' : 'Nilai Produk',
            'Status',
          ],
        ],
        body: data.transactionRows.map((row, i) => [
          String(i + 1),
          dateTime(row.createdAt),
          row.receiptNo,
          row.salesName,
          row.customerName || '-',
          row.itemsText,
          money(row.amount),
          paymentStateLabel(row.paymentState),
        ]),
        foot: [
          [
            '',
            '',
            '',
            '',
            '',
            'Total',
            money(data.transactionRows.reduce((sum, r) => sum + r.amount, 0)),
            '',
          ],
        ],
        styles: { ...tableDefaults.styles, fontSize: 7 },
        columnStyles: {
          0: { cellWidth: 8, halign: 'center' },
          1: { cellWidth: 22 },
          2: { cellWidth: 26 },
          3: { cellWidth: 18 },
          4: { cellWidth: 20 },
          5: { cellWidth: 'auto' },
          6: { cellWidth: 24, halign: 'right' },
          7: { cellWidth: 16 },
        },
        didParseCell: (cell) => {
          if (cell.section !== 'body' && cell.column.index === 6) {
            cell.cell.styles.halign = 'right';
          }
        },
      });
      y = lastTableY() + 8;
    }
  }

  // ====================== BERITA ACARA BARANG GRATIS ======================
  if (options.includeFreeGoods) {
    if (options.includeSales) {
      doc.addPage();
      y = 16;
    }
    const typeNames = options.freeTypes.map((t) => FREE_ITEM_LABELS[t]).join(' / ');
    drawHeader(
      'BERITA ACARA PENGELUARAN BARANG',
      `Barang keluar tanpa biaya: ${typeNames}`
    );
    drawFilterInfo();

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...COLOR_TEXT);
    const intro = doc.splitTextToSize(
      `Pada hari ini, ${longDate(generatedAt)}, dibuat berita acara atas pengeluaran barang tanpa biaya (${typeNames}) untuk periode ${options.periodLabel}, dengan rincian sebagai berikut:`,
      contentWidth
    );
    doc.text(intro, marginX, y);
    y += intro.length * 4.2 + 4;

    sectionTitle('A. Rekap per Produk');
    if (data.freeSummaryRows.length === 0) {
      emptyNote('Tidak ada barang gratis yang keluar pada periode ini.');
    } else {
      const types = options.freeTypes;
      autoTable(doc, {
        ...tableDefaults,
        startY: y,
        head: [
          [
            'No',
            'Produk',
            ...types.map((t) => FREE_ITEM_LABELS[t]),
            'Total Qty',
          ],
        ],
        body: data.freeSummaryRows.map((row, i) => [
          String(i + 1),
          row.name,
          ...types.map((t) => (row.qtyByType[t] ? num(row.qtyByType[t]) : '-')),
          num(row.totalQty),
        ]),
        foot: [
          [
            '',
            'Total',
            ...types.map((t) => num(data.freeTotals[t])),
            num(data.freeTotals.all),
          ],
        ],
        columnStyles: {
          0: { cellWidth: 10, halign: 'center' },
          ...Object.fromEntries(
            [...types.map((_, i) => i + 2), types.length + 2].map((col) => [
              col,
              { cellWidth: 20, halign: 'right' as const },
            ])
          ),
        },
        didParseCell: (cell) => {
          if (cell.section !== 'body' && cell.column.index >= 2) {
            cell.cell.styles.halign = 'right';
          }
        },
      });
      y = lastTableY() + 8;

      sectionTitle('B. Rincian Pengeluaran');
      const detailBody: RowInput[] = data.freeDetailRows.map((row, i) => [
        String(i + 1),
        dateTime(row.createdAt),
        row.receiptNo,
        row.salesName,
        row.customerName || '-',
        row.productName,
        FREE_ITEM_LABELS[row.type],
        qtyText(row.qty, row.weightKg),
        row.note || '-',
      ]);
      autoTable(doc, {
        ...tableDefaults,
        startY: y,
        head: [
          [
            'No',
            'Tanggal',
            'No. Struk',
            'Sales',
            'Pelanggan',
            'Produk',
            'Jenis',
            'Qty',
            'Keterangan',
          ],
        ],
        body: detailBody,
        styles: { ...tableDefaults.styles, fontSize: 7 },
        columnStyles: {
          0: { cellWidth: 8, halign: 'center' },
          1: { cellWidth: 22 },
          2: { cellWidth: 25 },
          3: { cellWidth: 18 },
          4: { cellWidth: 20 },
          5: { cellWidth: 'auto' },
          6: { cellWidth: 13 },
          7: { cellWidth: 14, halign: 'right' },
          8: { cellWidth: 22 },
        },
        didParseCell: (cell) => {
          if (cell.section === 'head' && cell.column.index === 7) {
            cell.cell.styles.halign = 'right';
          }
        },
      });
      y = lastTableY() + 8;
    }

    // Penutup & tanda tangan
    ensureSpace(52);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...COLOR_TEXT);
    const closing = doc.splitTextToSize(
      'Demikian berita acara ini dibuat dengan sebenarnya untuk dapat dipergunakan sebagaimana mestinya.',
      contentWidth
    );
    doc.text(closing, marginX, y);
    y += closing.length * 4.2 + 8;

    const signers = [
      { role: 'Dibuat oleh,', name: options.preparedBy },
      { role: 'Diperiksa oleh,', name: '' },
      { role: 'Disetujui oleh,', name: '' },
    ];
    const colWidth = contentWidth / signers.length;
    signers.forEach((signer, i) => {
      const cx = marginX + colWidth * i + colWidth / 2;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...COLOR_TEXT);
      doc.text(signer.role, cx, y, { align: 'center' });
      doc.setDrawColor(...COLOR_TEXT);
      doc.setLineWidth(0.3);
      doc.line(cx - 25, y + 24, cx + 25, y + 24);
      if (signer.name) {
        doc.setFont('helvetica', 'bold');
        doc.text(signer.name, cx, y + 22, { align: 'center' });
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...COLOR_MUTED);
      doc.text('Nama & tanda tangan', cx, y + 28, { align: 'center' });
    });
    y += 32;
  }

  // Footer semua halaman
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.3);
    doc.line(marginX, pageHeight - 14, rightX, pageHeight - 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLOR_MUTED);
    doc.text(
      `${INVOICE_COMPANY.name} · Periode ${options.periodLabel}`,
      marginX,
      pageHeight - 9
    );
    doc.text(`Halaman ${page} / ${pageCount}`, rightX, pageHeight - 9, {
      align: 'right',
    });
  }

  return doc;
}

export async function downloadSalesReportPdf(
  options: SalesReportPdfOptions,
  fileName: string
): Promise<void> {
  const doc = await buildSalesReportPdf(options);
  doc.save(fileName);
}
