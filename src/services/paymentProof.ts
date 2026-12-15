import type { SupabaseClient } from '@supabase/supabase-js';
import { db, type PaymentProof } from '../db/schema';

/** Bucket Supabase Storage untuk foto bukti bayar (lihat supabase/schema.sql). */
export const PROOF_BUCKET = 'payment-proofs';

/**
 * Sisi terpanjang foto setelah dikompres. 1600 px masih cukup untuk membaca
 * nominal, nama bank, dan nomor referensi di screenshot / foto struk transfer.
 */
const MAX_DIMENSION = 1600;
/** Target ukuran file; kualitas JPEG diturunkan bertahap sampai di bawah ini. */
const TARGET_BYTES = 300 * 1024;
const QUALITY_STEPS = [0.8, 0.7, 0.6, 0.5];
/** Batas aman: foto asli lebih besar dari ini ditolak sebelum diproses. */
const MAX_INPUT_BYTES = 25 * 1024 * 1024;

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Failed to compress image.'))),
      'image/jpeg',
      quality
    );
  });
}

async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Perkecil & kompres foto bukti bayar ke JPEG (maks 1600 px, ~≤300 KB).
 * Foto HP 3–5 MB biasanya jadi 150–300 KB dan teksnya tetap terbaca.
 */
export async function compressProofImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file.');
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error('Image is too large (max 25 MB).');
  }

  const img = await loadImage(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to compress image.');
  // Latar putih: PNG transparan tidak jadi hitam saat diubah ke JPEG.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  let best: Blob | null = null;
  for (const quality of QUALITY_STEPS) {
    best = await canvasToBlob(canvas, quality);
    if (best.size <= TARGET_BYTES) break;
  }
  // Kalau hasil kompres malah lebih besar dari aslinya (jarang), pakai yang asli.
  return best && best.size < file.size ? best : file;
}

function randomPart(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
}

/** Simpan foto bukti bayar di perangkat; diunggah ke Supabase saat sync. */
export async function saveProofLocally(
  transactionId: string,
  blob: Blob
): Promise<string> {
  const safeTrxId = transactionId.replace(/[^a-zA-Z0-9_-]+/g, '-');
  const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${safeTrxId}/proof-${Date.now()}-${randomPart()}.${ext}`;
  const proof: PaymentProof = {
    path,
    transactionId,
    blob,
    mimeType: blob.type || 'image/jpeg',
    sizeBytes: blob.size,
    uploadStatus: 'pending',
    createdAt: new Date().toISOString(),
  };
  await db.paymentProofs.put(proof);
  return path;
}

function isAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { statusCode?: string | number; message?: string };
  return (
    String(e.statusCode) === '409' ||
    Boolean(e.message && /already exists|duplicate/i.test(e.message))
  );
}

export interface ProofUploadResult {
  uploaded: number;
  failed: number;
  lastError?: string;
}

/** Unggah semua foto bukti bayar yang belum terkirim ke Supabase Storage. */
export async function uploadPendingProofs(
  supabase: SupabaseClient
): Promise<ProofUploadResult> {
  const result: ProofUploadResult = { uploaded: 0, failed: 0 };
  const pending = await db.paymentProofs
    .where('uploadStatus')
    .anyOf('pending', 'error')
    .toArray();

  for (const proof of pending) {
    if (!proof.blob) continue;
    const { error } = await supabase.storage
      .from(PROOF_BUCKET)
      .upload(proof.path, proof.blob, {
        contentType: proof.mimeType,
        upsert: false,
      });

    if (error && !isAlreadyExistsError(error)) {
      result.failed += 1;
      result.lastError = `Payment proof upload failed: ${error.message}`;
      await db.paymentProofs.update(proof.path, {
        uploadStatus: 'error',
        errorMessage: error.message,
      });
      continue;
    }

    // Terunggah: buang blob lokal supaya penyimpanan perangkat tetap lega.
    await db.paymentProofs.update(proof.path, {
      uploadStatus: 'uploaded',
      blob: undefined,
      errorMessage: undefined,
    });
    result.uploaded += 1;
  }

  return result;
}

/**
 * URL untuk menampilkan bukti bayar: blob lokal kalau belum terunggah,
 * selain itu signed URL (berlaku 1 jam) dari bucket privat Supabase.
 * Pemanggil wajib URL.revokeObjectURL bila `isObjectUrl` true.
 */
export async function resolveProofUrl(
  path: string,
  supabase: SupabaseClient | null
): Promise<{ url: string; isObjectUrl: boolean } | null> {
  const local = await db.paymentProofs.get(path);
  if (local?.blob) {
    return { url: URL.createObjectURL(local.blob), isObjectUrl: true };
  }
  if (!supabase) return null;
  const { data, error } = await supabase.storage
    .from(PROOF_BUCKET)
    .createSignedUrl(path, 60 * 60);
  if (error || !data?.signedUrl) return null;
  return { url: data.signedUrl, isObjectUrl: false };
}
