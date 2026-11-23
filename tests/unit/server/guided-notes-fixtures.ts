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

/** Six-question mixed sample with deliberately separated group members. */
export function questionGroupSampleCells(): SyntheticCell[] {
  return [
    stringCell("內容甲", 1, 1, "$G1_Q1_題組一的第一題$"),
    stringCell("內容甲", 8, 3, "$G1_Q2_題組一的第二題$"),
    stringCell("內容乙", 2, 1, "$G2_Q3_題組二的第一題$"),
    stringCell("內容乙", 9, 4, "$G2_Q4_題組二的第二題$"),
    stringCell("內容乙", 13, 2, "$Q5_獨立題五$"),
    stringCell("內容甲", 17, 5, "$Q6_獨立題六$"),
    stringCell("作答區", 1, 7, "$A1$"),
    stringCell("作答區", 3, 7, "$A2$"),
    stringCell("作答區", 5, 7, "$A3$"),
    stringCell("作答區", 7, 7, "$A4$"),
    stringCell("作答區", 9, 7, "$A5$"),
    stringCell("作答區", 11, 7, "$A6$"),
  ];
}

export function buildQuestionGroupSampleWorkbook() {
  return buildSheetsApiWorkbook(questionGroupSampleCells(), {
    documentTitle: "題組範例（合成）",
    worksheetTitles: ["內容甲", "內容乙", "作答區"],
  });
}

/** Reusable malformed marker samples for parser edge-case tests. */
export const malformedQuestionGroupMarkers = {
  leadingZeroGroup: "$G01_Q1_前置零題組$",
  zeroQuestion: "$G1_Q0_零號題目$",
  malformedSeparators: "$G1Q2_缺少分隔符$",
  missingClose: "$G1_Q2_缺少結尾符號",
  emptyText: "$G1_Q2_   $",
  singleMember: "$G9_Q9_只有一位成員$",
} as const;
