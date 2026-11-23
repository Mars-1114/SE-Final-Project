import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  createEmptyExportState,
  isBuzzerActivityRecord,
  isBuzzerActivityRecordV3,
  isPendingSourceExport,
  type BuzzerActivityRecord,
  type BuzzerActivitySourceSnapshot,
  type PendingSourceExport,
} from "../buzzer-activity/activity-model.js";

export interface GuidedNotesSourceLocation {
  worksheetTitle: string;
  cellAddress: string;
}

export interface GuidedNotesAnswerAreaRecord {
  questionNumber: string;
  location: GuidedNotesSourceLocation;
}

export interface GuidedNotesQuestionRecord {
  number: string;
  text: string;
  /** Missing or null in pre-group records means this question is standalone. */
  groupNumber?: string | null;
  questionLocation: GuidedNotesSourceLocation;
  answerArea: GuidedNotesAnswerAreaRecord;
}

export interface CurrentGuidedNotesRecord {
  id: string;
  name: string;
  sourceDocumentId: string;
  sourceTitle: string;
  importedAt: string;
  questions: GuidedNotesQuestionRecord[];
}

export interface CurrentGuidedNotesState {
  revision: string;
  currentNote: CurrentGuidedNotesRecord | null;
}

export const INITIAL_GUIDED_NOTES_REVISION = "initial-empty-state";
type AtomicSaveStage = "mkdir" | "open" | "writeFile" | "sync" | "close" | "rename";
const RENAME_RETRY_DELAYS_MS = [10, 25, 50, 100, 200] as const;

export interface CurrentGuidedNotesStore {
  readState(): Promise<CurrentGuidedNotesState>;
  saveState(state: CurrentGuidedNotesState): Promise<void>;
  readAggregate?(): Promise<ClassroomAggregate>;
  saveAggregate?(aggregate: ClassroomAggregate): Promise<void>;
  /** Compatibility conveniences for focused storage callers. */
  read(): Promise<CurrentGuidedNotesRecord | null>;
  save(record: CurrentGuidedNotesRecord | null): Promise<void>;
}

export interface ClassroomAggregate {
  formatVersion: 3;
  classroomRevision: string;
  guidedNotesState: CurrentGuidedNotesState;
  currentActivityId: string | null;
  activities: unknown[];
  pendingExports: PendingSourceExport[];
}

export class GuidedNotesStorageError extends Error {
  constructor(readonly operation?: AtomicSaveStage, readonly code?: string) {
    super("Guided Notes storage is unavailable.");
    this.name = "GuidedNotesStorageError";
  }
}

interface EncryptedEnvelope {
  formatVersion: 1 | 2 | 3;
  iv: string;
  authTag: string;
  ciphertext: string;
}

type FileOperations = Pick<typeof fs, "mkdir" | "open" | "readFile" | "rename" | "unlink">;
const pathMutationTails = new Map<string, Promise<void>>();

export class EncryptedGuidedNotesStore implements CurrentGuidedNotesStore {
  readonly filePath: string;
  private readonly encodedKey?: string;
  private readonly fileOps: FileOperations;

  constructor(options: {
    filePath?: string;
    encodedKey?: string;
    fileOperations?: Partial<FileOperations>;
  } = {}) {
    this.filePath = resolve(options.filePath ?? resolve(process.cwd(), "data", "guided-notes.enc"));
    this.encodedKey = options.encodedKey;
    this.fileOps = {
      mkdir: fs.mkdir,
      open: fs.open,
      readFile: fs.readFile,
      rename: fs.rename,
      unlink: fs.unlink,
      ...options.fileOperations,
    };
  }

  readState(): Promise<CurrentGuidedNotesState> {
    return this.withPathLock(async () => (await this.readAggregateUnlocked()).guidedNotesState);
  }

  readAggregate(): Promise<ClassroomAggregate> {
    return this.withPathLock(() => this.readAggregateUnlocked());
  }

  async read(): Promise<CurrentGuidedNotesRecord | null> {
    return (await this.readState()).currentNote;
  }

  saveState(state: CurrentGuidedNotesState): Promise<void> {
    return this.withPathLock(async () => {
      if (!isCurrentGuidedNotesState(state)) throw new GuidedNotesStorageError();
      const current = await this.readAggregateUnlocked();
      await this.saveAggregateUnlocked({
        ...current,
        classroomRevision: createRevision(),
        guidedNotesState: structuredClone(state),
      });
    });
  }

  saveAggregate(aggregate: ClassroomAggregate): Promise<void> {
    return this.withPathLock(() => this.saveAggregateUnlocked(aggregate));
  }

  save(record: CurrentGuidedNotesRecord | null): Promise<void> {
    return this.withPathLock(async () => {
      const current = await this.readAggregateUnlocked();
      await this.saveAggregateUnlocked({
        ...current,
        classroomRevision: createRevision(),
        guidedNotesState: { revision: createRevision(), currentNote: record },
      });
    });
  }

  private async readAggregateUnlocked(): Promise<ClassroomAggregate> {
    const key = this.getKey();
    let contents: Buffer;
    try {
      contents = await this.fileOps.readFile(this.filePath);
    } catch (error) {
      if (isErrorCode(error, "ENOENT")) {
        return emptyClassroomAggregate();
      }
      throw new GuidedNotesStorageError();
    }

    try {
      const envelope = parseEnvelope(contents);
      const decipher = createDecipheriv("aes-256-gcm", key, decodeBase64(envelope.iv));
      decipher.setAuthTag(decodeBase64(envelope.authTag));
      const plaintext = Buffer.concat([
        decipher.update(decodeBase64(envelope.ciphertext)),
        decipher.final(),
      ]).toString("utf8");
      const parsed: unknown = JSON.parse(plaintext);
      if (envelope.formatVersion === 1 && isCurrentGuidedNotesState(parsed)) {
        return normalizeClassroomAggregate({
          formatVersion: 3,
          classroomRevision: `legacy-${parsed.revision}`,
          guidedNotesState: parsed,
          currentActivityId: null,
          activities: [],
          pendingExports: [],
        });
      }
      if (envelope.formatVersion === 2 && isClassroomAggregateV2(parsed)) {
        return normalizeClassroomAggregate(migrateVersion2Aggregate(parsed));
      }
      if (envelope.formatVersion !== 3 || !isClassroomAggregate(parsed)) {
        throw new GuidedNotesStorageError();
      }
      return normalizeClassroomAggregate(parsed);
    } catch {
      throw new GuidedNotesStorageError();
    }
  }

  private async saveAggregateUnlocked(aggregate: ClassroomAggregate): Promise<void> {
    if (!isClassroomAggregate(aggregate)) throw new GuidedNotesStorageError();
    aggregate = normalizeClassroomAggregate(aggregate);
    const key = this.getKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(Buffer.from(JSON.stringify(aggregate), "utf8")),
      cipher.final(),
    ]);
    const envelope: EncryptedEnvelope = {
      formatVersion: 3,
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    };
    await this.writeAtomically(Buffer.from(`${JSON.stringify(envelope)}\n`, "utf8"));
  }

  private getKey(): Buffer {
    const encoded = this.encodedKey ?? process.env.GUIDED_NOTES_ENCRYPTION_KEY;
    if (!encoded || !isCanonicalBase64(encoded)) throw new GuidedNotesStorageError();
    const key = Buffer.from(encoded, "base64");
    if (key.length !== 32) throw new GuidedNotesStorageError();
    return key;
  }

  private async writeAtomically(contents: Buffer): Promise<void> {
    const directory = dirname(this.filePath);
    const temporaryPath = `${this.filePath}.${randomBytes(12).toString("hex")}.tmp`;
    let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
    let operation: AtomicSaveStage = "mkdir";
    try {
      await this.fileOps.mkdir(directory, { recursive: true, mode: 0o700 });
      operation = "open";
      handle = await this.fileOps.open(temporaryPath, "wx", 0o600);
      operation = "writeFile";
      await handle.writeFile(contents);
      operation = "sync";
      await handle.sync();
      operation = "close";
      await handle.close();
      handle = undefined;
      operation = "rename";
      await this.renameWithTransientRetry(temporaryPath);
    } catch (cause) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          // Preserve the original failure and remove the temporary file below.
        }
      }
      try {
        await this.fileOps.unlink(temporaryPath);
      } catch {
        // A missing temporary file needs no cleanup.
      }
      throw new GuidedNotesStorageError(operation, safeFileErrorCode(cause));
    }
  }

  private async renameWithTransientRetry(temporaryPath: string): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.fileOps.rename(temporaryPath, this.filePath);
        return;
      } catch (cause) {
        const delayMs = RENAME_RETRY_DELAYS_MS[attempt];
        if (delayMs === undefined || !isTransientReplaceError(cause)) throw cause;
        await new Promise<void>((resolveDelay) => setTimeout(resolveDelay, delayMs));
      }
    }
  }

  private withPathLock<T>(operation: () => Promise<T>): Promise<T> {
    const previous = pathMutationTails.get(this.filePath) ?? Promise.resolve();
    const result = previous.then(operation, operation);
    const settled = result.then(() => undefined, () => undefined);
    pathMutationTails.set(this.filePath, settled);
    return result.finally(() => {
      if (pathMutationTails.get(this.filePath) === settled) pathMutationTails.delete(this.filePath);
    });
  }
}

function safeFileErrorCode(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("code" in value)) return undefined;
  const code = value.code;
  return typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : undefined;
}

function isTransientReplaceError(value: unknown): boolean {
  const code = safeFileErrorCode(value);
  return code === "EACCES" || code === "EBUSY" || code === "EEXIST" || code === "ENOTEMPTY" || code === "EPERM";
}

function createRevision(): string {
  return randomBytes(18).toString("base64url");
}

function emptyClassroomAggregate(): ClassroomAggregate {
  return {
    formatVersion: 3,
    classroomRevision: createRevision(),
    guidedNotesState: { revision: INITIAL_GUIDED_NOTES_REVISION, currentNote: null },
    currentActivityId: null,
    activities: [],
    pendingExports: [],
  };
}

function parseEnvelope(contents: Buffer): EncryptedEnvelope {
  const value: unknown = JSON.parse(contents.toString("utf8"));
  if (
    !isRecord(value) ||
    (value.formatVersion !== 1 && value.formatVersion !== 2 && value.formatVersion !== 3) ||
    typeof value.iv !== "string" ||
    typeof value.authTag !== "string" ||
    typeof value.ciphertext !== "string"
  ) throw new GuidedNotesStorageError();
  if (decodeBase64(value.iv).length !== 12 || decodeBase64(value.authTag).length !== 16) {
    throw new GuidedNotesStorageError();
  }
  return value as unknown as EncryptedEnvelope;
}

function isClassroomAggregate(value: unknown): value is ClassroomAggregate {
  if (!isRecord(value) || value.formatVersion !== 3 ||
    typeof value.classroomRevision !== "string" || value.classroomRevision.length === 0 ||
    !isCurrentGuidedNotesState(value.guidedNotesState) ||
    !(value.currentActivityId === null || typeof value.currentActivityId === "string") ||
    !Array.isArray(value.activities) || !Array.isArray(value.pendingExports)) return false;

  const activityIds = new Set<string>();
  for (const activity of value.activities) {
    if (!isBuzzerActivityRecordV3(activity) || activityIds.has(activity.id)) return false;
    activityIds.add(activity.id);
  }
  const pendingSources = new Set<string>();
  for (const pending of value.pendingExports) {
    if (!isPendingSourceExport(pending) || pendingSources.has(pending.sourceDocumentId)) return false;
    pendingSources.add(pending.sourceDocumentId);
  }
  return value.currentActivityId === null || activityIds.has(value.currentActivityId);
}

function isClassroomAggregateV2(value: unknown): value is Omit<ClassroomAggregate, "formatVersion" | "pendingExports"> & { formatVersion: 2 } {
  if (!isRecord(value) || value.formatVersion !== 2 ||
    typeof value.classroomRevision !== "string" || value.classroomRevision.length === 0 ||
    !isCurrentGuidedNotesState(value.guidedNotesState) ||
    !(value.currentActivityId === null || typeof value.currentActivityId === "string") ||
    !Array.isArray(value.activities)) return false;
  const activityIds = new Set<string>();
  for (const activity of value.activities) {
    if (!isBuzzerActivityRecord(activity) || activityIds.has(activity.id)) return false;
    activityIds.add(activity.id);
  }
  return value.currentActivityId === null || activityIds.has(value.currentActivityId);
}

function migrateVersion2Aggregate(
  aggregate: Omit<ClassroomAggregate, "formatVersion" | "pendingExports"> & { formatVersion: 2 },
): ClassroomAggregate {
  const note = aggregate.guidedNotesState.currentNote;
  const activities = aggregate.activities.map((value) => {
    const activity = value as BuzzerActivityRecord;
    let sourceSnapshot = activity.sourceSnapshot;
    if (sourceSnapshot === undefined) {
      sourceSnapshot = null;
      if (note && note.id === activity.guidedNotesId) {
        const mappings = activity.questionSnapshot.flatMap((question) => {
          const sourceQuestion = note.questions.find((item) => item.number === question.questionNumber);
          return sourceQuestion ? [{
            questionNumber: question.questionNumber,
            worksheetTitle: sourceQuestion.answerArea.location.worksheetTitle,
            cellAddress: sourceQuestion.answerArea.location.cellAddress,
            placeholder: `$A${question.questionNumber}$`,
          }] : [];
        });
        sourceSnapshot = {
          sourceDocumentId: note.sourceDocumentId,
          sourceTitle: note.sourceTitle,
          guidedNotesId: note.id,
          complete: mappings.length === activity.questionSnapshot.length,
          mappings,
        } satisfies BuzzerActivitySourceSnapshot;
      }
    }
    return {
      ...activity,
      sourceSnapshot,
      exportState: activity.exportState ?? createEmptyExportState(),
    };
  });
  return {
    formatVersion: 3,
    classroomRevision: aggregate.classroomRevision,
    guidedNotesState: aggregate.guidedNotesState,
    currentActivityId: aggregate.currentActivityId,
    activities,
    pendingExports: [],
  };
}

function decodeBase64(value: string): Buffer {
  if (!isCanonicalBase64(value)) throw new GuidedNotesStorageError();
  return Buffer.from(value, "base64");
}

function isCanonicalBase64(value: string): boolean {
  if (value.length === 0 || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    return false;
  }
  return Buffer.from(value, "base64").toString("base64") === value;
}

function isCurrentGuidedNotesState(value: unknown): value is CurrentGuidedNotesState {
  return isRecord(value) && typeof value.revision === "string" && value.revision.length > 0 &&
    (value.currentNote === null || isCurrentGuidedNotesRecord(value.currentNote));
}

function isCurrentGuidedNotesRecord(value: unknown): value is CurrentGuidedNotesRecord {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== "string" || value.id.length === 0 ||
    typeof value.name !== "string" ||
    typeof value.sourceDocumentId !== "string" ||
    typeof value.sourceTitle !== "string" ||
    typeof value.importedAt !== "string" ||
    !Array.isArray(value.questions) || value.questions.length === 0
  ) return false;

  const seen = new Set<string>();
  const groupCounts = new Map<string, number>();
  const validQuestions = value.questions.every((question: unknown) => {
    if (!isRecord(question) || !isCanonicalQuestionNumber(question.number)) return false;
    if (question.groupNumber !== undefined && question.groupNumber !== null && !isCanonicalQuestionNumber(question.groupNumber)) return false;
    if (typeof question.text !== "string" || !isSourceLocation(question.questionLocation)) return false;
    if (!isRecord(question.answerArea) || question.answerArea.questionNumber !== question.number) return false;
    if (!isSourceLocation(question.answerArea.location)) return false;
    if (seen.has(question.number)) return false;
    seen.add(question.number);
    if (typeof question.groupNumber === "string") {
      groupCounts.set(question.groupNumber, (groupCounts.get(question.groupNumber) ?? 0) + 1);
    }
    return true;
  });
  return validQuestions && [...groupCounts.values()].every((count) => count >= 2);
}

function normalizeClassroomAggregate(aggregate: ClassroomAggregate): ClassroomAggregate {
  return {
    ...aggregate,
    guidedNotesState: {
      ...aggregate.guidedNotesState,
      currentNote: aggregate.guidedNotesState.currentNote ? {
        ...aggregate.guidedNotesState.currentNote,
        questions: aggregate.guidedNotesState.currentNote.questions.map((question) => ({
          ...question,
          groupNumber: question.groupNumber ?? null,
        })),
      } : null,
    },
    activities: aggregate.activities.map((activity) => {
      if (!isBuzzerActivityRecord(activity)) return activity;
      return {
        ...activity,
        questionSnapshot: activity.questionSnapshot.map((question) => ({
          ...question,
          groupNumber: question.groupNumber ?? null,
        })),
      };
    }),
  };
}

function isCanonicalQuestionNumber(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]*$/.test(value);
}

function isSourceLocation(value: unknown): value is GuidedNotesSourceLocation {
  return isRecord(value) && typeof value.worksheetTitle === "string" && typeof value.cellAddress === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
