import express, { Router } from "express";
import { resolve } from "node:path";
import type { AccountRecord } from "../shared/auth-contracts.js";
import { AccountStore } from "./accounts/account-store.js";
import { createAuthRouter } from "./auth/auth-routes.js";
import { AuthService } from "./auth/auth-service.js";
import { SessionRegistry } from "./sessions/session-registry.js";
import { createGuidedNotesRouter } from "./guided-notes/guided-notes-routes.js";
import { GuidedNotesService } from "./guided-notes/guided-notes-service.js";
import { EncryptedGuidedNotesStore, type CurrentGuidedNotesStore } from "./guided-notes/encrypted-guided-notes-store.js";
import { ClassroomMutationCoordinator } from "./classroom-mutation-coordinator.js";
import { BuzzerActivityService, type ClassroomAggregatePort } from "./buzzer-activity/buzzer-activity-service.js";
import { recoverRunningRounds } from "./buzzer-activity/activity-clock.js";
import { createBuzzerActivityRouter } from "./buzzer-activity/buzzer-activity-routes.js";
import { GoogleSheetsAuthorizationService } from "./buzzer-activity/google-sheets-authorization.js";
import { BuzzerResultsExportService } from "./buzzer-activity/buzzer-results-export-service.js";
import { GoogleSheetsWriter } from "./guided-notes/google-sheets-writer.js";

export interface CreateAppOptions {
  accountFilePath?: string;
  accounts?: AccountRecord[];
  sessionRegistry?: SessionRegistry;
  guidedNotesRouter?: Router;
  buzzerActivityRouter?: Router;
  guidedNotesStore?: CurrentGuidedNotesStore;
  mutationCoordinator?: ClassroomMutationCoordinator;
  googleFetch?: typeof fetch;
}

export async function createApp(options: CreateAppOptions = {}) {
  const accountStore = options.accounts
    ? AccountStore.fromRecords(options.accounts)
    : await AccountStore.load(
        options.accountFilePath ?? resolve(process.cwd(), "data", "accounts.json"),
      );
  const sessionRegistry = options.sessionRegistry ?? new SessionRegistry();
  const authService = new AuthService(accountStore, sessionRegistry);
  const classroomStore = options.guidedNotesStore ?? new EncryptedGuidedNotesStore();
  const mutationCoordinator = options.mutationCoordinator ?? new ClassroomMutationCoordinator();
  if (!classroomStore.readAggregate || !classroomStore.saveAggregate) {
    throw new Error("The classroom store must support versioned aggregate reads and writes.");
  }
  const aggregateStore = classroomStore as ClassroomAggregatePort;
  const groupCodes = [...new Set(accountStore.listServerRecords()
    .filter((account) => account.role === "student" && account.groupId !== null)
    .map((account) => account.groupId!))];
  const activityService = new BuzzerActivityService({
    store: aggregateStore,
    coordinator: mutationCoordinator,
    groups: groupCodes,
  });
  if (options.guidedNotesStore || process.env.GUIDED_NOTES_ENCRYPTION_KEY) {
    await recoverRunningRounds(aggregateStore, mutationCoordinator);
  }
  const googleAuthorization = new GoogleSheetsAuthorizationService({
    fetch: options.googleFetch,
    getCurrentActivity: () => activityService.getCurrentActivity(),
  });
  const resultsExportService = new BuzzerResultsExportService({
    activities: activityService,
    authorization: googleAuthorization,
    writer: new GoogleSheetsWriter({ fetch: options.googleFetch }),
  });
  const guidedNotesService = new GuidedNotesService({
    store: classroomStore,
    coordinator: mutationCoordinator,
    activityUseGuard: activityService,
    onActivityReplaced: (activityId) => googleAuthorization.clearForNewActivity(activityId),
  });
  const app = express();

  app.disable("x-powered-by");
  app.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "256kb", strict: true }));
  app.use("/api/auth", createAuthRouter(authService, sessionRegistry, (teacherAccountId) => googleAuthorization.revokeTeacher(teacherAccountId)));
  app.use("/api/guided-notes", options.guidedNotesRouter ?? createGuidedNotesRouter({ sessions: sessionRegistry, service: guidedNotesService }));
  app.use("/api/buzzer-activity", options.buzzerActivityRouter ?? createBuzzerActivityRouter({
    sessions: sessionRegistry,
    service: activityService,
    resultsExport: resultsExportService,
    googleAuthorization,
  }));
  app.use((_request, response) => {
    response.status(404).json({ error: "找不到此服務。" });
  });
  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const status =
      typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large"
        ? 413
        : 400;
    response.status(status).json({ error: "請求資料無效，請重新輸入。" });
  });

  app.locals.sessionRegistry = sessionRegistry;
  app.locals.classroomStore = classroomStore;
  app.locals.mutationCoordinator = mutationCoordinator;
  app.locals.guidedNotesService = guidedNotesService;
  app.locals.buzzerActivityService = activityService;
  app.locals.googleSheetsAuthorizationService = googleAuthorization;
  app.locals.buzzerResultsExportService = resultsExportService;
  return app;
}
