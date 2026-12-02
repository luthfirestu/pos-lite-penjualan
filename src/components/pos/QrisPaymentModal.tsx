import { useState } from 'react';
import { QrCode, CheckCircle2, X, Image as ImageIcon } from 'lucide-react';

interface QrisPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalAmount: number;
  qrisImageUrl?: string;
  onConfirmQrisPayment: () => Promise<void> | void;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

export function QrisPaymentModal({
  isOpen,
  onClose,
  totalAmount,
  qrisImageUrl,
  onConfirmQrisPayment,
}: QrisPaymentModalProps) {
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onConfirmQrisPayment();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">QRIS Payment</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QRIS modal"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-xl bg-slate-50 p-3 text-center">
          <p className="text-[11px] font-medium text-slate-500">Total Amount</p>
          <p className="mt-0.5 text-lg font-extrabold text-emerald-700">
            {formatCurrency(totalAmount)}
          </p>
        </div>

        {/* QRIS Template Placeholder — Replace with your merchant QRIS image */}
        <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/60 p-4">
          {qrisImageUrl ? (
            <img
              src={qrisImageUrl}
              alt="Merchant QRIS Code"
              className="h-48 w-48 rounded-xl object-contain"
            />
          ) : (
            <div className="flex h-48 w-48 flex-col items-center justify-center rounded-xl border border-slate-200 bg-white p-4 text-center shadow-2xs">
              <div className="mb-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <ImageIcon className="h-7 w-7" />
              </div>
              <p className="text-xs font-bold text-slate-800">
                QRIS Template Placeholder
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Insert your merchant QRIS image here later
              </p>
            </div>
          )}
          <span className="mt-2.5 rounded-full bg-emerald-50 px-3 py-0.5 text-[11px] font-semibold text-emerald-700">
            Scan QRIS with E-Wallet / Mobile Banking
          </span>
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Confirm Paid</span>
          </button>
        </div>
      </div>
    </div>
  );
}