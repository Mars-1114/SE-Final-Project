import type { BuzzerActivitySummaryDto, BuzzerWinnerDto } from "../../shared/buzzer-activity-contracts.js";
import type { BuzzerActivityRecord, GroupSubmission } from "./activity-model.js";
import { currentWinner, rankSubmissions } from "./activity-ranking.js";

export function summarizeActivity(activity: BuzzerActivityRecord, configuredGroups: number): BuzzerActivitySummaryDto {
  const selected = [...new Set(activity.usedQuestionNumbers)];
  const orderedQuestions = selected
    .map((questionNumber) => activity.questionSnapshot.find((question) => question.questionNumber === questionNumber))
    .filter((question): question is NonNullable<typeof question> => question !== undefined)
    .sort((left, right) => left.displayOrder - right.displayOrder);
  const questions = orderedQuestions.map((question) => {
    const submissions = allSubmissions(activity).filter((submission) =>
      submission.questionNumber === question.questionNumber && submission.status !== "recalled");
    const groups = new Set(submissions.map((submission) => submission.groupCode));
    return {
      questionNumber: question.questionNumber,
      answerCount: groups.size,
      groupCount: groups.size,
      groupDenominator: configuredGroups,
      ratePercent: configuredGroups === 0 ? 0 : Math.round(groups.size * 100 / configuredGroups),
      winner: toWinner(question.questionNumber, currentWinner(submissions)),
    };
  });
  const answerCount = questions.reduce((sum, question) => sum + question.answerCount, 0);
  const denominator = questions.length * configuredGroups;
  return {
    questions,
    answerCount,
    questionCount: questions.length,
    groupDenominator: configuredGroups,
    overallRatePercent: denominator === 0 ? 0 : Math.round(answerCount * 100 / denominator),
  };
}

export function summarizeRoundQuestion(
  submissions: readonly GroupSubmission[],
  questionNumber: string,
): { submissions: GroupSubmission[]; count: number; winner: BuzzerWinnerDto | null } {
  const relevant = submissions.filter((submission) =>
    submission.questionNumber === questionNumber && submission.status !== "recalled");
  const ordered = rankSubmissions(relevant);
  const count = new Set(ordered.map((submission) => submission.groupCode)).size;
  return { submissions: ordered, count, winner: toWinner(questionNumber, currentWinner(ordered)) };
}

function allSubmissions(activity: BuzzerActivityRecord): GroupSubmission[] {
  return activity.rounds.flatMap((round) => round.submissions);
}

function toWinner(questionNumber: string, submission: GroupSubmission | null): BuzzerWinnerDto | null {
  return submission?.answerText
    ? { questionNumber, answer: submission.answerText, groupCode: submission.groupCode }
    : null;
}
