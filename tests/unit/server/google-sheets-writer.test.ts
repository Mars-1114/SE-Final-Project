import { describe, expect, it, vi } from "vitest";
import { GoogleSheetsWriter, type GoogleSheetExportTarget } from "../../../src/server/guided-notes/google-sheets-writer.js";

function target(overrides: Partial<GoogleSheetExportTarget> = {}): GoogleSheetExportTarget {
  return {
    questionNumber: "1",
    mapping: { questionNumber: "1", worksheetTitle: "答案's", cellAddress: "$AA$12", placeholder: "$A1$" },
    desiredValue: "第一行\n第二行_G01",
    isPlaceholder: false,
    ...overrides,
  };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

function gridResponse(userEnteredValue: Record<string, unknown>, title = "答案's") {
  return {
    spreadsheetId: "source-1",
    sheets: [{
      properties: { sheetId: 17, title },
      data: [{ startRow: 11, startColumn: 26, rowData: [{ values: [{ userEnteredValue }] }] }],
    }],
  };
}

describe("GoogleSheetsWriter", () => {
  it("preflights the exact mapped cell and emits a string-only userEnteredValue update", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ spreadsheetId: "source-1", sheets: [{ properties: { sheetId: 17, title: "答案's" } }] }))
      .mockResolvedValueOnce(jsonResponse(gridResponse({ stringValue: "$A1$" })));
    const writer = new GoogleSheetsWriter({ fetch: fetcher });
    const result = await writer.preflight("token", "source-1", [target()]);
    expect(result.requests).toEqual([{
      updateCells: {
        range: { sheetId: 17, startRowIndex: 11, endRowIndex: 12, startColumnIndex: 26, endColumnIndex: 27 },
        rows: [{ values: [{ userEnteredValue: { stringValue: "第一行\n第二行_G01" } }] }],
        fields: "userEnteredValue",
      },
    }]);
    const cellReadUrl = new URL(String(fetcher.mock.calls[1]![0]));
    expect(cellReadUrl.searchParams.get("includeGridData")).toBe("true");
    expect(cellReadUrl.searchParams.get("ranges")).toBe("'答案''s'!$AA$12");
    expect(cellReadUrl.searchParams.get("fields")).toContain("userEnteredValue");
  });

  it("rejects duplicate cells before contacting Google", async () => {
    const fetcher = vi.fn();
    const writer = new GoogleSheetsWriter({ fetch: fetcher });
    await expect(writer.preflight("token", "source-1", [target(), target({ questionNumber: "2" })]))
      .rejects.toMatchObject({ code: "DUPLICATE_TARGET_CELL", questionNumbers: ["1", "2"] });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("fails closed when a target changed and its unique placeholder moved", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ spreadsheetId: "source-1", sheets: [{ properties: { sheetId: 17, title: "答案's" } }] }))
      .mockResolvedValueOnce(jsonResponse(gridResponse({ stringValue: "manual edit" })))
      .mockResolvedValueOnce(jsonResponse({ sheets: [{ properties: { title: "答案's" }, data: [{ startRow: 0, startColumn: 0, rowData: [{ values: [{ userEnteredValue: { stringValue: "$A1$" } }] }] }] }] }));
    const writer = new GoogleSheetsWriter({ fetch: fetcher });
    await expect(writer.preflight("token", "source-1", [target()])).rejects.toMatchObject({ code: "SOURCE_CELL_MOVED" });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("preserves an externally edited cell and stops before writing when no marker can verify a move", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ spreadsheetId: "source-1", sheets: [{ properties: { sheetId: 17, title: "答案's" } }] }))
      .mockResolvedValueOnce(jsonResponse(gridResponse({ stringValue: "external content" })))
      .mockResolvedValueOnce(jsonResponse({ sheets: [{ properties: { title: "答案's" }, data: [{ rowData: [{ values: [{ userEnteredValue: { stringValue: "unrelated" } }] }] }] }] }));
    const writer = new GoogleSheetsWriter({ fetch: fetcher });
    await expect(writer.preflight("token", "source-1", [target()]))
      .rejects.toMatchObject({ code: "SOURCE_CELL_CONFLICT", questionNumbers: ["1"] });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("rejects a formula that computes the last exported literal instead of treating it as an unchanged string", async () => {
    const lastExportedValue = "第一行\n第二行_G01";
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ spreadsheetId: "source-1", sheets: [{ properties: { sheetId: 17, title: "答案's" } }] }))
      .mockResolvedValueOnce(jsonResponse(gridResponse({ formulaValue: `=${JSON.stringify(lastExportedValue)}` })))
      .mockResolvedValueOnce(jsonResponse({ sheets: [{ properties: { title: "答案's" }, data: [{ rowData: [{ values: [{ userEnteredValue: { stringValue: "unrelated" } }] }] }] }] }));
    const writer = new GoogleSheetsWriter({ fetch: fetcher });
    await expect(writer.preflight("token", "source-1", [target({ desiredValue: "後續答案_G02", lastExportedValue })]))
      .rejects.toMatchObject({ code: "SOURCE_CELL_CONFLICT", questionNumbers: ["1"] });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("does not coerce a number cell into the string value of an export baseline", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ spreadsheetId: "source-1", sheets: [{ properties: { sheetId: 17, title: "答案's" } }] }))
      .mockResolvedValueOnce(jsonResponse(gridResponse({ numberValue: 123 })))
      .mockResolvedValueOnce(jsonResponse({ sheets: [{ properties: { title: "答案's" }, data: [{ rowData: [{ values: [{ userEnteredValue: { stringValue: "unrelated" } }] }] }] }] }));
    const writer = new GoogleSheetsWriter({ fetch: fetcher });
    await expect(writer.preflight("token", "source-1", [target({ lastExportedValue: "123" })]))
      .rejects.toMatchObject({ code: "SOURCE_CELL_CONFLICT", questionNumbers: ["1"] });
  });

  it("stops when an original worksheet no longer exists", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(jsonResponse({ spreadsheetId: "source-1", sheets: [] }));
    const writer = new GoogleSheetsWriter({ fetch: fetcher });
    await expect(writer.preflight("token", "source-1", [target()]))
      .rejects.toMatchObject({ code: "SOURCE_DOCUMENT_NOT_FOUND", questionNumbers: ["1"] });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("reports a definite rejection separately from an unknown transport outcome", async () => {
    const request = { updateCells: { range: { sheetId: 17, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 1 }, rows: [], fields: "userEnteredValue" as const } };
    const rejected = new GoogleSheetsWriter({ fetch: vi.fn().mockResolvedValue(jsonResponse({ error: "no" }, 403)) });
    const unknown = new GoogleSheetsWriter({ fetch: vi.fn().mockRejectedValue(new Error("connection reset")) });
    await expect(rejected.submitBatch("token", "source-1", [request])).resolves.toEqual({ settlement: "rejected", status: 403 });
    await expect(unknown.submitBatch("token", "source-1", [request])).resolves.toEqual({ settlement: "unknown" });
  });
});
