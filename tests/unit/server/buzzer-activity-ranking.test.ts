import { describe, expect, it } from "vitest";
import { countSuccessfulAnswers, currentWinner, rankSubmissions } from "../../../src/server/buzzer-activity/activity-ranking.js";
import type { GroupSubmission } from "../../../src/server/buzzer-activity/activity-model.js";
import { makeActivityFixture, makeGuidedNotesFixture } from "./buzzer-activity-fixtures.js";

function submission(overrides: Partial<GroupSubmission> & Pick<GroupSubmission, "id" | "groupCode" | "receivedAt">): GroupSubmission {
  const { id, groupCode, receivedAt, ...rest } = overrides;
  return {
    id,
    operationId: "op",
    roundId: "r1",
    questionNumber: "1",
    groupCode,
    answerText: "答案",
    receivedAt,
    receiveSequence: 1,
    remainingTimeAtReceiveMs: 10_000,
    successfulCountSnapshot: 0,
    status: "submitted",
    recalledAt: null,
    returnedAt: null,
    ...rest,
  };
}

describe("activity ranking", () => {
  it("ranks by saved success count, receive time, then exact-time group code", () => {
    const ranked = rankSubmissions([
      submission({ id: "later", groupCode: "G01", receivedAt: "2026-11-20T00:00:01.000Z" }),
      submission({ id: "lexical-later", groupCode: "G02", receivedAt: "2026-11-20T00:00:00.000Z" }),
      submission({ id: "winner", groupCode: "G01", receivedAt: "2026-11-20T00:00:00.000Z", successfulCountSnapshot: 0 }),
      submission({ id: "few-wins", groupCode: "G03", receivedAt: "2026-11-20T00:00:00.500Z", successfulCountSnapshot: 1 }),
      submission({ id: "recalled", groupCode: "G00", receivedAt: "2026-11-20T00:00:00.000Z", status: "recalled", answerText: null, recalledAt: "2026-11-20T00:00:02.000Z" }),
    ]);
    expect(ranked.map((item) => item.id)).toEqual(["winner", "lexical-later", "later", "few-wins"]);
    expect(currentWinner(ranked)?.id).toBe("winner");
  });

  it("preserves monotonic receipt order within one wall-clock millisecond after reload", () => {
    const receivedAt = "2026-11-20T00:00:00.000Z";
    const ranked = rankSubmissions([
      submission({ id: "later-monotonic", groupCode: "G01", receivedAt, receiveOrder: 42 }),
      submission({ id: "earlier-monotonic", groupCode: "G02", receivedAt, receiveOrder: 41 }),
      submission({ id: "legacy-exact-tie", groupCode: "G00", receivedAt }),
    ]);
    expect(ranked.map((item) => item.id)).toEqual(["legacy-exact-tie", "earlier-monotonic", "later-monotonic"]);
  });

  it("counts only current successful winners for a group's next immutable snapshot", () => {
    const activity = makeActivityFixture(makeGuidedNotesFixture(2));
    const round = {
      id: "r1",
      questionNumbers: ["1", "2"],
      durationMinutes: 1,
      status: "ended" as const,
      remainingAtCheckpointMs: 0,
      checkpointedAt: "2026-11-20T00:00:00.000Z",
      startedAt: "2026-11-20T00:00:00.000Z",
      endedAt: "2026-11-20T00:01:00.000Z",
      operations: [],
      submissions: [
        submission({ id: "g1-q1", questionNumber: "1", groupCode: "G01", receivedAt: "2026-11-20T00:00:01.000Z" }),
        submission({ id: "g2-q1", questionNumber: "1", groupCode: "G02", receivedAt: "2026-11-20T00:00:02.000Z" }),
        submission({ id: "g1-q2", questionNumber: "2", groupCode: "G01", receivedAt: "2026-11-20T00:00:03.000Z" }),
      ],
    };
    const complete = { ...activity, usedQuestionNumbers: ["1", "2"], rounds: [round] };
    expect(countSuccessfulAnswers(complete, "G01")).toBe(2);
    expect(countSuccessfulAnswers(complete, "G02")).toBe(0);
  });
});
