import { Router, type Request, type Response } from "express";
import type { SessionRegistry } from "../sessions/session-registry.js";
import { requireActiveTeacherSession, revalidateActiveTeacherSession, type ActiveTeacherSession } from "../auth/require-teacher-session.js";
import {
  GuidedNotesAuthorizationAlreadyResponded,
  GuidedNotesService,
  GuidedNotesServiceError,
} from "./guided-notes-service.js";

export interface GuidedNotesRouterOptions {
  sessions?: SessionRegistry;
  service?: GuidedNotesService;
}

/** Teacher-only API. Dependencies can be replaced by deterministic test doubles. */
export function createGuidedNotesRouter(options: GuidedNotesRouterOptions = {}): Router {
  const router = Router();
  const service = options.service ?? new GuidedNotesService();

  router.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  router.get("/current", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    void service.getCurrent()
      .then((state) => {
        if (!revalidateActiveTeacherSession(session, response, options.sessions!)) return;
        response.status(200).json(state);
      })
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/import-flows", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const ensureActive = (target: ActiveTeacherSession) => revalidateActiveTeacherSession(target, response, options.sessions!);
    void service.initializeFlow(session, objectBody(request.body).openSequence, ensureActive)
      .then((flow) => response.status(200).json(flow))
      .catch((cause) => sendFailure(response, cause));
  });

  router.delete("/import-flows/:flowId", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const ensureActive = (target: ActiveTeacherSession) => revalidateActiveTeacherSession(target, response, options.sessions!);
    void service.disposeFlow(session, request.params.flowId ?? "", ensureActive)
      .then(() => response.status(204).end())
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/import-previews", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const body = objectBody(request.body);
    void service.validateImport(session, {
      googleSheetsUrl: body.googleSheetsUrl,
      flowId: body.flowId,
      expectedRevision: body.expectedRevision,
    }, (target) => revalidateActiveTeacherSession(target, response, options.sessions!))
      .then((preview) => response.status(200).json(preview))
      .catch((cause) => sendFailure(response, cause));
  });

  router.post("/import-previews/:previewId/confirm", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const ensureActive = (target: ActiveTeacherSession) => revalidateActiveTeacherSession(target, response, options.sessions!);
    void service.confirmImport(session, request.params.previewId ?? "", objectBody(request.body).name, ensureActive)
      .then((state) => response.status(200).json(state))
      .catch((cause) => sendFailure(response, cause));
  });

  router.patch("/current/name", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const ensureActive = (target: ActiveTeacherSession) => revalidateActiveTeacherSession(target, response, options.sessions!);
    const body = objectBody(request.body);
    void service.rename(session, { expectedNoteId: body.expectedNoteId, expectedRevision: body.expectedRevision, name: body.name }, ensureActive)
      .then((state) => response.status(200).json(state))
      .catch((cause) => sendFailure(response, cause));
  });

  router.delete("/current/questions", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const ensureActive = (target: ActiveTeacherSession) => revalidateActiveTeacherSession(target, response, options.sessions!);
    const body = objectBody(request.body);
    void service.deleteQuestions(session, {
      expectedNoteId: body.expectedNoteId,
      expectedRevision: body.expectedRevision,
      questionNumbers: body.questionNumbers,
    }, ensureActive)
      .then((state) => response.status(200).json(state))
      .catch((cause) => sendFailure(response, cause));
  });

  router.delete("/current", (request, response) => {
    const session = authorize(request, response, options.sessions);
    if (!session) return;
    const ensureActive = (target: ActiveTeacherSession) => revalidateActiveTeacherSession(target, response, options.sessions!);
    const body = objectBody(request.body);
    void service.deleteCurrent(session, { expectedNoteId: body.expectedNoteId, expectedRevision: body.expectedRevision }, ensureActive)
      .then((state) => response.status(200).json(state))
      .catch((cause) => sendFailure(response, cause));
  });

  return router;
}

function authorize(request: Request, response: Response, sessions?: SessionRegistry): ActiveTeacherSession | undefined {
  if (!sessions) {
    response.status(503).json({ error: "登入服務目前無法使用。" });
    return undefined;
  }
  return requireActiveTeacherSession(request, response, sessions);
}

function objectBody(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function sendFailure(response: Response, cause: unknown): void {
  if (response.headersSent || cause instanceof GuidedNotesAuthorizationAlreadyResponded) return;
  if (cause instanceof GuidedNotesServiceError) {
    response.status(cause.status).json({
      error: cause.message,
      code: cause.code,
      ...(cause.errors ? { errors: cause.errors } : {}),
    });
    return;
  }
  response.status(503).json({ error: "教材服務暫時無法處理，請稍後重試。", code: "STORAGE_UNAVAILABLE" });
}
