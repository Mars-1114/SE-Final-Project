import { afterEach, describe, expect, it, vi } from "vitest";
import { guidedNotesApi } from "../../../src/client/api/guided-notes-api.js";

const pageId = "11111111-1111-4111-8111-111111111111";
afterEach(() => vi.unstubAllGlobals());

describe("guidedNotesApi", () => {
  it("sends same-origin credentials, page identity and no-store for current state and flow requests", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      JSON.stringify({ revision: "r1", currentNote: null }), { status: 200 },
    ));
    vi.stubGlobal("fetch", fetcher);
    await guidedNotesApi.current(pageId);
    await guidedNotesApi.initializeFlow(pageId, 7);
    expect(fetcher).toHaveBeenNthCalledWith(1, "/api/guided-notes/current", expect.objectContaining({ credentials: "same-origin", cache: "no-store", headers: { "X-Page-Id": pageId } }));
    expect(fetcher).toHaveBeenNthCalledWith(2, "/api/guided-notes/import-flows", expect.objectContaining({ method: "POST", credentials: "same-origin", cache: "no-store", body: JSON.stringify({ openSequence: 7 }) }));
    expect((fetcher.mock.calls[1]![1]?.headers as Record<string, string>)["X-Page-Id"]).toBe(pageId);
  });

  it("sends flow, displayed revision, confirmation name and management targets as typed payloads", async () => {
    const bodies: unknown[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.body) bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ revision: "r2", currentNote: null }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetcher);
    await guidedNotesApi.validateImport(pageId, { googleSheetsUrl: "https://docs.google.com/spreadsheets/d/synthetic12345/edit", flowId: "flow-memory", expectedRevision: "r1" });
    await guidedNotesApi.confirmImport(pageId, "preview-memory", "新名稱");
    await guidedNotesApi.rename(pageId, { expectedNoteId: "note-1", expectedRevision: "r2", name: "單元二" });
    await guidedNotesApi.deleteQuestions(pageId, { expectedNoteId: "note-1", expectedRevision: "r3", questionNumbers: ["9007199254740992"] });
    await guidedNotesApi.deleteCurrent(pageId, { expectedNoteId: "note-1", expectedRevision: "r4" });
    expect(bodies).toEqual([
      { googleSheetsUrl: "https://docs.google.com/spreadsheets/d/synthetic12345/edit", flowId: "flow-memory", expectedRevision: "r1" },
      { name: "新名稱" },
      { expectedNoteId: "note-1", expectedRevision: "r2", name: "單元二" },
      { expectedNoteId: "note-1", expectedRevision: "r3", questionNumbers: ["9007199254740992"] },
      { expectedNoteId: "note-1", expectedRevision: "r4" },
    ]);
    expect(fetcher.mock.calls.every(([, init]) => (init?.headers as Record<string, string>)["X-Page-Id"] === pageId)).toBe(true);
  });

  it("disposes flows and exposes stable Traditional Chinese API errors", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "格式有誤", code: "INVALID_FORMAT", errors: [] }), { status: 422 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(guidedNotesApi.disposeFlow(pageId, "flow-id")).resolves.toBeUndefined();
    await expect(guidedNotesApi.validateImport(pageId, { googleSheetsUrl: "x", flowId: "f", expectedRevision: "r" }))
      .rejects.toMatchObject({ status: 422, code: "INVALID_FORMAT", message: "格式有誤" });
  });
});
