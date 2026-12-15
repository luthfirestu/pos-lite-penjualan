import { useEffect, useMemo, useState } from 'react';
import {
  X,
  Banknote,
  QrCode,
  Split,
  CheckCircle2,
  Plus,
  Trash2,
  FileText,
} from 'lucide-react';
import type { PaymentEntry, PaymentMethod } from '../../db/schema';
import { calculateCartTotals, usePosStore } from '../../stores/posStore';
import { InvoiceActions, InvoiceView } from '../InvoiceView';
import { INVOICE_COMPANY } from '../../services/invoice';
import { getAmountDue } from '../../services/payment';

type CheckoutMethod = Extract<PaymentMethod, 'cash' | 'qris'>;

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  taxRate?: number;
  qrisImageUrl?: string;
}

const DEFAULT_QRIS_IMAGE_URL = INVOICE_COMPANY.qrisImageUrl;

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

function getQuickCashAmounts(total: number): number[] {
  if (total <= 0) return [10000, 20000, 50000, 100000];

  const suggestions = new Set<number>([total]);

  const roundUpStep = (step: number) => {
    if (step <= 0) return;
    const rounded = Math.ceil(total / step) * step;
    if (rounded >= total) {
      suggestions.add(rounded);
    }
  };

  if (total < 1000) {
    roundUpStep(500);
    roundUpStep(1000);
  } else if (total < 10000) {
    roundUpStep(5000);
    roundUpStep(10000);
  } else {
    roundUpStep(10000);
    roundUpStep(20000);
    roundUpStep(50000);
    roundUpStep(100000);
    if (total >= 100000) {
      roundUpStep(200000);
      roundUpStep(500000);
    }
  }

  for (const denom of [10000, 20000, 50000, 100000]) {
    if (denom >= total) {
      suggestions.add(denom);
    }
  }

  return Array.from(suggestions)
    .sort((a, b) => a - b)
    .slice(0, 6);
}

export function CheckoutModal({
  isOpen,
  onClose,
  taxRate = 0,
  qrisImageUrl = DEFAULT_QRIS_IMAGE_URL,
}: CheckoutModalProps) {
  const {
    items,
    orderDiscountAmount,
    orderNote,
    checkout,
    lastCompletedTransaction,
    clearLastTransaction,
  } = usePosStore();

  const totals = useMemo(
    () => calculateCartTotals(items, orderDiscountAmount, taxRate),
    [items, orderDiscountAmount, taxRate]
  );

  const quickCashAmounts = useMemo(
    () => getQuickCashAmounts(totals.total),
    [totals.total]
  );

  const [mode, setMode] = useState<'single' | 'split' | 'quotation'>('single');
  const [selectedMethod, setSelectedMethod] = useState<CheckoutMethod>('cash');
  const [cashTendered, setCashTendered] = useState<string>('');
  const [referenceNo, setReferenceNo] = useState<string>('');
  const [splitRows, setSplitRows] = useState<
    { id: string; method: CheckoutMethod; amount: string; ref: string }[]
  >([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [qrisLoadError, setQrisLoadError] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode('single');
      setSelectedMethod('cash');
      setCashTendered(String(totals.total));
      setReferenceNo('');
      setErrorMsg(null);
      setQrisLoadError(false);
      const half = Math.floor(totals.total / 2);
      setSplitRows([
        {
          id: 'split-1',
          method: 'cash',
          amount: String(half),
          ref: '',
        },
        {
          id: 'split-2',
          method: 'qris',
          amount: String(Math.max(0, totals.total - half)),
          ref: '',
        },
      ]);
    }
  }, [isOpen, totals.total]);

  if (!isOpen && !lastCompletedTransaction) return null;

  if (lastCompletedTransaction) {
    const trx = lastCompletedTransaction;
    const isUnpaid = getAmountDue(trx) > 0;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
        <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-2xl bg-slate-50 shadow-xl">
          <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-3">
            {isUnpaid ? (
              <FileText className="h-8 w-8 shrink-0 text-amber-600" />
            ) : (
              <CheckCircle2 className="h-8 w-8 shrink-0 text-emerald-600" />
            )}
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {isUnpaid ? 'Quotation Created' : 'Payment Completed'}
              </h3>
              <p className="text-xs text-slate-500">
                Receipt No: <span className="font-semibold">{trx.receiptNo}</span>
              </p>
              {isUnpaid && (
                <p className="text-[11px] text-amber-700">
                  Once the customer pays, confirm it from the Receipts page (Register Payment).
                </p>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            <InvoiceView trx={trx} />
          </div>

          <div className="space-y-2 border-t border-slate-200 px-5 py-3">
            <InvoiceActions trx={trx} />
            <button
              type="button"
              onClick={() => {
                clearLastTransaction();
                onClose();
              }}
              className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              New Order
            </button>
          </div>
        </div>
      </div>
    );
  }

  const numericCash = Number(cashTendered) || 0;
  const cashChange =
    selectedMethod === 'cash' ? Math.max(0, numericCash - totals.total) : 0;

  const splitPaidTotal = splitRows.reduce(
    (sum, r) => sum + (Number(r.amount) || 0),
    0
  );

  const splitQrisAmount = splitRows
    .filter((r) => r.method === 'qris')
    .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);

  const hasQrisInSplit =
    mode === 'split' && splitRows.some((r) => r.method === 'qris');

  const addSplitRow = () => {
    const remaining = Math.max(0, totals.total - splitPaidTotal);
    setSplitRows((prev) => [
      ...prev,
      {
        id: `split-${Date.now()}`,
        method: 'cash',
        amount: String(remaining),
        ref: '',
      },
    ]);
  };

  const handleConfirmPayment = async () => {
    if (isSubmitting) return;
    setErrorMsg(null);

    let finalPayments: PaymentEntry[] = [];

    if (mode === 'quotation') {
      finalPayments = [];
    } else if (mode === 'single') {
      if (selectedMethod === 'cash') {
        if (numericCash < totals.total) {
          setErrorMsg('Cash tendered is less than total amount.');
          return;
        }
        finalPayments = [
          {
            method: 'cash',
            amount: totals.total,
            tenderedAmount: numericCash,
            changeAmount: Math.max(0, numericCash - totals.total),
          },
        ];
      } else {
        finalPayments = [
          {
            method: 'qris',
            amount: totals.total,
            referenceNo: referenceNo.trim() || undefined,
          },
        ];
      }
    } else {
      const validRows = splitRows.filter((r) => (Number(r.amount) || 0) > 0);
      if (validRows.length === 0) {
        setErrorMsg('Enter at least one payment amount.');
        return;
      }
      if (splitPaidTotal < totals.total) {
        setErrorMsg('Split payment total is less than total amount.');
        return;
      }
      finalPayments = validRows.map((r) => ({
        method: r.method,
        amount: Number(r.amount) || 0,
        referenceNo: r.ref.trim() || undefined,
      }));
    }

    setIsSubmitting(true);
    try {
      await checkout({
        payments: finalPayments,
        taxRate,
        note: orderNote,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to process payment.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderQrisPreview = (amountLabel?: number) => (
    <div className="flex w-full flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-center">
      {qrisLoadError ? (
        <div className="flex min-h-48 w-full items-center justify-center rounded-xl border border-dashed border-rose-200 bg-rose-50/60 p-3 text-xs font-medium text-rose-600">
          QRIS image not found ({qrisImageUrl})
        </div>
      ) : (
        <img
          src={qrisImageUrl}
          alt="QRIS Payment Code"
          onError={() => setQrisLoadError(true)}
          className="h-auto w-full rounded-xl border border-slate-200 bg-white object-contain p-1.5"
        />
      )}
      {amountLabel !== undefined && (
        <p className="text-xs font-semibold text-slate-800">
          Scan QRIS: {formatCurrency(amountLabel)}
        </p>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Checkout</h3>
            <p className="text-xs text-slate-500">
              Total Due:{' '}
              <span className="font-bold text-emerald-700">
                {formatCurrency(totals.total)}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Single / Split Mode Switcher */}
        <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`rounded-lg py-1.5 transition ${
              mode === 'single'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Single Payment
          </button>
          <button
            type="button"
            onClick={() => setMode('split')}
            className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
              mode === 'split'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Split className="h-3.5 w-3.5" />
            <span>Split Payment</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('quotation')}
            className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
              mode === 'quotation'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Quotation</span>
          </button>
        </div>

        {mode === 'quotation' ? (
          <div className="mt-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
            <p className="font-semibold">Create a quotation (Not Paid)</p>
            <p className="text-amber-800">
              The quotation (with the QRIS code) can be downloaded and sent to the
              customer. Once the customer pays, confirm it from the Receipts page
              using <span className="font-semibold">Register Payment</span> — it
              then becomes an invoice.
            </p>
            <div className="flex justify-between border-t border-amber-200 pt-2 font-semibold">
              <span>Amount Due</span>
              <span>{formatCurrency(totals.total)}</span>
            </div>
          </div>
        ) : mode === 'single' ? (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSelectedMethod('cash')}
                className={`flex flex-col items-center gap-1 rounded-xl border p-2.5 text-xs font-semibold transition ${
                  selectedMethod === 'cash'
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Banknote className="h-4 w-4" />
                <span>Cash</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedMethod('qris')}
                className={`flex flex-col items-center gap-1 rounded-xl border p-2.5 text-xs font-semibold transition ${
                  selectedMethod === 'qris'
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <QrCode className="h-4 w-4" />
                <span>QRIS</span>
              </button>
            </div>

            {selectedMethod === 'cash' ? (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-600">
                  Cash Tendered
                </label>
                <input
                  type="number"
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5">
                  {quickCashAmounts.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setCashTendered(String(amt))}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      {amt === totals.total && totals.total > 0
                        ? `Exact (${formatCurrency(amt)})`
                        : formatCurrency(amt)}
                    </button>
                  ))}
                </div>
                <div className="flex justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
                  <span className="text-slate-500">Change</span>
                  <span className="font-bold text-emerald-700">
                    {formatCurrency(cashChange)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                {renderQrisPreview(totals.total)}

                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Reference No (optional)
                  </label>
                  <input
                    type="text"
                    value={referenceNo}
                    onChange={(e) => setReferenceNo(e.target.value)}
                    placeholder="Enter approval / trace code..."
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            {splitRows.map((row, index) => (
              <div key={row.id} className="flex items-center gap-2">
                <select
                  value={row.method}
                  onChange={(e) => {
                    const val = e.target.value as CheckoutMethod;
                    setSplitRows((prev) =>
                      prev.map((r, i) => (i === index ? { ...r, method: val } : r))
                    );
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-800"
                >
                  <option value="cash">Cash</option>
                  <option value="qris">QRIS</option>
                </select>
                <input
                  type="number"
                  value={row.amount}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSplitRows((prev) =>
                      prev.map((r, i) => (i === index ? { ...r, amount: val } : r))
                    );
                  }}
                  className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-900"
                />
                {splitRows.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSplitRows((prev) => prev.filter((_, i) => i !== index))
                    }
                    className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}

            {hasQrisInSplit && renderQrisPreview(splitQrisAmount)}

            <button
              type="button"
              onClick={addSplitRow}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Payment Split</span>
            </button>
          </div>
        )}

        {errorMsg && (
          <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">
            {errorMsg}
          </p>
        )}

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => void handleConfirmPayment()}
            className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {isSubmitting
              ? 'Processing...'
              : mode === 'quotation'
                ? 'Create Quotation'
                : 'Confirm Payment'}
          </button>
        </div>
      </div>
    </div>
  );
}