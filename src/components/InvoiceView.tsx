import { useMemo, useState } from 'react';
import { Download, Image as ImageIcon, Printer } from 'lucide-react';
import type { TransactionRecord } from '../db/schema';
import {
  INVOICE_COMPANY,
  buildInvoiceData,
  formatCurrency,
  formatInvoiceDate,
  formatPaidDate,
  paymentMethodLabel,
  showsQrisPayment,
  type InvoiceData,
} from '../services/invoice';
import { paymentStateBadgeClass } from '../services/payment';
import { resolveProofUrl } from '../services/paymentProof';
import { getSupabaseClient } from '../sync/syncEngine';

interface InvoiceViewProps {
  trx: TransactionRecord;
  salesName?: string;
}

/** Tampilan invoice bergaya dokumen (mirip Odoo); isinya sama dengan PDF. */
export function InvoiceView({ trx, salesName }: InvoiceViewProps) {
  const invoice = useMemo(
    () => buildInvoiceData(trx, salesName),
    [trx, salesName]
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-white text-xs text-slate-800">
      {/* Kepala perusahaan */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src={INVOICE_COMPANY.logoUrl}
            alt=""
            className="h-9 w-9 shrink-0 rounded-lg object-cover"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">
              {INVOICE_COMPANY.name}
            </p>
            <p className="text-[11px] text-slate-500">Sales {invoice.kindLabel}</p>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold tracking-wide ${paymentStateBadgeClass(
            invoice.status
          )}`}
        >
          {invoice.statusLabel}
        </span>
      </div>

      <div className="space-y-4 px-4 py-4">
        {invoice.customerName && (
          <div className="ml-auto w-full sm:w-60">
            <p className="text-[11px] font-semibold text-slate-500">Customer</p>
            <p className="text-sm font-semibold break-words text-slate-900">
              {invoice.customerName}
            </p>
          </div>
        )}

        <h4 className="text-lg font-bold break-all text-emerald-700">
          {invoice.kindLabel} {invoice.number}
        </h4>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <InfoItem label={`${invoice.kindLabel} Date`} value={formatInvoiceDate(invoice.date)} />
          <InfoItem label="Salesperson" value={invoice.salesName} />
          <InfoItem
            label="Payment Method"
            value={
              invoice.payments
                .map((p) => paymentMethodLabel(p.method))
                .join(', ') || '-'
            }
          />
        </div>

        {/* Tabel baris */}
        <table className="w-full text-left">
          <thead>
            <tr className="border-b-2 border-slate-800 text-[11px] font-bold text-slate-900">
              <th className="py-1.5 pr-2">Description</th>
              <th className="hidden py-1.5 pr-2 text-right sm:table-cell">Quantity</th>
              <th className="hidden py-1.5 pr-2 text-right sm:table-cell">Unit Price</th>
              <th className="py-1.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invoice.lines.map((line) => (
              <tr key={line.key} className="align-top">
                <td className="py-2 pr-2">
                  <p className="font-medium text-slate-900">{line.description}</p>
                  <p className="text-[11px] text-slate-500 sm:hidden">
                    {line.qtyLabel} x {formatCurrency(line.unitPrice)}
                    {line.priceUnit === 'kg' ? '/kg' : ''}
                  </p>
                  {line.details.map((detail) => (
                    <p key={detail} className="text-[11px] text-slate-500">
                      {detail}
                    </p>
                  ))}
                  {line.isBonus && (
                    <p className="text-[11px] font-medium text-emerald-700">
                      Bonus item
                    </p>
                  )}
                  {line.discountAmount > 0 && (
                    <p className="text-[11px] text-rose-600">
                      Item discount: -{formatCurrency(line.discountAmount)}
                    </p>
                  )}
                </td>
                <td className="hidden py-2 pr-2 text-right sm:table-cell">
                  {line.qtyLabel}
                </td>
                <td className="hidden py-2 pr-2 text-right whitespace-nowrap sm:table-cell">
                  {formatCurrency(line.unitPrice)}
                  {line.priceUnit === 'kg' ? '/kg' : ''}
                </td>
                <td className="py-2 text-right font-semibold whitespace-nowrap text-slate-900">
                  {formatCurrency(line.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex flex-col-reverse gap-4 sm:flex-row sm:items-start sm:justify-between">
          {showsQrisPayment(invoice) ? (
            <QrisPaymentInfo invoice={invoice} />
          ) : (
            <span className="hidden sm:block" />
          )}
          <InvoiceTotals invoice={invoice} />
        </div>

        {invoice.note && (
          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <p className="text-[11px] font-semibold text-slate-500">Note</p>
            <p className="text-slate-700">{invoice.note}</p>
          </div>
        )}

        <p className="border-t border-slate-100 pt-3 text-center text-[11px] text-slate-400">
          {INVOICE_COMPANY.footerNote}
        </p>
      </div>
    </div>
  );
}

function QrisPaymentInfo({ invoice }: { invoice: InvoiceData }) {
  const [imageFailed, setImageFailed] = useState(false);

  return (
    <div className="flex gap-3 rounded-lg border border-slate-200 p-3 sm:max-w-xs sm:flex-1">
      {!imageFailed && (
        <img
          src={INVOICE_COMPANY.qrisImageUrl}
          alt="QRIS payment code"
          onError={() => setImageFailed(true)}
          className="w-28 shrink-0 self-start rounded-md border border-slate-100 bg-white object-contain"
        />
      )}
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-bold text-slate-900">QRIS Payment</p>
        <p className="text-[11px] text-slate-500">
          {INVOICE_COMPANY.qrisInstruction}
        </p>
        <div className="pt-1">
          <p className="text-[11px] text-slate-500">Amount to pay</p>
          <p className="text-sm font-bold text-slate-900">
            {formatCurrency(invoice.amountDue)}
          </p>
        </div>
        <p className="text-[11px] text-slate-500">
          Payment reference:{' '}
          <span className="font-semibold break-all text-slate-700">
            {invoice.number}
          </span>
        </p>
      </div>
    </div>
  );
}

function InfoItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold text-slate-500">{label}</p>
      <p className="break-words font-medium text-slate-900">{value}</p>
    </div>
  );
}

function InvoiceTotals({ invoice }: { invoice: InvoiceData }) {
  return (
    <div className="w-full space-y-1 sm:ml-auto sm:w-72 sm:shrink-0">
      <div className="flex justify-between text-slate-600">
        <span>Subtotal</span>
        <span>{formatCurrency(invoice.subtotal)}</span>
      </div>
      {invoice.productDiscount > 0 && (
        <div className="flex justify-between text-rose-600">
          <span>Product discount</span>
          <span>-{formatCurrency(invoice.productDiscount)}</span>
        </div>
      )}
      {invoice.orderDiscount > 0 && (
        <div className="flex justify-between text-rose-600">
          <span>Discount</span>
          <span>-{formatCurrency(invoice.orderDiscount)}</span>
        </div>
      )}
      {invoice.taxAmount > 0 && (
        <div className="flex justify-between text-slate-600">
          <span>Tax</span>
          <span>{formatCurrency(invoice.taxAmount)}</span>
        </div>
      )}
      <div className="flex justify-between border-t-2 border-slate-800 pt-1.5 text-sm font-bold text-slate-900">
        <span>Total</span>
        <span>{formatCurrency(invoice.total)}</span>
      </div>

      <div className="space-y-1 pt-1.5 text-[11px] text-slate-500">
        {invoice.payments.map((payment, idx) => (
          <div key={idx} className="space-y-0.5">
            <div className="flex justify-between gap-2">
              <span>
                Paid on {formatPaidDate(payment.paidAt, invoice.date)} via{' '}
                {paymentMethodLabel(payment.method)}
                {payment.referenceNo ? ` (Ref: ${payment.referenceNo})` : ''}
              </span>
              <span>{formatCurrency(payment.amount)}</span>
            </div>
            {payment.proofPath && <ProofLink path={payment.proofPath} />}
            {payment.tenderedAmount !== undefined && payment.tenderedAmount > 0 && (
              <div className="flex justify-between gap-2">
                <span>Cash tendered</span>
                <span>{formatCurrency(payment.tenderedAmount)}</span>
              </div>
            )}
          </div>
        ))}
        {invoice.totalChange > 0 && (
          <div className="flex justify-between font-semibold text-emerald-700">
            <span>Change</span>
            <span>{formatCurrency(invoice.totalChange)}</span>
          </div>
        )}
        {invoice.status === 'refunded' && (
          <div className="flex justify-between font-semibold text-rose-600">
            <span>Refunded amount</span>
            <span>-{formatCurrency(invoice.refundedAmount)}</span>
          </div>
        )}
      </div>

      <div
        className={`flex justify-between border-t border-slate-300 pt-1.5 font-bold ${
          invoice.amountDue > 0 ? 'text-amber-700' : 'text-slate-900'
        }`}
      >
        <span>Amount Due</span>
        <span>{formatCurrency(invoice.amountDue)}</span>
      </div>
    </div>
  );
}

/** Buka foto bukti bayar (lokal bila belum ter-sync, selain itu dari Supabase). */
function ProofLink({ path }: { path: string }) {
  const [loading, setLoading] = useState(false);

  const open = async () => {
    if (loading) return;
    // Buka tab dulu (sinkron dengan klik) supaya tidak diblokir popup blocker.
    const win = window.open('', '_blank');
    setLoading(true);
    try {
      const resolved = await resolveProofUrl(path, getSupabaseClient());
      if (!resolved) {
        win?.close();
        window.alert('Payment proof is not available (offline or not uploaded yet).');
        return;
      }
      if (win) win.location.href = resolved.url;
      else window.location.assign(resolved.url);
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void open()}
      className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
    >
      <ImageIcon className="h-3 w-3" />
      <span>{loading ? 'Opening...' : 'View payment proof'}</span>
    </button>
  );
}

interface InvoiceActionsProps {
  trx: TransactionRecord;
  salesName?: string;
  showPrint?: boolean;
}

/** Tombol Download (PDF) & Print invoice. Library PDF dimuat saat dibutuhkan. */
export function InvoiceActions({ trx, salesName, showPrint = true }: InvoiceActionsProps) {
  const [busy, setBusy] = useState<'download' | 'print' | null>(null);
  const kindLabel = useMemo(() => buildInvoiceData(trx, salesName).kindLabel, [trx, salesName]);

  const run = async (kind: 'download' | 'print') => {
    if (busy) return;
    setBusy(kind);
    try {
      const { downloadInvoicePdf, printInvoicePdf } = await import(
        '../services/invoicePdf'
      );
      const invoice = buildInvoiceData(trx, salesName);
      if (kind === 'download') {
        await downloadInvoicePdf(invoice);
      } else {
        await printInvoicePdf(invoice);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unexpected error.';
      window.alert(`Failed to generate document: ${message}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex gap-2">
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => void run('download')}
        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{busy === 'download' ? 'Preparing...' : `Download ${kindLabel}`}</span>
      </button>
      {showPrint && (
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void run('print')}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
        >
          <Printer className="h-3.5 w-3.5" />
          <span>{busy === 'print' ? 'Preparing...' : 'Print'}</span>
        </button>
      )}
    </div>
  );
}
