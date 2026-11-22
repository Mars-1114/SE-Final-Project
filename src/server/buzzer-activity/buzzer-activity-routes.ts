import { Router, type Request, type Response } from "express";
import type { BuzzerActivityErrorResponse } from "../../shared/buzzer-activity-contracts.js";
import type { SessionRegistry } from "../sessions/session-registry.js";
import {
  requireActivePageSession,
  revalidateActivePageSession,
  type ActivePageSession,
} from "../auth/require-teacher-session.js";
import { BuzzerActivityService, BuzzerActivityServiceError } from "./buzzer-activity-service.js";
import type { BuzzerPhaseCommandRequest, StartBuzzerRoundRequest } from "../../shared/buzzer-activity-contracts.js";
import type { BuzzerResultsExportRequest, AuthorizationExchangeRequest, AuthorizationConfirmRequest } from "../../shared/buzzer-results-export-contracts.js";
import { BuzzerResultsExportError, BuzzerResultsExportService } from "./buzzer-results-export-service.js";
import { GoogleAuthorizationError, GoogleSheetsAuthorizationService } from "./google-sheets-authorization.js";
import { GoogleSheetsWriterError } from "../guided-notes/google-sheets-writer.js";

export interface BuzzerActivityRouterOptions {
  sessions?: SessionRegistry;
  service: BuzzerActivityService;
  resultsExport?: BuzzerResultsExportService;
  googleAuthorization?: GoogleSheetsAuthorizationService;
}

export function createBuzzerActivityRouter(options: BuzzerActivityRouterOptions): Router {
  const router = Router();
  router.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  router.get("/events", (request, response) => {
    const pageId = typeof request.query.pageId === "string" ? request.query.pageId : undefined;
    const session = authorize(request, response, options.sessions, pageId);
    if (!session) return;
    response.status(200);
    response.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    response.setHeader("Cache-Control", "no-cache, no-store");
    response.setHeader("Connection", "keep-alive");
    response.setHeader("X-Accel-Buffering", "no");
    response.flushHeaders();

    let closed = false;
    let stopActivity: () => void = () => undefined;
    let stopSession: () => void = () => undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const write = (event: string, data?: unknown) => {
      if (closed || response.writableEnded) return;
      response.write(data === undefined ? `event: ${event}\n\n` : `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const close = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      stopActivity();
      stopSession();
      if (!response.writableEnded) response.end();
    };
    stopActivity = options.service.eventHub.subscribe((event) => write("activity-changed", event));
    stopSession = options.sessions!.subscribe(session.sessionId, {
      send: () => close(),
      close: () => close(),
    });
    if (!closed) {
      heartbeat = setInterval(() => write("heartbeat"), 15_000);
      heartbeat.unref?.();
    }
    response.on("close", close);
    request.on("aborted", close);
  });

  router.get("/current", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    void options.service.getCurrentView(session.identity)
      .then((view) => {
        if (!revalidateActivePageSession(session, response, options.sessions!)) return;
        response.status(200).json(view);
      })
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/current/rounds", (request, response) => {
    const session = authorizeTeacher(request, response, options.sessions);
    if (!session) return;
    const ensureActive = () => Boolean(revalidateActivePageSession(session, response, options.sessions!));
    void options.service.startRound(session.identity, objectBody(request.body) as unknown as StartBuzzerRoundRequest, ensureActive)
      .then((view) => response.status(200).json(view))
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/current/rounds/:roundId/pause", (request, response) => {
    handleRoundCommand(options.service.pauseRound.bind(options.service), request, response, options);
  });
  router.post("/current/rounds/:roundId/continue", (request, response) => {
    handleRoundCommand(options.service.continueRound.bind(options.service), request, response, options);
  });
  router.post("/current/rounds/:roundId/end", (request, response) => {
    handleRoundCommand(options.service.endRound.bind(options.service), request, response, options);
  });

  router.post("/current/rounds/:roundId/submissions", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const ensureActive = () => Boolean(revalidateActivePageSession(session, response, options.sessions!));
    const roundId = typeof request.params.roundId === "string" ? request.params.roundId : "";
    void Promise.resolve().then(() => options.service.submitAnswers(session.identity, roundId, request.body, ensureActive))
      .then((receipt) => {
        if (!revalidateActivePageSession(session, response, options.sessions!)) return;
        response.status(200).json(receipt);
      })
      .catch((cause) => sendFailure(response, cause));
  });

  router.delete("/current/rounds/:roundId/submissions/:questionNumber", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const ensureActive = () => Boolean(revalidateActivePageSession(session, response, options.sessions!));
    const roundId = typeof request.params.roundId === "string" ? request.params.roundId : "";
    const questionNumber = typeof request.params.questionNumber === "string" ? request.params.questionNumber : "";
    void Promise.resolve().then(() => options.service.recallAnswer(session.identity, roundId, questionNumber, request.body, ensureActive))
      .then(() => {
        if (!revalidateActivePageSession(session, response, options.sessions!)) return;
        response.status(204).end();
      })
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/current/answers/return", (request, response) => {
    const session = authorizeTeacher(request, response, options.sessions);
    if (!session) return;
    const ensureActive = () => Boolean(revalidateActivePageSession(session, response, options.sessions!));
    void Promise.resolve().then(() => options.service.returnAnswer(session.identity, request.body, ensureActive))
      .then((view) => {
        if (!revalidateActivePageSession(session, response, options.sessions!)) return;
        response.status(200).json(view);
      })
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/current/finish", (request, response) => {
    const session = authorizeTeacher(request, response, options.sessions);
    if (!session) return;
    const ensureActive = () => Boolean(revalidateActivePageSession(session, response, options.sessions!));
    void options.service.finishActivity(session.identity, objectBody(request.body) as unknown as BuzzerPhaseCommandRequest, ensureActive)
      .then((view) => response.status(200).json(view))
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/current/return-to-preparation", (request, response) => {
    const session = authorizeTeacher(request, response, options.sessions);
    if (!session) return;
    const ensureActive = () => Boolean(revalidateActivePageSession(session, response, options.sessions!));
    void options.service.returnToPreparation(session.identity, objectBody(request.body) as unknown as BuzzerPhaseCommandRequest, ensureActive)
      .then((view) => response.status(200).json(view))
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/current/export/authorization/exchange", (request, response) => {
    const session = authorizeTeacher(request, response, options.sessions);
    if (!session) return;
    if (!requireExportServices(options, response) || !requireSameOriginAuthorization(request, response, options.googleAuthorization!.appOrigin)) return;
    const body = objectBody(request.body) as unknown as AuthorizationExchangeRequest;
    void options.googleAuthorization!.exchangeCode(session.identity, body.activityId, body.code)
      .then((result) => {
        if (!revalidateActivePageSession(session, response, options.sessions!)) return;
        response.status(200).json(result);
      })
      .catch((cause) => sendExportFailure(response, cause));
  });

  router.post("/current/export/authorization/confirm", (request, response) => {
    const session = authorizeTeacher(request, response, options.sessions);
    if (!session) return;
    if (!requireExportServices(options, response) || !requireSameOriginAuthorization(request, response, options.googleAuthorization!.appOrigin)) return;
    const body = objectBody(request.body) as unknown as AuthorizationConfirmRequest;
    void options.googleAuthorization!.confirmPickerSelection(session.identity, body.activityId, body.attemptId, body.selectedDocumentId)
      .then((result) => {
        if (!revalidateActivePageSession(session, response, options.sessions!)) return;
        response.status(200).json(result);
      })
      .catch((cause) => sendExportFailure(response, cause));
  });

  router.get("/current/export/status", (request, response) => {
    const session = authorizeTeacher(request, response, options.sessions);
    if (!session) return;
    if (!requireExportServices(options, response)) return;
    void options.resultsExport!.getStatus(session.identity)
      .then((result) => {
        if (!revalidateActivePageSession(session, response, options.sessions!)) return;
        response.status(200).json(result);
      })
      .catch((cause) => sendExportFailure(response, cause));
  });

  router.post("/current/export", (request, response) => {
    const session = authorizeTeacher(request, response, options.sessions);
    if (!session) return;
    if (!requireExportServices(options, response)) return;
    const body = objectBody(request.body) as unknown as BuzzerResultsExportRequest;
    void options.resultsExport!.exportResults(session.identity, body)
      .then((result) => {
        if (!revalidateActivePageSession(session, response, options.sessions!)) return;
        response.status(200).json(result);
      })
      .catch((cause) => sendExportFailure(response, cause));
  });

  return router;
}

function handleRoundCommand(
  action: (identity: ActivePageSession["identity"], body: BuzzerPhaseCommandRequest, roundId: string, ensureActive: () => boolean) => Promise<unknown>,
  request: Request,
  response: Response,
  options: BuzzerActivityRouterOptions,
): void {
  const session = authorizeTeacher(request, response, options.sessions);
  if (!session) return;
  const ensureActive = () => Boolean(revalidateActivePageSession(session, response, options.sessions!));
  const roundId = typeof request.params.roundId === "string" ? request.params.roundId : "";
  void action(session.identity, objectBody(request.body) as unknown as BuzzerPhaseCommandRequest, roundId, ensureActive)
    .then((view) => response.status(200).json(view))
    .catch((cause) => sendFailure(response, cause));
}

function authorize(request: Request, response: Response, sessions?: SessionRegistry, pageId?: string): ActivePageSession | undefined {
  if (!sessions) {
    sendError(response, 503, "登入服務目前無法使用。", "AUTH_REQUIRED");
    return undefined;
  }
  return requireActivePageSession(request, response, sessions, pageId);
}

function authorizeTeacher(request: Request, response: Response, sessions?: SessionRegistry): ActivePageSession | undefined {
  const session = authorize(request, response, sessions);
  if (!session) return undefined;
  if (session.identity.role !== "teacher" || session.identity.groupId !== null) {
    sendError(response, 403, "僅限老師管理搶答活動。", "ROLE_FORBIDDEN");
    return undefined;
  }
  return session;
}

function objectBody(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function sendFailure(response: Response, cause: unknown): void {
  if (response.headersSent) return;
  if (cause instanceof BuzzerActivityServiceError) {
    const payload: BuzzerActivityErrorResponse = {
      error: cause.message,
      code: cause.code,
      ...(cause.results ? { results: cause.results } : {}),
    };
    response.status(cause.status).json(payload);
  } else {
    response.status(503).json({ error: "搶答服務目前無法使用，請稍後重試。", code: "STORAGE_UNAVAILABLE" });
  }
}

function sendError(response: Response, status: number, error: string, code: BuzzerActivityErrorResponse["code"]): void {
  response.status(status).json({ error, code });
}

function requireExportServices(options: BuzzerActivityRouterOptions, response: Response): boolean {
  if (options.resultsExport && options.googleAuthorization) return true;
  sendError(response, 503, "搶答匯出服務目前無法使用。", "STORAGE_UNAVAILABLE");
  return false;
}

function requireSameOriginAuthorization(request: Request, response: Response, expectedOrigin: string): boolean {
  if (request.get("Origin") === expectedOrigin && request.get("X-Requested-With") === "XMLHttpRequest") return true;
  response.status(403).json({ error: "授權請求來源無效，請重新整理後再試。", code: "ORIGIN_FORBIDDEN" });
  return false;
}

function sendExportFailure(response: Response, cause: unknown): void {
  if (response.headersSent) return;
  if (cause instanceof BuzzerActivityServiceError) {
    sendFailure(response, cause);
    return;
  }
  if (cause instanceof BuzzerResultsExportError || cause instanceof GoogleAuthorizationError) {
    response.status(cause.status).json({
      error: cause.message,
      code: cause.code,
      ...(cause instanceof BuzzerResultsExportError && cause.questionNumbers.length > 0 ? { questionNumbers: cause.questionNumbers } : {}),
      ...(cause instanceof BuzzerResultsExportError && cause.writeSettlement ? { writeSettlement: cause.writeSettlement } : {}),
    });
    return;
  }
  if (cause instanceof GoogleSheetsWriterError) {
    response.status(cause.status).json({
      error: cause.message,
      code: cause.code,
      ...(cause.questionNumbers.length > 0 ? { questionNumbers: cause.questionNumbers } : {}),
    });
    return;
  }
  response.status(503).json({ error: "搶答匯出服務目前無法使用，請稍後再試。", code: "EXPORT_STATE_UNAVAILABLE" });
}
