import ExcelJS from 'exceljs';

export interface ExcelColumnDefinition {
  header: string;
  width: number;
}

export interface ExcelSheetDefinition {
  name: string;
  columns: ExcelColumnDefinition[];
  rows: Record<string, string | number>[];
}

export function buildExcelWorkbook(
  sheets: ExcelSheetDefinition[]
): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();

  for (const definition of sheets) {
    const worksheet = workbook.addWorksheet(definition.name);
    worksheet.columns = definition.columns.map(({ header, width }) => ({
      header,
      key: header,
      width,
    }));
    worksheet.addRows(definition.rows);
  }

  return workbook;
}

export async function downloadExcelWorkbook(
  workbook: ExcelJS.Workbook,
  fileName: string
): Promise<void> {
  const fileBuffer = await workbook.xlsx.writeBuffer();
  const file = new Blob([fileBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}
