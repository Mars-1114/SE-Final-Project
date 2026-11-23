import { afterEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  EncryptedGuidedNotesStore,
  type CurrentGuidedNotesRecord,
  type CurrentGuidedNotesState,
  type CurrentGuidedNotesStore,
} from "../../src/server/guided-notes/encrypted-guided-notes-store.js";
import { createGuidedNotesHarness } from "./guided-notes-harness.js";

const harnesses: Awaited<ReturnType<typeof createGuidedNotesHarness>>[] = [];
async function setup(options: Parameters<typeof createGuidedNotesHarness>[0] = {}) {
  const harness = await createGuidedNotesHarness(options);
  harnesses.push(harness);
  return harness;
}
afterEach(async () => { await Promise.all(harnesses.splice(0).map((harness) => harness.close())); });

function cleanupSeededStore(harness: Awaited<ReturnType<typeof createGuidedNotesHarness>>, directory: string): void {
  const closeHarness = harness.close.bind(harness);
  harness.close = async () => {
    await closeHarness();
    await rm(directory, { recursive: true, force: true });
  };
}

function seedNote(): CurrentGuidedNotesRecord {
  const numbers = ["2", "9007199254740992", "9007199254740993"];
  return {
    id: "note-stable",
    name: "原名稱",
    sourceDocumentId: "encrypted-source-id",
    sourceTitle: "來源文件",
    importedAt: "2026-11-19T00:00:00.000Z",
    questions: numbers.map((number, index) => ({
      number,
      text: `題目${number}`,
      questionLocation: { worksheetTitle: `題目表${index}`, cellAddress: `B${index + 1}` },
      answerArea: { questionNumber: number, location: { worksheetTitle: `填答表${index}`, cellAddress: `G${index + 4}` } },
    })),
  };
}

function seedGroupedNote(): CurrentGuidedNotesRecord {
  const note = seedNote();
  return {
    ...note,
    questions: note.questions.map((question) => ({
      ...question,
      ...(question.number === "2" || question.number === "9007199254740992" ? { groupNumber: "8" } : { groupNumber: null }),
    })),
  };
}

function memoryStore(
  initialState: CurrentGuidedNotesState,
  afterRead?: (readCount: number) => Promise<void> | void,
): CurrentGuidedNotesStore & { inspect(): CurrentGuidedNotesState; getSaveCount(): number } {
  let state = structuredClone(initialState);
  let readCount = 0;
  let saveCount = 0;
  return {
    async readState() {
      const snapshot = structuredClone(state);
      readCount += 1;
      await afterRead?.(readCount);
      return snapshot;
    },
    async saveState(next) { saveCount += 1; state = structuredClone(next); },
    async read() { return structuredClone(state.currentNote); },
    async save(record) { await this.saveState({ revision: `memory-${saveCount + 1}`, currentNote: structuredClone(record) }); },
    inspect() { return structuredClone(state); },
    getSaveCount() { return saveCount; },
  };
}

async function seedStore() {
  const directory = await mkdtemp(join(process.cwd(), "data", "guided-notes-management-"));
  const store = new EncryptedGuidedNotesStore({ filePath: join(directory, "guided-notes.enc"), encodedKey: randomBytes(32).toString("base64") });
  await store.saveState({ revision: "seed-revision", currentNote: seedNote() });
  return { directory, store };
}

describe("Guided Notes management API", () => {
  it("deletes all group members together and rejects a partial deletion without changing note or revision", async () => {
    const seeded = await seedStore();
    await seeded.store.saveState({ revision: "grouped-revision", currentNote: seedGroupedNote() });
    const harness = await setup({ store: seeded.store });
    cleanupSeededStore(harness, seeded.directory);
    const before = await (await harness.request("/current")).json() as { revision: string; currentNote: { id: string; questions: Array<{ number: string }> } };

    const partial = await harness.request("/current/questions", {
      method: "DELETE",
      body: JSON.stringify({ expectedNoteId: before.currentNote.id, expectedRevision: before.revision, questionNumbers: ["2"] }),
    });
    expect(partial.status).toBe(400);
    expect(await partial.json()).toMatchObject({ code: "INVALID_QUESTION_SELECTION" });
    expect(await (await harness.request("/current")).json()).toEqual(before);

    const deleted = await harness.request("/current/questions", {
      method: "DELETE",
      body: JSON.stringify({ expectedNoteId: before.currentNote.id, expectedRevision: before.revision, questionNumbers: ["2", "9007199254740992"] }),
    });
    expect(deleted.status).toBe(200);
    const result = await deleted.json() as { currentNote: { questions: Array<{ number: string }> } };
    expect(result.currentNote.questions.map((question) => question.number)).toEqual(["9007199254740993"]);
    expect((await seeded.store.readState()).currentNote?.questions.map((question) => question.number)).toEqual(["9007199254740993"]);
  });

  it("refuses to remove the last complete group and explains whole-note deletion", async () => {
    const seeded = await seedStore();
    const note = seedGroupedNote();
    note.questions = note.questions.slice(0, 2);
    await seeded.store.saveState({ revision: "last-group-revision", currentNote: note });
    const harness = await setup({ store: seeded.store });
    cleanupSeededStore(harness, seeded.directory);
    const before = await (await harness.request("/current")).json() as { revision: string; currentNote: { id: string } };

    const response = await harness.request("/current/questions", {
      method: "DELETE",
      body: JSON.stringify({ expectedNoteId: before.currentNote.id, expectedRevision: before.revision, questionNumbers: ["2", "9007199254740992"] }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_QUESTION_SELECTION", error: expect.stringContaining("刪除整份 Guided Notes") });
    expect(await (await harness.request("/current")).json()).toEqual(before);
    expect((await seeded.store.readState()).revision).toBe(before.revision);
  });

  it("returns a revision-aware empty state before the first import", async () => {
    const harness = await setup();
    const response = await harness.request("/current");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ revision: "initial-empty-state", currentNote: null });
  });

  it("rejects a rename when the teacher session is replaced during the final state read", async () => {
    let harness!: Awaited<ReturnType<typeof setup>>;
    const initialState: CurrentGuidedNotesState = { revision: "seed-revision", currentNote: seedNote() };
    const store = memoryStore(initialState, (readCount) => {
      if (readCount === 3) {
        harness.sessions.replace("teacher:T001", { accountId: "T001", name: "教師", role: "teacher", groupId: null }, "44444444-4444-4444-8444-444444444444");
      }
    });
    harness = await setup({ store });
    const current = await (await harness.request("/current")).json() as { revision: string; currentNote: { id: string } };
    const before = store.inspect();

    const response = await harness.request("/current/name", {
      method: "PATCH",
      body: JSON.stringify({ expectedNoteId: current.currentNote.id, expectedRevision: current.revision, name: "不可提交" }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "SESSION_REPLACED" });
    expect(store.inspect()).toEqual(before);
    expect(store.getSaveCount()).toBe(0);
  });

  it("returns the full state DTO and supports rename with a fresh revision", async () => {
    const seeded = await seedStore();
    const harness = await setup({ store: seeded.store });
    cleanupSeededStore(harness, seeded.directory);
    const currentResponse = await harness.request("/current");
    const current = await currentResponse.json() as { revision: string; currentNote: { id: string; name: string; sourceTitle: string; questionCount: number; questions: Array<{ number: string; text: string }> } };
    expect(currentResponse.status).toBe(200);
    expect(current.currentNote).toMatchObject({ name: "原名稱", questionCount: 3 });
    expect(current.currentNote.questions.map((question) => question.number)).toEqual(["2", "9007199254740992", "9007199254740993"]);

    const renamedResponse = await harness.request("/current/name", {
      method: "PATCH", body: JSON.stringify({ expectedNoteId: current.currentNote.id, expectedRevision: current.revision, name: "  新名稱  " }),
    });
    const renamed = await renamedResponse.json() as typeof current;
    expect(renamedResponse.status).toBe(200);
    expect(renamed.revision).not.toBe(current.revision);
    expect(renamed.currentNote.name).toBe("新名稱");
    expect(await (await harness.request("/current")).json()).toEqual(renamed);

    const staleSameId = await harness.request("/current/name", {
      method: "PATCH", body: JSON.stringify({ expectedNoteId: current.currentNote.id, expectedRevision: current.revision, name: "過期名稱" }),
    });
    expect(staleSameId.status).toBe(409);
    expect(await staleSameId.json()).toMatchObject({ code: "STALE_CURRENT_NOTE" });
    expect(await (await harness.request("/current")).json()).toEqual(renamed);

    const hundred = "😀".repeat(100);
    const boundary = await harness.request("/current/name", {
      method: "PATCH", body: JSON.stringify({ expectedNoteId: renamed.currentNote.id, expectedRevision: renamed.revision, name: hundred }),
    });
    expect(boundary.status).toBe(200);
    const atBoundary = await boundary.json() as typeof current;
    expect(atBoundary.currentNote.name).toBe(hundred);

    const invalid = await harness.request("/current/name", {
      method: "PATCH", body: JSON.stringify({ expectedNoteId: atBoundary.currentNote.id, expectedRevision: atBoundary.revision, name: "x".repeat(101) }),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: "INVALID_NAME" });
  });

  it("deletes precisely the selected large decimal question and its answer-area metadata", async () => {
    const seeded = await seedStore();
    const harness = await setup({ store: seeded.store });
    cleanupSeededStore(harness, seeded.directory);
    const current = await (await harness.request("/current")).json() as { revision: string; currentNote: { id: string; questions: Array<{ number: string }> } };
    const deletedResponse = await harness.request("/current/questions", {
      method: "DELETE",
      body: JSON.stringify({ expectedNoteId: current.currentNote.id, expectedRevision: current.revision, questionNumbers: ["9007199254740992"] }),
    });
    const deleted = await deletedResponse.json() as { revision: string; currentNote: { questions: Array<{ number: string }> } };
    expect(deletedResponse.status).toBe(200);
    expect(deleted.currentNote.questions.map((question) => question.number)).toEqual(["2", "9007199254740993"]);
    const persisted = await seeded.store.readState();
    expect(persisted.currentNote?.questions.map((question) => question.answerArea.questionNumber)).toEqual(["2", "9007199254740993"]);
    expect(persisted.currentNote?.questions[1]?.answerArea.location).toEqual({ worksheetTitle: "填答表2", cellAddress: "G6" });
    const stale = await harness.request("/current/questions", {
      method: "DELETE", body: JSON.stringify({ expectedNoteId: current.currentNote.id, expectedRevision: current.revision, questionNumbers: ["2"] }),
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_CURRENT_NOTE" });
  });

  it.each([
    { questionNumbers: [] as string[] },
    { questionNumbers: ["2", "2"] },
    { questionNumbers: ["999"] },
    { questionNumbers: ["2", "9007199254740992", "9007199254740993"] },
  ])("rejects invalid, duplicate, foreign or all-question selections", async ({ questionNumbers }) => {
    const seeded = await seedStore();
    const harness = await setup({ store: seeded.store });
    cleanupSeededStore(harness, seeded.directory);
    const before = await (await harness.request("/current")).json() as { revision: string; currentNote: { id: string } };
    const response = await harness.request("/current/questions", {
      method: "DELETE", body: JSON.stringify({ expectedNoteId: before.currentNote.id, expectedRevision: before.revision, questionNumbers }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_QUESTION_SELECTION" });
    expect(await (await harness.request("/current")).json()).toEqual(before);
  });

  it("blocks protected mutations while in use, then allows deletion and persists the empty revision", async () => {
    const seeded = await seedStore();
    let inUse = true;
    const harness = await setup({ store: seeded.store, activityUseGuard: { isInUse: () => inUse } });
    cleanupSeededStore(harness, seeded.directory);
    const state = await (await harness.request("/current")).json() as { revision: string; currentNote: { id: string } };
    const protectedActions = [
      harness.request("/current/name", { method: "PATCH", body: JSON.stringify({ expectedNoteId: state.currentNote.id, expectedRevision: state.revision, name: "不應變更" }) }),
      harness.request("/current/questions", { method: "DELETE", body: JSON.stringify({ expectedNoteId: state.currentNote.id, expectedRevision: state.revision, questionNumbers: ["2"] }) }),
      harness.request("/current", { method: "DELETE", body: JSON.stringify({ expectedNoteId: state.currentNote.id, expectedRevision: state.revision }) }),
    ];
    for (const response of await Promise.all(protectedActions)) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "GUIDED_NOTES_IN_USE" });
    }
    expect(await (await harness.request("/current")).json()).toEqual(state);
    inUse = false;
    const deleted = await harness.request("/current", {
      method: "DELETE", body: JSON.stringify({ expectedNoteId: state.currentNote.id, expectedRevision: state.revision }),
    });
    const empty = await deleted.json() as { revision: string; currentNote: null };
    expect(deleted.status).toBe(200);
    expect(empty.currentNote).toBeNull();
    expect(empty.revision).not.toBe(state.revision);
    expect(await seeded.store.readState()).toEqual(empty);
  });

  it("serializes an activity start behind a note mutation in the shared coordinator", async () => {
    const seeded = await seedStore();
    let releaseGuard!: () => void;
    let onGuard!: () => void;
    const guardStarted = new Promise<void>((resolve) => { onGuard = resolve; });
    const guardRelease = new Promise<void>((resolve) => { releaseGuard = resolve; });
    let active = false;
    const harness = await setup({ store: seeded.store, activityUseGuard: { isInUse: async () => {
      onGuard();
      await guardRelease;
      return active;
    } } });
    cleanupSeededStore(harness, seeded.directory);
    const state = await (await harness.request("/current")).json() as { revision: string; currentNote: { id: string } };
    const rename = harness.request("/current/name", {
      method: "PATCH", body: JSON.stringify({ expectedNoteId: state.currentNote.id, expectedRevision: state.revision, name: "排序後改名" }),
    });
    await guardStarted;
    const activityStart = harness.service.coordinator.run(async () => { active = true; });
    releaseGuard();
    const renamed = await rename;
    expect(renamed.status).toBe(200);
    await activityStart;
    expect(active).toBe(true);
    const committed = await (await harness.request("/current")).json() as { currentNote: { name: string } };
    expect(committed.currentNote.name).toBe("排序後改名");
  });

  it("rejects stale target identity and revision without changing the stored note", async () => {
    const seeded = await seedStore();
    const harness = await setup({ store: seeded.store });
    cleanupSeededStore(harness, seeded.directory);
    const before = await (await harness.request("/current")).json() as { revision: string; currentNote: { id: string } };
    const stale = await harness.request("/current/name", {
      method: "PATCH", body: JSON.stringify({ expectedNoteId: "other-note", expectedRevision: before.revision, name: "不應儲存" }),
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_CURRENT_NOTE" });
    expect(await (await harness.request("/current")).json()).toEqual(before);
  });
});
