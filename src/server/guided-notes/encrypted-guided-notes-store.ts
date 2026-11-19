import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { dirname, resolve } from "node:path";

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

export interface CurrentGuidedNotesStore {
  readState(): Promise<CurrentGuidedNotesState>;
  saveState(state: CurrentGuidedNotesState): Promise<void>;
  /** Compatibility conveniences for focused storage callers. */
  read(): Promise<CurrentGuidedNotesRecord | null>;
  save(record: CurrentGuidedNotesRecord | null): Promise<void>;
}

export class GuidedNotesStorageError extends Error {
  constructor() {
    super("Guided Notes storage is unavailable.");
    this.name = "GuidedNotesStorageError";
  }
}

interface EncryptedEnvelope {
  formatVersion: 1;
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
    return this.withPathLock(() => this.readStateUnlocked());
  }

  async read(): Promise<CurrentGuidedNotesRecord | null> {
    return (await this.readState()).currentNote;
  }

  saveState(state: CurrentGuidedNotesState): Promise<void> {
    return this.withPathLock(() => this.saveStateUnlocked(state));
  }

  save(record: CurrentGuidedNotesRecord | null): Promise<void> {
    return this.withPathLock(async () => {
      await this.saveStateUnlocked({ revision: createRevision(), currentNote: record });
    });
  }

  private async readStateUnlocked(): Promise<CurrentGuidedNotesState> {
    const key = this.getKey();
    let contents: Buffer;
    try {
      contents = await this.fileOps.readFile(this.filePath);
    } catch (error) {
      if (isErrorCode(error, "ENOENT")) {
        return { revision: INITIAL_GUIDED_NOTES_REVISION, currentNote: null };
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
      if (!isCurrentGuidedNotesState(parsed)) throw new GuidedNotesStorageError();
      return parsed;
    } catch {
      throw new GuidedNotesStorageError();
    }
  }

  private async saveStateUnlocked(state: CurrentGuidedNotesState): Promise<void> {
    if (!isCurrentGuidedNotesState(state)) throw new GuidedNotesStorageError();
    const key = this.getKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(Buffer.from(JSON.stringify(state), "utf8")),
      cipher.final(),
    ]);
    const envelope: EncryptedEnvelope = {
      formatVersion: 1,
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
    try {
      await this.fileOps.mkdir(directory, { recursive: true, mode: 0o700 });
      handle = await this.fileOps.open(temporaryPath, "wx", 0o600);
      await handle.writeFile(contents);
      await handle.sync();
      await handle.close();
      handle = undefined;
      await this.fileOps.rename(temporaryPath, this.filePath);
    } catch {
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
      throw new GuidedNotesStorageError();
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

function createRevision(): string {
  return randomBytes(18).toString("base64url");
}

function parseEnvelope(contents: Buffer): EncryptedEnvelope {
  const value: unknown = JSON.parse(contents.toString("utf8"));
  if (
    !isRecord(value) ||
    value.formatVersion !== 1 ||
    typeof value.iv !== "string" ||
    typeof value.authTag !== "string" ||
    typeof value.ciphertext !== "string"
  ) throw new GuidedNotesStorageError();
  if (decodeBase64(value.iv).length !== 12 || decodeBase64(value.authTag).length !== 16) {
    throw new GuidedNotesStorageError();
  }
  return value as unknown as EncryptedEnvelope;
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
  return value.questions.every((question: unknown) => {
    if (!isRecord(question) || !isCanonicalQuestionNumber(question.number)) return false;
    if (typeof question.text !== "string" || !isSourceLocation(question.questionLocation)) return false;
    if (!isRecord(question.answerArea) || question.answerArea.questionNumber !== question.number) return false;
    if (!isSourceLocation(question.answerArea.location)) return false;
    if (seen.has(question.number)) return false;
    seen.add(question.number);
    return true;
  });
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
