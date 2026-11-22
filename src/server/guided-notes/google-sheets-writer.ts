import type { AnswerAreaMapping, PendingExportTarget } from "../buzzer-activity/activity-model.js";

const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";

export interface GoogleSheetExportTarget {
  questionNumber: string;
  mapping: AnswerAreaMapping;
  desiredValue: string;
  lastExportedValue?: string;
  isPlaceholder: boolean;
}

export interface GoogleSheetsPreflightResult {
  targets: PendingExportTarget[];
  requests: GoogleSheetsBatchRequest[];
  unchangedResultCount: number;
}

export type GoogleSheetCellValue =
  | { kind: "empty" }
  | { kind: "string"; value: string }
  | { kind: "formula"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "error" };

export interface GoogleSheetsBatchOutcome {
  settlement: "applied" | "rejected" | "unknown";
  status?: number;
}

export interface GoogleSheetsBatchRequest {
  updateCells: {
    range: {
      sheetId: number;
      startRowIndex: number;
      endRowIndex: number;
      startColumnIndex: number;
      endColumnIndex: number;
    };
    rows: Array<{ values: Array<{ userEnteredValue: { stringValue: string } }> }>;
    fields: "userEnteredValue";
  };
}

export class GoogleSheetsWriterError extends Error {
  constructor(
    readonly status: number,
    readonly code: "GOOGLE_AUTH_REQUIRED" | "GOOGLE_FILE_NOT_WRITABLE" | "SOURCE_DOCUMENT_NOT_FOUND" | "SOURCE_CELL_MOVED" | "SOURCE_CELL_CONFLICT" | "DUPLICATE_TARGET_CELL" | "GOOGLE_UNAVAILABLE",
    message: string,
    readonly questionNumbers: string[] = [],
  ) {
    super(message);
    this.name = "GoogleSheetsWriterError";
  }
}

interface SheetMetadata {
  properties?: { sheetId?: number; title?: string };
}

interface SpreadsheetMetadata {
  spreadsheetId?: string;
  sheets?: SheetMetadata[];
}

interface GridResponse {
  spreadsheetId?: string;
  sheets?: Array<{
    properties?: { title?: string };
    data?: Array<{
      startRow?: number;
      startColumn?: number;
      rowData?: Array<{ values?: Array<unknown> }>;
    }>;
  }>;
}

export interface GoogleSheetsWriterOptions {
  fetch?: typeof fetch;
  readTimeoutMs?: number;
}

/** Google Sheets API adapter. All mutations are one field-masked batchUpdate. */
export class GoogleSheetsWriter {
  private readonly fetchImpl: typeof fetch;
  private readonly readTimeoutMs: number;

  constructor(options: GoogleSheetsWriterOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch;
    this.readTimeoutMs = options.readTimeoutMs ?? 12_000;
  }

  async preflight(
    accessToken: string,
    sourceDocumentId: string,
    desiredTargets: GoogleSheetExportTarget[],
  ): Promise<GoogleSheetsPreflightResult> {
    const unique = new Map<string, GoogleSheetExportTarget>();
    const duplicateQuestions: string[] = [];
    for (const target of desiredTargets) {
      const key = cellKey(target.mapping.worksheetTitle, target.mapping.cellAddress);
      const previous = unique.get(key);
      if (previous) duplicateQuestions.push(previous.questionNumber, target.questionNumber);
      else unique.set(key, target);
    }
    if (duplicateQuestions.length > 0) {
      const questions = [...new Set(duplicateQuestions)];
      throw new GoogleSheetsWriterError(409, "DUPLICATE_TARGET_CELL", `第 ${questions.join("、")} 題對應到同一個填答儲存格，匯出未進行。`, questions);
    }

    const metadata = await this.readMetadata(accessToken, sourceDocumentId);
    const sheetByTitle = new Map<string, number>();
    for (const sheet of metadata.sheets ?? []) {
      const title = sheet.properties?.title;
      const sheetId = sheet.properties?.sheetId;
      if (typeof title === "string" && Number.isInteger(sheetId)) sheetByTitle.set(title, sheetId!);
    }
    const missingQuestions = desiredTargets.filter((target) => !sheetByTitle.has(target.mapping.worksheetTitle)).map((target) => target.questionNumber);
    if (missingQuestions.length > 0) {
      const questions = [...new Set(missingQuestions)];
      throw new GoogleSheetsWriterError(404, "SOURCE_DOCUMENT_NOT_FOUND", `第 ${questions.join("、")} 題的原始工作表已不存在，匯出未進行。`, questions);
    }

    const values = await this.readTargetCells(accessToken, sourceDocumentId, desiredTargets.map((target) => target.mapping));
    const targets: PendingExportTarget[] = [];
    const requests: GoogleSheetsBatchRequest[] = [];
    let unchangedResultCount = 0;
    for (let index = 0; index < desiredTargets.length; index += 1) {
      const target = desiredTargets[index]!;
      const cellValue = values[index] ?? { kind: "empty" as const };
      const preflightValue = cellValue.kind === "string" ? cellValue.value : null;
      const safeBaseline = cellValue.kind === "string" && (preflightValue === target.mapping.placeholder ||
        (target.lastExportedValue !== undefined && preflightValue === target.lastExportedValue));
      if (!safeBaseline) {
        const moved = await this.findUniqueMovedValue(accessToken, sourceDocumentId, target);
        if (moved) {
          throw new GoogleSheetsWriterError(409, "SOURCE_CELL_MOVED", `第 ${target.questionNumber} 題的填答儲存格已移動，請移回原位置後再試。`, [target.questionNumber]);
        }
        throw new GoogleSheetsWriterError(409, "SOURCE_CELL_CONFLICT", `第 ${target.questionNumber} 題原填答儲存格已被修改；為避免覆蓋內容，整批匯出未進行。`, [target.questionNumber]);
      }
      const noChange = cellValue.kind === "string" && cellValue.value === target.desiredValue;
      targets.push({
        questionNumber: target.questionNumber,
        worksheetTitle: target.mapping.worksheetTitle,
        cellAddress: target.mapping.cellAddress,
        preflightValue,
        desiredValue: target.desiredValue,
        isPlaceholder: target.isPlaceholder,
      });
      if (!noChange) {
        const coordinates = parseCellAddress(target.mapping.cellAddress);
        if (!coordinates) throw new GoogleSheetsWriterError(409, "SOURCE_CELL_CONFLICT", `第 ${target.questionNumber} 題的原始填答位置無效，匯出未進行。`, [target.questionNumber]);
        requests.push({
          updateCells: {
            range: {
              sheetId: sheetByTitle.get(target.mapping.worksheetTitle)!,
              startRowIndex: coordinates.row,
              endRowIndex: coordinates.row + 1,
              startColumnIndex: coordinates.column,
              endColumnIndex: coordinates.column + 1,
            },
            rows: [{ values: [{ userEnteredValue: { stringValue: target.desiredValue } }] }],
            fields: "userEnteredValue",
          },
        });
      } else if (!target.isPlaceholder) {
        unchangedResultCount += 1;
      }
    }
    return { targets, requests, unchangedResultCount };
  }

  async readTargetCells(accessToken: string, sourceDocumentId: string, mappings: AnswerAreaMapping[]): Promise<GoogleSheetCellValue[]> {
    if (mappings.length === 0) return [];
    const url = new URL(`${SHEETS_API}/${encodeURIComponent(sourceDocumentId)}`);
    url.searchParams.set("includeGridData", "true");
    url.searchParams.set("fields", "spreadsheetId,sheets.properties(title),sheets.data.startRow,sheets.data.startColumn,sheets.data.rowData.values.userEnteredValue");
    for (const mapping of mappings) url.searchParams.append("ranges", toA1Range(mapping.worksheetTitle, mapping.cellAddress));
    const body = await this.authorizedJson(accessToken, url);
    if (!isRecord(body) || body.spreadsheetId !== sourceDocumentId || !Array.isArray(body.sheets)) {
      throw writerFailure("GOOGLE_UNAVAILABLE");
    }
    const grid = body as unknown as GridResponse;
    return mappings.map((mapping) => readCellFromGrid(grid, mapping));
  }

  /** This promise is intentionally not aborted on the UI's timeout; its settlement fences later writes. */
  async submitBatch(accessToken: string, sourceDocumentId: string, requests: GoogleSheetsBatchRequest[]): Promise<GoogleSheetsBatchOutcome> {
    if (requests.length === 0) return { settlement: "applied", status: 200 };
    const url = new URL(`${SHEETS_API}/${encodeURIComponent(sourceDocumentId)}:batchUpdate`);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ requests }),
      });
    } catch {
      return { settlement: "unknown" };
    }
    if (response.ok) return { settlement: "applied", status: response.status };
    if (response.status >= 400 && response.status < 500) return { settlement: "rejected", status: response.status };
    return { settlement: "unknown", status: response.status };
  }

  private async readMetadata(accessToken: string, sourceDocumentId: string): Promise<SpreadsheetMetadata> {
    const url = new URL(`${SHEETS_API}/${encodeURIComponent(sourceDocumentId)}`);
    url.searchParams.set("fields", "spreadsheetId,sheets.properties(sheetId,title)");
    const body = await this.authorizedJson(accessToken, url);
    if (!isRecord(body) || body.spreadsheetId !== sourceDocumentId || !Array.isArray(body.sheets)) throw writerFailure("GOOGLE_UNAVAILABLE");
    return body as unknown as SpreadsheetMetadata;
  }

  private async findUniqueMovedValue(
    accessToken: string,
    sourceDocumentId: string,
    target: GoogleSheetExportTarget,
  ): Promise<boolean> {
    const url = new URL(`${SHEETS_API}/${encodeURIComponent(sourceDocumentId)}`);
    url.searchParams.set("includeGridData", "true");
    url.searchParams.set("fields", "sheets.properties(title),sheets.data.startRow,sheets.data.startColumn,sheets.data.rowData.values.userEnteredValue");
    const body = await this.authorizedJson(accessToken, url);
    if (!isRecord(body) || !Array.isArray(body.sheets)) return false;
    const needles = new Set([target.mapping.placeholder, ...(target.lastExportedValue ? [target.lastExportedValue] : [])]);
    let found = 0;
    for (const sheet of body.sheets) {
      if (!isRecord(sheet) || !isRecord(sheet.properties) || typeof sheet.properties.title !== "string" || !Array.isArray(sheet.data)) continue;
      for (const grid of sheet.data) {
        if (!isRecord(grid) || !Array.isArray(grid.rowData)) continue;
        const startRow = typeof grid.startRow === "number" ? grid.startRow : 0;
        const startColumn = typeof grid.startColumn === "number" ? grid.startColumn : 0;
        for (let r = 0; r < grid.rowData.length; r += 1) {
          const row = grid.rowData[r];
          if (!isRecord(row) || !Array.isArray(row.values)) continue;
          for (let c = 0; c < row.values.length; c += 1) {
            const cell = row.values[c];
            if (!isRecord(cell) || !isRecord(cell.userEnteredValue)) continue;
            const value = cell.userEnteredValue.stringValue;
            if (typeof value !== "string" || !needles.has(value)) continue;
            const address = formatCellAddress(startRow + r, startColumn + c);
            if (sheet.properties.title !== target.mapping.worksheetTitle || address !== target.mapping.cellAddress) found += 1;
            if (found > 1) return false;
          }
        }
      }
    }
    return found === 1;
  }

  private async authorizedJson(accessToken: string, url: URL): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(this.readTimeoutMs),
      });
    } catch {
      throw writerFailure("GOOGLE_UNAVAILABLE");
    }
    if (response.status === 401) throw writerFailure("GOOGLE_AUTH_REQUIRED");
    if (response.status === 403) throw writerFailure("GOOGLE_FILE_NOT_WRITABLE");
    if (response.status === 404) throw writerFailure("SOURCE_DOCUMENT_NOT_FOUND");
    if (!response.ok) throw writerFailure("GOOGLE_UNAVAILABLE");
    try { return await response.json(); } catch { throw writerFailure("GOOGLE_UNAVAILABLE"); }
  }
}

export function parseCellAddress(value: string): { row: number; column: number } | undefined {
  const match = value.match(/^\$?([A-Z]+)\$?([1-9][0-9]*)$/iu);
  if (!match) return undefined;
  let column = 0;
  for (const char of match[1]!.toUpperCase()) column = column * 26 + char.charCodeAt(0) - 64;
  return { row: Number(match[2]) - 1, column: column - 1 };
}

function formatCellAddress(row: number, column: number): string {
  let oneBased = column + 1;
  let letters = "";
  while (oneBased > 0) {
    const remainder = (oneBased - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    oneBased = Math.floor((oneBased - 1) / 26);
  }
  return `${letters}${row + 1}`;
}

function readCellFromGrid(grid: GridResponse, mapping: AnswerAreaMapping): GoogleSheetCellValue {
  const coordinates = parseCellAddress(mapping.cellAddress);
  if (!coordinates) return { kind: "empty" };
  const sheet = grid.sheets?.find((candidate) => candidate.properties?.title === mapping.worksheetTitle);
  if (!sheet) return { kind: "empty" };
  for (const data of sheet.data ?? []) {
    const rowIndex = coordinates.row - (data.startRow ?? 0);
    const columnIndex = coordinates.column - (data.startColumn ?? 0);
    if (rowIndex < 0 || columnIndex < 0) continue;
    const rowData = data.rowData?.[rowIndex];
    if (!rowData || !rowData.values || columnIndex >= rowData.values.length) continue;
    const enteredValue = rowData.values[columnIndex];
    if (!isRecord(enteredValue) || !isRecord(enteredValue.userEnteredValue)) return { kind: "empty" };
    const value = enteredValue.userEnteredValue;
    if (typeof value.stringValue === "string") return { kind: "string", value: value.stringValue };
    if (typeof value.formulaValue === "string") return { kind: "formula", value: value.formulaValue };
    if (typeof value.numberValue === "number") return { kind: "number", value: value.numberValue };
    if (typeof value.boolValue === "boolean") return { kind: "boolean", value: value.boolValue };
    if (isRecord(value.errorValue)) return { kind: "error" };
    return { kind: "empty" };
  }
  return { kind: "empty" };
}

export function matchesLiteralCellValue(cellValue: GoogleSheetCellValue, expectedValue: string | null): boolean {
  if (expectedValue === null) return cellValue.kind === "empty";
  return cellValue.kind === "string" && cellValue.value === expectedValue;
}

function toA1Range(worksheetTitle: string, cellAddress: string): string {
  return `'${worksheetTitle.replace(/'/gu, "''")}'!${cellAddress}`;
}

function cellKey(worksheetTitle: string, cellAddress: string): string {
  return `${worksheetTitle}\u0000${cellAddress.toUpperCase()}`;
}

function writerFailure(code: GoogleSheetsWriterError["code"]): GoogleSheetsWriterError {
  const status = code === "GOOGLE_AUTH_REQUIRED" ? 401 : code === "GOOGLE_FILE_NOT_WRITABLE" ? 403 : code === "SOURCE_DOCUMENT_NOT_FOUND" ? 404 : code === "GOOGLE_UNAVAILABLE" ? 503 : 409;
  const messages = {
    GOOGLE_AUTH_REQUIRED: "Google 文件授權已失效，請重新授權後再試。",
    GOOGLE_FILE_NOT_WRITABLE: "原 Google Sheets 沒有可用的編輯權限，請確認該帳戶可編輯文件。",
    SOURCE_DOCUMENT_NOT_FOUND: "找不到原始 Google Sheets 或工作表，請確認文件仍可存取。",
    SOURCE_CELL_MOVED: "填答儲存格已移動，請移回匯入時的位置後再試。",
    SOURCE_CELL_CONFLICT: "為避免覆蓋已修改的內容，匯出未進行；請檢查原填答儲存格。",
    DUPLICATE_TARGET_CELL: "多題對應同一個填答儲存格，匯出未進行。",
    GOOGLE_UNAVAILABLE: "匯出失敗，Google Sheets 未變更；請檢查文件權限與連線後再試。",
  };
  return new GoogleSheetsWriterError(status, code, messages[code]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
