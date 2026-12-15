import { FlaskConical } from 'lucide-react';

/** Penanda jelas bahwa ini web staging, supaya tidak tertukar dengan produksi. */
export function StagingBanner() {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-center gap-1.5 bg-amber-400 px-3 py-1 text-[11px] font-bold tracking-wide text-amber-950 uppercase"
    >
      <FlaskConical className="h-3.5 w-3.5" />
      Staging — data uji, bukan penjualan asli
    </div>
  );
}
