import type { SafeIdentity } from "./auth-contracts.js";

export type BuzzerActivityPhase =
  | "preparing"
  | "rushing"
  | "paused"
  | "round-ended"
  | "finished";

export type BuzzerSubmissionStatus = "submitted" | "recalled" | "returned";
export type BuzzerRoundStatus = "running" | "paused" | "ended";

export type BuzzerActivityErrorCode =
  | "INVALID_ACTIVITY_REQUEST"
  | "INVALID_QUESTION_SELECTION"
  | "INVALID_DURATION"
  | "INVALID_ANSWER"
  | "ACTIVITY_NOT_FOUND"
  | "STALE_ACTIVITY"
  | "STALE_REVISION"
  | "INVALID_PHASE"
  | "ROUND_NOT_FOUND"
  | "SUBMISSION_CLOSED"
  | "ANSWER_ALREADY_SUBMITTED"
  | "ANSWER_RETURNED"
  | "IDEMPOTENCY_CONFLICT"
  | "STORAGE_UNAVAILABLE"
  | "AUTH_REQUIRED"
  | "ROLE_FORBIDDEN";

export interface BuzzerActivityErrorResponse {
  error: string;
  code: BuzzerActivityErrorCode;
  current?: TeacherBuzzerActivityView | StudentBuzzerActivityView;
  results?: BuzzerSubmissionReceiptItem[];
}

export interface ActivityQuestionDto {
  questionNumber: string;
  text: string;
  displayOrder: number;
  groupNumber: string | null;
}

export interface BuzzerClockDto {
  remainingTimeMs: number;
  projectionFloorMs: number;
  projectedAt: number;
  storageBlocked: boolean;
}

export interface TeacherSubmissionDto {
  id: string;
  groupCode: string;
  questionNumber: string;
  answer: string | null;
  receivedAt: string;
  remainingTimeAtReceiveMs: number;
  successfulCountSnapshot: number;
  rank: number | null;
  status: BuzzerSubmissionStatus;
}

export interface BuzzerWinnerDto {
  questionNumber: string;
  answer: string;
  groupCode: string;
}

export interface BuzzerQuestionSummaryDto {
  questionNumber: string;
  answerCount: number;
  groupCount: number;
  groupDenominator: number;
  ratePercent: number;
  winner: BuzzerWinnerDto | null;
}

export interface BuzzerActivitySummaryDto {
  questions: BuzzerQuestionSummaryDto[];
  answerCount: number;
  questionCount: number;
  groupDenominator: number;
  overallRatePercent: number;
}

export interface TeacherActivityQuestionDto extends ActivityQuestionDto {
  used: boolean;
  selected: boolean;
}

export interface TeacherRoundDto {
  id: string;
  questionNumbers: string[];
  durationMinutes: number;
  status: BuzzerRoundStatus;
  clock?: BuzzerClockDto;
  submittedGroupCounts: Record<string, number>;
  submissions: TeacherSubmissionDto[];
  winners: BuzzerWinnerDto[];
}

export interface TeacherActivityRecordDto {
  id: string;
  revision: string;
  phaseRevision: string;
  guidedNotesName: string;
  phase: BuzzerActivityPhase;
  questions: TeacherActivityQuestionDto[];
  usedQuestionNumbers: string[];
  currentRoundId: string | null;
  rounds: TeacherRoundDto[];
  summary: BuzzerActivitySummaryDto;
}

export interface TeacherBuzzerActivityView {
  role: "teacher";
  activity: TeacherActivityRecordDto | null;
}

export interface StudentOwnAnswerDto {
  questionNumber: string;
  answer: string | null;
  status: BuzzerSubmissionStatus | null;
}

export interface StudentLiveQuestionDto extends ActivityQuestionDto {
  ownAnswer: StudentOwnAnswerDto | null;
  canEdit: boolean;
  canSubmit: boolean;
  canRecall: boolean;
  returned: boolean;
}

export interface StudentResultQuestionDto extends ActivityQuestionDto {
  winner: BuzzerWinnerDto | null;
  ownAnswer: StudentOwnAnswerDto | null;
}

export type StudentBuzzerActivityView =
  | { role: "student"; activity: null }
  | {
      role: "student";
      activity: {
        id: string;
        revision: string;
        phase: "preparing";
        waitMessage: string;
      };
    }
  | {
      role: "student";
      activity: {
        id: string;
        revision: string;
        phase: "rushing" | "paused";
        roundId: string;
        questions: StudentLiveQuestionDto[];
        clock: BuzzerClockDto;
      };
    }
  | {
      role: "student";
      activity: {
        id: string;
        revision: string;
        phase: "round-ended" | "finished";
        questions: StudentResultQuestionDto[];
      };
    };

export interface StartBuzzerRoundRequest {
  activityId: string;
  expectedPhaseRevision: string;
  questionNumbers: string[];
  durationMinutes: number;
}

export interface BuzzerPhaseCommandRequest {
  activityId: string;
  expectedPhaseRevision: string;
}

export interface SubmitBuzzerAnswersRequest {
  activityId: string;
  operationId: string;
  answers: Array<{ questionNumber: string; answer: string }>;
}

export interface RecallBuzzerAnswerRequest {
  activityId: string;
}

export interface ReturnBuzzerAnswerRequest {
  activityId: string;
  expectedRevision: string;
  roundId: string;
  questionNumber: string;
  groupCode: string;
}

export interface BuzzerSubmissionReceiptItem {
  questionNumber: string;
  status: "accepted" | "rejected";
  code?: BuzzerActivityErrorCode;
  error?: string;
}

export interface BuzzerSubmissionReceipt {
  results: BuzzerSubmissionReceiptItem[];
}

export interface BuzzerActivityChangedEvent {
  activityId: string | null;
  revision: string;
}

export type AuthenticatedActivityIdentity = SafeIdentity & {
  role: "teacher" | "student";
};
