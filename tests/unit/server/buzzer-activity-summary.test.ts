import { describe, expect, it } from "vitest";
import { summarizeActivity } from "../../../src/server/buzzer-activity/activity-summary.js";
import type { BuzzerActivityRecord, GroupSubmission } from "../../../src/server/buzzer-activity/activity-model.js";
import { makeActivityFixture, makeGuidedNotesFixture } from "./buzzer-activity-fixtures.js";

const receivedAt = "2026-11-20T00:00:01.000Z";

function submission(
  id: string,
  groupCode: string,
  questionNumber: string,
  status: GroupSubmission["status"],
  answerText: string | null,
): GroupSubmission {
  return {
    id,
    operationId: id,
    roundId: "round-1",
    questionNumber,
    groupCode,
    answerText,
    receivedAt,
    receiveSequence: 1,
    remainingTimeAtReceiveMs: 20_000,
    successfulCountSnapshot: 0,
    status,
    recalledAt: status === "recalled" ? "2026-11-20T00:00:03.000Z" : null,
    returnedAt: status === "returned" ? "2026-11-20T00:00:04.000Z" : null,
  };
}

function activityWith(submissions: GroupSubmission[], usedQuestionNumbers = ["1", "2"]): BuzzerActivityRecord {
  const base = makeActivityFixture(makeGuidedNotesFixture(3));
  return {
    ...base,
    phase: "round-ended",
    currentRoundId: "round-1",
    usedQuestionNumbers,
    rounds: [{
      id: "round-1",
      questionNumbers: usedQuestionNumbers,
      durationMinutes: 1,
      status: "ended",
      remainingAtCheckpointMs: 0,
      checkpointedAt: receivedAt,
      startedAt: receivedAt,
      endedAt: receivedAt,
      submissions,
      operations: [],
    }],
  };
}

describe("activity summary", () => {
  it("uses fixed two-group denominators and gives 50% for one answer to one started question", () => {
    const summary = summarizeActivity(activityWith([
      submission("only", "G01", "1", "submitted", "答案"),
    ], ["1"]), 2);
    expect(summary).toMatchObject({
      answerCount: 1,
      questionCount: 1,
      groupDenominator: 2,
      overallRatePercent: 50,
      questions: [{ questionNumber: "1", answerCount: 1, groupCount: 1, groupDenominator: 2, ratePercent: 50 }],
    });
  });

  it("counts returned attempts, excludes recalled attempts, promotes the next eligible answer, and omits unused questions", () => {
    const summary = summarizeActivity(activityWith([
      submission("returned", "G01", "1", "returned", "已退回答案"),
      submission("runner", "G02", "1", "submitted", "遞補答案"),
      submission("recalled", "G01", "2", "recalled", null),
    ]), 2);
    expect(summary.questions).toEqual([
      {
        questionNumber: "1", answerCount: 2, groupCount: 2, groupDenominator: 2, ratePercent: 100,
        winner: { questionNumber: "1", answer: "遞補答案", groupCode: "G02" },
      },
      {
        questionNumber: "2", answerCount: 0, groupCount: 0, groupDenominator: 2, ratePercent: 0, winner: null,
      },
    ]);
    expect(summary).toMatchObject({ answerCount: 2, questionCount: 2, overallRatePercent: 50 });
    expect(summary.questions.some((question) => question.questionNumber === "3")).toBe(false);
  });

  it("shows no winner after returning the only answer while retaining its answered rate", () => {
    const summary = summarizeActivity(activityWith([
      submission("returned-only", "G01", "1", "returned", "退回答案"),
    ], ["1"]), 2);
    expect(summary.questions[0]).toMatchObject({
      answerCount: 1,
      ratePercent: 50,
      winner: null,
    });
  });

  it.each([
    { submissions: [] as GroupSubmission[] },
    { submissions: [submission("recalled-only", "G01", "1", "recalled", null)] },
  ])("reports a zero rate when no answer remains eligible", ({ submissions }) => {
      const summary = summarizeActivity(activityWith(submissions, ["1"]), 2);
      expect(summary).toMatchObject({
        answerCount: 0,
        questionCount: 1,
        overallRatePercent: 0,
        questions: [{ questionNumber: "1", answerCount: 0, groupCount: 0, ratePercent: 0, winner: null }],
      });
  });
});
