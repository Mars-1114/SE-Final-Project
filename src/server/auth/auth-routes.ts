import { Router } from "express";
import type { Response } from "express";
import {
  AUTH_MESSAGES,
} from "../../shared/auth-contracts.js";
import type { ApiErrorResponse, IdentityResponse } from "../../shared/auth-contracts.js";
import { AuthFailure, AuthService } from "./auth-service.js";
import { selectRequestSession, sendSessionLookupError } from "./require-teacher-session.js";
import {
  cookieNameForPage,
  isCanonicalPageId,
  selectPageSessionCookie,
} from "./session-cookie.js";
import type {
  SessionEventName,
  SessionLookup,
  SessionRegistry,
} from "../sessions/session-registry.js";

const SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;

export function createAuthRouter(
  authService: AuthService,
  sessions: SessionRegistry,
  revokeTeacherAuthorization: (teacherAccountId: string) => void = () => undefined,
): Router {
  const router = Router();

  router.post("/login", async (request, response) => {
    const body: unknown = request.body;
    if (!isRecord(body)) {
      sendError(response, 400, "登入資料格式錯誤，請重新輸入。");
      return;
    }

    if (typeof body.accountId !== "string") {
      sendError(response, 400, "登入資料格式錯誤，請重新輸入。");
      return;
    }
    const accountId = body.accountId.trim();
    if (accountId.length === 0) {
      sendError(response, 400, AUTH_MESSAGES.emptyAccount);
      return;
    }
    if (typeof body.password !== "string") {
      sendError(response, 400, "登入資料格式錯誤，請重新輸入。");
      return;
    }
    if (body.password.length === 0) {
      sendError(response, 400, AUTH_MESSAGES.emptyPassword);
      return;
    }
    if (!isCanonicalPageId(body.pageId)) {
      sendError(response, 400, AUTH_MESSAGES.invalidPageId);
      return;
    }

    try {
      const result = await authService.login(accountId, body.password, body.pageId);
      if (result.identity.role === "teacher") revokeTeacherAuthorization(result.identity.accountId);
      response.cookie(cookieNameForPage(body.pageId), result.session.sessionId, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_MAX_AGE_MS,
      });
      response.status(200).json({ identity: result.identity } satisfies IdentityResponse);
    } catch (error) {
      if (error instanceof AuthFailure) {
        sendError(response, error.status, error.message, error.code);
        return;
      }
      sendError(response, 500, "登入服務發生錯誤，請稍後再試。");
    }
  });

  router.get("/session", (request, response) => {
    const session = selectRequestSession(request, response);
    if (!session) return;
    sendIdentityFromLookup(response, sessions.validate(session.sessionId, session.pageId));
  });

  router.post("/logout", (request, response) => {
    const selected = selectRequestSession(request, response);
    if (!selected) return;
    const lookup = sessions.validate(selected.sessionId, selected.pageId);
    if (lookup.status !== "active") {
      sendSessionLookupError(response, lookup);
      return;
    }
    const accountId = lookup.session.identity.accountId;
    const isTeacher = lookup.session.identity.role === "teacher";
    sessions.revoke(selected.sessionId);
    if (isTeacher) revokeTeacherAuthorization(accountId);
    response.clearCookie(cookieNameForPage(selected.pageId), { httpOnly: true, sameSite: "lax", path: "/" });
    response.status(204).end();
  });

  router.get("/events", (request, response) => {
    const queryPageId = request.query.pageId;
    if (!isCanonicalPageId(queryPageId)) {
      sendError(response, 400, AUTH_MESSAGES.invalidPageId);
      return;
    }

    const selected = selectPageSessionCookie(request.headers.cookie, queryPageId);
    if (selected.status === "invalid") {
      sendError(response, 400, AUTH_MESSAGES.invalidPageId);
      return;
    }
    if (selected.status === "missing") {
      sendError(response, 401, "請先登入。");
      return;
    }

    const lookup = sessions.validate(selected.sessionId, queryPageId);
    if (lookup.status !== "active") {
      sendSessionLookupError(response, lookup);
      return;
    }

    response.status(200);
    response.set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();
    response.write(": connected\n\n");

    const sink = {
      send(event: SessionEventName) {
        if (!response.writableEnded) response.write(`event: ${event}\ndata: {}\n\n`);
      },
      close() {
        if (!response.writableEnded) response.end();
      },
    };
    const unsubscribe = sessions.subscribe(selected.sessionId, sink);
    const heartbeat = setInterval(() => {
      if (!response.writableEnded) response.write(": keep-alive\n\n");
    }, 25_000);
    heartbeat.unref?.();
    response.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  return router;
}

function sendIdentityFromLookup(response: Response, lookup: SessionLookup): void {
  if (lookup.status === "active") {
    response.status(200).json({ identity: lookup.session.identity } satisfies IdentityResponse);
    return;
  }
  sendSessionLookupError(response, lookup);
}

function sendError(
  response: Response,
  status: number,
  error: string,
  code?: string,
): void {
  const body: ApiErrorResponse = code ? { error, code } : { error };
  response.status(status).json(body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
