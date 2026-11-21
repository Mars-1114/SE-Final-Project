import { describe, expect, it } from "vitest";
import { BuzzerActivityModelError, createBuzzerActivity, createRound, isBuzzerActivityRecord } from "../../../src/server/buzzer-activity/activity-model.js";
import { makeGuidedNotesFixture } from "./buzzer-activity-fixtures.js";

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
});
