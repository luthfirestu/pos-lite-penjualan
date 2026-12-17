import type { TransactionRecord } from '../../db/schema';
import { lineGrossOf, lineQtyLabel } from '../lineAmount';

export interface ReceiptStoreInfo {
  storeName: string;
  address?: string;
  footerNote?: string;
  paperWidthChars?: 32 | 42; // 32 chars ~ 58mm, 42 chars ~ 80mm
}

function formatRupiahPlain(value: number): string {
  return `Rp${Math.round(value).toLocaleString('id-ID')}`;
}

function padLine(left: string, right: string, width: number): string {
  const cleanLeft = left.trim();
  const cleanRight = right.trim();
  const spaceCount = Math.max(1, width - cleanLeft.length - cleanRight.length);
  return `${cleanLeft}${' '.repeat(spaceCount)}${cleanRight}`;
}

function centerText(text: string, width: number): string {
  const trimmed = text.slice(0, width);
  const padLeft = Math.max(0, Math.floor((width - trimmed.length) / 2));
  return `${' '.repeat(padLeft)}${trimmed}`;
}

export function buildReceiptText(
  trx: TransactionRecord,
  info: ReceiptStoreInfo = { storeName: 'PT Nyalindung', paperWidthChars: 32 }
): string {
  const width = info.paperWidthChars ?? 32;
  const divider = '-'.repeat(width);
  const lines: string[] = [];

  lines.push(centerText(info.storeName.toUpperCase(), width));
  if (info.address) {
    lines.push(centerText(info.address, width));
  }
  lines.push(divider);
  lines.push(`Struk : ${trx.receiptNo}`);
  lines.push(`Time   : ${new Date(trx.createdAt).toLocaleString('id-ID')}`);
  lines.push(`Status: ${trx.status.toUpperCase()}`);
  lines.push(divider);

  for (const item of trx.items) {
    const label = item.variantName
      ? `${item.productName} (${item.variantName})`
      : item.productName;
    lines.push(label.slice(0, width));

    lines.push(
      padLine(
        `  ${lineQtyLabel(item, ' ')} x ${formatRupiahPlain(item.unitPrice)}${
          item.priceUnit === 'kg' ? '/kg' : ''
        }`,
        formatRupiahPlain(lineGrossOf(item)),
        width
      )
    );
    if (item.discountAmount > 0) {
      lines.push(
        padLine(
          '  Diskon item',
          `-${formatRupiahPlain(item.discountAmount)}`,
          width
        )
      );
    }
  }

  lines.push(divider);
  const itemDiscountTotal = trx.items.reduce(
    (sum, item) => sum + Math.max(0, item.discountAmount),
    0
  );
  const orderDiscountTotal = Math.max(0, trx.discountTotal - itemDiscountTotal);
  lines.push(
    padLine(
      'Subtotal',
      formatRupiahPlain(trx.subtotal + itemDiscountTotal),
      width
    )
  );

  if (itemDiscountTotal > 0) {
    lines.push(
      padLine(
        'Diskon produk',
        `-${formatRupiahPlain(itemDiscountTotal)}`,
        width
      )
    );
  }

  if (orderDiscountTotal > 0) {
    lines.push(
      padLine('Diskon', `-${formatRupiahPlain(orderDiscountTotal)}`, width)
    );
  }

  if (trx.taxAmount > 0) {
    lines.push(padLine('Pajak', formatRupiahPlain(trx.taxAmount), width));
  }

  lines.push(padLine('TOTAL', formatRupiahPlain(trx.total), width));
  lines.push(divider);

  for (const p of trx.payments) {
    lines.push(
      padLine(`Bayar (${p.method.toUpperCase()})`, formatRupiahPlain(p.amount), width)
    );
    if (p.changeAmount && p.changeAmount > 0) {
      lines.push(
        padLine('Kembalian', formatRupiahPlain(p.changeAmount), width)
      );
    }
  }

  lines.push(divider);
  lines.push(
    centerText(info.footerNote ?? 'Terima kasih atas kunjungan Anda!', width)
  );
  lines.push('\n\n');

  return lines.join('\n');
}

export function buildEscPosBytes(receiptText: string): Uint8Array {
  const encoder = new TextEncoder();
  const INIT = [0x1b, 0x40]; // ESC @
  const CUT = [0x1d, 0x56, 0x41, 0x10]; // GS V A 16 (partial cut)

  const bodyBytes = encoder.encode(receiptText);
  const result = new Uint8Array(INIT.length + bodyBytes.length + CUT.length);

  result.set(INIT, 0);
  result.set(bodyBytes, INIT.length);
  result.set(CUT, INIT.length + bodyBytes.length);

  return result;
}

export function printReceiptViaBrowser(
  trx: TransactionRecord,
  info: ReceiptStoreInfo = { storeName: 'PT Nyalindung', paperWidthChars: 32 }
): void {
  if (typeof window === 'undefined') return;

  const text = buildReceiptText(trx, info);
  const printWin = window.open('', '_blank', 'width=360,height=520');
  if (!printWin) {
    window.print();
    return;
  }

  printWin.document.write(`
    <!doctype html>
    <html>
      <head>
        <title>Receipt ${trx.receiptNo}</title>
        <style>
          body {
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            font-size: 12px;
            line-height: 1.35;
            margin: 12px;
            white-space: pre;
          }
          @media print {
            body { margin: 0; }
          }
        </style>
      </head>
      <body>${text.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</body>
    </html>
  `);
  printWin.document.close();
  printWin.focus();
  printWin.print();
  printWin.close();
}