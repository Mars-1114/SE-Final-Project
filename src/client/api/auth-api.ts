import type {
  ApiErrorResponse,
  LoginRequest,
  SafeIdentity,
} from "../../shared/auth-contracts";
import { AUTH_MESSAGES } from "../../shared/auth-contracts";

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export async function login(
  request: LoginRequest,
  fetcher: typeof fetch = fetch,
): Promise<SafeIdentity> {
  const response = await fetcher("/api/auth/login", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  return readIdentity(response);
}

export async function restoreSession(
  pageId: string,
  fetcher: typeof fetch = fetch,
): Promise<SafeIdentity> {
  const response = await fetcher("/api/auth/session", {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "X-Page-Id": pageId },
  });
  return readIdentity(response);
}

export async function logout(pageId: string, fetcher: typeof fetch = fetch): Promise<void> {
  const response = await fetcher("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "X-Page-Id": pageId },
  });
  if (response.status !== 204) {
    let body: unknown;
    try { body = await response.json(); } catch { body = undefined; }
    throw new ApiClientError(response.status, isRecord(body) && typeof body.error === "string" ? body.error : AUTH_MESSAGES.serviceUnavailable);
  }
}

async function readIdentity(response: Response): Promise<SafeIdentity> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ApiClientError(response.status, AUTH_MESSAGES.serviceUnavailable);
  }

  if (!response.ok) {
    const errorBody =
      isRecord(body) && typeof body.error === "string"
        ? ({ error: body.error, code: typeof body.code === "string" ? body.code : undefined } satisfies ApiErrorResponse)
        : undefined;
    throw new ApiClientError(
      response.status,
      errorBody?.error ?? AUTH_MESSAGES.serviceUnavailable,
      errorBody?.code,
    );
  }

  if (!isRecord(body) || !isRecord(body.identity)) {
    throw new ApiClientError(response.status, AUTH_MESSAGES.serviceUnavailable);
  }
  const identity = body.identity;
  if (
    typeof identity.accountId !== "string" ||
    typeof identity.name !== "string" ||
    (identity.role !== "teacher" && identity.role !== "student") ||
    !(identity.groupId === null || typeof identity.groupId === "string")
  ) {
    throw new ApiClientError(response.status, AUTH_MESSAGES.serviceUnavailable);
  }
  return {
    accountId: identity.accountId,
    name: identity.name,
    role: identity.role,
    groupId: identity.groupId,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

