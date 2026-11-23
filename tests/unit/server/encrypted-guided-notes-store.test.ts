import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtemp, open as openFile, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EncryptedGuidedNotesStore,
  GuidedNotesStorageError,
  type CurrentGuidedNotesRecord,
} from "../../../src/server/guided-notes/encrypted-guided-notes-store.js";
import { makeActivityFixture, makeClassroomAggregate, makeRoundFixture } from "./buzzer-activity-fixtures.js";
import { createRound } from "../../../src/server/buzzer-activity/activity-model.js";
import type { BuzzerActivityRecord } from "../../../src/server/buzzer-activity/activity-model.js";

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
      groupNumber: null,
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

async function writeLegacyEnvelope(payload: unknown, formatVersion: 1 | 2 | 3): Promise<void> {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  await writeFile(filePath, JSON.stringify({
    formatVersion,
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  }));
}

function makeVersion2Payload(note: CurrentGuidedNotesRecord, activities: ReturnType<typeof makeActivityFixture>[]): unknown {
  const { formatVersion: _formatVersion, pendingExports: _pendingExports, ...aggregate } = makeClassroomAggregate(note);
  return {
    ...aggregate,
    formatVersion: 2,
    activities: activities.map(({ sourceSnapshot: _sourceSnapshot, exportState: _exportState, ...activity }) => activity),
  };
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
      formatVersion: 3,
      guidedNotesState: { revision: "legacy-revision", currentNote: note },
      currentActivityId: null,
      activities: [],
      pendingExports: [],
    });
    expect(await readFile(filePath)).toEqual(legacyBytes);

    await store.saveAggregate({ ...aggregate, classroomRevision: "next-classroom-revision" });
    expect(JSON.parse(await readFile(filePath, "utf8"))).toMatchObject({ formatVersion: 3 });
    expect(await makeStore().readAggregate()).toMatchObject({
      formatVersion: 3,
      classroomRevision: "next-classroom-revision",
      guidedNotesState: { revision: "legacy-revision", currentNote: note },
    });
  });

  it("keeps the legacy payload untouched when its first version-3 write fails", async () => {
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

  it("migrates version-2 activities with their rounds and submissions and snapshots matching imported answer locations", async () => {
    const note = makeRecord();
    const activity = makeActivityFixture(note);
    const round = {
      ...makeRoundFixture(["1"]),
      status: "ended" as const,
      endedAt: "2026-11-20T00:01:00.000Z",
      submissions: [{
        id: "submission-1",
        operationId: "submission-operation-1",
        roundId: "round-synthetic",
        questionNumber: "1",
        groupCode: "G01",
        answerText: "合成答案",
        receivedAt: "2026-11-20T00:00:30.000Z",
        receiveSequence: 1,
        remainingTimeAtReceiveMs: 30_000,
        successfulCountSnapshot: 0,
        status: "submitted" as const,
        recalledAt: null,
        returnedAt: null,
      }],
    };
    activity.phase = "round-ended";
    activity.currentRoundId = round.id;
    activity.usedQuestionNumbers = ["1"];
    activity.rounds = [round];
    await writeLegacyEnvelope(makeVersion2Payload(note, [activity]), 2);

    const migrated = await makeStore().readAggregate();
    expect(migrated).toMatchObject({
      formatVersion: 3,
      currentActivityId: activity.id,
      pendingExports: [],
      guidedNotesState: { currentNote: note },
      activities: [{
        id: activity.id,
        phase: "round-ended",
        usedQuestionNumbers: ["1"],
        sourceSnapshot: {
          sourceDocumentId: note.sourceDocumentId,
          guidedNotesId: note.id,
          complete: true,
          mappings: [{ questionNumber: "1", worksheetTitle: "另一工作表", cellAddress: "B4", placeholder: "$A1$" }],
        },
        rounds: [{ submissions: [{ id: "submission-1", answerText: "合成答案" }] }],
      }],
    });

    await makeStore().saveAggregate(migrated);
    expect(JSON.parse(await readFile(filePath, "utf8"))).toMatchObject({ formatVersion: 3 });
    await expect(makeStore().readAggregate()).resolves.toMatchObject({
      currentActivityId: activity.id,
      activities: [{ rounds: [{ submissions: [{ id: "submission-1" }] }] }],
    });
  });

  it("preserves a source-document pending write across restart and same-source activity replacement", async () => {
    const note = makeRecord();
    const activity = makeActivityFixture(note);
    await writeLegacyEnvelope(makeVersion2Payload(note, [activity]), 2);
    const store = makeStore();
    const migrated = await store.readAggregate();
    const pending = {
      sourceDocumentId: note.sourceDocumentId,
      operationId: "export-operation-1",
      activityId: activity.id,
      expectedRevision: activity.revision,
      teacherIdentity: "teacher:T001",
      createdAt: "2026-11-20T00:02:00.000Z",
      targetValues: [{
        questionNumber: "1",
        worksheetTitle: "另一工作表",
        cellAddress: "B4",
        preflightValue: "$A1$",
        desiredValue: "合成答案_G01",
        isPlaceholder: false,
      }],
      summary: { exportedAt: "2026-11-20T00:02:00.000Z", writtenResultCount: 1, placeholderCount: 0, unchangedResultCount: 0 },
      readBackStatus: "unchecked",
      writeSettlement: "pending",
    };
    await store.saveAggregate({ ...migrated, pendingExports: [pending] } as never);

    const afterRestart = await makeStore().readAggregate();
    const originalActivity = afterRestart.activities[0] as BuzzerActivityRecord;
    const replacement = { ...originalActivity, id: "activity-replacement", revision: "replacement-revision" };
    await makeStore().saveAggregate({
      ...afterRestart,
      currentActivityId: replacement.id,
      activities: [originalActivity, replacement],
    });

    await expect(makeStore().readAggregate()).resolves.toMatchObject({
      formatVersion: 3,
      currentActivityId: "activity-replacement",
      pendingExports: [pending],
      activities: [{ id: activity.id }, { id: "activity-replacement" }],
    });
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

  it("round-trips group membership in the encrypted note and activity snapshot without changing v3", async () => {
    const note = makeRecord();
    note.questions = [
      note.questions[0]!,
      {
        ...note.questions[0]!,
        number: "2",
        text: "第二個合成題目",
        groupNumber: "7",
        questionLocation: { worksheetTitle: "工作表", cellAddress: "AA13" },
        answerArea: {
          questionNumber: "2",
          location: { worksheetTitle: "另一工作表", cellAddress: "B5" },
        },
      },
    ].map((question) => ({ ...question, groupNumber: "7" }));
    const activity = makeActivityFixture(note);
    const transition = createRound(activity, ["1", "2"], 1, Date.parse("2026-11-20T00:00:00.000Z"));
    const receivedAt = "2026-11-20T00:00:01.000Z";
    transition.round.submissions = ["1", "2"].map((questionNumber, index) => ({
      id: `group-submission-${index + 1}`,
      operationId: "group-submission-operation",
      roundId: transition.round.id,
      questionNumber,
      groupCode: "G01",
      answerText: `題組答案 ${questionNumber}`,
      receivedAt,
      receiveSequence: 1,
      receiveOrder: 1,
      remainingTimeAtReceiveMs: 59_000,
      successfulCountSnapshot: 0,
      status: "submitted" as const,
      recalledAt: null,
      returnedAt: null,
    }));
    transition.round.operations = [{
      operationId: "group-submission-operation",
      groupCode: "G01",
      roundId: transition.round.id,
      receivedAt,
      receiveSequence: 1,
      receiveOrder: 1,
      remainingTimeAtReceiveMs: 59_000,
      requestFingerprint: "synthetic-group-fingerprint",
      questionNumbers: ["1", "2"],
      result: [
        { questionNumber: "1", status: "accepted" },
        { questionNumber: "2", status: "accepted" },
      ],
    }];
    transition.activity.rounds = [transition.round];
    const aggregate = makeClassroomAggregate(note);
    aggregate.currentActivityId = transition.activity.id;
    aggregate.activities = [transition.activity];
    const store = makeStore();

    await store.saveAggregate(aggregate);
    const restored = await store.readAggregate();

    expect(restored.formatVersion).toBe(3);
    expect(restored.guidedNotesState.currentNote?.questions.map((question) => question.groupNumber)).toEqual(["7", "7"]);
    const restoredActivity = restored.activities[0] as BuzzerActivityRecord;
    expect(restoredActivity.questionSnapshot.map((question) => question.groupNumber)).toEqual(["7", "7"]);
    expect(restoredActivity.rounds[0]!.submissions.map((submission) => [submission.questionNumber, submission.answerText, submission.receivedAt])).toEqual([
      ["1", "題組答案 1", receivedAt], ["2", "題組答案 2", receivedAt],
    ]);
    expect(await readFile(filePath, "utf8")).not.toContain("題組答案 1");
  });

  it("reads missing group metadata in legacy v3 records as standalone questions", async () => {
    const note = makeRecord();
    note.questions = note.questions.map(({ groupNumber: _groupNumber, ...question }) => question);
    const activity = makeActivityFixture(note);
    activity.questionSnapshot = activity.questionSnapshot.map(({ groupNumber: _groupNumber, ...question }) => question);
    const aggregate = makeClassroomAggregate(note);
    aggregate.currentActivityId = activity.id;
    aggregate.activities = [activity];
    await writeLegacyEnvelope(aggregate, 3);

    const restored = await makeStore().readAggregate();

    expect(restored.guidedNotesState.currentNote?.questions[0]?.groupNumber).toBeNull();
    expect((restored.activities[0] as BuzzerActivityRecord).questionSnapshot[0]?.groupNumber).toBeNull();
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
      fileOperations: { rename: vi.fn(async () => { throw Object.assign(new Error("synthetic rename failure"), { code: "EIO" }); }) },
    });

    await expect(failingStore.save(makeRecord("replacement")))
      .rejects.toMatchObject({ name: "GuidedNotesStorageError", operation: "rename", code: "EIO" } satisfies Partial<GuidedNotesStorageError>);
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

  it("retries a controlled transient replacement lock sequence", async () => {
    const operations: string[] = [];
    const temporaryHandle = {
      writeFile: vi.fn(async () => { operations.push("writeFile"); }),
      sync: vi.fn(async () => { operations.push("sync"); }),
      close: vi.fn(async () => { operations.push("close"); }),
    } as unknown as Awaited<ReturnType<typeof openFile>>;
    const rename = vi.fn(async () => {
      operations.push("rename");
      if (rename.mock.calls.length < 3) throw Object.assign(new Error("synthetic transient replace lock"), { code: "EPERM" });
    });
    const store = makeStore({
      fileOperations: {
        mkdir: vi.fn(async () => { operations.push("mkdir"); }) as NonNullable<StoreOptions["fileOperations"]>["mkdir"],
        open: vi.fn(async () => { operations.push("open"); return temporaryHandle; }),
        rename,
        unlink: vi.fn(async () => { operations.push("unlink"); }),
      },
    });

    await store.save(makeRecord("retry-success", "controlled retry"));

    expect(rename).toHaveBeenCalledTimes(3);
    expect(operations).toEqual(["mkdir", "open", "writeFile", "sync", "close", "rename", "rename", "rename"]);
  });

  it("preserves the encrypted file and removes the temp file after transient rename retries are exhausted", async () => {
    const store = makeStore();
    const original = makeRecord("before-retry-exhaustion", "必須保留的原始資料");
    await store.save(original);
    const before = await readFile(filePath);
    const rename = vi.fn(async () => {
      throw Object.assign(new Error("synthetic transient replace lock"), { code: "EPERM" });
    });
    const failingStore = makeStore({ fileOperations: { rename } });

    await expect(failingStore.save(makeRecord("retry-exhaustion", "不可覆蓋原始資料")))
      .rejects.toMatchObject({ name: "GuidedNotesStorageError", operation: "rename", code: "EPERM" } satisfies Partial<GuidedNotesStorageError>);

    expect(rename).toHaveBeenCalledTimes(6);
    expect(await readFile(filePath)).toEqual(before);
    await expect(store.read()).resolves.toEqual(original);
    expect(await readdir(temporaryDirectory)).toEqual(["guided-notes.enc"]);
  });

  it("round-trips repeated encrypted replacements without leaving temporary files", async () => {
    const store = makeStore();
    for (let index = 0; index < 24; index += 1) {
      const record = makeRecord(`round-trip-${index}`, `第 ${index} 次加密儲存`);
      await store.save(record);
      await expect(store.read()).resolves.toEqual(record);
      expect(await readdir(temporaryDirectory)).toEqual(["guided-notes.enc"]);
    }
  });

  it("repeats version-2 migration and atomic version-3 replacement", async () => {
    const store = makeStore();
    for (let index = 0; index < 12; index += 1) {
      const note = makeRecord(`migration-${index}`, `遷移題目 ${index}`);
      const activity = makeActivityFixture(note);
      await writeLegacyEnvelope(makeVersion2Payload(note, [activity]), 2);

      const migrated = await store.readAggregate();
      expect(migrated).toMatchObject({
        formatVersion: 3,
        guidedNotesState: { currentNote: note },
        activities: [{
          id: activity.id,
          sourceSnapshot: {
            sourceDocumentId: note.sourceDocumentId,
            guidedNotesId: note.id,
            complete: true,
            mappings: [{ questionNumber: "1", worksheetTitle: "另一工作表", cellAddress: "B4", placeholder: "$A1$" }],
          },
        }],
      });
      await store.saveAggregate(migrated);
      await expect(store.readAggregate()).resolves.toMatchObject({
        formatVersion: 3,
        guidedNotesState: { currentNote: note },
        activities: [{ id: activity.id, sourceSnapshot: { guidedNotesId: note.id, complete: true } }],
      });
      expect(await readdir(temporaryDirectory)).toEqual(["guided-notes.enc"]);
    }
  });
});



