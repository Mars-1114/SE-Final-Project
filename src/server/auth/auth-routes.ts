import { Router } from "express";
import type { Request, Response } from "express";
import {
  AUTH_MESSAGES,
  SESSION_REPLACED_CODE,
} from "../../shared/auth-contracts.js";
import type { ApiErrorResponse, IdentityResponse } from "../../shared/auth-contracts.js";
import { AuthFailure, AuthService } from "./auth-service.js";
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
    const pageId = request.get("X-Page-Id");
    const session = selectRequestSession(request, response, pageId);
    if (!session) return;
    sendIdentityFromLookup(response, sessions.validate(session.sessionId, pageId!));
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
      sendLookupError(response, lookup);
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

function selectRequestSession(
  request: Request,
  response: Response,
  pageId: string | undefined,
): { sessionId: string } | undefined {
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
  return { sessionId: selected.sessionId };
}

function sendIdentityFromLookup(response: Response, lookup: SessionLookup): void {
  if (lookup.status === "active") {
    response.status(200).json({ identity: lookup.session.identity } satisfies IdentityResponse);
    return;
  }
  sendLookupError(response, lookup);
}

function sendLookupError(response: Response, lookup: Exclude<SessionLookup, { status: "active" }>): void {
  if (lookup.status === "replaced" || lookup.status === "page-mismatch") {
    sendError(response, 409, AUTH_MESSAGES.sessionReplaced, SESSION_REPLACED_CODE);
  } else if (lookup.status === "expired") {
    sendError(response, 401, "登入已逾期，請重新登入。");
  } else {
    sendError(response, 401, "請先登入。");
  }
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

