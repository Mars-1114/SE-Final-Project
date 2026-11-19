export interface SyntheticCell {
  worksheetTitle: string;
  /** Zero-based row index as returned by the Sheets API. */
  rowIndex: number;
  /** Zero-based column index as returned by the Sheets API. */
  columnIndex: number;
  stringValue?: string;
  formulaValue?: string;
}

export interface SyntheticMerge {
  worksheetTitle: string;
  startRowIndex: number;
  endRowIndex: number;
  startColumnIndex: number;
  endColumnIndex: number;
}

export interface SyntheticWorkbookOptions {
  documentTitle?: string;
  worksheetTitles?: string[];
  merges?: SyntheticMerge[];
  gridStartRowIndex?: number;
  gridStartColumnIndex?: number;
}

/** Build a sparse Sheets API v4 response from caller-selected coordinates. */
export function buildSheetsApiWorkbook(
  cells: SyntheticCell[],
  options: SyntheticWorkbookOptions = {},
) {
  const titles = [...(options.worksheetTitles ?? [])];
  for (const cell of cells) {
    if (!titles.includes(cell.worksheetTitle)) titles.push(cell.worksheetTitle);
  }
  for (const merge of options.merges ?? []) {
    if (!titles.includes(merge.worksheetTitle)) titles.push(merge.worksheetTitle);
  }
  if (titles.length === 0) titles.push("Sheet1");

  const sheets = titles.map((title, index) => {
    const sheetCells = cells.filter((cell) => cell.worksheetTitle === title);
    const startRow = options.gridStartRowIndex ?? 0;
    const startColumn = options.gridStartColumnIndex ?? 0;
    const rowCount = Math.max(0, ...sheetCells.map((cell) => cell.rowIndex - startRow + 1));
    const rowData = Array.from({ length: rowCount }, () => ({ values: [] as Array<Record<string, unknown>> }));

    for (const cell of sheetCells) {
      if (cell.rowIndex < 0 || cell.columnIndex < 0) throw new RangeError("Synthetic cell indexes must be nonnegative.");
      const localRowIndex = cell.rowIndex - startRow;
      const localColumnIndex = cell.columnIndex - startColumn;
      if (localRowIndex < 0 || localColumnIndex < 0) throw new RangeError("Synthetic cell indexes must fall within the grid start offset.");
      const values = rowData[localRowIndex]!.values;
      while (values.length <= localColumnIndex) values.push({});
      if (cell.stringValue !== undefined) {
        values[localColumnIndex] = { userEnteredValue: { stringValue: cell.stringValue } };
      } else if (cell.formulaValue !== undefined) {
        values[localColumnIndex] = { userEnteredValue: { formulaValue: cell.formulaValue } };
      }
    }

    const merges = (options.merges ?? [])
      .filter((merge) => merge.worksheetTitle === title)
      .map(({ startRowIndex, endRowIndex, startColumnIndex, endColumnIndex }) => ({
        startRowIndex,
        endRowIndex,
        startColumnIndex,
        endColumnIndex,
      }));

    return {
      properties: {
        sheetId: index + 1,
        title,
        index,
        gridProperties: { rowCount, columnCount: Math.max(0, ...sheetCells.map((cell) => cell.columnIndex + 1)) },
      },
      data: [{ startRow, startColumn, rowData }],
      ...(merges.length > 0 ? { merges } : {}),
    };
  });

  return {
    properties: { title: options.documentTitle ?? "合成 Guided Notes" },
    sheets,
  };
}

export function stringCell(
  worksheetTitle: string,
  rowIndex: number,
  columnIndex: number,
  value: string,
): SyntheticCell {
  return { worksheetTitle, rowIndex, columnIndex, stringValue: value };
}

export function formulaCell(
  worksheetTitle: string,
  rowIndex: number,
  columnIndex: number,
  formula: string,
): SyntheticCell {
  return { worksheetTitle, rowIndex, columnIndex, formulaValue: formula };
}
