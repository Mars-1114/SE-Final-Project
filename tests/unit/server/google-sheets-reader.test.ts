import { describe, expect, it, vi } from "vitest";
import { extractGoogleSpreadsheetId, GoogleSheetsReader } from "../../../src/server/guided-notes/google-sheets-reader.js";

const validUrl = "https://docs.google.com/spreadsheets/d/abcDEF_1234567890/edit?usp=sharing&gid=5";

describe("GoogleSheetsReader", () => {
  it.each([
    "", "  ", "http://docs.google.com/spreadsheets/d/abcDEF_1234567890/edit",
    "https://evil.example/spreadsheets/d/abcDEF_1234567890/edit",
    "https://docs.google.com.evil.example/spreadsheets/d/abcDEF_1234567890/edit",
    "https://user:pass@docs.google.com/spreadsheets/d/abcDEF_1234567890/edit",
    "https://docs.google.com/document/d/abcDEF_1234567890/edit",
    "https://docs.google.com/spreadsheets/d//edit",
    "not a url",
  ])("rejects invalid or credential-bearing URL %s before requesting", async (url) => {
    const fetcher = vi.fn();
    const reader = new GoogleSheetsReader({ apiKey: "server-key", fetch: fetcher as typeof fetch });
    await expect(reader.read(url)).rejects.toMatchObject({ code: "INVALID_SOURCE_URL" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("accepts sharing parameters and calls only the fixed Sheets API host with the key in its header", async () => {
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const requestUrl = new URL(String(input));
      expect(requestUrl.href).toMatch(/^https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets\/abcDEF_1234567890\?/);
      expect(requestUrl.searchParams.get("includeGridData")).toBe("true");
      expect(requestUrl.searchParams.get("fields")).toContain("sheets.data.startColumn");
      expect(init?.headers).toMatchObject({ "X-Goog-Api-Key": "server-key" });
      expect(requestUrl.href).not.toContain("server-key");
      return new Response(JSON.stringify({
        properties: { title: "來源" },
        sheets: [{ properties: { title: "偏移表" }, data: [{ startRow: 4, startColumn: 4, rowData: [{ values: [{ userEnteredValue: { stringValue: "$Q1_題目$" } }] }] }] }],
      }), { status: 200 });
    });
    const result = await new GoogleSheetsReader({ apiKey: "server-key", fetch: fetcher as typeof fetch }).read(validUrl);
    expect(result.documentId).toBe("abcDEF_1234567890");
    expect(result.workbook.properties?.title).toBe("來源");
    expect(result.workbook.sheets?.[0]?.data?.[0]).toMatchObject({ startRow: 4, startColumn: 4 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([[404, "SOURCE_NOT_FOUND"], [403, "SOURCE_NOT_READABLE"], [429, "SOURCE_UNAVAILABLE"], [503, "SOURCE_UNAVAILABLE"]] as const)(
    "maps HTTP %i to %s without exposing the response body",
    async (status, code) => {
      const fetcher = vi.fn(async () => new Response("private details", { status }));
      await expect(new GoogleSheetsReader({ apiKey: "k", fetch: fetcher as typeof fetch }).read(validUrl))
        .rejects.toMatchObject({ code, message: code });
    },
  );

  it("normalizes timeouts, network errors and malformed API responses", async () => {
    const timeout = new GoogleSheetsReader({ apiKey: "k", fetch: vi.fn(async () => { throw new Error("timeout"); }) as typeof fetch });
    await expect(timeout.read(validUrl)).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    const malformed = new GoogleSheetsReader({ apiKey: "k", fetch: vi.fn(async () => new Response("not-json", { status: 200 })) as typeof fetch });
    await expect(malformed.read(validUrl)).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
  });

  it("extracts the document identifier without accepting caller-controlled hosts", () => {
    expect(extractGoogleSpreadsheetId(validUrl)).toBe("abcDEF_1234567890");
  });
});
