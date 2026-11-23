import { randomBytes, randomUUID } from "node:crypto";
import type {
  GuidedNotesCurrentStateDto,
  GuidedNotesErrorCode,
  GuidedNotesFormatError,
} from "../../shared/guided-notes-contracts.js";
import type { ActiveTeacherSession } from "../auth/require-teacher-session.js";
import {
  EncryptedGuidedNotesStore,
  type ClassroomAggregate,
  type CurrentGuidedNotesRecord,
  type CurrentGuidedNotesState,
  type CurrentGuidedNotesStore,
} from "./encrypted-guided-notes-store.js";
import { createBuzzerActivity } from "../buzzer-activity/activity-model.js";
import {
  GoogleSheetsReader,
  GoogleSheetsSourceError,
  type GoogleSheetsWorkbook,
} from "./google-sheets-reader.js";
import {
  ImportPreviewRegistry,
  ImportPreviewRegistryError,
  type GuidedNotesSnapshot,
} from "./import-preview-registry.js";
import { parseGuidedNotesWorkbook } from "./marker-parser.js";
import { ClassroomMutationCoordinator } from "../classroom-mutation-coordinator.js";

export interface GuidedNotesSourceReader {
  read(url: string): Promise<{ documentId: string; workbook: GoogleSheetsWorkbook }>;
}

export interface ActivityUseGuard {
  isInUse(): Promise<boolean> | boolean;
}

/** Backwards-compatible name for callers that only use the Guided Notes service. */
export class GuidedNotesMutationCoordinator extends ClassroomMutationCoordinator {}

export interface GuidedNotesServiceOptions {
  store?: CurrentGuidedNotesStore;
  sourceReader?: GuidedNotesSourceReader;
  registry?: ImportPreviewRegistry;
  activityUseGuard?: ActivityUseGuard;
  coordinator?: ClassroomMutationCoordinator;
  onActivityReplaced?: (activityId: string) => void;
  now?: () => number;
}

export type EnsureActiveTeacher = (session: ActiveTeacherSession) => ActiveTeacherSession | undefined;

export class GuidedNotesServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: GuidedNotesErrorCode,
    message: string,
    readonly errors?: GuidedNotesFormatError[],
  ) {
    super(message);
    this.name = "GuidedNotesServiceError";
  }
}

export class GuidedNotesAuthorizationAlreadyResponded extends Error {
  constructor() { super("Authorization response already sent."); }
}

const MESSAGES: Record<GuidedNotesErrorCode, string> = {
  INVALID_SOURCE_URL: "請輸入有效的 Google Sheets 分享連結。",
  SOURCE_NOT_FOUND: "找不到這份 Google Sheets，請確認連結是否正確。",
  SOURCE_NOT_READABLE: "目前無法讀取此文件，請將分享權限設為知道連結的檢視者。",
  SOURCE_UNAVAILABLE: "Google Sheets 暫時無法連線，請稍後重試。",
  INVALID_FORMAT: "學習單格式有誤，請依照下方位置修正後重新驗證。",
  INVALID_NAME: "名稱需為 1 到 100 個字元，且不可包含控制字元或換行。",
  INVALID_FLOW_SEQUENCE: "無法開啟匯入流程，請重新載入頁面。",
  STALE_IMPORT_FLOW: "匯入流程已更新，請重新開啟匯入。",
  PREVIEW_EXPIRED: "驗證結果已失效，請重新驗證來源。",
  STALE_CURRENT_NOTE: "目前教材已更新，請重新載入後再驗證或操作。",
  GUIDED_NOTES_IN_USE: "目前教材正由未結束的搶答活動使用，暫時無法修改。",
  INVALID_QUESTION_SELECTION: "題目選擇無效，題組須整組刪除並至少保留一道題目；如要清空，請刪除整份 Guided Notes。",
  STORAGE_UNAVAILABLE: "教材儲存目前無法使用，請確認伺服器設定後重試。",
  TEACHER_REQUIRED: "僅限老師管理 Guided Notes。",
};

export class GuidedNotesService {
  readonly store: CurrentGuidedNotesStore;
  readonly sourceReader: GuidedNotesSourceReader;
  readonly registry: ImportPreviewRegistry;
  readonly activityUseGuard: ActivityUseGuard;
  readonly coordinator: ClassroomMutationCoordinator;
  private readonly onActivityReplaced?: (activityId: string) => void;
  private readonly now: () => number;

  constructor(options: GuidedNotesServiceOptions = {}) {
    this.store = options.store ?? new EncryptedGuidedNotesStore();
    this.sourceReader = options.sourceReader ?? new GoogleSheetsReader();
    this.registry = options.registry ?? new ImportPreviewRegistry();
    this.activityUseGuard = options.activityUseGuard ?? { isInUse: () => false };
    this.coordinator = options.coordinator ?? new ClassroomMutationCoordinator();
    this.onActivityReplaced = options.onActivityReplaced;
    this.now = options.now ?? Date.now;
  }

  async getCurrent(): Promise<GuidedNotesCurrentStateDto> {
    const state = await this.readState();
    return toStateDto(state);
  }

  initializeFlow(session: ActiveTeacherSession, openSequence: unknown, ensureActive?: EnsureActiveTeacher): Promise<{ flowId: string }> {
    return this.coordinator.run(async () => {
      if (ensureActive) ensureTeacher(session, ensureActive);
      if (typeof openSequence !== "number") throw error("INVALID_FLOW_SEQUENCE");
      try {
        return this.registry.initialize(session.sessionId, session.pageId, openSequence);
      } catch (cause) { throw mapRegistryError(cause); }
    });
  }

  async validateImport(
    session: ActiveTeacherSession,
    request: { googleSheetsUrl: unknown; flowId: unknown; expectedRevision: unknown },
    ensureActive: EnsureActiveTeacher,
  ): Promise<{ previewId: string; sourceTitle: string; questionCount: number }> {
    if (typeof request.googleSheetsUrl !== "string" || typeof request.flowId !== "string" ||
      !request.flowId || typeof request.expectedRevision !== "string" || !request.expectedRevision) {
      throw error("INVALID_SOURCE_URL");
    }
    let generation: number;
    try {
      generation = this.registry.reserveValidation(request.flowId, session.sessionId, session.pageId);
    } catch (cause) { throw mapRegistryError(cause); }
    const initialState = await this.readState();
    if (initialState.revision !== request.expectedRevision) throw error("STALE_CURRENT_NOTE");
    if (!ensureActive(session)) throw new GuidedNotesAuthorizationAlreadyResponded();
    if (!this.registry.isCurrentGeneration(request.flowId, generation, session.sessionId, session.pageId)) {
      throw error("PREVIEW_EXPIRED");
    }

    let source: Awaited<ReturnType<GuidedNotesSourceReader["read"]>> | undefined;
    let sourceFailure: unknown;
    try { source = await this.sourceReader.read(request.googleSheetsUrl); }
    catch (cause) { sourceFailure = cause; }
    const stillActive = ensureActive(session);
    if (!stillActive) throw new GuidedNotesAuthorizationAlreadyResponded();
    if (!this.registry.isCurrentGeneration(request.flowId, generation, session.sessionId, session.pageId)) {
      throw error("PREVIEW_EXPIRED");
    }
    if (sourceFailure) {
      if (sourceFailure instanceof GoogleSheetsSourceError) throw error(sourceFailure.code);
      throw error("SOURCE_UNAVAILABLE");
    }
    if (!source) throw error("SOURCE_UNAVAILABLE");
    const parsed = parseGuidedNotesWorkbook(source.workbook);
    const activeAfterParse = ensureActive(session);
    if (!activeAfterParse) throw new GuidedNotesAuthorizationAlreadyResponded();
    if (!this.registry.isCurrentGeneration(request.flowId, generation, session.sessionId, session.pageId)) {
      throw error("PREVIEW_EXPIRED");
    }
    if (!parsed.valid) throw new GuidedNotesServiceError(422, "INVALID_FORMAT", MESSAGES.INVALID_FORMAT, parsed.errors);
    const snapshot: GuidedNotesSnapshot = {
      sourceDocumentId: source.documentId,
      sourceTitle: parsed.sourceTitle,
      questions: parsed.questions,
    };
    try {
      const preview = this.registry.publishPreview(
        request.flowId,
        generation,
        session.sessionId,
        session.pageId,
        initialState.revision,
        snapshot,
      );
      return { previewId: preview.previewId, sourceTitle: preview.snapshot.sourceTitle, questionCount: preview.snapshot.questions.length };
    } catch (cause) { throw mapRegistryError(cause); }
  }

  confirmImport(
    session: ActiveTeacherSession,
    previewId: string,
    nameValue: unknown,
    ensureActive: EnsureActiveTeacher,
  ): Promise<GuidedNotesCurrentStateDto> {
    let name: string;
    try { name = validateName(nameValue); }
    catch (cause) { return Promise.reject(cause); }
    return this.coordinator.run(async () => {
      ensureTeacher(session, ensureActive);
      const preview = this.getPreview(previewId, session);
      const aggregate = await this.readAggregate();
      const state = aggregate?.guidedNotesState ?? await this.readState();
      if (state.revision !== preview.expectedRevision) throw error("STALE_CURRENT_NOTE");
      await this.ensureNotInUse();
      ensureTeacher(session, ensureActive);
      const aggregateAfterWait = await this.readAggregate();
      const currentAfterWait = aggregateAfterWait?.guidedNotesState ?? await this.readState();
      if (currentAfterWait.revision !== preview.expectedRevision) throw error("STALE_CURRENT_NOTE");
      ensureTeacher(session, ensureActive);
      let acceptedPreview: GuidedNotesSnapshot;
      try {
        acceptedPreview = this.registry.consumePreview(previewId, session.sessionId, session.pageId).snapshot;
      } catch (cause) { throw mapRegistryError(cause); }
      const nowIso = new Date(this.now()).toISOString();
      const record: CurrentGuidedNotesRecord = {
        id: randomUUID(),
        name,
        sourceDocumentId: acceptedPreview.sourceDocumentId,
        sourceTitle: acceptedPreview.sourceTitle,
        importedAt: nowIso,
        questions: acceptedPreview.questions,
      };
      const next: CurrentGuidedNotesState = { revision: createRevision(), currentNote: record };
      if (aggregateAfterWait && this.store.saveAggregate) {
        const activity = createBuzzerActivity(record, this.now());
        const nextAggregate: ClassroomAggregate = {
          ...aggregateAfterWait,
          classroomRevision: randomBytes(18).toString("base64url"),
          guidedNotesState: next,
          currentActivityId: activity.id,
          activities: [...aggregateAfterWait.activities, activity],
        };
        await this.store.saveAggregate(nextAggregate);
        this.onActivityReplaced?.(activity.id);
      } else {
        await this.saveState(next);
      }
      return toStateDto(next);
    });
  }

  disposeFlow(session: ActiveTeacherSession, flowId: string, ensureActive?: EnsureActiveTeacher): Promise<void> {
    return this.coordinator.run(async () => {
      if (ensureActive) ensureTeacher(session, ensureActive);
      this.registry.dispose(flowId, session.sessionId, session.pageId);
    });
  }

  rename(
    session: ActiveTeacherSession,
    request: { expectedNoteId: unknown; expectedRevision: unknown; name: unknown },
    ensureActive: EnsureActiveTeacher,
  ): Promise<GuidedNotesCurrentStateDto> {
    let name: string;
    try { name = validateName(request.name); }
    catch (cause) { return Promise.reject(cause); }
    return this.mutateCurrent(session, request.expectedNoteId, request.expectedRevision, ensureActive, async (state) => {
      await this.ensureNotInUse();
      if (!state.currentNote) throw error("STALE_CURRENT_NOTE");
      return { ...state.currentNote, name };
    });
  }

  deleteQuestions(
    session: ActiveTeacherSession,
    request: { expectedNoteId: unknown; expectedRevision: unknown; questionNumbers: unknown },
    ensureActive: EnsureActiveTeacher,
  ): Promise<GuidedNotesCurrentStateDto> {
    return this.mutateCurrent(session, request.expectedNoteId, request.expectedRevision, ensureActive, async (state) => {
      await this.ensureNotInUse();
      const current = state.currentNote;
      if (!current || !Array.isArray(request.questionNumbers) || request.questionNumbers.length === 0 ||
        !request.questionNumbers.every(isQuestionNumber)) throw error("INVALID_QUESTION_SELECTION");
      const selected = request.questionNumbers as string[];
      const selectedSet = new Set(selected);
      if (selectedSet.size !== selected.length || selected.some((number) => !current.questions.some((q) => q.number === number))) {
        throw error("INVALID_QUESTION_SELECTION");
      }
      const selectedGroups = new Set(current.questions
        .filter((question) => selectedSet.has(question.number) && typeof question.groupNumber === "string")
        .map((question) => question.groupNumber!));
      for (const groupNumber of selectedGroups) {
        const members = current.questions.filter((question) => question.groupNumber === groupNumber);
        if (members.length < 2 || members.some((question) => !selectedSet.has(question.number))) {
          throw error("INVALID_QUESTION_SELECTION");
        }
      }
      if (selected.length >= current.questions.length) throw error("INVALID_QUESTION_SELECTION");
      return { ...current, questions: current.questions.filter((question) => !selected.includes(question.number)) };
    });
  }

  deleteCurrent(
    session: ActiveTeacherSession,
    request: { expectedNoteId: unknown; expectedRevision: unknown },
    ensureActive: EnsureActiveTeacher,
  ): Promise<GuidedNotesCurrentStateDto> {
    return this.mutateCurrent(session, request.expectedNoteId, request.expectedRevision, ensureActive, async () => {
      await this.ensureNotInUse();
      return null;
    });
  }

  private mutateCurrent(
    session: ActiveTeacherSession,
    noteIdValue: unknown,
    revisionValue: unknown,
    ensureActive: EnsureActiveTeacher,
    mutation: (state: CurrentGuidedNotesState) => Promise<CurrentGuidedNotesRecord | null>,
  ): Promise<GuidedNotesCurrentStateDto> {
    if (typeof noteIdValue !== "string" || !noteIdValue || typeof revisionValue !== "string" || !revisionValue) {
      return Promise.reject(error("STALE_CURRENT_NOTE"));
    }
    return this.coordinator.run(async () => {
      ensureTeacher(session, ensureActive);
      const state = await this.readState();
      if (!state.currentNote || state.currentNote.id !== noteIdValue || state.revision !== revisionValue) throw error("STALE_CURRENT_NOTE");
      const currentNote = await mutation(state);
      ensureTeacher(session, ensureActive);
      const latest = await this.readState();
      if (latest.revision !== revisionValue || latest.currentNote?.id !== noteIdValue) throw error("STALE_CURRENT_NOTE");
      const next: CurrentGuidedNotesState = { revision: createRevision(), currentNote };
      ensureTeacher(session, ensureActive);
      await this.saveState(next);
      return toStateDto(next);
    });
  }

  private async ensureNotInUse(): Promise<void> {
    if (await this.activityUseGuard.isInUse()) throw error("GUIDED_NOTES_IN_USE");
  }

  private getPreview(previewId: string, session: ActiveTeacherSession) {
    try { return this.registry.getPreview(previewId, session.sessionId, session.pageId); }
    catch (cause) { throw mapRegistryError(cause); }
  }

  private async readState(): Promise<CurrentGuidedNotesState> {
    try { return await this.store.readState(); }
    catch { throw error("STORAGE_UNAVAILABLE"); }
  }

  private async readAggregate(): Promise<ClassroomAggregate | undefined> {
    if (!this.store.readAggregate) return undefined;
    try { return await this.store.readAggregate(); }
    catch { throw error("STORAGE_UNAVAILABLE"); }
  }

  private async saveState(state: CurrentGuidedNotesState): Promise<void> {
    try { await this.store.saveState(state); }
    catch { throw error("STORAGE_UNAVAILABLE"); }
  }
}

export function toStateDto(state: CurrentGuidedNotesState): GuidedNotesCurrentStateDto {
  return {
    revision: state.revision,
    currentNote: state.currentNote ? {
      id: state.currentNote.id,
      name: state.currentNote.name,
      sourceTitle: state.currentNote.sourceTitle,
      importedAt: state.currentNote.importedAt,
      questionCount: state.currentNote.questions.length,
      questions: state.currentNote.questions.map(({ number, text, groupNumber }) => ({ number, text, groupNumber: groupNumber ?? null })),
    } : null,
  };
}

export function validateName(value: unknown): string {
  if (typeof value !== "string") throw error("INVALID_NAME");
  const name = value.trim();
  const length = Array.from(name).length;
  if (length < 1 || length > 100 || /[\u0000-\u001f\u007f-\u009f]/u.test(name)) throw error("INVALID_NAME");
  return name;
}

function ensureTeacher(session: ActiveTeacherSession, ensureActive: EnsureActiveTeacher): void {
  if (!ensureActive(session)) throw new GuidedNotesAuthorizationAlreadyResponded();
}

function error(code: GuidedNotesErrorCode): GuidedNotesServiceError {
  const status = code === "INVALID_SOURCE_URL" || code === "INVALID_NAME" || code === "INVALID_QUESTION_SELECTION" || code === "INVALID_FLOW_SEQUENCE" ? 400
    : code === "SOURCE_NOT_FOUND" ? 404
      : code === "SOURCE_NOT_READABLE" || code === "STALE_CURRENT_NOTE" || code === "STALE_IMPORT_FLOW" || code === "GUIDED_NOTES_IN_USE" ? (code === "SOURCE_NOT_READABLE" ? 403 : 409)
        : code === "INVALID_FORMAT" ? 422
          : code === "PREVIEW_EXPIRED" ? 410
            : 503;
  return new GuidedNotesServiceError(status, code, MESSAGES[code]);
}

function mapRegistryError(cause: unknown): GuidedNotesServiceError {
  if (cause instanceof ImportPreviewRegistryError) return error(cause.code);
  return error("PREVIEW_EXPIRED");
}

function isQuestionNumber(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]*$/.test(value);
}

function createRevision(): string {
  return randomBytes(24).toString("base64url");
}
