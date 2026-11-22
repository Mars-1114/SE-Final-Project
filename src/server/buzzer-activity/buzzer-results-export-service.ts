import { createHash } from "node:crypto";
import type { SafeIdentity } from "../../shared/auth-contracts.js";
import type {
  BuzzerResultsExportRequest,
  BuzzerResultsExportResponse,
  BuzzerResultsExportStatusResponse,
  BuzzerResultsExportErrorCode,
  ExportSummary,
} from "../../shared/buzzer-results-export-contracts.js";
import type { ClassroomAggregate } from "../guided-notes/encrypted-guided-notes-store.js";
import { createRevision, isBuzzerActivityRecord, type BuzzerActivityRecord, type PendingSourceExport } from "./activity-model.js";
import { BuzzerActivityService } from "./buzzer-activity-service.js";
import { summarizeActivity } from "./activity-summary.js";
import { GoogleAuthorizationError, GoogleSheetsAuthorizationService } from "./google-sheets-authorization.js";
import { GoogleSheetsWriter, GoogleSheetsWriterError, matchesLiteralCellValue, type GoogleSheetsBatchOutcome, type GoogleSheetsBatchRequest } from "../guided-notes/google-sheets-writer.js";

export class BuzzerResultsExportError extends Error {
  constructor(
    readonly status: number,
    readonly code: BuzzerResultsExportErrorCode,
    message: string,
    readonly questionNumbers: string[] = [],
    readonly writeSettlement?: "pending" | "settled",
  ) {
    super(message);
    this.name = "BuzzerResultsExportError";
  }
}

interface InFlightWrite {
  promise: Promise<GoogleSheetsBatchOutcome>;
  active: boolean;
  outcome?: GoogleSheetsBatchOutcome;
  settlementPersisted?: boolean;
}

type ExportPreparation =
  | { kind: "response"; response: BuzzerResultsExportResponse }
  | { kind: "resume"; pending: PendingSourceExport; accessToken: string; inFlight?: InFlightWrite }
  | { kind: "settle"; pending: PendingSourceExport; fingerprint: string; entry: InFlightWrite }
  | { kind: "start"; pending: PendingSourceExport; accessToken: string; requests: GoogleSheetsBatchRequest[]; inFlight: InFlightWrite };

export interface BuzzerResultsExportServiceOptions {
  activities: BuzzerActivityService;
  authorization: GoogleSheetsAuthorizationService;
  writer?: GoogleSheetsWriter;
  now?: () => number;
  responseWaitMs?: number;
}

/** Coordinates classroom snapshots with a per-source durable write fence. */
export class BuzzerResultsExportService {
  readonly activities: BuzzerActivityService;
  readonly authorization: GoogleSheetsAuthorizationService;
  readonly writer: GoogleSheetsWriter;
  private readonly now: () => number;
  private readonly responseWaitMs: number;
  private readonly inFlight = new Map<string, InFlightWrite>();

  constructor(options: BuzzerResultsExportServiceOptions) {
    this.activities = options.activities;
    this.authorization = options.authorization;
    this.writer = options.writer ?? new GoogleSheetsWriter();
    this.now = options.now ?? Date.now;
    this.responseWaitMs = options.responseWaitMs ?? 12_000;
  }

  async getStatus(identity: SafeIdentity): Promise<BuzzerResultsExportStatusResponse> {
    requireTeacher(identity);
    const aggregate = await this.readAggregate();
    const current = getCurrentActivity(aggregate);
    const sourceDocumentId = current?.sourceSnapshot?.sourceDocumentId;
    const pending = sourceDocumentId
      ? aggregate.pendingExports.find((candidate) => candidate.sourceDocumentId === sourceDocumentId)
      : undefined;
    return {
      activityId: current?.id ?? null,
      writeSettlement: pending ? "pending" : "settled",
      recoverableOperation: pending && current && pending.activityId === current.id && pending.teacherIdentity === identityKey(identity)
        ? { operationId: pending.operationId, expectedRevision: pending.expectedRevision }
        : null,
    };
  }

  async exportResults(identity: SafeIdentity, request: BuzzerResultsExportRequest): Promise<BuzzerResultsExportResponse> {
    requireTeacher(identity);
    validateRequest(request);
    const preparation = await this.activities.coordinator.run(async (): Promise<ExportPreparation> => {
      const aggregate = await this.readAggregate();
      const activity = requireCurrentActivity(aggregate, request.activityId);
      const sourceSnapshot = activity.sourceSnapshot;
      if (!sourceSnapshot?.sourceDocumentId) throw fail(409, "SOURCE_MAPPING_UNVERIFIED", "找不到活動匯入時保存的原 Google Sheets 來源，匯出未進行。");
      const teacherIdentity = identityKey(identity);
      const fingerprint = operationFingerprint(identity, request);

      const pending = aggregate.pendingExports.find((candidate) => candidate.sourceDocumentId === sourceSnapshot.sourceDocumentId);
      if (pending && (pending.activityId !== activity.id || pending.teacherIdentity !== teacherIdentity)) {
        throw fail(409, "EXPORT_IN_PROGRESS", "原 Google Sheets 仍有一筆屬於其他活動或老師的匯出尚未確認，請勿由目前活動重讀或重送。", [], "pending");
      }
      const exportState = activity.exportState;
      if (exportState.completedOperationIds.includes(request.operationId)) {
        if (exportState.lastOperationId === request.operationId) {
          if (exportState.lastOperationFingerprint !== fingerprint || exportState.lastOperationTeacherIdentity !== teacherIdentity) {
            throw fail(409, "EXPORT_IDEMPOTENCY_CONFLICT", "此匯出編號已用於不同操作，請重新操作。");
          }
          if (!exportState.lastOperationSummary) throw fail(503, "EXPORT_STATE_UNAVAILABLE", "無法讀取上次匯出摘要，請重新整理後再試。");
          return { kind: "response", response: responseFor(activity.id, request.operationId, exportState.lastOperationSummary, pending ? "pending" : "settled") };
        }
        throw fail(409, "EXPORT_OPERATION_EXPIRED", "此匯出操作已由較新的操作取代，請查看目前結果；如需匯出請重新啟動操作。");
      }
      if (exportState.lastOperationId === request.operationId &&
        (exportState.lastOperationFingerprint !== fingerprint || exportState.lastOperationTeacherIdentity !== teacherIdentity)) {
        throw fail(409, "EXPORT_IDEMPOTENCY_CONFLICT", "此匯出編號已用於不同操作，請重新操作。");
      }
      if (pending) {
        if (pending.activityId === activity.id && pending.teacherIdentity === teacherIdentity && pending.operationId === request.operationId) {
          if (pending.expectedRevision !== request.expectedRevision) throw fail(409, "EXPORT_IDEMPOTENCY_CONFLICT", "此操作編號已用於不同的活動版本，請重新整理後再試。", [], "pending");
          const inFlight = this.inFlight.get(pending.sourceDocumentId);
          if (inFlight?.outcome && inFlight.outcome.settlement !== "unknown" && !inFlight.settlementPersisted) {
            return { kind: "settle", pending, fingerprint: fingerprintForPending(identity, pending), entry: inFlight };
          }
          return { kind: "resume", pending, inFlight, accessToken: await this.authorization.getActiveBinding(identity, activity).then((binding) => binding.accessToken).catch((cause) => {
            if (cause instanceof GoogleAuthorizationError && cause.code === "GOOGLE_AUTH_REQUIRED") return "";
            throw cause;
          }) };
        }
        throw fail(409, "EXPORT_IN_PROGRESS", "原 Google Sheets 仍有一筆可能套用中的匯出，請先確認該操作完成。", [], "pending");
      }
      if (activity.phase !== "round-ended" && activity.phase !== "finished") {
        throw fail(409, "INVALID_PHASE", "目前無法匯出，請確認搶答已結束且結果同步完成。");
      }
      if (request.expectedRevision !== activity.revision) throw fail(409, "STALE_ACTIVITY", "搶答結果已更新，請重新整理後再匯出。");

      const binding = await this.authorization.getActiveBinding(identity, activity);
      const targets = this.deriveTargets(aggregate, activity);
      const preflight = await this.writer.preflight(binding.accessToken, sourceSnapshot.sourceDocumentId, targets);
      const exportedAt = new Date(this.now()).toISOString();
      const summary: ExportSummary = {
        exportedAt,
        writtenResultCount: preflight.targets.filter((target) => !target.isPlaceholder && target.preflightValue !== target.desiredValue).length,
        placeholderCount: preflight.targets.filter((target) => target.isPlaceholder).length,
        unchangedResultCount: preflight.unchangedResultCount,
      };
      const planned: PendingSourceExport = {
        sourceDocumentId: sourceSnapshot.sourceDocumentId,
        operationId: request.operationId,
        activityId: activity.id,
        expectedRevision: request.expectedRevision,
        teacherIdentity,
        createdAt: exportedAt,
        targetValues: preflight.targets,
        summary,
        readBackStatus: preflight.requests.length === 0 ? "planned" : "unchecked",
        writeSettlement: preflight.requests.length === 0 ? "applied" : "pending",
      };

      if (preflight.requests.length === 0) {
        const committed = this.recordConfirmedOperation(aggregate, planned, fingerprint);
        await this.saveAggregate(committed);
        return { kind: "response", response: responseFor(activity.id, request.operationId, summary, "settled") };
      }

      const withPending: ClassroomAggregate = {
        ...aggregate,
        classroomRevision: createRevision(),
        pendingExports: [...aggregate.pendingExports, planned],
      };
      await this.saveAggregate(withPending);
      const inFlight = this.startBatch(binding.accessToken, planned, preflight.requests, fingerprint);
      return { kind: "start", pending: planned, accessToken: binding.accessToken, requests: preflight.requests, inFlight };
    });

    if (preparation.kind === "response") return preparation.response;
    if (preparation.kind === "settle") {
      await this.activities.coordinator.run(() => this.settlePending(preparation.pending, preparation.entry.outcome!, preparation.fingerprint));
      preparation.entry.settlementPersisted = true;
      if (this.inFlight.get(preparation.pending.sourceDocumentId) === preparation.entry) this.inFlight.delete(preparation.pending.sourceDocumentId);
      return this.resultForOutcome(identity, preparation.pending, request.operationId, preparation.entry.outcome!);
    }
    if (preparation.kind === "resume") return this.reconcilePending(identity, preparation.pending, preparation.accessToken, preparation.inFlight);

    const completion = await waitFor(preparation.inFlight.promise, this.responseWaitMs);
    if (completion && completion.settlement !== "unknown") return this.resultForOutcome(identity, preparation.pending, request.operationId, completion);
    return this.reconcilePending(identity, preparation.pending, preparation.accessToken, preparation.inFlight);
  }

  private startBatch(
    accessToken: string,
    pending: PendingSourceExport,
    requests: GoogleSheetsBatchRequest[],
    fingerprint: string,
  ): InFlightWrite {
    const entry: InFlightWrite = { active: true, promise: Promise.resolve({ settlement: "unknown" }) };
    const upstream = this.writer.submitBatch(accessToken, pending.sourceDocumentId, requests);
    entry.promise = upstream.then(async (outcome) => {
      entry.outcome = outcome;
      if (outcome.settlement === "applied" || outcome.settlement === "rejected") {
        await this.activities.coordinator.run(() => this.settlePending(pending, outcome, fingerprint));
        entry.settlementPersisted = true;
      }
      return outcome;
    }).catch(() => ({ settlement: "unknown" as const })).finally(() => {
      entry.active = false;
      if (entry.promise === this.inFlight.get(pending.sourceDocumentId)?.promise && entry.settlementPersisted) this.inFlight.delete(pending.sourceDocumentId);
    });
    this.inFlight.set(pending.sourceDocumentId, entry);
    return entry;
  }

  private async settlePending(pending: PendingSourceExport, outcome: GoogleSheetsBatchOutcome, fingerprint: string): Promise<void> {
    const aggregate = await this.readAggregate();
    const stored = aggregate.pendingExports.find((candidate) => candidate.sourceDocumentId === pending.sourceDocumentId && candidate.operationId === pending.operationId);
    if (!stored) return;
    let next = aggregate;
    if (outcome.settlement === "applied" || this.operationWasReadBack(aggregate, pending)) {
      next = this.recordConfirmedOperation(aggregate, stored, fingerprint);
    }
    next = {
      ...next,
      classroomRevision: createRevision(),
      pendingExports: next.pendingExports.filter((candidate) => !(candidate.sourceDocumentId === pending.sourceDocumentId && candidate.operationId === pending.operationId)),
    };
    await this.saveAggregate(next);
  }

  private operationWasReadBack(aggregate: ClassroomAggregate, pending: PendingSourceExport): boolean {
    const activity = aggregate.activities.find((candidate) => isBuzzerActivityRecord(candidate) && candidate.id === pending.activityId);
    return Boolean(activity && isBuzzerActivityRecord(activity) && activity.exportState.completedOperationIds.includes(pending.operationId));
  }

  private async resultForOutcome(
    identity: SafeIdentity,
    pending: PendingSourceExport,
    operationId: string,
    outcome: GoogleSheetsBatchOutcome,
    documentRestricted = false,
  ): Promise<BuzzerResultsExportResponse> {
    if (outcome.settlement === "rejected") {
      if (outcome.status === 401) {
        const activity = await this.requireActivity(pending.activityId).catch(() => null);
        if (activity) this.authorization.invalidateBinding(identity, activity);
        throw fail(401, "GOOGLE_AUTH_REQUIRED", "Google 文件授權已失效，請重新授權後再試。", [], documentRestricted ? "pending" : "settled");
      }
      if (outcome.status === 403) throw fail(403, "GOOGLE_FILE_NOT_WRITABLE", "原 Google Sheets 沒有可用的編輯權限，請確認該帳戶可編輯文件。", [], documentRestricted ? "pending" : "settled");
      throw fail(503, "GOOGLE_UNAVAILABLE", "Google Sheets 未套用本次批次，請確認來源後再試。", [], documentRestricted ? "pending" : "settled");
    }
    return responseFor(pending.activityId, operationId, pending.summary, documentRestricted ? "pending" : "settled");
  }

  private async reconcilePending(
    identity: SafeIdentity,
    pending: PendingSourceExport,
    tokenFromCurrentGrant: string,
    inFlight?: InFlightWrite,
  ): Promise<BuzzerResultsExportResponse> {
    const aggregateBeforeRead = await this.readAggregate();
    const currentBeforeRead = getCurrentActivity(aggregateBeforeRead);
    if (!currentBeforeRead || currentBeforeRead.id !== pending.activityId || identityKey(identity) !== pending.teacherIdentity) {
      throw fail(409, "EXPORT_IN_PROGRESS", "此待確認匯出屬於原活動與老師；目前只保留文件寫入限制，不能從替代活動讀回舊操作。", [], "pending");
    }
    const binding = tokenFromCurrentGrant ? { accessToken: tokenFromCurrentGrant } : await this.authorization.getActiveBinding(identity, await this.requireActivity(pending.activityId));
    let readBackStatus: PendingSourceExport["readBackStatus"] = "unreadable";
    try {
      const values = await this.writer.readTargetCells(binding.accessToken, pending.sourceDocumentId, pending.targetValues.map((target) => ({
        questionNumber: target.questionNumber,
        worksheetTitle: target.worksheetTitle,
        cellAddress: target.cellAddress,
        placeholder: target.preflightValue ?? "",
      })));
      if (values.length === pending.targetValues.length && values.every((value, index) => matchesLiteralCellValue(value, pending.targetValues[index]!.desiredValue))) readBackStatus = "planned";
      else if (values.length === pending.targetValues.length && values.every((value, index) => matchesLiteralCellValue(value, pending.targetValues[index]!.preflightValue))) readBackStatus = "old";
      else readBackStatus = "mixed";
    } catch (cause) {
      if (cause instanceof GoogleSheetsWriterError && cause.code === "GOOGLE_AUTH_REQUIRED") {
        const activity = await this.requireActivity(pending.activityId).catch(() => null);
        if (activity) this.authorization.invalidateBinding(identity, activity);
      }
    }
    const reconciliation = await this.activities.coordinator.run(async () => {
      const aggregate = await this.readAggregate();
      let existing = aggregate.pendingExports.find((candidate) => candidate.sourceDocumentId === pending.sourceDocumentId && candidate.operationId === pending.operationId);
      const knownOutcome = inFlight?.outcome && inFlight.outcome.settlement !== "unknown" ? inFlight.outcome : undefined;
      if (existing && knownOutcome && inFlight && !inFlight.settlementPersisted) {
        await this.settlePending(pending, knownOutcome, fingerprintForPending(identity, pending));
        inFlight.settlementPersisted = true;
        const afterSettlement = await this.readAggregate();
        existing = afterSettlement.pendingExports.find((candidate) => candidate.sourceDocumentId === pending.sourceDocumentId && candidate.operationId === pending.operationId);
        if (!existing) return this.reconciledSettlement(afterSettlement, pending, knownOutcome);
      }
      if (!existing) {
        const latest = await this.readAggregate();
        if (this.operationWasReadBack(latest, pending)) {
          return this.reconciledSettlement(latest, pending, { settlement: "applied", status: 200 });
        }
        if (knownOutcome?.settlement === "rejected" && inFlight?.settlementPersisted) {
          return this.reconciledSettlement(latest, pending, knownOutcome);
        }
        return {
          readBackStatus,
          documentRestricted: latest.pendingExports.some((candidate) => candidate.sourceDocumentId === pending.sourceDocumentId),
        };
      }
      let next: ClassroomAggregate = {
        ...aggregate,
        classroomRevision: createRevision(),
        pendingExports: aggregate.pendingExports.map((candidate) => candidate === existing ? { ...candidate, readBackStatus } : candidate),
      };
      if (readBackStatus === "planned") {
        next = this.recordConfirmedOperation(next, existing, fingerprintForPending(identity, existing));
      }
      await this.saveAggregate(next);
      if (inFlight?.outcome && inFlight.outcome.settlement !== "unknown" && !inFlight.settlementPersisted) {
        await this.settlePending(pending, inFlight.outcome, fingerprintForPending(identity, pending));
        inFlight.settlementPersisted = true;
        const afterSettlement = await this.readAggregate();
        return this.reconciledSettlement(afterSettlement, pending, inFlight.outcome);
      }
      const latest = await this.readAggregate();
      const operationPending = latest.pendingExports.some((candidate) => candidate.sourceDocumentId === pending.sourceDocumentId && candidate.operationId === pending.operationId);
      if (!operationPending && this.operationWasReadBack(latest, pending)) {
        return this.reconciledSettlement(latest, pending, { settlement: "applied", status: 200 });
      }
      return {
        readBackStatus,
        documentRestricted: latest.pendingExports.some((candidate) => candidate.sourceDocumentId === pending.sourceDocumentId),
      };
    });
    if ("outcome" in reconciliation) {
      return this.resultForOutcome(identity, pending, pending.operationId, reconciliation.outcome, reconciliation.documentRestricted);
    }
    if (readBackStatus === "planned") return responseFor(pending.activityId, pending.operationId, pending.summary, reconciliation.documentRestricted ? "pending" : "settled");
    if (!reconciliation.documentRestricted) {
      throw fail(503, "EXPORT_OUTCOME_UNCONFIRMED", "無法確認匯出結果，請檢查原 Google Sheets；目前沒有待確認寫入限制。", [], "settled");
    }
    throw fail(503, "EXPORT_OUTCOME_UNCONFIRMED", "無法確認匯出結果，請檢查原 Google Sheets；原批次確認結束前，此文件仍暫停寫入。", [], "pending");
  }

  private reconciledSettlement(
    aggregate: ClassroomAggregate,
    pending: PendingSourceExport,
    outcome: GoogleSheetsBatchOutcome,
  ): { outcome: GoogleSheetsBatchOutcome; documentRestricted: boolean } {
    return {
      outcome,
      documentRestricted: aggregate.pendingExports.some((candidate) => candidate.sourceDocumentId === pending.sourceDocumentId),
    };
  }

  private deriveTargets(aggregate: ClassroomAggregate, activity: BuzzerActivityRecord) {
    const snapshot = activity.sourceSnapshot;
    if (!snapshot || snapshot.guidedNotesId !== activity.guidedNotesId || !snapshot.sourceDocumentId) {
      throw fail(409, "SOURCE_MAPPING_UNVERIFIED", "缺少活動匯入時的原始儲存格證據，匯出未進行。", activity.questionSnapshot.map((question) => question.questionNumber));
    }
    const mappings = new Map(snapshot.mappings.map((mapping) => [mapping.questionNumber, mapping]));
    const unverified = activity.questionSnapshot.filter((question) => !mappings.has(question.questionNumber)).map((question) => question.questionNumber);
    if (!snapshot.complete || unverified.length > 0 || mappings.size !== activity.questionSnapshot.length) {
      throw fail(409, "SOURCE_MAPPING_UNVERIFIED", `第 ${unverified.join("、") || "部分"} 題缺少匯入時的原始儲存格證據，匯出未進行。`, unverified);
    }
    const sameNote = aggregate.guidedNotesState.currentNote?.id === activity.guidedNotesId &&
      aggregate.guidedNotesState.currentNote.sourceDocumentId === snapshot.sourceDocumentId;
    const currentQuestions = new Set(sameNote ? aggregate.guidedNotesState.currentNote!.questions.map((question) => question.number) : []);
    const endedQuestions = new Set(activity.rounds.filter((round) => round.status === "ended").flatMap((round) => round.questionNumbers));
    const winners = new Map(summarizeActivity(activity, this.activities.groups.length).questions.map((question) => [question.questionNumber, question.winner]));
    return activity.questionSnapshot.map((question) => {
      const mapping = mappings.get(question.questionNumber)!;
      const winner = endedQuestions.has(question.questionNumber) && currentQuestions.has(question.questionNumber)
        ? winners.get(question.questionNumber) ?? null
        : null;
      const desiredValue = winner ? `${winner.answer}_${winner.groupCode}` : mapping.placeholder;
      return {
        questionNumber: question.questionNumber,
        mapping,
        desiredValue,
        lastExportedValue: activity.exportState.lastExportedValues[question.questionNumber]?.value,
        isPlaceholder: winner === null,
      };
    });
  }

  private recordConfirmedOperation(aggregate: ClassroomAggregate, pending: PendingSourceExport, fingerprint: string): ClassroomAggregate {
    const activities = aggregate.activities.map((candidate) => {
      if (!isBuzzerActivityRecord(candidate) || candidate.id !== pending.activityId) return candidate;
      const previousIds = candidate.exportState.completedOperationIds;
      const completedOperationIds = previousIds.includes(pending.operationId) ? previousIds : [...previousIds, pending.operationId];
      const lastExportedValues = { ...candidate.exportState.lastExportedValues };
      for (const target of pending.targetValues) {
        lastExportedValues[target.questionNumber] = {
          worksheetTitle: target.worksheetTitle,
          cellAddress: target.cellAddress,
          value: target.desiredValue,
        };
      }
      return {
        ...candidate,
        exportState: {
          ...candidate.exportState,
          lastExportedAt: pending.summary.exportedAt,
          lastActivityRevision: pending.expectedRevision,
          lastOperationId: pending.operationId,
          lastOperationExpectedRevision: pending.expectedRevision,
          lastOperationTeacherIdentity: pending.teacherIdentity,
          lastOperationFingerprint: fingerprint,
          lastOperationSummary: pending.summary,
          completedOperationIds,
          lastExportedValues,
        },
      };
    });
    return { ...aggregate, classroomRevision: createRevision(), activities };
  }

  private async readAggregate(): Promise<ClassroomAggregate> {
    try { return await this.activities.readAggregate(); }
    catch { throw fail(503, "EXPORT_STATE_UNAVAILABLE", "搶答匯出狀態目前無法讀取，請稍後再試。"); }
  }

  private async saveAggregate(aggregate: ClassroomAggregate): Promise<void> {
    try { await this.activities.store.saveAggregate(aggregate); }
    catch { throw fail(503, "EXPORT_STATE_UNAVAILABLE", "搶答匯出狀態目前無法安全保存，Google Sheets 未呼叫或操作仍待確認。"); }
  }

  private async requireActivity(activityId: string): Promise<BuzzerActivityRecord> {
    const aggregate = await this.readAggregate();
    const activity = aggregate.activities.find((candidate) => isBuzzerActivityRecord(candidate) && candidate.id === activityId);
    if (!activity || !isBuzzerActivityRecord(activity)) throw fail(409, "STALE_ACTIVITY", "原匯出活動已不在目前課堂狀態中。");
    return activity;
  }
}

function getCurrentActivity(aggregate: ClassroomAggregate): BuzzerActivityRecord | null {
  if (!aggregate.currentActivityId) return null;
  const candidate = aggregate.activities.find((activity) => isBuzzerActivityRecord(activity) && activity.id === aggregate.currentActivityId);
  return candidate && isBuzzerActivityRecord(candidate) ? candidate : null;
}

function requireCurrentActivity(aggregate: ClassroomAggregate, activityId: string): BuzzerActivityRecord {
  if (!aggregate.currentActivityId || aggregate.currentActivityId !== activityId) throw fail(409, "STALE_ACTIVITY", "活動已更新，請重新整理目前結果後再試。");
  const activity = getCurrentActivity(aggregate);
  if (!activity) throw fail(409, "STALE_ACTIVITY", "找不到目前搶答活動，請重新整理後再試。");
  return activity;
}

function responseFor(activityId: string, operationId: string, summary: ExportSummary, writeSettlement: "pending" | "settled"): BuzzerResultsExportResponse {
  return { activityId, operationId, ...summary, writeSettlement };
}

function validateRequest(request: BuzzerResultsExportRequest): void {
  if (!request || !isOpaque(request.activityId) || !isOpaque(request.expectedRevision) || !isOpaque(request.operationId)) {
    throw fail(400, "INVALID_EXPORT_REQUEST", "匯出資料格式錯誤，請重新整理後再試。");
  }
}

function isOpaque(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f]/u.test(value);
}

function requireTeacher(identity: SafeIdentity): void {
  if (identity.role !== "teacher" || identity.groupId !== null) throw fail(403, "ROLE_FORBIDDEN", "僅限老師匯出搶答結果。");
}

function identityKey(identity: SafeIdentity): string {
  return `teacher:${identity.accountId}`;
}

function operationFingerprint(identity: SafeIdentity, request: BuzzerResultsExportRequest): string {
  return createHash("sha256").update([identity.accountId, request.activityId, request.expectedRevision].join("\u0000")).digest("base64url");
}

function fingerprintForPending(identity: SafeIdentity, pending: PendingSourceExport): string {
  return createHash("sha256").update([identity.accountId, pending.activityId, pending.expectedRevision].join("\u0000")).digest("base64url");
}

function waitFor<T>(promise: Promise<T>, waitMs: number): Promise<T | undefined> {
  if (waitMs <= 0) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(undefined), waitMs);
    promise.then((value) => { clearTimeout(timeout); resolve(value); }, () => { clearTimeout(timeout); resolve(undefined); });
  });
}

function fail(
  status: number,
  code: BuzzerResultsExportErrorCode,
  message: string,
  questionNumbers: string[] = [],
  writeSettlement?: "pending" | "settled",
): BuzzerResultsExportError {
  return new BuzzerResultsExportError(status, code, message, questionNumbers, writeSettlement);
}
