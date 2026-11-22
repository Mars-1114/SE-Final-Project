import { describe, expect, it, vi } from "vitest";
import type { SafeIdentity } from "../../../src/shared/auth-contracts.js";
import type { BuzzerActivityRecord, BuzzerRound } from "../../../src/server/buzzer-activity/activity-model.js";
import { BuzzerResultsExportService } from "../../../src/server/buzzer-activity/buzzer-results-export-service.js";
import type { BuzzerActivityService } from "../../../src/server/buzzer-activity/buzzer-activity-service.js";
import { ClassroomMutationCoordinator } from "../../../src/server/classroom-mutation-coordinator.js";
import type { ClassroomAggregate } from "../../../src/server/guided-notes/encrypted-guided-notes-store.js";
import type { GoogleSheetsAuthorizationService } from "../../../src/server/buzzer-activity/google-sheets-authorization.js";
import type { GoogleSheetsWriter, GoogleSheetExportTarget, GoogleSheetCellValue, GoogleSheetsBatchOutcome } from "../../../src/server/guided-notes/google-sheets-writer.js";
import { makeActivityFixture, makeClassroomAggregate, makeRoundFixture } from "./buzzer-activity-fixtures.js";

const teacher: SafeIdentity = { accountId: "T001", name: "合成老師", role: "teacher", groupId: null };
const plannedValues: GoogleSheetCellValue[] = [
  { kind: "string", value: "答_G01" },
  { kind: "string", value: "$A2$" },
  { kind: "string", value: "$A3$" },
];

function recoveryService(
  readBack: () => Promise<GoogleSheetCellValue[]>,
  submit: () => Promise<GoogleSheetsBatchOutcome> = async () => ({ settlement: "unknown" }),
) {
  const aggregate = makeClassroomAggregate();
  const activity = makeActivityFixture() as BuzzerActivityRecord;
  activity.phase = "finished";
  activity.revision = "finished-revision";
  activity.currentRoundId = "round-synthetic";
  activity.finalizedAt = "2026-11-20T00:01:00.000Z";
  activity.usedQuestionNumbers = ["1", "2", "3"];
  const round: BuzzerRound = makeRoundFixture(["1", "2", "3"]) as unknown as BuzzerRound;
  round.status = "ended";
  round.endedAt = "2026-11-20T00:01:00.000Z";
  round.submissions = [{
    id: "winner", operationId: "submission-op", roundId: round.id, questionNumber: "1", groupCode: "G01", answerText: "答",
    receivedAt: "2026-11-20T00:00:10.000Z", receiveSequence: 1, remainingTimeAtReceiveMs: 50_000,
    successfulCountSnapshot: 0, status: "submitted", recalledAt: null, returnedAt: null,
  }];
  activity.rounds = [round];
  aggregate.activities = [activity];
  let current = structuredClone(aggregate) as ClassroomAggregate;
  const coordinator = new ClassroomMutationCoordinator();
  const store = { saveAggregate: async (next: ClassroomAggregate) => { current = structuredClone(next); } };
  const activities = {
    groups: ["G01", "G02"], coordinator, store,
    readAggregate: async () => structuredClone(current),
    getCurrentActivity: async () => current.activities[0],
  } as unknown as BuzzerActivityService;
  const preflight = vi.fn(async (_token: string, _fileId: string, targets: GoogleSheetExportTarget[]) => ({
    targets: targets.map((target) => ({
      questionNumber: target.questionNumber, worksheetTitle: target.mapping.worksheetTitle, cellAddress: target.mapping.cellAddress,
      preflightValue: target.mapping.placeholder, desiredValue: target.desiredValue, isPlaceholder: target.isPlaceholder,
    })),
    requests: [{ updateCells: { range: { sheetId: 1, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 1, endColumnIndex: 2 }, rows: [], fields: "userEnteredValue" as const } }],
    unchangedResultCount: 0,
  }));
  const submitBatch = vi.fn(submit);
  const writer = { preflight, submitBatch, readTargetCells: async () => readBack() } as unknown as GoogleSheetsWriter;
  const authorization = { getActiveBinding: async () => ({ accessToken: "synthetic-token" }) } as unknown as GoogleSheetsAuthorizationService;
  const service = new BuzzerResultsExportService({ activities, authorization, writer, responseWaitMs: 0 });
  return { service, preflight, submitBatch, current: () => structuredClone(current) };
}

describe("unresolved export recovery", () => {
  it.each([
    ["old", ["$A1$", "$A2$", "$A3$"].map((value) => ({ kind: "string" as const, value })), "old"],
    ["mixed", ["答_G01", "manual edit", "$A3$"].map((value) => ({ kind: "string" as const, value })), "mixed"],
    ["unreadable", null, "unreadable"],
  ] as const)("keeps %s read-back fenced and retries with reads only", async (_name, values, expectedStatus) => {
    const context = recoveryService(async () => {
      if (values === null) throw new Error("synthetic read failure");
      return [...values];
    });
    const request = { activityId: "activity-synthetic", expectedRevision: "finished-revision", operationId: "unresolved-operation" };
    await expect(context.service.exportResults(teacher, request)).rejects.toMatchObject({
      code: "EXPORT_OUTCOME_UNCONFIRMED", writeSettlement: "pending",
    });
    await expect(context.service.exportResults(teacher, request)).rejects.toMatchObject({
      code: "EXPORT_OUTCOME_UNCONFIRMED", writeSettlement: "pending",
    });
    expect(context.current().pendingExports[0]).toMatchObject({ readBackStatus: expectedStatus, writeSettlement: "pending" });
    expect(context.preflight).toHaveBeenCalledTimes(1);
    expect(context.submitBatch).toHaveBeenCalledTimes(1);
  });

  it("records matching planned values without releasing an unsettled batch", async () => {
    const context = recoveryService(async () => plannedValues);
    const result = await context.service.exportResults(teacher, {
      activityId: "activity-synthetic", expectedRevision: "finished-revision", operationId: "planned-operation",
    });
    expect(result.writeSettlement).toBe("pending");
    expect(context.current().pendingExports[0]).toMatchObject({ readBackStatus: "planned", writeSettlement: "pending" });
    expect(context.current().activities[0]).toMatchObject({ exportState: { completedOperationIds: ["planned-operation"] } });
  });

  it("does not confirm a planned literal when a formula produces the same displayed text", async () => {
    const context = recoveryService(async () => [
      { kind: "formula", value: '="答_G01"' },
      { kind: "string", value: "$A2$" },
      { kind: "string", value: "$A3$" },
    ]);
    await expect(context.service.exportResults(teacher, {
      activityId: "activity-synthetic", expectedRevision: "finished-revision", operationId: "formula-readback",
    })).rejects.toMatchObject({ code: "EXPORT_OUTCOME_UNCONFIRMED", writeSettlement: "pending" });
    expect(context.current().pendingExports[0]).toMatchObject({ readBackStatus: "mixed", writeSettlement: "pending" });
    expect(context.current().activities[0]).toMatchObject({ exportState: { completedOperationIds: [] } });
  });

  it.each([
    ["applied", { settlement: "applied", status: 200 } as const],
    ["rejected", { settlement: "rejected", status: 403 } as const],
  ])("prefers a definitive %s batch settlement that arrives during read-back", async (name, outcome) => {
    let finishReadBack!: (values: GoogleSheetCellValue[]) => void;
    let finishBatch!: (value: GoogleSheetsBatchOutcome) => void;
    let readStarted!: () => void;
    const readStartedPromise = new Promise<void>((resolve) => { readStarted = resolve; });
    const context = recoveryService(
      () => {
        readStarted();
        return new Promise((resolve) => { finishReadBack = resolve; });
      },
      () => new Promise((resolve) => { finishBatch = resolve; }),
    );
    const operation = context.service.exportResults(teacher, {
      activityId: "activity-synthetic", expectedRevision: "finished-revision", operationId: `${name}-during-read-back`,
    });

    await readStartedPromise;
    finishBatch(outcome);
    await expect.poll(() => context.current().pendingExports).toHaveLength(0);
    finishReadBack(outcome.settlement === "applied"
      ? plannedValues
      : ["$A1$", "$A2$", "$A3$"].map((value) => ({ kind: "string" as const, value })));

    if (outcome.settlement === "applied") {
      await expect(operation).resolves.toMatchObject({ operationId: `${name}-during-read-back`, writeSettlement: "settled" });
      expect(context.current().activities[0]).toMatchObject({ exportState: { completedOperationIds: [`${name}-during-read-back`] } });
    } else {
      await expect(operation).rejects.toMatchObject({ code: "GOOGLE_FILE_NOT_WRITABLE", writeSettlement: "settled" });
      expect(context.current().activities[0]).toMatchObject({ exportState: { completedOperationIds: [] } });
    }
  });

  it("returns the late settlement with the current document write restriction", async () => {
    let finishReadBack!: (values: GoogleSheetCellValue[]) => void;
    let finishBatch!: (value: GoogleSheetsBatchOutcome) => void;
    let readStarted!: () => void;
    const firstReadStarted = new Promise<void>((resolve) => { readStarted = resolve; });
    let readCount = 0;
    let submitCount = 0;
    const context = recoveryService(
      () => {
        readCount += 1;
        if (readCount === 1) {
          readStarted();
          return new Promise((resolve) => { finishReadBack = resolve; });
        }
        return Promise.resolve(["$A1$", "$A2$", "$A3$"].map((value) => ({ kind: "string" as const, value })));
      },
      () => {
        submitCount += 1;
        return submitCount === 1
          ? new Promise((resolve) => { finishBatch = resolve; })
          : Promise.resolve({ settlement: "unknown" as const });
      },
    );
    const firstOperation = context.service.exportResults(teacher, {
      activityId: "activity-synthetic", expectedRevision: "finished-revision", operationId: "first-late-operation",
    });
    await firstReadStarted;
    finishBatch({ settlement: "applied", status: 200 });
    await expect.poll(() => context.current().pendingExports).toHaveLength(0);

    await expect(context.service.exportResults(teacher, {
      activityId: "activity-synthetic", expectedRevision: "finished-revision", operationId: "next-operation",
    })).rejects.toMatchObject({ code: "EXPORT_OUTCOME_UNCONFIRMED", writeSettlement: "pending" });
    expect(context.current().pendingExports).toHaveLength(1);
    finishReadBack(plannedValues);

    await expect(firstOperation).resolves.toMatchObject({ operationId: "first-late-operation", writeSettlement: "pending" });
  });
});
