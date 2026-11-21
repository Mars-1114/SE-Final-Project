import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtemp, open as openFile, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EncryptedGuidedNotesStore,
  GuidedNotesStorageError,
  type CurrentGuidedNotesRecord,
} from "../../../src/server/guided-notes/encrypted-guided-notes-store.js";

let temporaryDirectory = "";
let filePath = "";
let key = "";

function makeRecord(id = "note-1", text = "合成題目"): CurrentGuidedNotesRecord {
  return {
    id,
    name: "單元一",
    sourceDocumentId: "synthetic-document-id",
    sourceTitle: "合成來源",
    importedAt: "2026-11-19T00:00:00.000Z",
    questions: [{
      number: "1",
      text,
      questionLocation: { worksheetTitle: "工作表", cellAddress: "AA12" },
      answerArea: {
        questionNumber: "1",
        location: { worksheetTitle: "另一工作表", cellAddress: "B4" },
      },
    }],
  };
}

type StoreOptions = NonNullable<ConstructorParameters<typeof EncryptedGuidedNotesStore>[0]>;
function makeStore(options: Pick<StoreOptions, "encodedKey" | "fileOperations"> = {}) {
  return new EncryptedGuidedNotesStore({ filePath, encodedKey: options.encodedKey ?? key, fileOperations: options.fileOperations });
}

beforeEach(async () => {
  temporaryDirectory = await mkdtemp(join(process.cwd(), "data", "guided-notes-store-"));
  filePath = join(temporaryDirectory, "guided-notes.enc");
  key = randomBytes(32).toString("base64");
});

afterEach(async () => {
  await rm(temporaryDirectory, { recursive: true, force: true });
});

describe("EncryptedGuidedNotesStore", () => {
  it("reads a version-1 notes payload without rewriting it and upgrades atomically on the next successful aggregate write", async () => {
    const note = makeRecord();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify({ revision: "legacy-revision", currentNote: note }), "utf8"),
      cipher.final(),
    ]);
    const legacyEnvelope = {
      formatVersion: 1,
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };
    await writeFile(filePath, JSON.stringify(legacyEnvelope));
    const legacyBytes = await readFile(filePath);
    const store = makeStore();

    const aggregate = await store.readAggregate();
    expect(aggregate).toMatchObject({
      formatVersion: 2,
      guidedNotesState: { revision: "legacy-revision", currentNote: note },
      currentActivityId: null,
      activities: [],
    });
    expect(await readFile(filePath)).toEqual(legacyBytes);

    await store.saveAggregate({ ...aggregate, classroomRevision: "next-classroom-revision" });
    expect(JSON.parse(await readFile(filePath, "utf8"))).toMatchObject({ formatVersion: 2 });
    expect(await makeStore().readAggregate()).toMatchObject({
      formatVersion: 2,
      classroomRevision: "next-classroom-revision",
      guidedNotesState: { revision: "legacy-revision", currentNote: note },
    });
  });

  it("keeps the legacy payload untouched when its first version-2 write fails", async () => {
    const note = makeRecord();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify({ revision: "legacy-revision", currentNote: note }), "utf8"),
      cipher.final(),
    ]);
    const legacyEnvelope = {
      formatVersion: 1,
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };
    await writeFile(filePath, JSON.stringify(legacyEnvelope));
    const before = await readFile(filePath);
    const failingStore = makeStore({
      fileOperations: { rename: vi.fn(async () => { throw new Error("synthetic rename failure"); }) },
    });

    const aggregate = await failingStore.readAggregate();
    await expect(failingStore.saveAggregate({ ...aggregate, classroomRevision: "must-not-commit" }))
      .rejects.toBeInstanceOf(GuidedNotesStorageError);
    expect(await readFile(filePath)).toEqual(before);
    expect(await makeStore().readState()).toMatchObject({ revision: "legacy-revision", currentNote: note });
    expect(await readdir(temporaryDirectory)).toEqual(["guided-notes.enc"]);
  });

  it("returns an empty state for a missing file and persists an encrypted empty state", async () => {
    const store = makeStore();
    await expect(store.read()).resolves.toBeNull();
    await expect(store.readState()).resolves.toMatchObject({ revision: "initial-empty-state", currentNote: null });

    await store.save(null);
    await expect(store.read()).resolves.toBeNull();
    const envelope = JSON.parse(await readFile(filePath, "utf8")) as { ciphertext: string };
    expect(envelope.ciphertext.length).toBeGreaterThan(0);
    expect(await readdir(temporaryDirectory)).toEqual(["guided-notes.enc"]);
  });

  it("persists opaque revisions for note and empty states across restart", async () => {
    const store = makeStore();
    const initial = await store.readState();
    const imported = { revision: "opaque-note-revision", currentNote: makeRecord() };
    await store.saveState(imported);
    const afterImport = await makeStore().readState();
    expect(afterImport).toEqual(imported);
    const deleted = { revision: "opaque-empty-revision", currentNote: null };
    await store.saveState(deleted);
    expect(await makeStore().readState()).toEqual(deleted);
    expect(new Set([initial.revision, afterImport.revision, deleted.revision]).size).toBe(3);
  });

  it("round-trips the note without exposing plaintext and uses a fresh IV for each save", async () => {
    const store = makeStore();
    const record = makeRecord();
    await store.save(record);
    await expect(store.read()).resolves.toEqual(record);
    const first = JSON.parse(await readFile(filePath, "utf8")) as { iv: string; ciphertext: string };
    const firstFile = await readFile(filePath, "utf8");
    expect(firstFile).not.toContain(record.name);
    expect(firstFile).not.toContain(record.questions[0]!.text);
    expect(firstFile).not.toContain(record.sourceDocumentId);

    await store.save(record);
    const second = JSON.parse(await readFile(filePath, "utf8")) as { iv: string; ciphertext: string };
    expect(second.iv).not.toBe(first.iv);
    expect(second.ciphertext).not.toBe("");
  });

  it("rejects malformed keys and does not replace an existing note", async () => {
    const store = makeStore();
    const record = makeRecord();
    await store.save(record);
    const before = await readFile(filePath);

    await expect(makeStore({ encodedKey: "not-base64" }).save(makeRecord("replacement")))
      .rejects.toBeInstanceOf(GuidedNotesStorageError);
    await expect(makeStore({ encodedKey: randomBytes(16).toString("base64") }).read())
      .rejects.toBeInstanceOf(GuidedNotesStorageError);
    expect(await readFile(filePath)).toEqual(before);
  });

  it("fails closed on an incorrect key without modifying the encrypted record", async () => {
    const store = makeStore();
    await store.save(makeRecord());
    const before = await readFile(filePath);

    await expect(makeStore({ encodedKey: randomBytes(32).toString("base64") }).read())
      .rejects.toBeInstanceOf(GuidedNotesStorageError);
    expect(await readFile(filePath)).toEqual(before);
  });

  it("rejects a tampered authentication tag and malformed envelope", async () => {
    const store = makeStore();
    await store.save(makeRecord());
    const envelope = JSON.parse(await readFile(filePath, "utf8")) as Record<string, unknown>;
    envelope.authTag = Buffer.alloc(16).toString("base64");
    await writeFile(filePath, JSON.stringify(envelope));
    await expect(store.read()).rejects.toBeInstanceOf(GuidedNotesStorageError);

    await writeFile(filePath, "not-json");
    await expect(store.read()).rejects.toBeInstanceOf(GuidedNotesStorageError);
  });

  it("serializes concurrent writes and reads back one complete latest record", async () => {
    const store = makeStore();
    const first = makeRecord("first", "第一題");
    const second = makeRecord("second", "第二題");

    await Promise.all([store.save(first), store.save(second)]);
    await expect(store.read()).resolves.toEqual(second);
  });

  it("preserves the existing file when the atomic rename fails and cleans up the temp file", async () => {
    const store = makeStore();
    const original = makeRecord();
    await store.save(original);
    const before = await readFile(filePath);
    const failingStore = makeStore({
      fileOperations: { rename: vi.fn(async () => { throw new Error("synthetic rename failure"); }) },
    });

    await expect(failingStore.save(makeRecord("replacement")))
      .rejects.toBeInstanceOf(GuidedNotesStorageError);
    expect(await readFile(filePath)).toEqual(before);
    expect(await readdir(temporaryDirectory)).toEqual(["guided-notes.enc"]);
  });

  it.each(["writeFile", "sync"] as const)("preserves the prior note and revision when temporary %s fails", async (failurePoint) => {
    const store = makeStore();
    await store.saveState({ revision: "before-failure", currentNote: makeRecord() });
    const before = await readFile(filePath);
    const failOperation = {
      open: (async (...args: Parameters<typeof openFile>) => {
        const handle = await openFile(...args);
        return new Proxy(handle, {
          get(target, property) {
            if (property === failurePoint) return async () => { throw new Error(`synthetic ${failurePoint} failure`); };
            const value = Reflect.get(target, property, target) as unknown;
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      }) as NonNullable<StoreOptions["fileOperations"]>["open"],
    };
    const failingStore = makeStore({ fileOperations: failOperation });
    await expect(failingStore.saveState({ revision: "must-not-commit", currentNote: makeRecord("replacement") }))
      .rejects.toBeInstanceOf(GuidedNotesStorageError);
    expect(await readFile(filePath)).toEqual(before);
    expect(await store.readState()).toMatchObject({ revision: "before-failure", currentNote: { id: "note-1" } });
    expect(await readdir(temporaryDirectory)).toEqual(["guided-notes.enc"]);
  });
});



