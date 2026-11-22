import { describe, expect, it, vi } from "vitest";
import type { SafeIdentity } from "../../../src/shared/auth-contracts.js";
import type { BuzzerResultsExportRequest } from "../../../src/shared/buzzer-results-export-contracts.js";
import { BuzzerResultsExportService } from "../../../src/server/buzzer-activity/buzzer-results-export-service.js";
import type { BuzzerActivityService } from "../../../src/server/buzzer-activity/buzzer-activity-service.js";
import type { BuzzerRound } from "../../../src/server/buzzer-activity/activity-model.js";
import { makeActivityFixture, makeClassroomAggregate, makeRoundFixture } from "./buzzer-activity-fixtures.js";
import type { ClassroomAggregate } from "../../../src/server/guided-notes/encrypted-guided-notes-store.js";
import type { GoogleSheetsAuthorizationService } from "../../../src/server/buzzer-activity/google-sheets-authorization.js";
import type { GoogleSheetsWriter, GoogleSheetExportTarget, GoogleSheetCellValue } from "../../../src/server/guided-notes/google-sheets-writer.js";
import type { PendingExportTarget } from "../../../src/server/buzzer-activity/activity-model.js";

const teacher: SafeIdentity = { accountId: "T001", name: "合成老師", role: "teacher", groupId: null };

function makeContext(options: { submitBatch?: () => Promise<{ settlement: "applied" | "rejected" | "unknown"; status?: number }>; responseWaitMs?: number } = {}) {
  const aggregate = makeClassroomAggregate();
  const activity = makeActivityFixture();
  activity.phase = "round-ended";
  activity.revision = "ended-revision";
  activity.usedQuestionNumbers = ["1", "2", "3"];
  const round: BuzzerRound = makeRoundFixture(["1", "2", "3"]);
  round.status = "ended";
  round.endedAt = "2026-11-20T00:01:00.000Z";
  activity.currentRoundId = round.id;
  round.submissions = [{
    id: "submission-winner", operationId: "submit-1", roundId: round.id, questionNumber: "1", groupCode: "G01",
    answerText: "答案第一行\n答案第二行+公式=50%", receivedAt: "2026-11-20T00:00:10.000Z", receiveSequence: 1,
    remainingTimeAtReceiveMs: 50_000, successfulCountSnapshot: 0, status: "submitted", recalledAt: null, returnedAt: null,
  }];
  activity.rounds = [round];
  aggregate.activities = [activity];
  aggregate.guidedNotesState.currentNote!.questions = aggregate.guidedNotesState.currentNote!.questions.slice(0, 2);

  let current = structuredClone(aggregate) as ClassroomAggregate;
  const coordinator = { run: async <T>(operation: () => Promise<T>) => operation() };
  const store = { saveAggregate: async (next: ClassroomAggregate) => { current = structuredClone(next); } };
  const activityService = {
    groups: ["G01", "G02"],
    coordinator,
    store,
    readAggregate: async () => structuredClone(current),
    getCurrentActivity: async () => current.activities.find((candidate) => (candidate as { id?: string }).id === current.currentActivityId) ?? null,
  } as unknown as BuzzerActivityService;
  const cellValues = new Map(activity.sourceSnapshot!.mappings.map((mapping) => [mapping.questionNumber, mapping.placeholder]));
  let currentTargets: PendingExportTarget[] = [];
  const preflight = vi.fn(async (_token: string, _fileId: string, targets: GoogleSheetExportTarget[]) => ({
    targets: (currentTargets = targets.map((target) => ({
      questionNumber: target.questionNumber,
      worksheetTitle: target.mapping.worksheetTitle,
      cellAddress: target.mapping.cellAddress,
      preflightValue: cellValues.get(target.questionNumber) ?? target.mapping.placeholder,
      desiredValue: target.desiredValue,
      isPlaceholder: target.isPlaceholder,
    }))),
    requests: currentTargets.filter((target) => target.preflightValue !== target.desiredValue).map(() => ({ updateCells: { range: { sheetId: 2, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 1, endColumnIndex: 2 }, rows: [], fields: "userEnteredValue" as const } })),
    unchangedResultCount: currentTargets.filter((target) => !target.isPlaceholder && target.preflightValue === target.desiredValue).length,
  }));
  const submitBatch = vi.fn(async (..._args: Parameters<GoogleSheetsWriter["submitBatch"]>) => {
    const outcome = options.submitBatch ? await options.submitBatch() : { settlement: "applied" as const, status: 200 };
    if (outcome.settlement === "applied") for (const target of currentTargets) cellValues.set(target.questionNumber, target.desiredValue);
    return outcome;
  });
  const readTargetCells = vi.fn(async (_token: string, _fileId: string, mappings: Array<{ questionNumber: string }>): Promise<GoogleSheetCellValue[]> => {
    const plannedByQuestion = new Map(currentTargets.map((target) => [target.questionNumber, target.desiredValue]));
    return mappings.map((mapping) => {
      const value = plannedByQuestion.get(mapping.questionNumber);
      return value === undefined ? { kind: "empty" } : { kind: "string", value };
    });
  });
  const writer = { preflight, submitBatch, readTargetCells } as unknown as GoogleSheetsWriter;
  const authorization = { getActiveBinding: async () => ({ accessToken: "synthetic-access-token" }) } as unknown as GoogleSheetsAuthorizationService;
  const service = new BuzzerResultsExportService({ activities: activityService, authorization, writer, responseWaitMs: options.responseWaitMs, now: () => Date.parse("2026-11-20T00:02:00.000Z") });
  return {
    service,
    preflight,
    submitBatch,
    readTargetCells,
    read: () => structuredClone(current),
    setPhase(phase: string) { (current.activities[0] as { phase: string }).phase = phase; },
    setNoStartedResults() {
      const activity = current.activities[0] as { phase: string; currentRoundId: string | null; finalizedAt: string | null; usedQuestionNumbers: string[]; rounds: unknown[] };
      activity.phase = "finished";
      activity.currentRoundId = null;
      activity.finalizedAt = "2026-11-20T00:01:00.000Z";
      activity.usedQuestionNumbers = [];
      activity.rounds = [];
    },
    setSourceEvidenceComplete(complete: boolean) {
      (current.activities[0] as { sourceSnapshot: { complete: boolean } }).sourceSnapshot.complete = complete;
    },
    replaceWithSameSourceActivity() {
      const replacement = makeActivityFixture();
      replacement.id = "activity-replacement";
      replacement.revision = "replacement-revision";
      replacement.phase = "finished";
      replacement.finalizedAt = "2026-11-20T00:03:00.000Z";
      current = { ...current, currentActivityId: replacement.id, activities: [...current.activities, replacement] };
    },
    setWinner(answer: string | null, groupCode = "G01") {
      const activity = current.activities[0] as { revision: string; rounds: Array<{ submissions: Array<Record<string, unknown>> }> };
      activity.revision = `revision-${current.classroomRevision}`;
      activity.rounds[0]!.submissions = answer === null ? [] : [{
        id: "submission-winner-next", operationId: "submit-next", roundId: "round-synthetic", questionNumber: "1", groupCode,
        answerText: answer, receivedAt: "2026-11-20T00:00:20.000Z", receiveSequence: 2,
        remainingTimeAtReceiveMs: 40_000, successfulCountSnapshot: 0, status: "submitted", recalledAt: null, returnedAt: null,
      }];
    },
    restart() { return new BuzzerResultsExportService({ activities: activityService, authorization, writer, responseWaitMs: 0 }); },
  };
}

describe("BuzzerResultsExportService", () => {
  it("exports authoritative winner text and preserves unanswered placeholders, including multiline answers and leading-zero groups", async () => {
    const context = makeContext();
    const result = await context.service.exportResults(teacher, request("operation-one"));
    expect(result).toMatchObject({ writtenResultCount: 1, placeholderCount: 2, unchangedResultCount: 0, writeSettlement: "settled" });
    expect(context.preflight.mock.calls[0]![2].map((target) => target.desiredValue)).toEqual([
      "答案第一行\n答案第二行+公式=50%_G01", "$A2$", "$A3$",
    ]);
    expect(context.read().activities[0]).toMatchObject({
      exportState: { lastOperationId: "operation-one", completedOperationIds: ["operation-one"] },
    });
  });

  it("replays only the most recent completed operation without a second Google write", async () => {
    const context = makeContext();
    const first = await context.service.exportResults(teacher, request("operation-one"));
    const replay = await context.service.exportResults(teacher, request("operation-one"));
    expect(replay).toEqual(first);
    expect(context.submitBatch).toHaveBeenCalledTimes(1);
  });

  it("re-exports a replacement winner in place and expires an older completed operation", async () => {
    const context = makeContext();
    await context.service.exportResults(teacher, request("operation-a"));
    context.setWinner("replacement answer", "G02");
    const revision = (context.read().activities[0] as { revision: string }).revision;
    const second = await context.service.exportResults(teacher, request("operation-b", revision));
    expect(second).toMatchObject({ writtenResultCount: 1, placeholderCount: 2, unchangedResultCount: 0, writeSettlement: "settled" });
    await expect(context.service.exportResults(teacher, request("operation-a")))
      .rejects.toMatchObject({ code: "EXPORT_OPERATION_EXPIRED" });
    await expect(context.service.exportResults(teacher, request("operation-b", revision))).resolves.toEqual(second);
    expect(context.preflight).toHaveBeenCalledTimes(2);
    expect(context.submitBatch).toHaveBeenCalledTimes(2);
  });

  it("restores placeholders after recall and counts retained plus restored placeholder cells", async () => {
    const context = makeContext();
    await context.service.exportResults(teacher, request("operation-a"));
    context.setWinner(null);
    const revision = (context.read().activities[0] as { revision: string }).revision;
    const restored = await context.service.exportResults(teacher, request("operation-b", revision));
    expect(restored).toMatchObject({ writtenResultCount: 0, placeholderCount: 3, unchangedResultCount: 0 });
    expect(context.preflight.mock.calls[1]![2][0]!.desiredValue).toBe("$A1$");
    expect(context.submitBatch).toHaveBeenCalledTimes(2);
  });

  it("reports an unchanged valid answer without rewriting it", async () => {
    const context = makeContext();
    await context.service.exportResults(teacher, request("operation-a"));
    const repeated = await context.service.exportResults(teacher, request("operation-b"));
    expect(repeated).toMatchObject({ writtenResultCount: 0, placeholderCount: 2, unchangedResultCount: 1 });
    expect(context.submitBatch).toHaveBeenCalledTimes(1);
  });

  it("rejects a stale request and refuses to export before a round has ended", async () => {
    const context = makeContext();
    await expect(context.service.exportResults(teacher, { ...request("stale"), expectedRevision: "old-revision" }))
      .rejects.toMatchObject({ code: "STALE_ACTIVITY" });
    context.setPhase("preparing");
    await expect(context.service.exportResults(teacher, request("not-ended")))
      .rejects.toMatchObject({ code: "INVALID_PHASE" });
    expect(context.preflight).not.toHaveBeenCalled();
  });

  it("allows a fresh preflight after a definitive rejection", async () => {
    let batchCount = 0;
    const context = makeContext({ submitBatch: async () => {
      batchCount += 1;
      return batchCount === 1 ? { settlement: "rejected" as const, status: 400 } : { settlement: "applied" as const, status: 200 };
    } });
    await expect(context.service.exportResults(teacher, request("retry-after-rejection")))
      .rejects.toMatchObject({ code: "GOOGLE_UNAVAILABLE", writeSettlement: "settled" });
    expect(await context.service.getStatus(teacher)).toMatchObject({ writeSettlement: "settled" });
    const retried = await context.service.exportResults(teacher, request("retry-after-rejection"));
    expect(retried.writeSettlement).toBe("settled");
    expect(context.preflight).toHaveBeenCalledTimes(2);
    expect(context.submitBatch).toHaveBeenCalledTimes(2);
  });

  it("keeps every original placeholder for a finished activity with no started rounds", async () => {
    const context = makeContext();
    context.setNoStartedResults();
    const result = await context.service.exportResults(teacher, request("empty-result"));
    expect(result).toMatchObject({ writtenResultCount: 0, placeholderCount: 3, unchangedResultCount: 0, writeSettlement: "settled" });
    expect(context.submitBatch).not.toHaveBeenCalled();
  });

  it("fails the whole export when immutable original mapping evidence is incomplete", async () => {
    const context = makeContext();
    context.setSourceEvidenceComplete(false);
    await expect(context.service.exportResults(teacher, request("missing-evidence")))
      .rejects.toMatchObject({ code: "SOURCE_MAPPING_UNVERIFIED" });
    expect(context.preflight).not.toHaveBeenCalled();
  });

  it("keeps a matching read-back pending and blocks another write until the original batch settles", async () => {
    let settle!: (outcome: { settlement: "applied"; status: number }) => void;
    const context = makeContext({
      responseWaitMs: 0,
      submitBatch: () => new Promise((resolve) => { settle = resolve; }),
    });
    const result = await context.service.exportResults(teacher, request("pending-operation"));
    expect(result.writeSettlement).toBe("pending");
    expect(await context.service.getStatus(teacher)).toMatchObject({ writeSettlement: "pending", recoverableOperation: { operationId: "pending-operation" } });
    const afterRestart = context.restart();
    await expect(afterRestart.exportResults(teacher, request("pending-operation")))
      .resolves.toMatchObject({ writeSettlement: "pending" });
    expect(context.submitBatch).toHaveBeenCalledTimes(1);
    await expect(context.service.exportResults(teacher, request("overlapping-operation")))
      .rejects.toMatchObject({ code: "EXPORT_IN_PROGRESS", writeSettlement: "pending" });
    expect(context.preflight).toHaveBeenCalledTimes(1);

    settle({ settlement: "applied", status: 200 });
    for (let attempt = 0; attempt < 10 && (await context.service.getStatus(teacher)).writeSettlement === "pending"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(await context.service.getStatus(teacher)).toMatchObject({ writeSettlement: "settled" });
  });

  it("keeps a same-source pending operation read-only after activity or teacher replacement", async () => {
    let settle!: (outcome: { settlement: "applied"; status: number }) => void;
    const context = makeContext({ responseWaitMs: 0, submitBatch: () => new Promise((resolve) => { settle = resolve; }) });
    await context.service.exportResults(teacher, request("pending-operation"));
    const readBackCallsBeforeReplacement = context.readTargetCells.mock.calls.length;
    const otherTeacher: SafeIdentity = { accountId: "T002", name: "另一位合成老師", role: "teacher", groupId: null };
    expect(await context.service.getStatus(otherTeacher)).toMatchObject({ activityId: "activity-synthetic", writeSettlement: "pending", recoverableOperation: null });
    await expect(context.service.exportResults(otherTeacher, request("pending-operation")))
      .rejects.toMatchObject({ code: "EXPORT_IN_PROGRESS", writeSettlement: "pending" });
    expect(context.readTargetCells).toHaveBeenCalledTimes(readBackCallsBeforeReplacement);

    context.replaceWithSameSourceActivity();
    expect(await context.service.getStatus(teacher)).toMatchObject({
      activityId: "activity-replacement", writeSettlement: "pending", recoverableOperation: null,
    });
    const restarted = context.restart();
    await expect(restarted.exportResults(teacher, {
      activityId: "activity-replacement", expectedRevision: "replacement-revision", operationId: "new-operation",
    })).rejects.toMatchObject({ code: "EXPORT_IN_PROGRESS", writeSettlement: "pending" });
    expect(context.preflight).toHaveBeenCalledTimes(1);
    expect(context.submitBatch).toHaveBeenCalledTimes(1);
    expect(context.readTargetCells).toHaveBeenCalledTimes(readBackCallsBeforeReplacement);

    settle({ settlement: "applied", status: 200 });
    for (let attempt = 0; attempt < 10 && (await context.service.getStatus(teacher)).writeSettlement === "pending"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(await context.service.getStatus(teacher)).toMatchObject({ writeSettlement: "settled" });
  });

  it("replays the latest completed operation during a newer pending batch and expires older replays without Google calls", async () => {
    let batchNumber = 0;
    const context = makeContext({ responseWaitMs: 0, submitBatch: async () => {
      batchNumber += 1;
      return batchNumber < 3 ? { settlement: "applied" as const, status: 200 } : { settlement: "unknown" as const };
    } });

    const first = await context.service.exportResults(teacher, request("operation-a"));
    context.setWinner("替代答案 B", "G02");
    const revisionB = (context.read().activities[0] as { revision: string }).revision;
    const second = await context.service.exportResults(teacher, request("operation-b", revisionB));
    context.setWinner("替代答案 C", "G01");
    const revisionC = (context.read().activities[0] as { revision: string }).revision;
    context.readTargetCells.mockImplementationOnce(async () => {
      const lastPreflight = await context.preflight.mock.results.at(-1)!.value as { targets: PendingExportTarget[] };
      return lastPreflight.targets.map((target) => target.preflightValue === null
        ? { kind: "empty" }
        : { kind: "string", value: target.preflightValue });
    });
    await expect(context.service.exportResults(teacher, request("operation-c", revisionC)))
      .rejects.toMatchObject({ code: "EXPORT_OUTCOME_UNCONFIRMED", writeSettlement: "pending" });
    expect(await context.service.getStatus(teacher)).toMatchObject({ writeSettlement: "pending" });

    const preflightCalls = context.preflight.mock.calls.length;
    const batchCalls = context.submitBatch.mock.calls.length;
    const latestReplay = await context.service.exportResults(teacher, request("operation-b", revisionB));
    expect(latestReplay).toEqual({ ...second, writeSettlement: "pending" });
    await expect(context.service.exportResults(teacher, request("operation-a")))
      .rejects.toMatchObject({ code: "EXPORT_OPERATION_EXPIRED" });
    expect(context.preflight).toHaveBeenCalledTimes(preflightCalls);
    expect(context.submitBatch).toHaveBeenCalledTimes(batchCalls);
    expect(latestReplay).not.toEqual(first);
  });

  it("preserves a recall made during an in-flight export and uses it only for the next snapshot", async () => {
    let settle!: (outcome: { settlement: "applied"; status: number }) => void;
    let batches = 0;
    const context = makeContext({ responseWaitMs: 0, submitBatch: () => {
      batches += 1;
      return batches === 1
        ? new Promise((resolve) => { settle = resolve; })
        : Promise.resolve({ settlement: "applied" as const, status: 200 });
    } });
    const first = await context.service.exportResults(teacher, request("first-in-flight"));
    expect(first.writeSettlement).toBe("pending");
    context.setWinner(null);
    settle({ settlement: "applied", status: 200 });
    for (let attempt = 0; attempt < 10 && (await context.service.getStatus(teacher)).writeSettlement === "pending"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const afterLateResponse = context.read().activities[0] as { rounds: Array<{ submissions: unknown[] }>; exportState: { completedOperationIds: string[] } };
    expect(afterLateResponse.rounds[0]!.submissions).toHaveLength(0);
    expect(afterLateResponse.exportState.completedOperationIds).toContain("first-in-flight");
    const latestRevision = (context.read().activities[0] as { revision: string }).revision;
    const second = await context.service.exportResults(teacher, request("second-snapshot", latestRevision));
    expect(second).toMatchObject({ placeholderCount: 3, writtenResultCount: 0, writeSettlement: "settled" });
    expect(context.preflight.mock.calls[1]![2][0]!.desiredValue).toBe("$A1$");
    expect(context.submitBatch).toHaveBeenCalledTimes(2);
    for (let attempt = 0; attempt < 10 && (await context.service.getStatus(teacher)).writeSettlement === "pending"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(await context.service.getStatus(teacher)).toMatchObject({ writeSettlement: "settled" });
  });
});

function request(operationId: string, expectedRevision = "ended-revision"): BuzzerResultsExportRequest {
  return { activityId: "activity-synthetic", expectedRevision, operationId };
}
