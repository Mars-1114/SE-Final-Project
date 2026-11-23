import { createHash, randomUUID } from "node:crypto";
import type { SafeIdentity } from "../../shared/auth-contracts.js";
import type {
  BuzzerActivityErrorCode,
  BuzzerClockDto,
  BuzzerPhaseCommandRequest,
  BuzzerSubmissionReceipt,
  BuzzerSubmissionReceiptItem,
  RecallBuzzerAnswerRequest,
  ReturnBuzzerAnswerRequest,
  SubmitBuzzerAnswersRequest,
  BuzzerWinnerDto,
  StartBuzzerRoundRequest,
  StudentBuzzerActivityView,
  TeacherBuzzerActivityView,
  TeacherSubmissionDto,
} from "../../shared/buzzer-activity-contracts.js";
import type { ClassroomAggregate } from "../guided-notes/encrypted-guided-notes-store.js";
import type { CurrentGuidedNotesStore } from "../guided-notes/encrypted-guided-notes-store.js";
import type { ClassroomMutationCoordinator } from "../classroom-mutation-coordinator.js";
import { ActivityClock } from "./activity-clock.js";
import { ActivityEventHub } from "./activity-event-hub.js";
import { ActivityOperationCoordinator, type ReservedActivityOperation } from "./operation-coordinator.js";
import { countSuccessfulAnswers, currentWinner, rankSubmissions } from "./activity-ranking.js";
import { summarizeActivity } from "./activity-summary.js";
import {
  BuzzerActivityModelError,
  createRound,
  createRevision,
  findCurrentRound,
  type BuzzerActivityRecord,
  type BuzzerRound,
  type GroupSubmission,
} from "./activity-model.js";

export interface ClassroomAggregatePort extends CurrentGuidedNotesStore {
  readAggregate(): Promise<ClassroomAggregate>;
  saveAggregate(aggregate: ClassroomAggregate): Promise<void>;
}

export class BuzzerActivityServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: BuzzerActivityErrorCode,
    message: string,
    readonly results?: BuzzerSubmissionReceiptItem[],
  ) {
    super(message);
    this.name = "BuzzerActivityServiceError";
  }
}

export interface BuzzerActivityServiceOptions {
  store: ClassroomAggregatePort;
  coordinator: ClassroomMutationCoordinator;
  now?: () => number;
  nowMonotonic?: () => number;
  groups?: string[];
  eventHub?: ActivityEventHub;
  clock?: ActivityClock;
}

/** Server-owned access to the one current activity in the encrypted classroom aggregate. */
export class BuzzerActivityService {
  readonly store: ClassroomAggregatePort;
  readonly coordinator: ClassroomMutationCoordinator;
  readonly groups: string[];
  readonly eventHub: ActivityEventHub;
  readonly clock: ActivityClock;
  readonly operations: ActivityOperationCoordinator;
  private readonly now: () => number;
  private clockTickPending = false;

  constructor(options: BuzzerActivityServiceOptions) {
    this.store = options.store;
    this.coordinator = options.coordinator;
    this.now = options.now ?? Date.now;
    this.groups = [...new Set(options.groups ?? ["G01", "G02"])].sort();
    this.eventHub = options.eventHub ?? new ActivityEventHub();
    this.clock = options.clock ?? new ActivityClock({
      nowMonotonic: options.nowMonotonic,
      nowWall: this.now,
      onTick: () => this.tickClock(),
    });
    this.operations = new ActivityOperationCoordinator();
  }

  async readAggregate(): Promise<ClassroomAggregate> {
    try { return await this.store.readAggregate(); }
    catch { throw failure(503, "STORAGE_UNAVAILABLE", "搶答資料目前無法讀取，請稍後重試。"); }
  }

  async getCurrentActivity(): Promise<BuzzerActivityRecord | null> {
    const aggregate = await this.readAggregate();
    if (!aggregate.currentActivityId) return null;
    const activity = aggregate.activities.find((item) => isActivity(item) && item.id === aggregate.currentActivityId);
    return activity && isActivity(activity) ? structuredClone(activity) : null;
  }

  async isInUse(): Promise<boolean> {
    const current = await this.getCurrentActivity();
    return current !== null && current.phase !== "finished";
  }

  async commitActivity(
    activity: BuzzerActivityRecord,
    options: { currentActivityId?: string | null } = {},
  ): Promise<ClassroomAggregate> {
    const aggregate = await this.readAggregate();
    const next: ClassroomAggregate = {
      ...aggregate,
      classroomRevision: randomUUID(),
      currentActivityId: options.currentActivityId === undefined ? aggregate.currentActivityId : options.currentActivityId,
      activities: aggregate.activities.map((item) => isActivity(item) && item.id === activity.id ? activity : item),
    };
    if (!aggregate.activities.some((item) => isActivity(item) && item.id === activity.id)) {
      next.activities = [...aggregate.activities, activity];
    }
    await this.store.saveAggregate(next);
    return next;
  }

  async getCurrentRound(activity: BuzzerActivityRecord): Promise<ReturnType<typeof findCurrentRound>> {
    return findCurrentRound(activity);
  }

  currentTime(): number {
    return this.now();
  }

  async getCurrentView(identity: SafeIdentity): Promise<TeacherBuzzerActivityView | StudentBuzzerActivityView> {
    const aggregate = await this.readAggregate();
    const activity = currentActivityFrom(aggregate);
    if (identity.role === "teacher") {
      return { role: "teacher", activity: activity ? this.toTeacherView(activity) : null };
    }
    return { role: "student", activity: activity ? this.toStudentView(activity, identity.groupId ?? "") : null };
  }

  startRound(
    identity: SafeIdentity,
    request: StartBuzzerRoundRequest,
    ensureActive: () => boolean,
  ): Promise<TeacherBuzzerActivityView> {
    return this.coordinator.run(async () => {
      requireTeacher(identity);
      requireActive(ensureActive);
      const aggregate = await this.readAggregate();
      const current = requireCurrentActivity(aggregate, request.activityId);
      requirePhaseRevision(current, request.expectedPhaseRevision);
      let transition: ReturnType<typeof createRound>;
      try { transition = createRound(current, request.questionNumbers, request.durationMinutes, this.now()); }
      catch (cause) { throw mapModelError(cause); }
      requireActive(ensureActive);
      await this.saveActivity(aggregate, transition.activity);
      this.clock.start(transition.round.id, transition.round.remainingAtCheckpointMs);
      this.notify(transition.activity);
      return { role: "teacher", activity: this.toTeacherView(transition.activity) };
    });
  }

  pauseRound(
    identity: SafeIdentity,
    request: BuzzerPhaseCommandRequest,
    roundId: string,
    ensureActive: () => boolean,
  ): Promise<TeacherBuzzerActivityView> {
    return this.changeRoundPhase(identity, request, roundId, "pause", ensureActive);
  }

  continueRound(
    identity: SafeIdentity,
    request: BuzzerPhaseCommandRequest,
    roundId: string,
    ensureActive: () => boolean,
  ): Promise<TeacherBuzzerActivityView> {
    return this.changeRoundPhase(identity, request, roundId, "continue", ensureActive);
  }

  endRound(
    identity: SafeIdentity,
    request: BuzzerPhaseCommandRequest,
    roundId: string,
    ensureActive: () => boolean,
  ): Promise<TeacherBuzzerActivityView> {
    return this.changeRoundPhase(identity, request, roundId, "end", ensureActive);
  }

  finishActivity(
    identity: SafeIdentity,
    request: BuzzerPhaseCommandRequest,
    ensureActive: () => boolean,
  ): Promise<TeacherBuzzerActivityView> {
    return this.coordinator.run(async () => {
      requireTeacher(identity);
      requireActive(ensureActive);
      const aggregate = await this.readAggregate();
      const current = requireCurrentActivity(aggregate, request.activityId);
      requirePhaseRevision(current, request.expectedPhaseRevision);
      if (current.phase !== "preparing") throw failure(409, "INVALID_PHASE", "目前階段無法結束活動。");
      const next: BuzzerActivityRecord = {
        ...current,
        phase: "finished",
        finalizedAt: new Date(this.now()).toISOString(),
        revision: createRevision(),
        phaseRevision: createRevision(),
      };
      requireActive(ensureActive);
      await this.saveActivity(aggregate, next);
      this.notify(next);
      return { role: "teacher", activity: this.toTeacherView(next) };
    });
  }

  returnToPreparation(
    identity: SafeIdentity,
    request: BuzzerPhaseCommandRequest,
    ensureActive: () => boolean,
  ): Promise<TeacherBuzzerActivityView> {
    return this.coordinator.run(async () => {
      requireTeacher(identity);
      requireActive(ensureActive);
      const aggregate = await this.readAggregate();
      const current = requireCurrentActivity(aggregate, request.activityId);
      requirePhaseRevision(current, request.expectedPhaseRevision);
      if (current.phase !== "round-ended") throw failure(409, "INVALID_PHASE", "目前階段無法返回準備。");
      const next = { ...current, phase: "preparing" as const, revision: createRevision(), phaseRevision: createRevision() };
      requireActive(ensureActive);
      await this.saveActivity(aggregate, next);
      this.notify(next);
      return { role: "teacher", activity: this.toTeacherView(next) };
    });
  }

  submitAnswers(
    identity: SafeIdentity,
    roundId: string,
    requestValue: unknown,
    ensureActive: () => boolean,
  ): Promise<BuzzerSubmissionReceipt> {
    const reservation = this.operations.reserve(this.clock.monotonicNow(), identity.groupId ?? "");
    let receivedAtWall: number;
    let request: SubmitBuzzerAnswersRequest;
    let receiveClock: ReturnType<ActivityClock["snapshot"]>;
    let deadlineAt: number | undefined;
    try {
      receivedAtWall = this.now();
      request = validateSubmissionRequest(requestValue);
      receiveClock = this.clock.snapshotAt(roundId, reservation.receivedAtMonotonic);
      deadlineAt = this.clock.deadlineAt(roundId);
    } catch (cause) {
      this.operations.abandon(reservation);
      throw cause;
    }
    return this.operations.enqueue("student-batch", identity.groupId ?? "", reservation, () =>
      this.persistSubmissionBatch(identity, roundId, request, reservation, receivedAtWall, receiveClock, deadlineAt, ensureActive));
  }

  recallAnswer(
    identity: SafeIdentity,
    roundId: string,
    questionNumber: string,
    requestValue: unknown,
    ensureActive: () => boolean,
  ): Promise<void> {
    const reservation = this.operations.reserve(this.clock.monotonicNow(), identity.groupId ?? "");
    let receivedAtWall: number;
    let request: RecallBuzzerAnswerRequest;
    let receiveClock: ReturnType<ActivityClock["snapshot"]>;
    let deadlineAt: number | undefined;
    try {
      receivedAtWall = this.now();
      request = validateRecallRequest(requestValue);
      receiveClock = this.clock.snapshotAt(roundId, reservation.receivedAtMonotonic);
      deadlineAt = this.clock.deadlineAt(roundId);
    } catch (cause) {
      this.operations.abandon(reservation);
      throw cause;
    }
    return this.operations.enqueue("recall", identity.groupId ?? "", reservation, async () => {
      requireStudent(identity);
      requireActive(ensureActive);
      return this.coordinator.run(async () => {
        const aggregate = await this.readAggregate();
        const activity = requireCurrentActivity(aggregate, request.activityId);
        const round = activity.rounds.find((candidate) => candidate.id === roundId);
        if (!round) throw failure(404, "ROUND_NOT_FOUND", "找不到這一輪搶答。");
        validateRoundAdmission(activity, round, reservation, receiveClock, deadlineAt);
        const groupCode = identity.groupId!;
        const question = activity.questionSnapshot.find((item) => item.questionNumber === questionNumber);
        const groupedQuestionNumbers = question?.groupNumber
          ? round.questionNumbers.filter((number) => activity.questionSnapshot.some((item) => item.questionNumber === number && item.groupNumber === question.groupNumber))
          : [questionNumber];
        const latestByQuestion = new Map<string, GroupSubmission>();
        for (const submission of round.submissions) {
          if (submission.groupCode === groupCode) latestByQuestion.set(submission.questionNumber, submission);
        }
        const latestGroup = groupedQuestionNumbers.map((number) => latestByQuestion.get(number));
        if (latestGroup.some((latest) => latest?.status === "returned")) {
          throw failure(409, "ANSWER_RETURNED", question?.groupNumber
            ? `題組 ${question.groupNumber} 有答案已被老師退回，無法整組收回或重送。`
            : "老師已退回此題，無法再次送出或收回。");
        }
        if (latestGroup.some((latest) => !latest || latest.status !== "submitted")) {
          throw failure(409, "SUBMISSION_CLOSED", question?.groupNumber
            ? `題組 ${question.groupNumber} 尚未完整送出，無法整組收回。`
            : "目前沒有可收回的已送出答案。");
        }
        const latestIds = new Set(latestGroup.map((latest) => latest!.id));
        const nextRound: BuzzerRound = {
          ...round,
          submissions: round.submissions.map((item) => latestIds.has(item.id)
            ? { ...item, status: "recalled" as const, answerText: null, recalledAt: new Date(receivedAtWall).toISOString() }
            : item),
        };
        const next = { ...activity, revision: createRevision(), rounds: activity.rounds.map((item) => item.id === round.id ? nextRound : item) };
        requireActive(ensureActive);
        await this.saveActivity(aggregate, next);
        this.notify(next);
      });
    });
  }

  returnAnswer(
    identity: SafeIdentity,
    requestValue: unknown,
    ensureActive: () => boolean,
  ): Promise<TeacherBuzzerActivityView> {
    requireTeacher(identity);
    const request = validateReturnRequest(requestValue);
    return this.coordinator.run(async () => {
      requireActive(ensureActive);
      const aggregate = await this.readAggregate();
      const activity = requireCurrentActivity(aggregate, request.activityId);
      if (request.expectedRevision !== activity.revision) throw failure(409, "STALE_REVISION", "活動內容已更新，請重新載入後再操作。");
      const round = activity.rounds.find((candidate) => candidate.id === request.roundId);
      if (!round) throw failure(404, "ROUND_NOT_FOUND", "找不到這一輪搶答。");
      const allowed = ((activity.phase === "rushing" || activity.phase === "paused") && round.id === activity.currentRoundId) ||
        ((activity.phase === "round-ended" || activity.phase === "finished") && round.status === "ended");
      if (!allowed) throw failure(409, "INVALID_PHASE", "目前階段無法退回答案。");
      const submission = round.submissions.find((item) =>
        item.groupCode === request.groupCode && item.questionNumber === request.questionNumber && item.status === "submitted");
      if (!submission) throw failure(409, "SUBMISSION_CLOSED", "找不到可退回的已提交答案。");
      const nextRound: BuzzerRound = {
        ...round,
        submissions: round.submissions.map((item) => item.id === submission.id
          ? { ...item, status: "returned" as const, returnedAt: new Date(this.now()).toISOString() }
          : item),
      };
      const next = { ...activity, revision: createRevision(), rounds: activity.rounds.map((item) => item.id === round.id ? nextRound : item) };
      requireActive(ensureActive);
      await this.saveActivity(aggregate, next);
      this.notify(next);
      return { role: "teacher", activity: this.toTeacherView(next) };
    });
  }

  dispose(): void {
    this.clock.dispose();
    this.eventHub.close();
  }

  private async changeRoundPhase(
    identity: SafeIdentity,
    request: BuzzerPhaseCommandRequest,
    roundId: string,
    action: "pause" | "continue" | "end",
    ensureActive: () => boolean,
  ): Promise<TeacherBuzzerActivityView> {
    const reservation = this.operations.reserve(this.clock.monotonicNow());
    return this.operations.enqueue("teacher-control", "", reservation, () =>
      this.mutateRoundPhase(identity, request, roundId, action, ensureActive, reservation));
  }

  private async mutateRoundPhase(
    identity: SafeIdentity,
    request: BuzzerPhaseCommandRequest,
    roundId: string,
    action: "pause" | "continue" | "end",
    ensureActive: () => boolean,
    reservation: ReservedActivityOperation,
  ): Promise<TeacherBuzzerActivityView> {
    return this.coordinator.run(async () => {
      requireTeacher(identity);
      requireActive(ensureActive);
      const aggregate = await this.readAggregate();
      const current = requireCurrentActivity(aggregate, request.activityId);
      requirePhaseRevision(current, request.expectedPhaseRevision);
      const round = current.rounds.find((candidate) => candidate.id === roundId);
      if (!round) throw failure(404, "ROUND_NOT_FOUND", "找不到這一輪搶答。");
      const deadlineAt = this.clock.deadlineAt(round.id);
      if ((action === "pause" || action === "end") && current.phase === "rushing" &&
        deadlineAt !== undefined && reservation.receivedAtMonotonic > deadlineAt) {
        const endedAt = new Date(this.now()).toISOString();
        const endedRound: BuzzerRound = {
          ...round,
          status: "ended",
          remainingAtCheckpointMs: 0,
          checkpointedAt: endedAt,
          endedAt,
        };
        const timedOut: BuzzerActivityRecord = {
          ...current,
          phase: "round-ended",
          revision: createRevision(),
          phaseRevision: createRevision(),
          rounds: current.rounds.map((candidate) => candidate.id === roundId ? endedRound : candidate),
        };
        requireActive(ensureActive);
        await this.saveActivity(aggregate, timedOut);
        this.clock.stop(round.id);
        this.notify(timedOut);
        throw failure(409, "INVALID_PHASE", "搶答時間已結束，本輪已自動結束。");
      }
      let nextRound: BuzzerRound;
      let nextPhase: BuzzerActivityRecord["phase"];
      if (action === "pause") {
        if (current.phase !== "rushing" || round.status !== "running") throw failure(409, "INVALID_PHASE", "目前階段無法暫停。");
        const clock = this.clock.snapshotAt(round.id, reservation.receivedAtMonotonic);
        if (clock?.storageBlocked) throw failure(503, "STORAGE_UNAVAILABLE", "搶答計時儲存尚未恢復，請稍後重試。");
        nextRound = { ...round, status: "paused", remainingAtCheckpointMs: clock?.remainingTimeMs ?? round.remainingAtCheckpointMs, checkpointedAt: new Date(this.now()).toISOString() };
        nextPhase = "paused";
      } else if (action === "continue") {
        if (current.phase !== "paused" || round.status !== "paused") throw failure(409, "INVALID_PHASE", "目前階段無法繼續。");
        nextRound = { ...round, status: "running", checkpointedAt: new Date(this.now()).toISOString() };
        nextPhase = "rushing";
      } else {
        if ((current.phase !== "rushing" && current.phase !== "paused") || round.status === "ended") throw failure(409, "INVALID_PHASE", "目前階段無法結束本輪。");
        const clock = this.clock.snapshotAt(round.id, reservation.receivedAtMonotonic);
        if (clock?.storageBlocked) throw failure(503, "STORAGE_UNAVAILABLE", "搶答計時儲存尚未恢復，請稍後重試。");
        nextRound = { ...round, status: "ended", remainingAtCheckpointMs: clock?.remainingTimeMs ?? round.remainingAtCheckpointMs, checkpointedAt: new Date(this.now()).toISOString(), endedAt: new Date(this.now()).toISOString() };
        nextPhase = "round-ended";
      }
      const next: BuzzerActivityRecord = {
        ...current,
        phase: nextPhase,
        revision: createRevision(),
        phaseRevision: createRevision(),
        rounds: current.rounds.map((candidate) => candidate.id === roundId ? nextRound : candidate),
      };
      requireActive(ensureActive);
      await this.saveActivity(aggregate, next);
      if (action === "continue") this.clock.start(round.id, nextRound.remainingAtCheckpointMs);
      else this.clock.stop(round.id);
      this.notify(next);
      return { role: "teacher", activity: this.toTeacherView(next) };
    });
  }

  private async saveActivity(aggregate: ClassroomAggregate, activity: BuzzerActivityRecord): Promise<void> {
    const next: ClassroomAggregate = {
      ...aggregate,
      classroomRevision: createRevision(),
      activities: aggregate.activities.map((item) => isActivity(item) && item.id === activity.id ? activity : item),
    };
    try { await this.store.saveAggregate(next); }
    catch { throw failure(503, "STORAGE_UNAVAILABLE", "搶答資料目前無法儲存，請稍後重試。"); }
  }

  private async persistSubmissionBatch(
    identity: SafeIdentity,
    roundId: string,
    request: SubmitBuzzerAnswersRequest,
    reservation: ReservedActivityOperation,
    receivedAtWall: number,
    receiveClock: ReturnType<ActivityClock["snapshot"]>,
    deadlineAt: number | undefined,
    ensureActive: () => boolean,
  ): Promise<BuzzerSubmissionReceipt> {
    requireStudent(identity);
    requireActive(ensureActive);
    return this.coordinator.run(async () => {
      const aggregate = await this.readAggregate();
      const activity = requireCurrentActivity(aggregate, request.activityId);
      const round = activity.rounds.find((candidate) => candidate.id === roundId);
      if (!round) throw failure(404, "ROUND_NOT_FOUND", "找不到這一輪搶答。");
      if (activity.currentRoundId !== roundId) throw failure(409, "INVALID_PHASE", "此輪已不是目前搶答輪次，無法重播送出結果。");
      const orderedAnswers = orderAnswers(round.questionNumbers, request.answers);
      const fingerprint = createHash("sha256").update(JSON.stringify({
        roundId,
        answers: orderedAnswers,
      })).digest("base64url");
      const groupCode = identity.groupId!;
      const existing = activity.rounds.flatMap((candidate) => candidate.operations)
        .find((operation) => operation.groupCode === groupCode && operation.operationId === request.operationId);
      if (existing) {
        if (existing.roundId !== roundId || existing.requestFingerprint !== fingerprint) {
          throw failure(409, "IDEMPOTENCY_CONFLICT", "此送出編號已用於不同答案，請重新送出。");
        }
        return { results: structuredClone(existing.result) };
      }
      validateRoundAdmission(activity, round, reservation, receiveClock, deadlineAt);
      const latestByQuestion = new Map<string, GroupSubmission>();
      for (const submission of round.submissions) {
        if (submission.groupCode === groupCode) latestByQuestion.set(submission.questionNumber, submission);
      }
      const suppliedByQuestion = new Map(orderedAnswers.map((answer) => [answer.questionNumber, answer]));
      const questionByNumber = new Map(activity.questionSnapshot.map((question) => [question.questionNumber, question]));
      const groupMembers = new Map<string, string[]>();
      for (const questionNumber of round.questionNumbers) {
        const groupNumber = questionByNumber.get(questionNumber)?.groupNumber;
        if (!groupNumber) continue;
        const members = groupMembers.get(groupNumber) ?? [];
        members.push(questionNumber);
        groupMembers.set(groupNumber, members);
      }
      const groupedQuestionNumbers = new Set([...groupMembers.values()].flat());
      const outcomeByQuestion = new Map<string, BuzzerSubmissionReceiptItem>();
      let attemptedUnitCount = 0;
      let attemptedGroupCount = 0;

      for (const [groupNumber, members] of groupMembers) {
        const hasNonblankAnswer = members.some((questionNumber) => (suppliedByQuestion.get(questionNumber)?.answer.trim().length ?? 0) > 0);
        if (!hasNonblankAnswer) continue;
        attemptedUnitCount += 1;
        attemptedGroupCount += 1;
        const missing = members.filter((questionNumber) => !suppliedByQuestion.has(questionNumber));
        const blank = members.filter((questionNumber) => suppliedByQuestion.has(questionNumber) && suppliedByQuestion.get(questionNumber)!.answer.trim().length === 0);
        const overlong = members.filter((questionNumber) => suppliedByQuestion.has(questionNumber) && Array.from(suppliedByQuestion.get(questionNumber)!.answer.trim()).length > 2_000);
        const returnedMember = members.find((questionNumber) => latestByQuestion.get(questionNumber)?.status === "returned");
        const submittedMember = members.find((questionNumber) => latestByQuestion.get(questionNumber)?.status === "submitted");
        const groupInvalid = missing.length > 0 || blank.length > 0 || overlong.length > 0;
        const groupStateInvalid = returnedMember !== undefined || submittedMember !== undefined;
        if (groupInvalid || groupStateInvalid) {
          for (const questionNumber of members) {
            let code: BuzzerActivityErrorCode = "INVALID_ANSWER";
            let error = `題組 ${groupNumber} 有成員答案無效，整組未送出。`;
            if (returnedMember) {
              code = "ANSWER_RETURNED";
              error = `題組 ${groupNumber} 的第 ${returnedMember} 題已被老師退回，無法整組重送。`;
            } else if (submittedMember) {
              code = "ANSWER_ALREADY_SUBMITTED";
              error = `題組 ${groupNumber} 的第 ${submittedMember} 題已送出，請先整組收回。`;
            } else if (missing.includes(questionNumber)) {
              error = `題組 ${groupNumber} 未完整送出：缺少第 ${questionNumber} 題答案。`;
            } else if (blank.includes(questionNumber)) {
              error = `題組 ${groupNumber} 第 ${questionNumber} 題答案不可空白。`;
            } else if (overlong.includes(questionNumber)) {
              error = `題組 ${groupNumber} 第 ${questionNumber} 題答案超過 2,000 個 Unicode 碼點。`;
            }
            outcomeByQuestion.set(questionNumber, { questionNumber, status: "rejected", code, error });
          }
        } else {
          for (const questionNumber of members) outcomeByQuestion.set(questionNumber, { questionNumber, status: "accepted" });
        }
      }

      for (const answer of orderedAnswers) {
        if (groupedQuestionNumbers.has(answer.questionNumber)) continue;
        const length = Array.from(answer.answer.trim()).length;
        if (length < 1 || length > 2_000) {
          if (attemptedGroupCount === 0) {
            throw failure(400, "INVALID_ANSWER", "每題答案去除前後空白後，需為 1 到 2,000 個 Unicode 碼點。");
          }
          outcomeByQuestion.set(answer.questionNumber, rejectedResult(
            answer.questionNumber,
            "INVALID_ANSWER",
            `第 ${answer.questionNumber} 題答案去除前後空白後，需為 1 到 2,000 個 Unicode 碼點。`,
          ));
          attemptedUnitCount += 1;
          continue;
        }
        attemptedUnitCount += 1;
        const previous = latestByQuestion.get(answer.questionNumber);
        if (previous?.status === "returned") outcomeByQuestion.set(answer.questionNumber, rejectedResult(answer.questionNumber, "ANSWER_RETURNED", "老師已退回此題，無法再次送出。"));
        else if (previous?.status === "submitted") outcomeByQuestion.set(answer.questionNumber, rejectedResult(answer.questionNumber, "ANSWER_ALREADY_SUBMITTED", "此題已送出，請先收回答案再編輯。"));
        else outcomeByQuestion.set(answer.questionNumber, { questionNumber: answer.questionNumber, status: "accepted" });
      }
      if (attemptedUnitCount === 0) throw failure(400, "INVALID_ANSWER", "至少填寫一個答案再送出；空白題組會略過。");
      const outcomes = round.questionNumbers.flatMap((questionNumber) => {
        const outcome = outcomeByQuestion.get(questionNumber);
        return outcome ? [outcome] : [];
      });
      const eligible = new Set(outcomes.filter((item) => item.status === "accepted").map((item) => item.questionNumber));
      if (eligible.size === 0) {
        const first = outcomes.find((item) => item.status === "rejected")!;
        const status = first.code === "INVALID_ANSWER" ? 400 : 409;
        throw new BuzzerActivityServiceError(status, first.code!, first.error!, outcomes);
      }

      const submissions: GroupSubmission[] = [];
      const receiveOrder = nextReceiveOrder(activity);
      let rankingActivity = activity;
      for (const answer of orderedAnswers) {
        if (!eligible.has(answer.questionNumber)) continue;
        const successfulCountSnapshot = countSuccessfulAnswers(rankingActivity, groupCode);
        const submission: GroupSubmission = {
          id: randomUUID(),
          operationId: request.operationId,
          roundId,
          questionNumber: answer.questionNumber,
          groupCode,
          answerText: answer.answer,
          receivedAt: new Date(receivedAtWall).toISOString(),
          receiveSequence: reservation.receiveSequence,
          receiveOrder,
          remainingTimeAtReceiveMs: receiveClock?.remainingTimeMs ?? round.remainingAtCheckpointMs,
          successfulCountSnapshot,
          status: "submitted",
          recalledAt: null,
          returnedAt: null,
        };
        submissions.push(submission);
        const rankingRound = rankingActivity.rounds.find((candidate) => candidate.id === roundId)!;
        rankingActivity = {
          ...rankingActivity,
          rounds: rankingActivity.rounds.map((candidate) => candidate.id === roundId
            ? { ...rankingRound, submissions: [...rankingRound.submissions, submission] }
            : candidate),
        };
      }
      const operation = {
        operationId: request.operationId,
        groupCode,
        roundId,
        receivedAt: new Date(receivedAtWall).toISOString(),
        receiveSequence: reservation.receiveSequence,
        receiveOrder,
        remainingTimeAtReceiveMs: receiveClock?.remainingTimeMs ?? round.remainingAtCheckpointMs,
        requestFingerprint: fingerprint,
        questionNumbers: submissions.map((item) => item.questionNumber),
        result: outcomes,
      };
      const changedRound: BuzzerRound = {
        ...round,
        submissions: [...round.submissions, ...submissions],
        operations: [...round.operations, operation],
      };
      const next: BuzzerActivityRecord = {
        ...activity,
        revision: createRevision(),
        rounds: activity.rounds.map((item) => item.id === roundId ? changedRound : item),
      };
      requireActive(ensureActive);
      await this.saveActivity(aggregate, next);
      this.notify(next);
      return { results: outcomes };
    });
  }

  private notify(activity: BuzzerActivityRecord): void {
    this.eventHub.publish({ activityId: activity.id, revision: activity.revision });
  }

  private toTeacherView(activity: BuzzerActivityRecord): NonNullable<TeacherBuzzerActivityView["activity"]> {
    const currentRound = findCurrentRound(activity);
    const selectedQuestionNumbers = new Set(activity.phase === "preparing" ? [] : currentRound?.questionNumbers ?? []);
    return {
      id: activity.id,
      revision: activity.revision,
      phaseRevision: activity.phaseRevision,
      guidedNotesName: activity.guidedNotesName,
      phase: activity.phase,
      questions: activity.questionSnapshot.map((question) => ({
        ...question,
        groupNumber: question.groupNumber ?? null,
        used: activity.usedQuestionNumbers.includes(question.questionNumber),
        selected: selectedQuestionNumbers.has(question.questionNumber),
      })),
      usedQuestionNumbers: [...activity.usedQuestionNumbers],
      currentRoundId: activity.currentRoundId,
      rounds: activity.rounds.map((round) => this.toTeacherRound(round, activity)),
      summary: summarizeActivity(activity, this.groups.length),
    };
  }

  private toTeacherRound(round: BuzzerRound, activity: BuzzerActivityRecord) {
    const eligible = round.submissions.filter((submission) => submission.status !== "recalled");
    const orderedByQuestion = new Map<string, GroupSubmission[]>();
    for (const submission of eligible) {
      const items = orderedByQuestion.get(submission.questionNumber) ?? [];
      items.push(submission);
      orderedByQuestion.set(submission.questionNumber, items);
    }
    const rankById = new Map<string, number>();
    for (const items of orderedByQuestion.values()) {
      rankSubmissions(items).forEach((submission, index) => rankById.set(submission.id, index + 1));
    }
    const submissions: TeacherSubmissionDto[] = eligible.map((submission) => ({
      id: submission.id,
      groupCode: submission.groupCode,
      questionNumber: submission.questionNumber,
      answer: submission.answerText,
      receivedAt: submission.receivedAt,
      remainingTimeAtReceiveMs: submission.remainingTimeAtReceiveMs,
      successfulCountSnapshot: submission.successfulCountSnapshot,
      rank: rankById.get(submission.id) ?? null,
      status: submission.status,
    }));
    const submittedGroupCounts: Record<string, number> = {};
    const winners: BuzzerWinnerDto[] = [];
    for (const questionNumber of round.questionNumbers) {
      const records = rankSubmissions(orderedByQuestion.get(questionNumber) ?? []);
      submittedGroupCounts[questionNumber] = new Set(records.map((submission) => submission.groupCode)).size;
      const winner = records.find((submission) => submission.status === "submitted");
      if (winner?.answerText) winners.push({ questionNumber, answer: winner.answerText, groupCode: winner.groupCode });
    }
    return {
      id: round.id,
      questionNumbers: [...round.questionNumbers],
      durationMinutes: round.durationMinutes,
      status: round.status,
      ...(round.id === activity.currentRoundId ? { clock: this.clockFor(round) } : {}),
      submittedGroupCounts,
      submissions,
      winners,
    };
  }

  private toStudentView(activity: BuzzerActivityRecord, groupCode: string): StudentBuzzerActivityView["activity"] {
    if (activity.phase === "preparing") return {
      id: activity.id,
      revision: activity.revision,
      phase: "preparing",
      waitMessage: "請稍候，老師正在準備搶答題目。",
    };
    if (activity.phase === "rushing" || activity.phase === "paused") {
      const round = findCurrentRound(activity);
      if (!round) return { id: activity.id, revision: activity.revision, phase: "preparing", waitMessage: "請稍候，老師正在準備搶答題目。" };
      const clock = this.clockFor(round);
      const latestByQuestion = new Map<string, GroupSubmission>();
      for (const submission of round.submissions) {
        if (submission.groupCode === groupCode) latestByQuestion.set(submission.questionNumber, submission);
      }
      return {
        id: activity.id,
        revision: activity.revision,
        phase: activity.phase,
        roundId: round.id,
        clock,
        questions: round.questionNumbers.map((questionNumber) => {
          const question = activity.questionSnapshot.find((item) => item.questionNumber === questionNumber)!;
          const records = round.submissions.filter((submission) => submission.questionNumber === questionNumber && submission.groupCode === groupCode);
          const own = records[records.length - 1];
          const isReturned = own?.status === "returned";
          const isSubmitted = own?.status === "submitted";
          const groupMembers = question.groupNumber
            ? round.questionNumbers.filter((number) => activity.questionSnapshot.some((item) => item.questionNumber === number && item.groupNumber === question.groupNumber))
            : [questionNumber];
          const groupHasReturned = Boolean(question.groupNumber) && groupMembers.some((number) => latestByQuestion.get(number)?.status === "returned");
          const groupHasSubmitted = Boolean(question.groupNumber) && groupMembers.some((number) => latestByQuestion.get(number)?.status === "submitted");
          const groupFullySubmitted = Boolean(question.groupNumber) && groupMembers.length > 0 && groupMembers.every((number) => latestByQuestion.get(number)?.status === "submitted");
          const groupLocked = groupHasReturned || groupHasSubmitted;
          return {
            ...question,
            groupNumber: question.groupNumber ?? null,
            ownAnswer: own ? { questionNumber, answer: own.status === "recalled" ? null : own.answerText, status: own.status } : null,
            canEdit: question.groupNumber ? !groupLocked : !isReturned && !isSubmitted,
            canSubmit: activity.phase === "rushing" && !(question.groupNumber ? groupLocked : isReturned || isSubmitted) && !clock.storageBlocked && clock.remainingTimeMs > 0,
            canRecall: activity.phase === "rushing" && (question.groupNumber ? groupFullySubmitted && !groupHasReturned : isSubmitted) && !clock.storageBlocked,
            returned: isReturned,
          };
        }),
      };
    }

    const selected = new Set(activity.usedQuestionNumbers);
    return {
      id: activity.id,
      revision: activity.revision,
      phase: activity.phase,
      questions: activity.questionSnapshot.filter((question) => selected.has(question.questionNumber)).map((question) => {
        const winner = currentWinner(activity.rounds.flatMap((round) => round.submissions)
          .filter((submission) => submission.questionNumber === question.questionNumber));
        const ownRecords = activity.rounds.flatMap((round) => round.submissions)
          .filter((submission) => submission.questionNumber === question.questionNumber && submission.groupCode === groupCode);
        const own = ownRecords[ownRecords.length - 1];
        return {
          questionNumber: question.questionNumber,
          text: question.text,
          displayOrder: question.displayOrder,
          groupNumber: question.groupNumber ?? null,
          winner: winner?.answerText ? { questionNumber: question.questionNumber, answer: winner.answerText, groupCode: winner.groupCode } : null,
          ownAnswer: own && own.status !== "recalled" && own.answerText !== null
            ? { questionNumber: question.questionNumber, answer: own.answerText, status: own.status }
            : null,
        };
      }),
    };
  }

  private clockFor(round: BuzzerRound): BuzzerClockDto {
    const runtime = this.clock.snapshot(round.id);
    return runtime ?? {
      remainingTimeMs: round.remainingAtCheckpointMs,
      projectionFloorMs: round.remainingAtCheckpointMs,
      projectedAt: this.now(),
      storageBlocked: false,
    };
  }

  private async tickClock(): Promise<void> {
    if (this.clockTickPending) return;
    this.clockTickPending = true;
    try {
      const activity = await this.getCurrentActivity();
      if (!activity || activity.phase !== "rushing") return;
      const round = findCurrentRound(activity);
      if (!round || round.status !== "running") return;
      const snapshot = this.clock.snapshot(round.id);
      if (!snapshot) return;
      if (this.clock.checkpointDue(round.id)) {
        await this.checkpoint(activity.id, round.id, activity.revision);
        return;
      }
      if (snapshot.remainingTimeMs === 0 && !snapshot.storageBlocked) {
        const deadlineAt = this.clock.deadlineAt(round.id);
        if (deadlineAt !== undefined) await this.expireRound(activity.id, round.id, activity.phaseRevision, deadlineAt);
      }
    } finally {
      this.clockTickPending = false;
    }
  }

  private async checkpoint(activityId: string, roundId: string, lastKnownRevision: string): Promise<void> {
    try {
      await this.coordinator.run(async () => {
        const aggregate = await this.readAggregate();
        const activity = currentActivityFrom(aggregate);
        if (!activity || activity.id !== activityId || activity.phase !== "rushing") return;
        const round = activity.rounds.find((candidate) => candidate.id === roundId && candidate.status === "running");
        if (!round || !this.clock.checkpointDue(roundId)) return;
        const remainingTimeMs = this.clock.sampleForCheckpoint(roundId);
        if (remainingTimeMs === undefined) return;
        const nextRound = { ...round, remainingAtCheckpointMs: remainingTimeMs, checkpointedAt: new Date(this.now()).toISOString() };
        const next = { ...activity, revision: createRevision(), rounds: activity.rounds.map((item) => item.id === roundId ? nextRound : item) };
        await this.saveActivity(aggregate, next);
        this.clock.checkpointCommitted(roundId, remainingTimeMs);
        this.notify(next);
      });
    } catch {
      this.clock.checkpointFailed(roundId);
      this.eventHub.publish({ activityId, revision: lastKnownRevision });
    }
  }

  private async expireRound(activityId: string, roundId: string, phaseRevision: string, activeDeadline?: number): Promise<void> {
    const deadline = activeDeadline ?? this.clock.deadlineAt(roundId);
    if (deadline === undefined) return;
    const reservation = this.operations.reserve(deadline);
    await this.operations.enqueue("expiry", "", reservation, () => this.coordinator.run(async () => {
      const aggregate = await this.readAggregate();
      const activity = currentActivityFrom(aggregate);
      if (!activity || activity.id !== activityId || activity.phase !== "rushing" || activity.phaseRevision !== phaseRevision ||
        this.clock.deadlineAt(roundId) !== deadline) return;
      const round = activity.rounds.find((candidate) => candidate.id === roundId && candidate.status === "running");
      if (!round || this.clock.snapshot(roundId)?.remainingTimeMs !== 0) return;
      const nowIso = new Date(this.now()).toISOString();
      const nextRound = { ...round, status: "ended" as const, remainingAtCheckpointMs: 0, checkpointedAt: nowIso, endedAt: nowIso };
      const next: BuzzerActivityRecord = {
        ...activity,
        phase: "round-ended",
        revision: createRevision(),
        phaseRevision: createRevision(),
        rounds: activity.rounds.map((item) => item.id === roundId ? nextRound : item),
      };
      try {
        await this.saveActivity(aggregate, next);
        this.clock.stop(roundId);
        this.notify(next);
      } catch {
        this.clock.checkpointFailed(roundId);
      }
    }));
  }
}

function requireTeacher(identity: SafeIdentity): void {
  if (identity.role !== "teacher" || identity.groupId !== null) {
    throw failure(403, "ROLE_FORBIDDEN", "僅限老師管理搶答活動。");
  }
}

function requireStudent(identity: SafeIdentity): void {
  if (identity.role !== "student" || identity.groupId === null) {
    throw failure(403, "ROLE_FORBIDDEN", "僅限學生組別提交或收回答案。");
  }
}

function requireActive(ensureActive: () => boolean): void {
  if (!ensureActive()) throw failure(401, "AUTH_REQUIRED", "登入狀態已失效，請重新登入。");
}

function requireCurrentActivity(aggregate: ClassroomAggregate, expectedId: unknown): BuzzerActivityRecord {
  if (!aggregate.currentActivityId) throw failure(404, "ACTIVITY_NOT_FOUND", "目前沒有進行中的搶答活動。");
  if (typeof expectedId !== "string" || expectedId !== aggregate.currentActivityId) {
    throw failure(409, "STALE_ACTIVITY", "活動已更新，請重新載入目前狀態。");
  }
  const activity = currentActivityFrom(aggregate);
  if (!activity) throw failure(404, "ACTIVITY_NOT_FOUND", "找不到目前搶答活動。");
  return activity;
}

function requirePhaseRevision(activity: BuzzerActivityRecord, expected: unknown): void {
  if (typeof expected !== "string" || expected !== activity.phaseRevision) {
    throw failure(409, "STALE_REVISION", "活動階段已更新，請重新載入後再操作。");
  }
}

function currentActivityFrom(aggregate: ClassroomAggregate): BuzzerActivityRecord | null {
  if (!aggregate.currentActivityId) return null;
  const activity = aggregate.activities.find((item) => isActivity(item) && item.id === aggregate.currentActivityId);
  return activity && isActivity(activity) ? activity : null;
}

function nextReceiveOrder(activity: BuzzerActivityRecord): number {
  const storedOrders = activity.rounds.flatMap((round) => [
    ...round.submissions.map((submission) => submission.receiveOrder),
    ...round.operations.map((operation) => operation.receiveOrder),
  ]).filter((value): value is number => value !== undefined && Number.isInteger(value) && value >= 0);
  return Math.max(0, ...storedOrders) + 1;
}

function mapModelError(cause: unknown): BuzzerActivityServiceError {
  if (cause instanceof BuzzerActivityModelError) {
    return cause.code === "INVALID_DURATION"
      ? failure(400, cause.code, "搶答時間需為 1 到 180 分鐘的整數。")
      : failure(400, cause.code, "題目選擇無效，請重新選擇尚未使用的題目。" );
  }
  return failure(400, "INVALID_ACTIVITY_REQUEST", "搶答操作資料無效，請重新確認。");
}

function failure(status: number, code: BuzzerActivityErrorCode, message: string): BuzzerActivityServiceError {
  return new BuzzerActivityServiceError(status, code, message);
}

function validateSubmissionRequest(value: unknown): SubmitBuzzerAnswersRequest {
  if (!isRecord(value) || typeof value.activityId !== "string" || !value.activityId ||
    typeof value.operationId !== "string" || value.operationId.length < 1 || value.operationId.length > 128 ||
    /[\u0000-\u001f\u007f]/u.test(value.operationId) || !Array.isArray(value.answers) || value.answers.length === 0) {
    throw failure(400, "INVALID_ACTIVITY_REQUEST", "送出資料格式無效，請重新確認。");
  }
  const answers: SubmitBuzzerAnswersRequest["answers"] = [];
  const seen = new Set<string>();
  for (const entry of value.answers) {
    if (!isRecord(entry) || typeof entry.questionNumber !== "string" ||
      !/^[1-9][0-9]*$/u.test(entry.questionNumber) || typeof entry.answer !== "string" ||
      seen.has(entry.questionNumber)) {
      throw failure(400, "INVALID_ACTIVITY_REQUEST", "送出資料格式無效，請重新確認。");
    }
    const answer = entry.answer.trim();
    seen.add(entry.questionNumber);
    answers.push({ questionNumber: entry.questionNumber, answer });
  }
  return { activityId: value.activityId, operationId: value.operationId, answers };
}

function validateRecallRequest(value: unknown): RecallBuzzerAnswerRequest {
  if (!isRecord(value) || typeof value.activityId !== "string" || !value.activityId) {
    throw failure(400, "INVALID_ACTIVITY_REQUEST", "收回資料格式無效，請重新確認。");
  }
  return { activityId: value.activityId };
}

function validateReturnRequest(value: unknown): ReturnBuzzerAnswerRequest {
  if (!isRecord(value) || typeof value.activityId !== "string" || !value.activityId ||
    typeof value.expectedRevision !== "string" || !value.expectedRevision ||
    typeof value.roundId !== "string" || !value.roundId ||
    typeof value.questionNumber !== "string" || !/^[1-9][0-9]*$/u.test(value.questionNumber) ||
    typeof value.groupCode !== "string" || !value.groupCode) {
    throw failure(400, "INVALID_ACTIVITY_REQUEST", "退回答案資料格式無效，請重新確認。");
  }
  return {
    activityId: value.activityId,
    expectedRevision: value.expectedRevision,
    roundId: value.roundId,
    questionNumber: value.questionNumber,
    groupCode: value.groupCode,
  };
}

function validateRoundAdmission(
  activity: BuzzerActivityRecord,
  round: BuzzerRound,
  reservation: ReservedActivityOperation,
  receiveClock: ReturnType<ActivityClock["snapshot"]>,
  deadlineAt: number | undefined,
): void {
  if (activity.phase !== "rushing" || round.status !== "running") {
    throw failure(409, "SUBMISSION_CLOSED", "本輪目前不接受答案操作。");
  }
  if (!receiveClock || deadlineAt === undefined || receiveClock.storageBlocked) {
    throw failure(503, "STORAGE_UNAVAILABLE", "暫時無法儲存搶答進度，倒數已停住。儲存恢復後會繼續。");
  }
  if (reservation.receivedAtMonotonic > deadlineAt) {
    throw failure(409, "SUBMISSION_CLOSED", "搶答時間已結束，無法送出或收回答案。");
  }
}

function orderAnswers(
  roundQuestionNumbers: readonly string[],
  answers: SubmitBuzzerAnswersRequest["answers"],
): SubmitBuzzerAnswersRequest["answers"] {
  const order = new Map(roundQuestionNumbers.map((number, index) => [number, index]));
  if (answers.some((answer) => !order.has(answer.questionNumber))) {
    throw failure(400, "INVALID_QUESTION_SELECTION", "答案包含未選入本輪的題目。");
  }
  return [...answers].sort((left, right) => order.get(left.questionNumber)! - order.get(right.questionNumber)!);
}

function rejectedResult(
  questionNumber: string,
  code: "ANSWER_ALREADY_SUBMITTED" | "ANSWER_RETURNED" | "INVALID_ANSWER",
  error: string,
): BuzzerSubmissionReceiptItem {
  return { questionNumber, status: "rejected", code, error };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isActivity(value: unknown): value is BuzzerActivityRecord {
  return typeof value === "object" && value !== null && "id" in value && "phase" in value &&
    typeof value.id === "string" && typeof value.phase === "string";
}
