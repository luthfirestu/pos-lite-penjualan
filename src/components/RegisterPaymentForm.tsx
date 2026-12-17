import { useEffect, useRef, useState } from 'react';
import { Banknote, Camera, CheckCircle2, ImageUp, QrCode, X } from 'lucide-react';
import type { TransactionRecord } from '../db/schema';
import { formatCurrency } from '../services/invoice';
import { getAmountDue, registerPayment } from '../services/payment';
import { compressProofImage, saveProofLocally } from '../services/paymentProof';

type RegisterMethod = 'cash' | 'qris';

interface RegisterPaymentFormProps {
  trx: TransactionRecord;
  confirmedBy?: string;
  onRegistered: (updated: TransactionRecord) => void;
  onCancel: () => void;
}

/**
 * Konfirmasi pembayaran oleh sales untuk invoice yang belum lunas
 * (mirip tombol "Catat Pembayaran" di Odoo). Mendukung pembayaran sebagian.
 */
export function RegisterPaymentForm({
  trx,
  confirmedBy,
  onRegistered,
  onCancel,
}: RegisterPaymentFormProps) {
  const amountDue = getAmountDue(trx);
  const [method, setMethod] = useState<RegisterMethod>('qris');
  const [amount, setAmount] = useState(String(amountDue));
  const [referenceNo, setReferenceNo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proofBlob, setProofBlob] = useState<Blob | null>(null);
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (proofPreview) URL.revokeObjectURL(proofPreview);
    };
  }, [proofPreview]);

  const handleProofSelected = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setCompressing(true);
    try {
      const compressed = await compressProofImage(file);
      setProofBlob(compressed);
      setProofPreview(URL.createObjectURL(compressed));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca gambar.');
    } finally {
      setCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const clearProof = () => {
    setProofBlob(null);
    setProofPreview(null);
  };

  const numericAmount = Number(amount) || 0;

  const handleSubmit = async () => {
    if (submitting) return;
    setError(null);
    if (numericAmount <= 0) {
      setError('Masukkan jumlah pembayaran.');
      return;
    }
    if (numericAmount > amountDue) {
      setError(`Jumlah tidak boleh melebihi sisa tagihan (${formatCurrency(amountDue)}).`);
      return;
    }
    if (!proofBlob) {
      setError('Bukti bayar wajib diunggah.');
      return;
    }
    setSubmitting(true);
    try {
      const proofPath = await saveProofLocally(trx.id, proofBlob);
      const updated = await registerPayment(trx.id, {
        method,
        amount: numericAmount,
        referenceNo,
        confirmedBy,
        proofPath,
      });
      onRegistered(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencatat pembayaran.');
    } finally {
      setSubmitting(false);
    }
  };

  const methodButton = (value: RegisterMethod, label: string, Icon: typeof QrCode) => (
    <button
      type="button"
      onClick={() => setMethod(value)}
      aria-pressed={method === value}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
        method === value
          ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
      <span>{label}</span>
    </button>
  );

  return (
    <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-white p-3 text-xs">
      <div className="flex items-center justify-between">
        <p className="font-bold text-slate-900">Catat Pembayaran</p>
        <p className="text-slate-500">
          Sisa tagihan:{' '}
          <span className="font-semibold text-amber-700">
            {formatCurrency(amountDue)}
          </span>
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {methodButton('qris', 'QRIS', QrCode)}
        {methodButton('cash', 'Tunai', Banknote)}
      </div>

      <label className="block">
        <span className="font-medium text-slate-600">Jumlah</span>
        <input
          type="number"
          min={1}
          max={amountDue}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-label="Jumlah pembayaran"
          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none"
        />
      </label>
      {numericAmount > 0 && numericAmount < amountDue && (
        <p className="text-[11px] text-sky-700">
          Bayar sebagian — sisa {formatCurrency(amountDue - numericAmount)}{' '}
          tetap jadi tagihan.
        </p>
      )}

      <label className="block">
        <span className="font-medium text-slate-600">No. Referensi (opsional)</span>
        <input
          type="text"
          value={referenceNo}
          onChange={(e) => setReferenceNo(e.target.value)}
          placeholder="Kode approval / trace..."
          aria-label="Referensi pembayaran"
          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
        />
      </label>

      <div>
        <span className="font-medium text-slate-600">
          Bukti Bayar <span className="text-rose-600">*</span>
        </span>
        {/* Kamera: atribut capture membuat Android/iOS langsung membuka kamera. */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          aria-label="Foto bukti bayar"
          className="hidden"
          onChange={(e) => void handleProofSelected(e.target.files?.[0])}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          aria-label="Foto bukti bayar"
          className="hidden"
          onChange={(e) => void handleProofSelected(e.target.files?.[0])}
        />
        {proofPreview ? (
          <div className="mt-1 flex items-center gap-2 rounded-lg border border-slate-200 p-2">
            <img
              src={proofPreview}
              alt="Pratinjau bukti bayar"
              className="h-16 w-16 shrink-0 rounded-md border border-slate-200 object-cover"
            />
            <div className="min-w-0 flex-1 text-[11px] text-slate-500">
              <p className="font-semibold text-slate-700">Foto terlampir</p>
              <p>{Math.round((proofBlob?.size ?? 0) / 1024)} KB (compressed)</p>
            </div>
            <button
              type="button"
              onClick={clearProof}
              aria-label="Hapus bukti bayar"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : compressing ? (
          <p className="mt-1 rounded-lg border border-dashed border-slate-300 bg-slate-50 py-2.5 text-center font-semibold text-slate-500">
            Mengompres...
          </p>
        ) : (
          <div className="mt-1 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 py-2.5 font-semibold text-slate-600 hover:bg-slate-100"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Ambil Foto</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 py-2.5 font-semibold text-slate-600 hover:bg-slate-100"
            >
              <ImageUp className="h-3.5 w-3.5" />
              <span>Unggah</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-rose-50 px-3 py-2 font-medium text-rose-600">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 rounded-lg border border-slate-200 py-2 font-semibold text-slate-700 hover:bg-slate-50"
        >
          Batal
        </button>
        <button
          type="button"
          disabled={submitting || compressing || !proofBlob}
          title={!proofBlob ? 'Unggah bukti bayar dulu' : undefined}
          onClick={() => void handleSubmit()}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>{submitting ? 'Menyimpan...' : 'Konfirmasi Pembayaran'}</span>
        </button>
      </div>
    </div>
  );
}
