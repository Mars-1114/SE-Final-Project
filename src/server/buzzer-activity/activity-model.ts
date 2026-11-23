import { randomBytes, randomUUID } from "node:crypto";
import type { CurrentGuidedNotesRecord } from "../guided-notes/encrypted-guided-notes-store.js";
import type { ExportSummary } from "../../shared/buzzer-results-export-contracts.js";
import type {
  BuzzerActivityPhase,
  BuzzerRoundStatus,
  BuzzerSubmissionReceiptItem,
  BuzzerSubmissionStatus,
} from "../../shared/buzzer-activity-contracts.js";

export interface ActivityQuestion {
  questionNumber: string;
  text: string;
  displayOrder: number;
  /** Missing or null in historical snapshots means this question is standalone. */
  groupNumber?: string | null;
}

export interface AnswerAreaMapping {
  questionNumber: string;
  worksheetTitle: string;
  cellAddress: string;
  placeholder: string;
}

export interface BuzzerActivitySourceSnapshot {
  sourceDocumentId: string;
  sourceTitle: string;
  guidedNotesId: string;
  complete: boolean;
  mappings: AnswerAreaMapping[];
}

export interface ExportedCellValue {
  worksheetTitle: string;
  cellAddress: string;
  value: string;
}

export interface BuzzerResultExportState {
  lastExportedAt: string | null;
  lastActivityRevision: string | null;
  lastOperationId: string | null;
  lastOperationExpectedRevision: string | null;
  lastOperationTeacherIdentity: string | null;
  lastOperationFingerprint: string | null;
  lastOperationSummary: ExportSummary | null;
  completedOperationIds: string[];
  lastExportedValues: Record<string, ExportedCellValue>;
}

export interface PendingExportTarget {
  questionNumber: string;
  worksheetTitle: string;
  cellAddress: string;
  preflightValue: string | null;
  desiredValue: string;
  isPlaceholder: boolean;
}

export interface PendingSourceExport {
  sourceDocumentId: string;
  operationId: string;
  activityId: string;
  expectedRevision: string;
  teacherIdentity: string;
  createdAt: string;
  targetValues: PendingExportTarget[];
  summary: ExportSummary;
  readBackStatus: "unchecked" | "planned" | "old" | "mixed" | "unreadable";
  writeSettlement: "pending" | "applied" | "rejected";
}

export interface BuzzerActivityRecord {
  id: string;
  revision: string;
  phaseRevision: string;
  guidedNotesId: string;
  guidedNotesName: string;
  questionSnapshot: ActivityQuestion[];
  usedQuestionNumbers: string[];
  phase: BuzzerActivityPhase;
  currentRoundId: string | null;
  createdAt: string;
  finalizedAt: string | null;
  sourceSnapshot: BuzzerActivitySourceSnapshot | null;
  exportState: BuzzerResultExportState;
  rounds: BuzzerRound[];
}

export interface BuzzerRound {
  id: string;
  questionNumbers: string[];
  durationMinutes: number;
  status: BuzzerRoundStatus;
  remainingAtCheckpointMs: number;
  checkpointedAt: string;
  startedAt: string;
  endedAt: string | null;
  submissions: GroupSubmission[];
  operations: BatchOperation[];
}

export interface GroupSubmission {
  id: string;
  operationId: string;
  roundId: string;
  questionNumber: string;
  groupCode: string;
  answerText: string | null;
  receivedAt: string;
  receiveSequence: number;
  receiveOrder?: number;
  remainingTimeAtReceiveMs: number;
  successfulCountSnapshot: number;
  status: BuzzerSubmissionStatus;
  recalledAt: string | null;
  returnedAt: string | null;
}

export interface BatchOperation {
  operationId: string;
  groupCode: string;
  roundId: string;
  receivedAt: string;
  receiveSequence: number;
  receiveOrder?: number;
  remainingTimeAtReceiveMs: number;
  requestFingerprint: string;
  questionNumbers: string[];
  result: BuzzerSubmissionReceiptItem[];
}

export class BuzzerActivityModelError extends Error {
  constructor(readonly code: "INVALID_QUESTION_SELECTION" | "INVALID_DURATION") {
    super(code);
    this.name = "BuzzerActivityModelError";
  }
}

export function createBuzzerActivity(
  note: CurrentGuidedNotesRecord,
  now = Date.now(),
): BuzzerActivityRecord {
  return {
    id: randomUUID(),
    revision: createRevision(),
    phaseRevision: createRevision(),
    guidedNotesId: note.id,
    guidedNotesName: note.name,
    questionSnapshot: note.questions.map((question, index) => ({
      questionNumber: question.number,
      text: question.text,
      displayOrder: index + 1,
      groupNumber: question.groupNumber ?? null,
    })),
    usedQuestionNumbers: [],
    phase: "preparing",
    currentRoundId: null,
    createdAt: new Date(now).toISOString(),
    finalizedAt: null,
    sourceSnapshot: {
      sourceDocumentId: note.sourceDocumentId,
      sourceTitle: note.sourceTitle,
      guidedNotesId: note.id,
      complete: true,
      mappings: note.questions.map((question) => ({
        questionNumber: question.number,
        worksheetTitle: question.answerArea.location.worksheetTitle,
        cellAddress: question.answerArea.location.cellAddress,
        placeholder: `$A${question.number}$`,
      })),
    },
    exportState: createEmptyExportState(),
    rounds: [],
  };
}

export function createEmptyExportState(): BuzzerResultExportState {
  return {
    lastExportedAt: null,
    lastActivityRevision: null,
    lastOperationId: null,
    lastOperationExpectedRevision: null,
    lastOperationTeacherIdentity: null,
    lastOperationFingerprint: null,
    lastOperationSummary: null,
    completedOperationIds: [],
    lastExportedValues: {},
  };
}

export function isPendingSourceExport(value: unknown): value is PendingSourceExport {
  if (!isRecord(value) || typeof value.sourceDocumentId !== "string" || !value.sourceDocumentId ||
    typeof value.operationId !== "string" || !value.operationId ||
    typeof value.activityId !== "string" || !value.activityId ||
    typeof value.expectedRevision !== "string" || !value.expectedRevision ||
    typeof value.teacherIdentity !== "string" || !value.teacherIdentity ||
    typeof value.createdAt !== "string" || !isTimestamp(value.createdAt) ||
    !Array.isArray(value.targetValues) || !isExportSummary(value.summary) ||
    !["unchecked", "planned", "old", "mixed", "unreadable"].includes(String(value.readBackStatus)) ||
    !["pending", "applied", "rejected"].includes(String(value.writeSettlement))) return false;
  return value.targetValues.every((target) => isRecord(target) &&
    typeof target.questionNumber === "string" && /^[1-9][0-9]*$/.test(target.questionNumber) &&
    typeof target.worksheetTitle === "string" && typeof target.cellAddress === "string" &&
    (target.preflightValue === null || typeof target.preflightValue === "string") &&
    typeof target.desiredValue === "string" && typeof target.isPlaceholder === "boolean");
}

export function createRound(
  activity: BuzzerActivityRecord,
  questionNumbers: unknown,
  durationMinutes: unknown,
  now = Date.now(),
): { activity: BuzzerActivityRecord; round: BuzzerRound } {
  if (!Array.isArray(questionNumbers) || questionNumbers.length === 0 ||
    questionNumbers.some((number) => typeof number !== "string") ||
    new Set(questionNumbers).size !== questionNumbers.length) {
    throw new BuzzerActivityModelError("INVALID_QUESTION_SELECTION");
  }
  if (!Number.isInteger(durationMinutes) || (durationMinutes as number) < 1 || (durationMinutes as number) > 180) {
    throw new BuzzerActivityModelError("INVALID_DURATION");
  }
  if (activity.phase !== "preparing") throw new BuzzerActivityModelError("INVALID_QUESTION_SELECTION");

  const known = new Set(activity.questionSnapshot.map((question) => question.questionNumber));
  const used = new Set(activity.usedQuestionNumbers);
  const requestedNumbers = questionNumbers as string[];
  const selected = new Set(requestedNumbers);
  for (const number of requestedNumbers) {
    if (!known.has(number) || used.has(number)) throw new BuzzerActivityModelError("INVALID_QUESTION_SELECTION");
  }
  const selectedGroups = new Set(activity.questionSnapshot
    .filter((question) => selected.has(question.questionNumber) && typeof question.groupNumber === "string")
    .map((question) => question.groupNumber!));
  for (const groupNumber of selectedGroups) {
    const members = activity.questionSnapshot.filter((question) => question.groupNumber === groupNumber);
    if (members.length < 2 || members.some((question) => !selected.has(question.questionNumber))) {
      throw new BuzzerActivityModelError("INVALID_QUESTION_SELECTION");
    }
  }
  const orderedQuestionNumbers = selectedGroups.size > 0
    ? activity.questionSnapshot.filter((question) => selected.has(question.questionNumber)).map((question) => question.questionNumber)
    : requestedNumbers;

  const startedAt = new Date(now).toISOString();
  const round: BuzzerRound = {
    id: randomUUID(),
    questionNumbers: orderedQuestionNumbers,
    durationMinutes: durationMinutes as number,
    status: "running",
    remainingAtCheckpointMs: (durationMinutes as number) * 60_000,
    checkpointedAt: startedAt,
    startedAt,
    endedAt: null,
    submissions: [],
    operations: [],
  };
  return {
    round,
    activity: {
      ...activity,
      revision: createRevision(),
      phaseRevision: createRevision(),
      phase: "rushing",
      currentRoundId: round.id,
      usedQuestionNumbers: [...activity.usedQuestionNumbers, ...round.questionNumbers],
      rounds: [...activity.rounds, round],
    },
  };
}

export function createRevision(): string {
  return randomBytes(18).toString("base64url");
}

export function findCurrentRound(activity: BuzzerActivityRecord): BuzzerRound | undefined {
  if (!activity.currentRoundId) return undefined;
  return activity.rounds.find((round) => round.id === activity.currentRoundId);
}

export function isBuzzerActivityRecord(value: unknown): value is BuzzerActivityRecord {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.revision !== "string" ||
    typeof value.phaseRevision !== "string" || typeof value.guidedNotesId !== "string" ||
    typeof value.guidedNotesName !== "string" || !isPhase(value.phase) ||
    !(value.currentRoundId === null || typeof value.currentRoundId === "string") ||
    typeof value.createdAt !== "string" || !(value.finalizedAt === null || typeof value.finalizedAt === "string") ||
    !(value.sourceSnapshot === undefined || value.sourceSnapshot === null || isSourceSnapshot(value.sourceSnapshot, value.questionSnapshot)) ||
    !(value.exportState === undefined || isExportState(value.exportState)) ||
    !Array.isArray(value.questionSnapshot) || !Array.isArray(value.usedQuestionNumbers) || !Array.isArray(value.rounds)) return false;
  if (!value.id || !value.revision || !value.phaseRevision || !value.guidedNotesId ||
    !isTimestamp(value.createdAt) || (value.finalizedAt !== null && !isTimestamp(value.finalizedAt))) return false;
  const questionNumbers = new Set<string>();
  const displayOrders = new Set<number>();
  const groupCounts = new Map<string, number>();
  if (!value.questionSnapshot.every((question) => isRecord(question) &&
    typeof question.questionNumber === "string" && typeof question.text === "string" &&
    (question.groupNumber === undefined || question.groupNumber === null ||
      (typeof question.groupNumber === "string" && /^[1-9][0-9]*$/u.test(question.groupNumber))) &&
    /^[1-9][0-9]*$/u.test(question.questionNumber) && Number.isInteger(question.displayOrder) &&
    (question.displayOrder as number) > 0 && !questionNumbers.has(question.questionNumber) &&
    !displayOrders.has(question.displayOrder as number) &&
    (questionNumbers.add(question.questionNumber), displayOrders.add(question.displayOrder as number),
      typeof question.groupNumber === "string" && groupCounts.set(question.groupNumber, (groupCounts.get(question.groupNumber) ?? 0) + 1), true))) return false;
  if (![...groupCounts.values()].every((count) => count >= 2)) return false;
  const used = new Set<string>();
  if (!value.usedQuestionNumbers.every((number) => typeof number === "string" &&
    questionNumbers.has(number) && !used.has(number) && (used.add(number), true))) return false;
  if (!value.rounds.every(isRound)) return false;
  const rounds = value.rounds as BuzzerRound[];
  const roundIds = new Set<string>();
  const roundQuestions = new Set<string>();
  for (const round of rounds) {
    if (!round.id || roundIds.has(round.id) || round.questionNumbers.length === 0 ||
      round.questionNumbers.some((number) => !questionNumbers.has(number) || !used.has(number) || roundQuestions.has(number))) return false;
    roundIds.add(round.id);
    for (const number of round.questionNumbers) roundQuestions.add(number);
    if (!round.submissions.every((submission) => submission.roundId === round.id &&
      round.questionNumbers.includes(submission.questionNumber))) return false;
    const currentAttempts = new Set<string>();
    for (const submission of round.submissions) {
      const key = [submission.groupCode, submission.questionNumber].join("\u0000");
      if (submission.status !== "recalled" && currentAttempts.has(key)) return false;
      if (submission.status !== "recalled") currentAttempts.add(key);
    }
  }
  const currentRound = value.currentRoundId === null ? null : rounds.find((round) => round.id === value.currentRoundId);
  if (value.currentRoundId !== null && !currentRound) return false;
  if (value.phase === "rushing" && currentRound?.status !== "running") return false;
  if (value.phase === "paused" && currentRound?.status !== "paused") return false;
  if (value.phase === "round-ended" && currentRound?.status !== "ended") return false;
  if (value.phase === "preparing" && currentRound && currentRound.status !== "ended") return false;
  if (value.phase === "finished" && currentRound && currentRound.status !== "ended") return false;
  if ((value.phase === "finished") !== (value.finalizedAt !== null)) return false;
  return true;
}

export function isBuzzerActivityRecordV3(value: unknown): value is BuzzerActivityRecord {
  return isBuzzerActivityRecord(value) && value.sourceSnapshot !== undefined &&
    value.exportState !== undefined;
}

function isSourceSnapshot(value: unknown, questions: unknown): value is BuzzerActivitySourceSnapshot {
  if (!isRecord(value) || typeof value.sourceDocumentId !== "string" || !value.sourceDocumentId ||
    typeof value.sourceTitle !== "string" || typeof value.guidedNotesId !== "string" || !value.guidedNotesId ||
    typeof value.complete !== "boolean" || !Array.isArray(value.mappings) || !Array.isArray(questions)) return false;
  const questionNumbers = new Set((questions as Array<{ questionNumber: string }>).map((question) => question.questionNumber));
  const seen = new Set<string>();
  if (!value.mappings.every((mapping) => isRecord(mapping) &&
    typeof mapping.questionNumber === "string" && questionNumbers.has(mapping.questionNumber) && !seen.has(mapping.questionNumber) &&
    typeof mapping.worksheetTitle === "string" && typeof mapping.cellAddress === "string" &&
    typeof mapping.placeholder === "string" && mapping.placeholder.length > 0 &&
    (seen.add(mapping.questionNumber), true))) return false;
  return !value.complete || seen.size === questionNumbers.size;
}

function isExportState(value: unknown): value is BuzzerResultExportState {
  if (!isRecord(value) || !(value.lastExportedAt === null || (typeof value.lastExportedAt === "string" && isTimestamp(value.lastExportedAt))) ||
    !(value.lastActivityRevision === null || typeof value.lastActivityRevision === "string") ||
    !(value.lastOperationId === null || typeof value.lastOperationId === "string") ||
    !(value.lastOperationExpectedRevision === null || typeof value.lastOperationExpectedRevision === "string") ||
    !(value.lastOperationTeacherIdentity === null || typeof value.lastOperationTeacherIdentity === "string") ||
    !(value.lastOperationFingerprint === null || typeof value.lastOperationFingerprint === "string") ||
    !(value.lastOperationSummary === null || isExportSummary(value.lastOperationSummary)) ||
    !Array.isArray(value.completedOperationIds) || !value.completedOperationIds.every((id) => typeof id === "string" && id.length > 0) ||
    new Set(value.completedOperationIds).size !== value.completedOperationIds.length ||
    !isRecord(value.lastExportedValues)) return false;
  for (const [questionNumber, location] of Object.entries(value.lastExportedValues)) {
    if (!/^[1-9][0-9]*$/.test(questionNumber) || !isRecord(location) ||
      typeof location.worksheetTitle !== "string" || typeof location.cellAddress !== "string" ||
      typeof location.value !== "string") return false;
  }
  return true;
}

function isExportSummary(value: unknown): value is ExportSummary {
  return isRecord(value) && typeof value.exportedAt === "string" && isTimestamp(value.exportedAt) &&
    Number.isInteger(value.writtenResultCount) && (value.writtenResultCount as number) >= 0 &&
    Number.isInteger(value.placeholderCount) && (value.placeholderCount as number) >= 0 &&
    Number.isInteger(value.unchangedResultCount) && (value.unchangedResultCount as number) >= 0;
}

function isRound(value: unknown): value is BuzzerRound {
  if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.questionNumbers) ||
    typeof value.durationMinutes !== "number" ||
    !Number.isInteger(value.durationMinutes) || !isRoundStatus(value.status) ||
    typeof value.remainingAtCheckpointMs !== "number" ||
    !Number.isInteger(value.remainingAtCheckpointMs) || typeof value.checkpointedAt !== "string" ||
    typeof value.startedAt !== "string" || !(value.endedAt === null || typeof value.endedAt === "string") ||
    !Array.isArray(value.submissions) || !Array.isArray(value.operations)) return false;
  if (value.durationMinutes < 1 || value.durationMinutes > 180 || value.remainingAtCheckpointMs < 0 ||
    !isTimestamp(value.checkpointedAt) || !isTimestamp(value.startedAt) ||
    (value.status === "ended") !== (value.endedAt !== null) ||
    (value.endedAt !== null && !isTimestamp(value.endedAt)) ||
    !value.questionNumbers.every((number) => typeof number === "string" && /^[1-9][0-9]*$/u.test(number)) ||
    new Set(value.questionNumbers).size !== value.questionNumbers.length) return false;
  return value.submissions.every(isSubmission) && value.operations.every(isOperation);
}

function isSubmission(value: unknown): value is GroupSubmission {
  return isRecord(value) && typeof value.id === "string" && typeof value.operationId === "string" &&
    typeof value.roundId === "string" && typeof value.questionNumber === "string" &&
    typeof value.groupCode === "string" && (value.answerText === null || typeof value.answerText === "string") &&
    typeof value.receivedAt === "string" && typeof value.receiveSequence === "number" && Number.isInteger(value.receiveSequence) &&
    (value.receiveOrder === undefined || (typeof value.receiveOrder === "number" && Number.isInteger(value.receiveOrder) && value.receiveOrder >= 0)) &&
    typeof value.remainingTimeAtReceiveMs === "number" && typeof value.successfulCountSnapshot === "number" &&
    Number.isInteger(value.remainingTimeAtReceiveMs) && Number.isInteger(value.successfulCountSnapshot) &&
    isTimestamp(value.receivedAt) && value.remainingTimeAtReceiveMs >= 0 && value.successfulCountSnapshot >= 0 &&
    (value.status === "submitted" || value.status === "recalled" || value.status === "returned") &&
    (value.recalledAt === null || (typeof value.recalledAt === "string" && isTimestamp(value.recalledAt))) &&
    (value.returnedAt === null || (typeof value.returnedAt === "string" && isTimestamp(value.returnedAt))) &&
    (value.status === "recalled" ? value.answerText === null && value.recalledAt !== null :
      typeof value.answerText === "string" && Array.from(value.answerText).length > 0) &&
    (value.status === "returned" ? value.returnedAt !== null : value.returnedAt === null);
}

function isOperation(value: unknown): value is BatchOperation {
  return isRecord(value) && typeof value.operationId === "string" && typeof value.groupCode === "string" &&
    typeof value.roundId === "string" && typeof value.receivedAt === "string" &&
    typeof value.receiveSequence === "number" && Number.isInteger(value.receiveSequence) &&
    (value.receiveOrder === undefined || (typeof value.receiveOrder === "number" && Number.isInteger(value.receiveOrder) && value.receiveOrder >= 0)) &&
    typeof value.remainingTimeAtReceiveMs === "number" && Number.isInteger(value.remainingTimeAtReceiveMs) &&
    isTimestamp(value.receivedAt) && value.remainingTimeAtReceiveMs >= 0 &&
    typeof value.requestFingerprint === "string" && value.requestFingerprint.length > 0 &&
    Array.isArray(value.questionNumbers) && value.questionNumbers.every((number) => typeof number === "string") &&
    Array.isArray(value.result) && value.result.every((item) => isRecord(item) &&
      typeof item.questionNumber === "string" && (item.status === "accepted" || item.status === "rejected") &&
      (item.code === undefined || typeof item.code === "string") &&
      (item.error === undefined || typeof item.error === "string"));
}

function isPhase(value: unknown): value is BuzzerActivityPhase {
  return value === "preparing" || value === "rushing" || value === "paused" ||
    value === "round-ended" || value === "finished";
}

function isRoundStatus(value: unknown): value is BuzzerRoundStatus {
  return value === "running" || value === "paused" || value === "ended";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}
