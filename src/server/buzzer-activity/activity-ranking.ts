import type { BuzzerWinnerDto } from "../../shared/buzzer-activity-contracts.js";
import type { BuzzerActivityRecord, GroupSubmission } from "./activity-model.js";

/** Order immutable answer attempts using the success count captured at receipt. */
export function rankSubmissions(submissions: readonly GroupSubmission[]): GroupSubmission[] {
  return [...submissions].filter((submission) => submission.status !== "recalled").sort(compareSubmissions);
}

export function compareSubmissions(left: GroupSubmission, right: GroupSubmission): number {
  const receiveTime = left.receivedAt.localeCompare(right.receivedAt);
  if (left.successfulCountSnapshot !== right.successfulCountSnapshot) {
    return left.successfulCountSnapshot - right.successfulCountSnapshot;
  }
  if (receiveTime !== 0) return receiveTime;
  if (left.receiveOrder === undefined && right.receiveOrder !== undefined) return -1;
  if (left.receiveOrder !== undefined && right.receiveOrder === undefined) return 1;
  if (left.receiveOrder !== undefined && right.receiveOrder !== undefined && left.receiveOrder !== right.receiveOrder) return left.receiveOrder - right.receiveOrder;
  return compareText(left.groupCode, right.groupCode) || left.receiveSequence - right.receiveSequence;
}

export function currentWinner(submissions: readonly GroupSubmission[]): GroupSubmission | null {
  return rankSubmissions(submissions).find((submission) => submission.status === "submitted") ?? null;
}

export function countSuccessfulAnswers(activity: BuzzerActivityRecord, groupCode: string): number {
  let count = 0;
  for (const questionNumber of activity.usedQuestionNumbers) {
    const attempts = activity.rounds.flatMap((round) => round.submissions)
      .filter((submission) => submission.questionNumber === questionNumber);
    if (currentWinner(attempts)?.groupCode === groupCode) count += 1;
  }
  return count;
}

export function winnersByQuestion(activity: BuzzerActivityRecord): BuzzerWinnerDto[] {
  const winners: BuzzerWinnerDto[] = [];
  for (const question of activity.questionSnapshot) {
    const winner = currentWinner(activity.rounds.flatMap((round) => round.submissions)
      .filter((submission) => submission.questionNumber === question.questionNumber));
    if (winner?.answerText) winners.push({
      questionNumber: question.questionNumber,
      answer: winner.answerText,
      groupCode: winner.groupCode,
    });
  }
  return winners;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
