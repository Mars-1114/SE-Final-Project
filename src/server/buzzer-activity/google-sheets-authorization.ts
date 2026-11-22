import { createHash, randomUUID } from "node:crypto";
import type { SafeIdentity } from "../../shared/auth-contracts.js";
import type {
  AuthorizationConfirmResponse,
  AuthorizationExchangeResponse,
} from "../../shared/buzzer-results-export-contracts.js";
import type { BuzzerActivityRecord } from "./activity-model.js";

const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const SHEETS_MIME_TYPE = "application/vnd.google-apps.spreadsheet";

interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  scope?: string;
  token_type: string;
}

interface AuthorizationBinding {
  teacherAccountId: string;
  activityId: string;
  sourceDocumentId: string;
  accessToken: string;
  expiresAt: number;
}

interface PickerAttempt extends AuthorizationBinding {
  attemptId: string;
}

export class GoogleAuthorizationError extends Error {
  constructor(
    readonly status: number,
    readonly code: "GOOGLE_AUTH_REQUIRED" | "GOOGLE_AUTHORIZATION_FAILED" | "GOOGLE_FILE_NOT_WRITABLE" | "SOURCE_DOCUMENT_NOT_FOUND" | "GOOGLE_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "GoogleAuthorizationError";
  }
}

export interface GoogleSheetsAuthorizationOptions {
  clientId?: string;
  clientSecret?: string;
  appOrigin?: string;
  fetch?: typeof fetch;
  now?: () => number;
  getCurrentActivity: () => Promise<BuzzerActivityRecord | null>;
}

/** Holds short-lived Drive grants in process memory, bound to teacher, activity and original file. */
export class GoogleSheetsAuthorizationService {
  private readonly clientId: string;
  private readonly clientSecret: string;
  readonly appOrigin: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly getCurrentActivity: () => Promise<BuzzerActivityRecord | null>;
  private readonly attempts = new Map<string, PickerAttempt>();
  private readonly bindings = new Map<string, AuthorizationBinding>();
  private readonly usedCodes = new Map<string, number>();

  constructor(options: GoogleSheetsAuthorizationOptions) {
    this.clientId = options.clientId ?? process.env.VITE_GOOGLE_CLIENT_ID ?? "";
    this.clientSecret = options.clientSecret ?? process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? "";
    const configuredOrigin = options.appOrigin ?? process.env.GOOGLE_OAUTH_APP_ORIGIN ?? "http://localhost:5173";
    this.appOrigin = new URL(configuredOrigin).origin;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.getCurrentActivity = options.getCurrentActivity;
  }

  async exchangeCode(identity: SafeIdentity, activityId: string, code: string): Promise<AuthorizationExchangeResponse> {
    requireTeacher(identity);
    if (!isOpaqueId(activityId) || typeof code !== "string" || code.length < 8 || code.length > 4096) {
      throw authFailure("GOOGLE_AUTHORIZATION_FAILED");
    }
    const activity = await this.requireCurrentActivity(activityId);
    const source = activity.sourceSnapshot;
    if (!source?.sourceDocumentId) throw authFailure("SOURCE_DOCUMENT_NOT_FOUND");
    this.clearExpired();

    const codeHash = createHash("sha256").update(code).digest("hex");
    if (this.usedCodes.has(codeHash)) throw authFailure("GOOGLE_AUTHORIZATION_FAILED");
    this.usedCodes.set(codeHash, this.now() + 5 * 60_000);

    const token = await this.exchangeWithGoogle(code);
    const expiresAt = this.now() + Math.min(token.expires_in, 3600) * 1000;
    const attemptId = randomUUID();
    const attempt: PickerAttempt = {
      attemptId,
      teacherAccountId: identity.accountId,
      activityId,
      sourceDocumentId: source.sourceDocumentId,
      accessToken: token.access_token,
      expiresAt,
    };
    this.attempts.set(attemptId, attempt);
    return {
      activityId,
      attemptId,
      sourceDocumentId: source.sourceDocumentId,
      accessToken: token.access_token,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  async confirmPickerSelection(
    identity: SafeIdentity,
    activityId: string,
    attemptId: string,
    selectedDocumentId: string | null,
  ): Promise<AuthorizationConfirmResponse> {
    requireTeacher(identity);
    const attempt = this.attempts.get(attemptId);
    this.attempts.delete(attemptId);
    if (!attempt || attempt.teacherAccountId !== identity.accountId || attempt.activityId !== activityId || attempt.expiresAt <= this.now()) {
      throw authFailure("GOOGLE_AUTH_REQUIRED");
    }
    if (selectedDocumentId === null) return { activityId, authorized: false };

    const activity = await this.requireCurrentActivity(activityId);
    if (activity.sourceSnapshot?.sourceDocumentId !== attempt.sourceDocumentId || selectedDocumentId !== attempt.sourceDocumentId) {
      throw new GoogleAuthorizationError(400, "GOOGLE_AUTHORIZATION_FAILED", "請選擇此活動匯入時使用的原學習單。");
    }
    await this.assertCanEditSheet(attempt.accessToken, attempt.sourceDocumentId);
    const binding: AuthorizationBinding = {
      teacherAccountId: attempt.teacherAccountId,
      activityId: attempt.activityId,
      sourceDocumentId: attempt.sourceDocumentId,
      accessToken: attempt.accessToken,
      expiresAt: attempt.expiresAt,
    };
    this.bindings.set(bindingKey(binding.teacherAccountId, binding.activityId, binding.sourceDocumentId), binding);
    return { activityId, authorized: true, expiresAt: new Date(attempt.expiresAt).toISOString() };
  }

  async getActiveBinding(identity: SafeIdentity, activity: BuzzerActivityRecord): Promise<AuthorizationBinding> {
    requireTeacher(identity);
    await this.requireCurrentActivity(activity.id);
    const sourceDocumentId = activity.sourceSnapshot?.sourceDocumentId;
    if (!sourceDocumentId) throw authFailure("SOURCE_DOCUMENT_NOT_FOUND");
    this.clearExpired();
    const key = bindingKey(identity.accountId, activity.id, sourceDocumentId);
    const binding = this.bindings.get(key);
    if (!binding) throw authFailure("GOOGLE_AUTH_REQUIRED");
    return binding;
  }

  invalidateBinding(identity: SafeIdentity, activity: BuzzerActivityRecord): void {
    const sourceDocumentId = activity.sourceSnapshot?.sourceDocumentId;
    if (sourceDocumentId) this.bindings.delete(bindingKey(identity.accountId, activity.id, sourceDocumentId));
  }

  revokeTeacher(teacherAccountId: string): void {
    for (const [key, binding] of this.bindings) {
      if (binding.teacherAccountId === teacherAccountId) this.bindings.delete(key);
    }
    for (const [key, attempt] of this.attempts) {
      if (attempt.teacherAccountId === teacherAccountId) this.attempts.delete(key);
    }
  }

  clearForNewActivity(activityId: string): void {
    for (const [key, binding] of this.bindings) if (binding.activityId !== activityId) this.bindings.delete(key);
    for (const [key, attempt] of this.attempts) if (attempt.activityId !== activityId) this.attempts.delete(key);
  }

  private async requireCurrentActivity(activityId: string): Promise<BuzzerActivityRecord> {
    const activity = await this.getCurrentActivity();
    if (!activity || activity.id !== activityId) throw authFailure("GOOGLE_AUTHORIZATION_FAILED");
    if (activity.phase !== "round-ended" && activity.phase !== "finished") {
      throw new GoogleAuthorizationError(409, "GOOGLE_AUTHORIZATION_FAILED", "目前階段無法授權匯出。請先結束搶答回合。");
    }
    this.clearForNewActivity(activity.id);
    return activity;
  }

  private async exchangeWithGoogle(code: string): Promise<GoogleTokenResponse> {
    if (!this.clientId || !this.clientSecret) throw authFailure("GOOGLE_UNAVAILABLE");
    let response: Response;
    try {
      const body = new URLSearchParams({
        code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.appOrigin,
        grant_type: "authorization_code",
      });
      response = await this.fetchImpl("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body,
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw authFailure("GOOGLE_UNAVAILABLE");
    }
    if (!response.ok) throw authFailure(response.status === 400 || response.status === 401 ? "GOOGLE_AUTHORIZATION_FAILED" : "GOOGLE_UNAVAILABLE");
    let body: unknown;
    try { body = await response.json(); } catch { throw authFailure("GOOGLE_UNAVAILABLE"); }
    if (!isRecord(body) || typeof body.access_token !== "string" || body.access_token.length === 0 ||
      typeof body.expires_in !== "number" || !Number.isFinite(body.expires_in) || body.expires_in <= 0 || body.expires_in > 3600 ||
      typeof body.token_type !== "string" || body.token_type.toLowerCase() !== "bearer") throw authFailure("GOOGLE_AUTHORIZATION_FAILED");
    const scope = typeof body.scope === "string" ? body.scope.split(/\s+/u).filter(Boolean) : [];
    if (!scope.includes(DRIVE_FILE_SCOPE) || scope.some((item) => item !== DRIVE_FILE_SCOPE)) throw authFailure("GOOGLE_AUTHORIZATION_FAILED");
    return body as unknown as GoogleTokenResponse;
  }

  private async assertCanEditSheet(accessToken: string, fileId: string): Promise<void> {
    const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("fields", "id,mimeType,capabilities(canEdit)");
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw authFailure("GOOGLE_UNAVAILABLE");
    }
    if (response.status === 401) throw authFailure("GOOGLE_AUTH_REQUIRED");
    if (response.status === 404) throw authFailure("SOURCE_DOCUMENT_NOT_FOUND");
    if (response.status === 403) throw authFailure("GOOGLE_FILE_NOT_WRITABLE");
    if (!response.ok) throw authFailure("GOOGLE_UNAVAILABLE");
    let body: unknown;
    try { body = await response.json(); } catch { throw authFailure("GOOGLE_UNAVAILABLE"); }
    if (!isRecord(body) || body.id !== fileId || body.mimeType !== SHEETS_MIME_TYPE) throw authFailure("GOOGLE_AUTHORIZATION_FAILED");
    if (!isRecord(body.capabilities) || body.capabilities.canEdit !== true) throw authFailure("GOOGLE_FILE_NOT_WRITABLE");
  }

  private clearExpired(): void {
    const now = this.now();
    for (const [key, attempt] of this.attempts) if (attempt.expiresAt <= now) this.attempts.delete(key);
    for (const [key, binding] of this.bindings) if (binding.expiresAt <= now) this.bindings.delete(key);
    for (const [key, expiry] of this.usedCodes) if (expiry <= now) this.usedCodes.delete(key);
  }
}

function bindingKey(teacherAccountId: string, activityId: string, sourceDocumentId: string): string {
  return [teacherAccountId, activityId, sourceDocumentId].join("\u0000");
}

function requireTeacher(identity: SafeIdentity): void {
  if (identity.role !== "teacher" || identity.groupId !== null) {
    throw new GoogleAuthorizationError(403, "GOOGLE_AUTHORIZATION_FAILED", "僅限老師授權 Google 文件。 ");
  }
}

function authFailure(code: GoogleAuthorizationError["code"]): GoogleAuthorizationError {
  const status = code === "GOOGLE_FILE_NOT_WRITABLE" ? 403 : code === "SOURCE_DOCUMENT_NOT_FOUND" ? 404 :
    code === "GOOGLE_UNAVAILABLE" ? 503 : code === "GOOGLE_AUTH_REQUIRED" ? 401 : 400;
  const message = code === "GOOGLE_FILE_NOT_WRITABLE" ? "原 Google Sheets 沒有可用的編輯權限，請授權可編輯此文件的帳戶後再試。" :
    code === "SOURCE_DOCUMENT_NOT_FOUND" ? "找不到原始 Google Sheets，請確認文件仍可存取。" :
      code === "GOOGLE_UNAVAILABLE" ? "Google 授權服務目前無法使用，請稍後再試。" :
        code === "GOOGLE_AUTH_REQUIRED" ? "Google 文件授權已失效，請重新授權後再試。" : "Google 授權未完成，請重新操作。";
  return new GoogleAuthorizationError(status, code, message);
}

function isOpaqueId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f]/u.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
