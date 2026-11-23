import { describe, expect, it } from "vitest";
import { BuzzerActivityModelError, createBuzzerActivity, createRound, isBuzzerActivityRecord } from "../../../src/server/buzzer-activity/activity-model.js";
import { makeGuidedNotesFixture, makeLegacySingleQuestionActivityFixture, makeQuestionGroupsGuidedNotesFixture } from "./buzzer-activity-fixtures.js";

describe("buzzer activity model", () => {
  it.each([undefined, null, [], ["1", "1"], ["999"], ["1", "2"]])(
    "rejects invalid question selections atomically: %s",
    (selection) => {
      const activity = createBuzzerActivity(makeGuidedNotesFixture(2));
      const used = createRound(activity, ["1"], 1);
      expect(() => createRound(used.activity, selection, 1)).toThrow(BuzzerActivityModelError);
      expect(used.activity.usedQuestionNumbers).toEqual(["1"]);
      expect(used.activity.phase).toBe("rushing");
    },
  );

  it.each([undefined, "", "1.5", 0, -1, 181, Number.MAX_SAFE_INTEGER])(
    "rejects invalid durations: %s",
    (duration) => {
      const activity = createBuzzerActivity(makeGuidedNotesFixture(1));
      expect(() => createRound(activity, ["1"], duration)).toThrow(BuzzerActivityModelError);
      expect(activity.usedQuestionNumbers).toEqual([]);
      expect(activity.phase).toBe("preparing");
    },
  );

  it("accepts the duration bounds and validates complete phase and round relationships", () => {
    const activity = createBuzzerActivity(makeGuidedNotesFixture(2), 100);
    const first = createRound(activity, ["1"], 1, 200);
    expect(isBuzzerActivityRecord(first.activity)).toBe(true);
    expect(first.round.remainingAtCheckpointMs).toBe(60_000);
    const ended = {
      ...first.activity,
      phase: "round-ended" as const,
      rounds: [{ ...first.round, status: "ended" as const, endedAt: new Date(300).toISOString() }],
    };
    expect(isBuzzerActivityRecord(ended)).toBe(true);
    expect(isBuzzerActivityRecord({ ...ended, phase: "rushing" })).toBe(false);
    const maximumDuration = createRound(createBuzzerActivity(makeGuidedNotesFixture(1), 100), ["1"], 180, 200);
    expect(maximumDuration.round.durationMinutes).toBe(180);
    expect(maximumDuration.round.remainingAtCheckpointMs).toBe(180 * 60_000);
  });

  it("keeps an empty imported snapshot in preparation but rejects starting an empty round", () => {
    const activity = createBuzzerActivity(makeGuidedNotesFixture(0), 100);
    expect(activity.questionSnapshot).toEqual([]);
    expect(isBuzzerActivityRecord(activity)).toBe(true);
    expect(() => createRound(activity, [], 1, 200)).toThrow(BuzzerActivityModelError);
    expect(activity.phase).toBe("preparing");
  });

  it("keeps submissions without the new receive-order field readable", () => {
    const started = createRound(createBuzzerActivity(makeGuidedNotesFixture(1), 100), ["1"], 1, 200);
    const legacy = {
      id: "legacy-submission",
      operationId: "legacy-operation",
      roundId: started.round.id,
      questionNumber: "1",
      groupCode: "G01",
      answerText: "舊答案",
      receivedAt: new Date(201).toISOString(),
      receiveSequence: 1,
      remainingTimeAtReceiveMs: 59_999,
      successfulCountSnapshot: 0,
      status: "submitted" as const,
      recalledAt: null,
      returnedAt: null,
    };
    const activityWithLegacy = {
      ...started.activity,
      rounds: [{ ...started.round, submissions: [legacy] }],
    };
    expect(isBuzzerActivityRecord(activityWithLegacy)).toBe(true);
    expect(isBuzzerActivityRecord({
      ...activityWithLegacy,
      rounds: [{ ...started.round, submissions: [{ ...legacy, receiveOrder: 1 }] }],
    })).toBe(true);
    expect(isBuzzerActivityRecord({
      ...activityWithLegacy,
      rounds: [{ ...started.round, submissions: [{ ...legacy, receiveOrder: -1 }] }],
    })).toBe(false);
  });

  it("copies group metadata into new activity snapshots and keeps legacy missing metadata standalone", () => {
    const activity = createBuzzerActivity(makeQuestionGroupsGuidedNotesFixture(), 100);
    expect(activity.questionSnapshot.map((question) => question.groupNumber)).toEqual(["1", "1", "2", "2", null, null]);
    expect(isBuzzerActivityRecord(activity)).toBe(true);

    const legacy = makeLegacySingleQuestionActivityFixture();
    expect(legacy.questionSnapshot.every((question) => !Object.hasOwn(question, "groupNumber"))).toBe(true);
    expect(isBuzzerActivityRecord(legacy)).toBe(true);
    expect(createRound(legacy, ["1"], 1, 200).round.questionNumbers).toEqual(["1"]);
  });

  it("preserves caller order for a round containing standalone questions only", () => {
    const activity = createBuzzerActivity(makeGuidedNotesFixture(3), 100);
    expect(createRound(activity, ["3", "1"], 1, 200).round.questionNumbers).toEqual(["3", "1"]);
  });

  it("keeps worksheet order when a group spans questions around a standalone question", () => {
    const note = makeGuidedNotesFixture(3);
    note.questions = note.questions.map((question) => question.number === "1" || question.number === "3"
      ? { ...question, groupNumber: "1" }
      : question);
    const activity = createBuzzerActivity(note, 100);
    expect(createRound(activity, ["2", "3", "1"], 1, 200).round.questionNumbers).toEqual(["1", "2", "3"]);
  });
});
