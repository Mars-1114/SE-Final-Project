import type { Request, Response } from "express";
import type { SafeIdentity } from "../../shared/auth-contracts.js";
import type { SessionLookup, SessionRegistry } from "../sessions/session-registry.js";
import {
  AUTH_MESSAGES,
  SESSION_REPLACED_CODE,
} from "../../shared/auth-contracts.js";
import {
  isCanonicalPageId,
  selectPageSessionCookie,
} from "./session-cookie.js";

export interface SelectedPageSession {
  pageId: string;
  sessionId: string;
}

export interface ActiveTeacherSession extends SelectedPageSession {
  identity: SafeIdentity & { role: "teacher"; groupId: null };
}

export interface ActivePageSession extends SelectedPageSession {
  identity: SafeIdentity;
}

/** Select only the cookie paired with this request's canonical page ID. */
export function selectRequestSession(
  request: Request,
  response: Response,
  pageId: string | undefined = request.get("X-Page-Id"),
): SelectedPageSession | undefined {
  if (!isCanonicalPageId(pageId)) {
    sendError(response, 400, AUTH_MESSAGES.invalidPageId);
    return undefined;
  }

  const selected = selectPageSessionCookie(request.headers.cookie, pageId);
  if (selected.status === "invalid") {
    sendError(response, 400, AUTH_MESSAGES.invalidPageId);
    return undefined;
  }
  if (selected.status === "missing") {
    sendError(response, 401, "請先登入。");
    return undefined;
  }
  return { pageId, sessionId: selected.sessionId };
}

/** Resolve an active session and require the server-derived teacher role. */
export function requireActiveTeacherSession(
  request: Request,
  response: Response,
  sessions: SessionRegistry,
): ActiveTeacherSession | undefined {
  const session = requireActivePageSession(request, response, sessions);
  if (!session) return undefined;
  return requireTeacherRole(session, response);
}

/** Resolve the exact page-bound active identity for a teacher or student route. */
export function requireActivePageSession(
  request: Request,
  response: Response,
  sessions: SessionRegistry,
  pageId: string | undefined = request.get("X-Page-Id"),
): ActivePageSession | undefined {
  const selected = selectRequestSession(request, response, pageId);
  if (!selected) return undefined;
  return revalidateActivePageSession(selected, response, sessions);
}

/** Recheck the exact session/page binding immediately before a protected mutation. */
export function revalidateActivePageSession(
  selected: SelectedPageSession,
  response: Response,
  sessions: SessionRegistry,
): ActivePageSession | undefined {
  const lookup = sessions.validate(selected.sessionId, selected.pageId);
  if (lookup.status !== "active") {
    sendSessionLookupError(response, lookup);
    return undefined;
  }
  return { ...selected, identity: lookup.session.identity };
}

export function revalidateActiveTeacherSession(
  selected: SelectedPageSession,
  response: Response,
  sessions: SessionRegistry,
): ActiveTeacherSession | undefined {
  const session = revalidateActivePageSession(selected, response, sessions);
  if (!session) return undefined;
  return requireTeacherRole(session, response);
}

function requireTeacherRole(session: ActivePageSession, response: Response): ActiveTeacherSession | undefined {
  if (session.identity.role !== "teacher" || session.identity.groupId !== null) {
    sendError(response, 403, "僅限老師管理 Guided Notes。", "TEACHER_REQUIRED");
    return undefined;
  }
  return { ...session, identity: { ...session.identity, role: "teacher", groupId: null } };
}

export function sendSessionLookupError(
  response: Response,
  lookup: Exclude<SessionLookup, { status: "active" }>,
): void {
  if (lookup.status === "replaced" || lookup.status === "page-mismatch") {
    sendError(response, 409, AUTH_MESSAGES.sessionReplaced, SESSION_REPLACED_CODE);
  } else if (lookup.status === "expired") {
    sendError(response, 401, "登入已逾期，請重新登入。");
  } else {
    sendError(response, 401, "請先登入。");
  }
}

function sendError(response: Response, status: number, error: string, code?: string): void {
  response.status(status).json(code ? { error, code } : { error });
}
