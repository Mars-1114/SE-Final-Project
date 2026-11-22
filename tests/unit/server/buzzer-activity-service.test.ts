import { describe, expect, it } from "vitest";
import type { SafeIdentity } from "../../../src/shared/auth-contracts.js";
import { ActivityClock } from "../../../src/server/buzzer-activity/activity-clock.js";
import { BuzzerActivityService, BuzzerActivityServiceError, type ClassroomAggregatePort } from "../../../src/server/buzzer-activity/buzzer-activity-service.js";
import { ClassroomMutationCoordinator } from "../../../src/server/classroom-mutation-coordinator.js";
import type { ClassroomAggregate } from "../../../src/server/guided-notes/encrypted-guided-notes-store.js";
import { makeClassroomAggregate } from "./buzzer-activity-fixtures.js";

const teacher: SafeIdentity = { accountId: "T001", name: "合成老師", role: "teacher", groupId: null };
const student = (groupId: string): SafeIdentity => ({ accountId: "S-" + groupId, name: "合成學生", role: "student", groupId });

function createService() {
  let aggregate = makeClassroomAggregate() as ClassroomAggregate;
  let monotonic = 0;
  let wall = Date.parse("2026-11-20T00:00:00.000Z");
  let saves = 0;
  let failNextSave = false;
  const store = {
    async readAggregate() { return structuredClone(aggregate); },
    async saveAggregate(next: ClassroomAggregate) {
      if (failNextSave) {
        failNextSave = false;
        throw new Error("synthetic atomic write failure");
      }
      aggregate = structuredClone(next);
      saves += 1;
    },
    async readState() { return structuredClone(aggregate.guidedNotesState); },
    async saveState(next: typeof aggregate.guidedNotesState) { aggregate.guidedNotesState = structuredClone(next); },
    async read() { return structuredClone(aggregate.guidedNotesState.currentNote); },
    async save(record: typeof aggregate.guidedNotesState.currentNote) {
      aggregate.guidedNotesState = { revision: "note-rev", currentNote: structuredClone(record) };
    },
  } satisfies ClassroomAggregatePort;
  const clock = new ActivityClock({
    nowMonotonic: () => monotonic,
    nowWall: () => wall,
    tickIntervalMs: 60_000,
  });
  const serviceCoordinator = new ClassroomMutationCoordinator();
  const service = new BuzzerActivityService({
    store,
    coordinator: serviceCoordinator,
    now: () => wall,
    nowMonotonic: () => monotonic,
    groups: ["G01", "G02"],
    clock,
  });
  return {
    service,
    coordinator: serviceCoordinator,
    clock,
    read: () => structuredClone(aggregate),
    getSaves: () => saves,
    setMono(value: number) { monotonic = value; },
    setWall(value: number) { wall = value; },
    failOneSave() { failNextSave = true; },
    async start(questions = ["1", "2", "3"]) {
      const before = await service.getCurrentActivity();
      const view = await service.startRound(teacher, {
        activityId: before!.id,
        expectedPhaseRevision: before!.phaseRevision,
        questionNumbers: questions,
        durationMinutes: 1,
      }, () => true);
      return view.activity!;
    },
  };
}

describe("BuzzerActivityService submissions", () => {
  it("returns a submitted or returned answer only to its owner in ended results", async () => {
    const context = createService();
    try {
      const started = await context.start(["1"]);
      const roundId = started.currentRoundId!;
      await context.service.submitAnswers(student("G01"), roundId, {
        activityId: started.id,
        operationId: "g01-private",
        answers: [{ questionNumber: "1", answer: "  G01 私人答案  " }],
      }, () => true);
      await context.service.submitAnswers(student("G02"), roundId, {
        activityId: started.id,
        operationId: "g02-winner",
        answers: [{ questionNumber: "1", answer: "G02 成功答案" }],
      }, () => true);
      const beforeReturn = await context.service.getCurrentView(teacher) as { activity: NonNullable<typeof started> };
      const returned = await context.service.returnAnswer(teacher, {
        activityId: started.id,
        expectedRevision: beforeReturn.activity.revision,
        roundId,
        questionNumber: "1",
        groupCode: "G01",
      }, () => true);
      const ended = await context.service.endRound(teacher, {
        activityId: started.id,
        expectedPhaseRevision: returned.activity!.phaseRevision,
      }, roundId, () => true);
      expect(ended.activity?.phase).toBe("round-ended");

      const g01View = await context.service.getCurrentView(student("G01")) as {
        role: "student";
        activity: { questions: Array<{ ownAnswer: unknown; winner: unknown }> };
      };
      const g02View = await context.service.getCurrentView(student("G02")) as {
        role: "student";
        activity: { questions: Array<{ ownAnswer: unknown; winner: unknown }> };
      };
      expect(g01View.activity.questions[0]).toMatchObject({
        ownAnswer: { questionNumber: "1", answer: "G01 私人答案", status: "returned" },
        winner: { questionNumber: "1", answer: "G02 成功答案", groupCode: "G02" },
      });
      expect(g02View.activity.questions[0]).toMatchObject({
        ownAnswer: { questionNumber: "1", answer: "G02 成功答案", status: "submitted" },
      });
      expect(JSON.stringify(g02View)).not.toContain("G01 私人答案");
      expect(JSON.stringify(g02View)).not.toMatch(/submittedGroupCounts|rank|remainingTimeAtReceiveMs/);
    } finally {
      context.service.dispose();
    }
  });

  it("commits partial batch outcomes atomically in display order and returns stable replays", async () => {
    const context = createService();
    try {
      const started = await context.start();
      const roundId = started.currentRoundId!;
      const initial = await context.service.submitAnswers(student("G01"), roundId, {
        activityId: started.id, operationId: "initial",
        answers: [{ questionNumber: "1", answer: "one" }, { questionNumber: "2", answer: "two" }],
      }, () => true);
      expect(initial.results.map((item) => item.status)).toEqual(["accepted", "accepted"]);
      const teacherView = await context.service.getCurrentView(teacher) as { role: "teacher"; activity: NonNullable<typeof started> };
      await context.service.returnAnswer(teacher, {
        activityId: started.id, expectedRevision: teacherView.activity.revision,
        roundId, questionNumber: "2", groupCode: "G01",
      }, () => true);
      const before = context.getSaves();
      const request = {
        activityId: started.id, operationId: "partial",
        answers: [
          { questionNumber: "3", answer: "three" },
          { questionNumber: "2", answer: "returned" },
          { questionNumber: "1", answer: "already submitted" },
        ],
      };
      const receipt = await context.service.submitAnswers(student("G01"), roundId, request, () => true);
      expect(receipt.results).toMatchObject([
        { questionNumber: "1", status: "rejected", code: "ANSWER_ALREADY_SUBMITTED" },
        { questionNumber: "2", status: "rejected", code: "ANSWER_RETURNED" },
        { questionNumber: "3", status: "accepted" },
      ]);
      expect(context.getSaves() - before).toBe(1);
      const after = context.read();
      const operations = (after.activities[0] as { rounds: Array<{ operations: unknown[]; submissions: Array<{ questionNumber: string }> }> }).rounds[0]!;
      expect(operations.operations).toHaveLength(2);
      expect(operations.submissions.filter((item) => item.questionNumber === "3")).toHaveLength(1);
      const replay = await context.service.submitAnswers(student("G01"), roundId, request, () => true);
      expect(replay).toEqual(receipt);
      expect(context.read()).toEqual(after);
      await expect(context.service.submitAnswers(student("G01"), roundId, {
        ...request, answers: [{ questionNumber: "3", answer: "different" }],
      }, () => true)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    } finally {
      context.service.dispose();
    }
  });

  it("settles a valid equal-tick pause before a student batch and lets a stale pause fail without closing admission", async () => {
    const paused = createService();
    try {
      const started = await paused.start(["1"]);
      const roundId = started.currentRoundId!;
      const request = { activityId: started.id, operationId: "at-cutoff", answers: [{ questionNumber: "1", answer: "answer" }] };
      const submission = paused.service.submitAnswers(student("G01"), roundId, request, () => true);
      const pause = paused.service.pauseRound(teacher, {
        activityId: started.id, expectedPhaseRevision: started.phaseRevision,
      }, roundId, () => true);
      await expect(pause).resolves.toMatchObject({ activity: { phase: "paused" } });
      await expect(submission).rejects.toMatchObject({ code: "SUBMISSION_CLOSED" });
    } finally {
      paused.service.dispose();
    }

    const stale = createService();
    try {
      const started = await stale.start(["1"]);
      const roundId = started.currentRoundId!;
      const request = { activityId: started.id, operationId: "eligible", answers: [{ questionNumber: "1", answer: "answer" }] };
      const submission = stale.service.submitAnswers(student("G01"), roundId, request, () => true);
      const pause = stale.service.pauseRound(teacher, {
        activityId: started.id, expectedPhaseRevision: "obsolete-phase",
      }, roundId, () => true);
      await expect(pause).rejects.toBeInstanceOf(BuzzerActivityServiceError);
      await expect(submission).resolves.toMatchObject({ results: [{ status: "accepted" }] });
      expect((await stale.service.getCurrentView(teacher) as { activity: { phase: string } }).activity.phase).toBe("rushing");
    } finally {
      stale.service.dispose();
    }
  });

  it("settles earlier accepted work before a queued pause without invalidating its phase revision", async () => {
    const context = createService();
    try {
      const started = await context.start(["1", "2", "3"]);
      const roundId = started.currentRoundId!;
      context.setMono(100);
      const submission = context.service.submitAnswers(student("G01"), roundId, {
        activityId: started.id, operationId: "before-pause", answers: [{ questionNumber: "1", answer: "accepted first" }],
      }, () => true);
      context.setMono(200);
      const pause = context.service.pauseRound(teacher, {
        activityId: started.id, expectedPhaseRevision: started.phaseRevision,
      }, roundId, () => true);
      await expect(submission).resolves.toMatchObject({ results: [{ status: "accepted" }] });
      await expect(pause).resolves.toMatchObject({ activity: { phase: "paused" } });
      const teacherView = await context.service.getCurrentView(teacher) as { activity: { revision: string; phaseRevision: string } };
      expect(teacherView.activity.revision).not.toBe(started.revision);
      expect(teacherView.activity.phaseRevision).not.toBe(started.phaseRevision);
    } finally {
      context.service.dispose();
    }
  });

  it("rejects a pause command replayed with an old phase revision after pause and continue", async () => {
    const context = createService();
    try {
      const started = await context.start(["1"]);
      const roundId = started.currentRoundId!;
      const paused = await context.service.pauseRound(teacher, {
        activityId: started.id, expectedPhaseRevision: started.phaseRevision,
      }, roundId, () => true);
      expect(paused.activity?.phase).toBe("paused");
      const continued = await context.service.continueRound(teacher, {
        activityId: started.id, expectedPhaseRevision: paused.activity!.phaseRevision,
      }, roundId, () => true);
      expect(continued.activity?.phase).toBe("rushing");
      await expect(context.service.pauseRound(teacher, {
        activityId: started.id, expectedPhaseRevision: started.phaseRevision,
      }, roundId, () => true)).rejects.toMatchObject({ code: "STALE_REVISION" });
      expect((await context.service.getCurrentView(teacher) as { activity: { phase: string } }).activity.phase).toBe("rushing");
    } finally {
      context.service.dispose();
    }
  });

  it("ignores an obsolete expiry after pause and continue rebases the deadline", async () => {
    const context = createService();
    try {
      const started = await context.start(["1"]);
      const roundId = started.currentRoundId!;
      const firstDeadline = context.clock.deadlineAt(roundId)!;
      for (const checkpointAt of [4_000, 8_000]) {
        context.setMono(checkpointAt);
        const checkpoint = context.clock.sampleForCheckpoint(roundId)!;
        context.clock.checkpointCommitted(roundId, checkpoint);
      }
      context.setMono(10_000);
      const paused = await context.service.pauseRound(teacher, {
        activityId: started.id, expectedPhaseRevision: started.phaseRevision,
      }, roundId, () => true);
      context.setMono(20_000);
      const continued = await context.service.continueRound(teacher, {
        activityId: started.id, expectedPhaseRevision: paused.activity!.phaseRevision,
      }, roundId, () => true);
      const rebasedDeadline = context.clock.deadlineAt(roundId)!;
      expect(rebasedDeadline).toBeGreaterThan(firstDeadline);

      context.setMono(firstDeadline);
      const expiry = context.service as unknown as { expireRound(activityId: string, roundId: string, phaseRevision: string): Promise<void> };
      await expiry.expireRound(started.id, roundId, started.phaseRevision);
      expect((await context.service.getCurrentActivity())?.phase).toBe("rushing");
      expect(context.clock.snapshot(roundId)?.remainingTimeMs).toBeGreaterThan(0);

      for (let checkpointAt = 24_000; checkpointAt <= 68_000; checkpointAt += 4_000) {
        context.setMono(checkpointAt);
        const checkpoint = context.clock.sampleForCheckpoint(roundId)!;
        context.clock.checkpointCommitted(roundId, checkpoint);
      }
      context.setMono(rebasedDeadline);
      const finalCheckpoint = context.clock.sampleForCheckpoint(roundId)!;
      expect(finalCheckpoint).toBe(0);
      context.clock.checkpointCommitted(roundId, finalCheckpoint);
      expect(context.clock.snapshot(roundId)?.remainingTimeMs).toBe(0);
      expect((await context.service.getCurrentActivity())?.phaseRevision).toBe(continued.activity!.phaseRevision);
      await expiry.expireRound(started.id, roundId, continued.activity!.phaseRevision);
      expect((await context.service.getCurrentActivity())?.phase).toBe("round-ended");
    } finally {
      context.service.dispose();
    }
  });

  it("revalidates the page session after an answer waits in the shared mutation queue", async () => {
    const context = createService();
    try {
      const started = await context.start(["1"]);
      const roundId = started.currentRoundId!;
      let releaseBlocker!: () => void;
      const blocker = context.coordinator.run(() => new Promise<void>((resolve) => { releaseBlocker = resolve; }));
      const before = context.read();
      let active = true;
      const submission = context.service.submitAnswers(student("G01"), roundId, {
        activityId: started.id, operationId: "revoked-in-queue", answers: [{ questionNumber: "1", answer: "不得寫入" }],
      }, () => active);
      await new Promise<void>((resolve) => setImmediate(resolve));
      active = false;
      releaseBlocker();
      await blocker;
      await expect(submission).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
      expect(context.read()).toEqual(before);
    } finally {
      context.service.dispose();
    }
  });

  it("uses the equal-time group-code order and admits the inclusive deadline but rejects later ingress", async () => {
    const context = createService();
    try {
      const started = await context.start(["1", "2", "3"]);
      const roundId = started.currentRoundId!;
      context.setMono(100);
      const g02 = context.service.submitAnswers(student("G02"), roundId, {
        activityId: started.id, operationId: "g02", answers: [{ questionNumber: "1", answer: "G02" }],
      }, () => true);
      const g01 = context.service.submitAnswers(student("G01"), roundId, {
        activityId: started.id, operationId: "g01", answers: [{ questionNumber: "1", answer: "G01" }],
      }, () => true);
      await Promise.all([g02, g01]);
      let current = await context.service.getCurrentView(teacher) as { activity: { rounds: Array<{ winners: Array<{ groupCode: string }>; submissions: Array<{ groupCode: string }> }> } };
      expect(current.activity.rounds[0]?.submissions.map((item) => item.groupCode)).toEqual(["G01", "G02"]);
      expect(current.activity.rounds[0]?.winners[0]?.groupCode).toBe("G01");

      const deadline = context.clock.deadlineAt(roundId)!;
      for (let checkpoint = 1; checkpoint <= 14; checkpoint += 1) {
        context.setMono(checkpoint * 4_000);
        const remaining = context.clock.sampleForCheckpoint(roundId)!;
        context.clock.checkpointCommitted(roundId, remaining);
      }
      context.setMono(deadline);
      const exact = await context.service.submitAnswers(student("G02"), roundId, {
        activityId: started.id, operationId: "inclusive-deadline", answers: [{ questionNumber: "2", answer: "cutoff" }],
      }, () => true);
      expect(exact.results).toMatchObject([{ questionNumber: "2", status: "accepted" }]);
      const beforeLate = context.read();
      context.setMono(deadline + 1);
      await expect(context.service.submitAnswers(student("G02"), roundId, {
        activityId: started.id, operationId: "after-deadline", answers: [{ questionNumber: "3", answer: "late" }],
      }, () => true)).rejects.toMatchObject({ code: "SUBMISSION_CLOSED" });
      expect(context.read()).toEqual(beforeLate);
    } finally {
      context.service.dispose();
    }
  });

  it("does not let a failed equal-time teacher save suppress an eligible student batch", async () => {
    const context = createService();
    try {
      const started = await context.start(["1"]);
      const roundId = started.currentRoundId!;
      context.failOneSave();
      const pause = context.service.pauseRound(teacher, {
        activityId: started.id, expectedPhaseRevision: started.phaseRevision,
      }, roundId, () => true);
      const submission = context.service.submitAnswers(student("G01"), roundId, {
        activityId: started.id, operationId: "after-failed-control", answers: [{ questionNumber: "1", answer: "still eligible" }],
      }, () => true);
      await expect(pause).rejects.toMatchObject({ code: "STORAGE_UNAVAILABLE" });
      await expect(submission).resolves.toMatchObject({ results: [{ status: "accepted" }] });
      expect((await context.service.getCurrentView(teacher) as { activity: { phase: string } }).activity.phase).toBe("rushing");
    } finally {
      context.service.dispose();
    }
  });

  it("keeps returned answers visible to the teacher and promotes the next ranked submission", async () => {
    const context = createService();
    try {
      const started = await context.start(["1"]);
      const roundId = started.currentRoundId!;
      await context.service.submitAnswers(student("G01"), roundId, {
        activityId: started.id, operationId: "g1", answers: [{ questionNumber: "1", answer: "G01" }],
      }, () => true);
      await context.service.submitAnswers(student("G02"), roundId, {
        activityId: started.id, operationId: "g2", answers: [{ questionNumber: "1", answer: "G02" }],
      }, () => true);
      const teacherView = await context.service.getCurrentView(teacher) as { activity: NonNullable<typeof started> };
      const returned = await context.service.returnAnswer(teacher, {
        activityId: started.id, expectedRevision: teacherView.activity.revision,
        roundId, questionNumber: "1", groupCode: "G01",
      }, () => true);
      expect(returned.activity?.rounds[0]?.winners).toEqual([
        { questionNumber: "1", answer: "G02", groupCode: "G02" },
      ]);
      expect(returned.activity?.rounds[0]?.submissions.map((item) => item.status)).toEqual(["returned", "submitted"]);
      expect(returned.activity?.summary.questions[0]).toMatchObject({ groupCount: 2, groupDenominator: 2, ratePercent: 100 });
    } finally {
      context.service.dispose();
    }
  });

  it("allows returning an answer from a prior round after activity finalization", async () => {
    const context = createService();
    try {
      const firstRound = await context.start(["1"]);
      const firstRoundId = firstRound.currentRoundId!;
      await context.service.submitAnswers(student("G01"), firstRoundId, {
        activityId: firstRound.id, operationId: "prior-leader", answers: [{ questionNumber: "1", answer: "第一順位" }],
      }, () => true);
      await context.service.submitAnswers(student("G02"), firstRoundId, {
        activityId: firstRound.id, operationId: "prior-runner", answers: [{ questionNumber: "1", answer: "第二順位" }],
      }, () => true);
      const afterFirstRound = await context.service.endRound(teacher, {
        activityId: firstRound.id, expectedPhaseRevision: firstRound.phaseRevision,
      }, firstRoundId, () => true);
      const preparation = await context.service.returnToPreparation(teacher, {
        activityId: firstRound.id, expectedPhaseRevision: afterFirstRound.activity!.phaseRevision,
      }, () => true);
      const secondRound = await context.service.startRound(teacher, {
        activityId: firstRound.id, expectedPhaseRevision: preparation.activity!.phaseRevision,
        questionNumbers: ["2"], durationMinutes: 1,
      }, () => true);
      const secondRoundId = secondRound.activity!.currentRoundId!;
      await expect(context.service.returnAnswer(teacher, {
        activityId: firstRound.id, expectedRevision: secondRound.activity!.revision,
        roundId: firstRoundId, questionNumber: "1", groupCode: "G01",
      }, () => true)).rejects.toMatchObject({ code: "INVALID_PHASE" });
      const afterSecondRound = await context.service.endRound(teacher, {
        activityId: firstRound.id, expectedPhaseRevision: secondRound.activity!.phaseRevision,
      }, secondRoundId, () => true);
      const readyToFinish = await context.service.returnToPreparation(teacher, {
        activityId: firstRound.id, expectedPhaseRevision: afterSecondRound.activity!.phaseRevision,
      }, () => true);
      const finished = await context.service.finishActivity(teacher, {
        activityId: firstRound.id, expectedPhaseRevision: readyToFinish.activity!.phaseRevision,
      }, () => true);
      const returned = await context.service.returnAnswer(teacher, {
        activityId: firstRound.id, expectedRevision: finished.activity!.revision,
        roundId: firstRoundId, questionNumber: "1", groupCode: "G01",
      }, () => true);
      expect(returned.activity?.phase).toBe("finished");
      expect(returned.activity?.rounds[0]?.winners).toEqual([
        { questionNumber: "1", answer: "第二順位", groupCode: "G02" },
      ]);
    } finally {
      context.service.dispose();
    }
  });
});
