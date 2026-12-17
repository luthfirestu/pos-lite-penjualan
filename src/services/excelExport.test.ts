import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { buildExcelWorkbook, downloadExcelWorkbook } from './excelExport';

describe('Excel workbook exports', () => {
  it('creates named worksheets with headers, widths, and numeric cell values', async () => {
    const workbook = buildExcelWorkbook([
      {
        name: 'Ringkasan',
        columns: [
          { header: 'Metrik', width: 24 },
          { header: 'Jumlah', width: 18 },
        ],
        rows: [{ Metrik: 'Penjualan Bersih', Jumlah: 180000 }],
      },
    ]);

    const fileBuffer = await workbook.xlsx.writeBuffer();
    const reopenedWorkbook = new ExcelJS.Workbook();
    await reopenedWorkbook.xlsx.load(fileBuffer);

    const worksheet = reopenedWorkbook.getWorksheet('Ringkasan');
    expect(worksheet?.getCell('A1').value).toBe('Metrik');
    expect(worksheet?.getCell('B1').value).toBe('Jumlah');
    expect(worksheet?.getRow(2).getCell(2).value).toBe(180000);
    expect(worksheet?.getColumn(1).width).toBe(24);
  });

  it('downloads the workbook using the requested filename', async () => {
    const workbook = buildExcelWorkbook([]);
    const createObjectURL = vi.fn(() => 'blob:test-workbook');
    const revokeObjectURL = vi.fn();
    const downloads: string[] = [];
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
      function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      }
    );

    try {
      await downloadExcelWorkbook(workbook, 'sales-report.xlsx');
    } finally {
      vi.unstubAllGlobals();
    }

    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(downloads).toEqual(['sales-report.xlsx']);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-workbook');
  });
});
