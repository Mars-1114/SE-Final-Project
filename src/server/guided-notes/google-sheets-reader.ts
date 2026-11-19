import type { GuidedNotesErrorCode } from "../../shared/guided-notes-contracts.js";

export interface GoogleSheetsWorkbook {
  properties?: { title?: string };
  sheets?: Array<{
    properties?: { title?: string; gridProperties?: { rowCount?: number; columnCount?: number } };
  data?: Array<{ startRow?: number; startColumn?: number; rowData?: Array<{ values?: Array<{ userEnteredValue?: { stringValue?: string; formulaValue?: string } }> }> }>;
    merges?: Array<{ startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number }>;
  }>;
}

export class GoogleSheetsSourceError extends Error {
  constructor(readonly code: Extract<GuidedNotesErrorCode, "INVALID_SOURCE_URL" | "SOURCE_NOT_FOUND" | "SOURCE_NOT_READABLE" | "SOURCE_UNAVAILABLE">) {
    super(code);
    this.name = "GoogleSheetsSourceError";
  }
}

export interface GoogleSheetsReaderOptions {
  apiKey?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const GOOGLE_SHEETS_HOST = "docs.google.com";
const SHEETS_API_HOST = "https://sheets.googleapis.com/v4/spreadsheets/";
const SPREADSHEET_ID_PATTERN = /^[A-Za-z0-9_-]{10,200}$/;

export function extractGoogleSpreadsheetId(input: string): string {
  if (typeof input !== "string" || !input.trim()) throw new GoogleSheetsSourceError("INVALID_SOURCE_URL");
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new GoogleSheetsSourceError("INVALID_SOURCE_URL");
  }
  if (
    url.protocol !== "https:" || url.hostname !== GOOGLE_SHEETS_HOST || url.port !== "" ||
    url.username || url.password || url.hash
  ) throw new GoogleSheetsSourceError("INVALID_SOURCE_URL");
  const match = url.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]{10,200})(?:\/(?:edit|view|copy|preview))?\/?$/);
  if (!match || !SPREADSHEET_ID_PATTERN.test(match[1]!)) throw new GoogleSheetsSourceError("INVALID_SOURCE_URL");
  return match[1]!;
}

export class GoogleSheetsReader {
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: GoogleSheetsReaderOptions = {}) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 12_000;
  }

  async read(shareUrl: string): Promise<{ documentId: string; workbook: GoogleSheetsWorkbook }> {
    const documentId = extractGoogleSpreadsheetId(shareUrl);
    const apiKey = this.apiKey ?? process.env.GOOGLE_SHEETS_API_KEY;
    if (!apiKey) throw new GoogleSheetsSourceError("SOURCE_UNAVAILABLE");
    const url = new URL(`${SHEETS_API_HOST}${encodeURIComponent(documentId)}`);
    url.searchParams.set("includeGridData", "true");
    url.searchParams.set("fields", "properties.title,sheets.properties,sheets.data.startRow,sheets.data.startColumn,sheets.data.rowData.values.userEnteredValue,sheets.merges");
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { "X-Goog-Api-Key": apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new GoogleSheetsSourceError("SOURCE_UNAVAILABLE");
    }
    if (response.status === 404) throw new GoogleSheetsSourceError("SOURCE_NOT_FOUND");
    if (response.status === 403) throw new GoogleSheetsSourceError("SOURCE_NOT_READABLE");
    if (response.status === 429 || response.status >= 500) throw new GoogleSheetsSourceError("SOURCE_UNAVAILABLE");
    if (!response.ok) throw new GoogleSheetsSourceError("SOURCE_UNAVAILABLE");
    try {
      const workbook: unknown = await response.json();
      if (!isWorkbook(workbook)) throw new Error("invalid workbook");
      return { documentId, workbook };
    } catch {
      throw new GoogleSheetsSourceError("SOURCE_UNAVAILABLE");
    }
  }
}

function isWorkbook(value: unknown): value is GoogleSheetsWorkbook {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
