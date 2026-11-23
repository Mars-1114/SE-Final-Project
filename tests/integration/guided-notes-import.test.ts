import { afterEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { validWorkbook, createGuidedNotesHarness } from "./guided-notes-harness.js";
import { buildQuestionGroupSampleWorkbook, buildSheetsApiWorkbook, stringCell } from "../unit/server/guided-notes-fixtures.js";
import { EncryptedGuidedNotesStore } from "../../src/server/guided-notes/encrypted-guided-notes-store.js";
import type { CurrentGuidedNotesState, CurrentGuidedNotesStore } from "../../src/server/guided-notes/encrypted-guided-notes-store.js";
import { ImportPreviewRegistry } from "../../src/server/guided-notes/import-preview-registry.js";

const harnesses: Awaited<ReturnType<typeof createGuidedNotesHarness>>[] = [];
async function setup(options: Parameters<typeof createGuidedNotesHarness>[0] = {}) {
  const harness = await createGuidedNotesHarness(options);
  harnesses.push(harness);
  return harness;
}
afterEach(async () => { await Promise.all(harnesses.splice(0).map((harness) => harness.close())); });

async function flowAndState(harness: Awaited<ReturnType<typeof createGuidedNotesHarness>>, sequence = 1) {
  const flowResponse = await harness.request("/import-flows", { method: "POST", body: JSON.stringify({ openSequence: sequence }) });
  const { flowId } = await flowResponse.json() as { flowId: string };
  const response = await harness.request("/current");
  return { flowId, state: await response.json() as { revision: string; currentNote: null | { id: string; name: string; sourceTitle: string; questionCount: number; questions: Array<{ number: string; text: string }> } } };
}

async function validate(harness: Awaited<ReturnType<typeof createGuidedNotesHarness>>, flowId: string, revision: string) {
  return harness.request("/import-previews", {
    method: "POST",
    body: JSON.stringify({ googleSheetsUrl: "https://docs.google.com/spreadsheets/d/abcdefghij12345/edit?usp=sharing", flowId, expectedRevision: revision }),
  });
}

function memoryStore(
  initialState: CurrentGuidedNotesState,
  beforeSave?: (next: CurrentGuidedNotesState) => Promise<void>,
  afterRead?: (readCount: number) => Promise<void> | void,
): CurrentGuidedNotesStore & { inspect(): CurrentGuidedNotesState; getSaveCount(): number } {
  let state = structuredClone(initialState);
  let saveCount = 0;
  let readCount = 0;
  return {
    async readState() {
      const snapshot = structuredClone(state);
      readCount += 1;
      await afterRead?.(readCount);
      return snapshot;
    },
    async saveState(next) {
      saveCount += 1;
      await beforeSave?.(structuredClone(next));
      state = structuredClone(next);
    },
    async read() { return structuredClone(state.currentNote); },
    async save(record) {
      await this.saveState({ revision: `compat-${saveCount + 1}`, currentNote: structuredClone(record) });
    },
    inspect() { return structuredClone(state); },
    getSaveCount() { return saveCount; },
  };
}

const existingState: CurrentGuidedNotesState = {
  revision: "existing-revision",
  currentNote: {
    id: "existing-note",
    name: "原教材",
    sourceDocumentId: "encrypted-source-id",
    sourceTitle: "舊來源",
    importedAt: "2026-11-19T00:00:00.000Z",
    questions: [{
      number: "1",
      text: "舊題目",
      questionLocation: { worksheetTitle: "舊表", cellAddress: "B2" },
      answerArea: { questionNumber: "1", location: { worksheetTitle: "舊表", cellAddress: "G2" } },
    }],
  },
};

describe("Guided Notes import API", () => {
  it("imports grouped and standalone questions, exposes membership, and rejects a malformed replacement atomically", async () => {
    const workbook = buildQuestionGroupSampleWorkbook();
    const before = structuredClone(workbook);
    const harness = await setup({ workbook });
    const flow = await flowAndState(harness);
    const previewResponse = await validate(harness, flow.flowId, flow.state.revision);
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json() as { previewId: string; questionCount: number };
    expect(preview.questionCount).toBe(6);
    const confirmed = await harness.request(`/import-previews/${preview.previewId}/confirm`, {
      method: "POST", body: JSON.stringify({ name: "混合題組教材" }),
    });
    expect(confirmed.status).toBe(200);
    const imported = await confirmed.json() as { currentNote: { questions: Array<{ number: string; groupNumber: string | null }> } };
    expect(imported.currentNote.questions.map(({ number, groupNumber }) => [number, groupNumber])).toEqual([
      ["1", "1"], ["2", "1"], ["3", "2"], ["4", "2"], ["5", null], ["6", null],
    ]);
    expect(workbook).toEqual(before);

    const invalid = buildSheetsApiWorkbook([
      stringCell("單題組", 2, 3, "$G9_Q9_只有一題$"),
      stringCell("作答區", 4, 0, "$A9$"),
    ]);
    harness.setWorkbook(invalid);
    const nextFlow = await flowAndState(harness, 2);
    const rejected = await validate(harness, nextFlow.flowId, nextFlow.state.revision);
    expect(rejected.status).toBe(422);
    expect(await (await harness.request("/current")).json()).toEqual(imported);
  });

  it("stores the exact validated snapshot, replaces the singleton, and preserves it on invalid reimport", async () => {
    const harness = await setup({ workbook: validWorkbook("來源一", "驗證時的題目") });
    const first = await flowAndState(harness);
    const previewResponse = await validate(harness, first.flowId, first.state.revision);
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json() as { previewId: string; sourceTitle: string; questionCount: number };
    expect(preview).toMatchObject({ sourceTitle: "來源一", questionCount: 1 });
    expect(JSON.stringify(preview)).not.toContain("synthetic-sheet-id");
    expect(JSON.stringify(preview)).not.toContain("驗證時的題目");
    harness.setWorkbook(validWorkbook("來源已變更", "後來的題目"));
    const confirmedResponse = await harness.request(`/import-previews/${preview.previewId}/confirm`, {
      method: "POST", body: JSON.stringify({ name: "  單元一  " }),
    });
    expect(confirmedResponse.status).toBe(200);
    const saved = await confirmedResponse.json() as { revision: string; currentNote: { name: string; sourceTitle: string; questions: Array<{ text: string }> } };
    expect(saved.currentNote).toMatchObject({ name: "單元一", sourceTitle: "來源一", questions: [{ text: "驗證時的題目" }] });
    expect(Object.keys(saved.currentNote)).toEqual(["id", "name", "sourceTitle", "importedAt", "questionCount", "questions"]);
    expect(harness.getReadCount()).toBe(1);
    expect(JSON.stringify(saved)).not.toContain("synthetic-sheet-id");
    expect(JSON.stringify(saved)).not.toContain("https://docs.google.com");
    expect((await harness.request(`/import-previews/${preview.previewId}/confirm`, { method: "POST", body: JSON.stringify({ name: "重複" }) })).status).toBe(410);

    const second = await flowAndState(harness, 2);
    const secondPreview = await validate(harness, second.flowId, second.state.revision);
    const secondPreviewBody = await secondPreview.json() as { previewId: string };
    const replacedResponse = await harness.request(`/import-previews/${secondPreviewBody.previewId}/confirm`, {
      method: "POST", body: JSON.stringify({ name: "新版" }),
    });
    const replaced = await replacedResponse.json() as typeof saved;
    expect(replaced.revision).not.toBe(saved.revision);
    expect(replaced.currentNote).toMatchObject({ name: "新版", sourceTitle: "來源已變更", questions: [{ text: "後來的題目" }] });
    expect(harness.getReadCount()).toBe(2);

    const invalid = buildSheetsApiWorkbook([stringCell("移動後", 30, 40, "$Q2_缺少填答區$")]);
    harness.setWorkbook(invalid);
    const third = await flowAndState(harness, 3);
    const invalidResponse = await validate(harness, third.flowId, third.state.revision);
    expect(invalidResponse.status).toBe(422);
    const invalidBody = await invalidResponse.json() as { errors: Array<{ worksheetTitle: string; cellAddress: string; questionNumber: string; correctionHint: string }> };
    expect(invalidBody.errors).toEqual(expect.arrayContaining([expect.objectContaining({
      worksheetTitle: "移動後",
      cellAddress: "AO31",
      questionNumber: "2",
      correctionHint: "新增一個相同題號的 $A2$ 填答區標記。",
    })]));
    expect(JSON.stringify(invalidBody)).not.toContain("$Q2_缺少填答區$");
    expect(await (await harness.request("/current")).json()).toEqual(replaced);
  });

  it("rejects a nested Q marker with matching answers and preserves the existing note", async () => {
    const nestedWorkbook = buildSheetsApiWorkbook([
      stringCell("巢狀題目", 4, 2, "$Q1_外層題目 $Q2_巢狀題目$"),
      stringCell("配對填答區", 8, 5, "$A1$"),
      stringCell("配對填答區", 9, 5, "$A2$"),
    ]);
    const store = memoryStore(existingState);
    const harness = await setup({ store, workbook: nestedWorkbook });
    const flow = await flowAndState(harness);
    const before = store.inspect();

    const response = await validate(harness, flow.flowId, flow.state.revision);
    expect(response.status).toBe(422);
    const body = await response.json() as { errors: Array<{ worksheetTitle: string; cellAddress: string; questionNumber?: string; reason: string }> };
    expect(body.errors).toContainEqual(expect.objectContaining({
      worksheetTitle: "巢狀題目",
      cellAddress: "C5",
      questionNumber: "1",
      reason: "標記不可巢狀或拆分。",
    }));
    expect(store.inspect()).toEqual(before);
    expect(store.getSaveCount()).toBe(0);
  });

  it("successfully imports a Q marker preceded by ordinary currency text in the same cell", async () => {
    const workbook = buildSheetsApiWorkbook([
      stringCell("題目與金額", 2, 4, "材料費 $5 美元，請回答：$Q7_理解題目$"),
      stringCell("填答區", 12, 1, "$A7$"),
    ], { documentTitle: "含金額文字的教材" });
    const harness = await setup({ workbook });
    const flow = await flowAndState(harness);
    const previewResponse = await validate(harness, flow.flowId, flow.state.revision);
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json() as { previewId: string; questionCount: number };
    expect(preview.questionCount).toBe(1);

    const confirmed = await harness.request(`/import-previews/${preview.previewId}/confirm`, {
      method: "POST", body: JSON.stringify({ name: "金額文字測試" }),
    });
    expect(confirmed.status).toBe(200);
    const saved = await confirmed.json() as { currentNote: { questions: Array<{ number: string; text: string }> } };
    expect(saved.currentNote.questions).toMatchObject([{ number: "7", text: "理解題目" }]);
    const persisted = await harness.store.readState();
    expect(persisted.currentNote?.questions[0]).toMatchObject({
      number: "7",
      text: "理解題目",
      questionLocation: { worksheetTitle: "題目與金額", cellAddress: "E3" },
    });
  });

  it("rejects stale revisions before reading the source and never modifies it", async () => {
    const harness = await setup();
    const first = await flowAndState(harness);
    const response = await validate(harness, first.flowId, "stale-revision");
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "STALE_CURRENT_NOTE" });
    expect(harness.getReadCount()).toBe(0);
  });

  it("rejects a preview that expires before the final acceptance point without writing", async () => {
    let now = 1_000;
    const store = memoryStore(existingState);
    const registry = new ImportPreviewRegistry(() => now);
    const harness = await setup({ store, registry, now: () => now });
    const flow = await flowAndState(harness);
    const previewResponse = await validate(harness, flow.flowId, flow.state.revision);
    const { previewId } = await previewResponse.json() as { previewId: string };
    const before = store.inspect();

    now += 15 * 60 * 1000 + 1;
    const response = await harness.request(`/import-previews/${previewId}/confirm`, {
      method: "POST", body: JSON.stringify({ name: "新教材" }),
    });
    expect(response.status).toBe(410);
    expect(await response.json()).toMatchObject({ code: "PREVIEW_EXPIRED" });
    expect(store.inspect()).toEqual(before);
    expect(store.getSaveCount()).toBe(0);
  });

  it("rejects confirmation if the teacher session is replaced during the final state read", async () => {
    let harness!: Awaited<ReturnType<typeof setup>>;
    const store = memoryStore(existingState, undefined, (readCount) => {
      if (readCount === 4) {
        harness.sessions.replace("teacher:T001", { accountId: "T001", name: "教師", role: "teacher", groupId: null }, "33333333-3333-4333-8333-333333333333");
      }
    });
    harness = await setup({ store });
    const flow = await flowAndState(harness);
    const previewResponse = await validate(harness, flow.flowId, flow.state.revision);
    const { previewId } = await previewResponse.json() as { previewId: string };
    const before = store.inspect();

    const response = await harness.request(`/import-previews/${previewId}/confirm`, {
      method: "POST", body: JSON.stringify({ name: "不可提交" }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "SESSION_REPLACED" });
    expect(store.inspect()).toEqual(before);
    expect(store.getSaveCount()).toBe(0);
  });

  it.each(["expires", "is superseded"] as const)(
    "returns the committed state when the accepted preview %s during persistence",
    async (change) => {
      let now = 1_000;
      let signalSaveStarted!: () => void;
      let releaseSave!: () => void;
      const saveStarted = new Promise<void>((resolve) => { signalSaveStarted = resolve; });
      const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
      const store = memoryStore(existingState, async () => {
        signalSaveStarted();
        await saveGate;
      });
      const registry = new ImportPreviewRegistry(() => now);
      const harness = await setup({ store, registry, now: () => now });
      const flow = await flowAndState(harness);
      const previewResponse = await validate(harness, flow.flowId, flow.state.revision);
      const { previewId } = await previewResponse.json() as { previewId: string };
      const confirmation = harness.request(`/import-previews/${previewId}/confirm`, {
        method: "POST", body: JSON.stringify({ name: "新教材" }),
      });
      await saveStarted;

      if (change === "expires") {
        now += 15 * 60 * 1000 + 1;
      } else {
        harness.service.registry.initialize(harness.session.sessionId, harness.pageId, 2);
      }
      releaseSave();

      const response = await confirmation;
      expect(response.status).toBe(200);
      const committed = await response.json() as CurrentGuidedNotesState;
      expect(committed.currentNote).toMatchObject({ name: "新教材", sourceTitle: "合成教材" });
      expect(store.inspect().revision).toBe(committed.revision);
      expect(store.inspect().currentNote).toMatchObject({ id: committed.currentNote?.id, name: "新教材", sourceTitle: "合成教材" });
      expect(store.getSaveCount()).toBe(1);
    },
  );

  it("preserves the current note and revision when an accepted import write fails", async () => {
    const store = memoryStore(existingState, async () => { throw new Error("synthetic persistence failure"); });
    const harness = await setup({ store });
    const flow = await flowAndState(harness);
    const previewResponse = await validate(harness, flow.flowId, flow.state.revision);
    const { previewId } = await previewResponse.json() as { previewId: string };

    const response = await harness.request(`/import-previews/${previewId}/confirm`, {
      method: "POST", body: JSON.stringify({ name: "新教材" }),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "STORAGE_UNAVAILABLE" });
    expect(store.inspect()).toEqual(existingState);
    expect(store.getSaveCount()).toBe(1);
  });

  it("redacts source URLs, keys and provider error details from API failures", async () => {
    const sourceSecret = "synthetic-api-key-should-never-escape";
    const sourceUrl = "https://docs.google.com/spreadsheets/d/private-document-id/edit";
    const harness = await setup({ reader: { read: async () => {
      throw new Error(`provider rejected ${sourceUrl} with key ${sourceSecret}`);
    } } });
    const first = await flowAndState(harness);
    const response = await validate(harness, first.flowId, first.state.revision);
    const body = await response.text();
    expect(response.status).toBe(503);
    expect(body).toContain("SOURCE_UNAVAILABLE");
    expect(body).not.toContain(sourceSecret);
    expect(body).not.toContain(sourceUrl);
    expect(body).not.toContain("provider rejected");
  });

  it("requires the exact teacher page session and returns no-store responses", async () => {
    const harness = await setup();
    const response = await harness.request("/current");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const studentPage = harness.pageId;
    const student = harness.sessions.replace("student:G01", { accountId: "S001", name: "學生", role: "student", groupId: "G01" }, studentPage);
    // The normal helper carries the teacher cookie; construct a student request from the bound session.
    const actual = await harness.request("/current", { headers: { Cookie: `auth_session_${studentPage}=${student.sessionId}` } });
    expect(actual.status).toBe(403);
    expect(await actual.json()).toMatchObject({ code: "TEACHER_REQUIRED" });
  });

  it("revalidates the session and flow after a delayed source read", async () => {
    let resolveRead: ((value: { documentId: string; workbook: ReturnType<typeof validWorkbook> }) => void) | undefined;
    let started: (() => void) | undefined;
    const startedPromise = new Promise<void>((resolve) => { started = resolve; });
    const readPromise = new Promise<{ documentId: string; workbook: ReturnType<typeof validWorkbook> }>((resolve) => { resolveRead = resolve; });
    const harness = await setup({ reader: { read: async () => { started?.(); return readPromise; } } });
    const first = await flowAndState(harness);
    const pending = validate(harness, first.flowId, first.state.revision);
    await startedPromise;
    harness.sessions.replace("teacher:T001", { accountId: "T001", name: "教師", role: "teacher", groupId: null }, "33333333-3333-4333-8333-333333333333");
    resolveRead?.({ documentId: "synthetic-id", workbook: validWorkbook() });
    const response = await pending;
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "SESSION_REPLACED" });
    expect((await harness.store.readState()).currentNote).toBeNull();
  });

  it("keeps a new preview confirmable when an older source read and initialization arrive late", async () => {
    let firstStarted!: () => void;
    let secondStarted!: () => void;
    let resolveFirst!: (value: { documentId: string; workbook: ReturnType<typeof validWorkbook> }) => void;
    let resolveSecond!: (value: { documentId: string; workbook: ReturnType<typeof validWorkbook> }) => void;
    const startedFirst = new Promise<void>((resolve) => { firstStarted = resolve; });
    const startedSecond = new Promise<void>((resolve) => { secondStarted = resolve; });
    let reads = 0;
    const harness = await setup({ reader: { read: async () => {
      reads += 1;
      if (reads === 1) { firstStarted(); return new Promise((resolve) => { resolveFirst = resolve; }); }
      secondStarted();
      return new Promise((resolve) => { resolveSecond = resolve; });
    } } });
    const first = await flowAndState(harness);
    const oldRequest = validate(harness, first.flowId, first.state.revision);
    await startedFirst;
    const secondFlowResponse = await harness.request("/import-flows", { method: "POST", body: JSON.stringify({ openSequence: 2 }) });
    const { flowId: secondFlow } = await secondFlowResponse.json() as { flowId: string };
    const secondRequest = validate(harness, secondFlow, first.state.revision);
    await startedSecond;
    resolveSecond({ documentId: "new-source-id", workbook: validWorkbook("新版來源", "新版題目") });
    const newPreviewResponse = await secondRequest;
    const newPreview = await newPreviewResponse.json() as { previewId: string };
    expect(newPreviewResponse.status).toBe(200);
    const oldInitialization = await harness.request("/import-flows", { method: "POST", body: JSON.stringify({ openSequence: 1 }) });
    expect(oldInitialization.status).toBe(409);
    resolveFirst({ documentId: "old-source-id", workbook: validWorkbook("舊來源", "舊題目") });
    expect((await oldRequest).status).toBe(410);
    const savedResponse = await harness.request(`/import-previews/${newPreview.previewId}/confirm`, { method: "POST", body: JSON.stringify({ name: "新版名稱" }) });
    expect(savedResponse.status).toBe(200);
    expect((await savedResponse.json()).currentNote).toMatchObject({ sourceTitle: "新版來源", questions: [{ text: "新版題目" }] });
  });

  it("discards a delayed read after its flow is explicitly disposed", async () => {
    let started!: () => void;
    let resolveRead!: (value: { documentId: string; workbook: ReturnType<typeof validWorkbook> }) => void;
    const startedPromise = new Promise<void>((resolve) => { started = resolve; });
    const harness = await setup({ reader: { read: async () => {
      started();
      return new Promise((resolve) => { resolveRead = resolve; });
    } } });
    const flow = await flowAndState(harness);
    const pending = validate(harness, flow.flowId, flow.state.revision);
    await startedPromise;
    expect((await harness.request(`/import-flows/${flow.flowId}`, { method: "DELETE" })).status).toBe(204);
    resolveRead({ documentId: "discarded-source", workbook: validWorkbook() });
    expect((await pending).status).toBe(410);
    expect((await harness.store.readState()).currentNote).toBeNull();
  });

  it("preserves the current note when overwrite is protected or the confirmation name is invalid", async () => {
    const directory = await mkdtemp(join(process.cwd(), "data", "guided-notes-overwrite-"));
    const key = randomBytes(32).toString("base64");
    const store = new EncryptedGuidedNotesStore({ filePath: join(directory, "guided-notes.enc"), encodedKey: key });
    const original = {
      id: "existing-note", name: "原教材", sourceDocumentId: "encrypted-source", sourceTitle: "舊來源",
      importedAt: "2026-11-19T00:00:00.000Z",
      questions: [{ number: "1", text: "舊題目", questionLocation: { worksheetTitle: "舊表", cellAddress: "B2" }, answerArea: { questionNumber: "1", location: { worksheetTitle: "舊表", cellAddress: "G2" } } }],
    };
    await store.saveState({ revision: "old-revision", currentNote: original });
    let inUse = true;
    const harness = await setup({ store, activityUseGuard: { isInUse: () => inUse }, workbook: validWorkbook("新來源", "新題目") });
    const closeHarness = harness.close.bind(harness);
    harness.close = async () => { await closeHarness(); await rm(directory, { recursive: true, force: true }); };
    const before = await (await harness.request("/current")).json();
    const flow = await flowAndState(harness);
    const previewResponse = await validate(harness, flow.flowId, flow.state.revision);
    const { previewId } = await previewResponse.json() as { previewId: string };
    const blocked = await harness.request(`/import-previews/${previewId}/confirm`, { method: "POST", body: JSON.stringify({ name: "新教材" }) });
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({ code: "GUIDED_NOTES_IN_USE" });
    expect(await (await harness.request("/current")).json()).toEqual(before);
    inUse = false;
    const invalidName = await harness.request(`/import-previews/${previewId}/confirm`, { method: "POST", body: JSON.stringify({ name: "\n" }) });
    expect(invalidName.status).toBe(400);
    expect(await invalidName.json()).toMatchObject({ code: "INVALID_NAME" });
    expect(await (await harness.request("/current")).json()).toEqual(before);
    const success = await harness.request(`/import-previews/${previewId}/confirm`, { method: "POST", body: JSON.stringify({ name: "新教材" }) });
    expect(success.status).toBe(200);
    expect((await success.json()).currentNote).toMatchObject({ name: "新教材", sourceTitle: "新來源" });
  });
});
