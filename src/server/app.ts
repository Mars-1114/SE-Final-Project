import express from "express";
import { resolve } from "node:path";
import type { AccountRecord } from "../shared/auth-contracts.js";
import { AccountStore } from "./accounts/account-store.js";
import { createAuthRouter } from "./auth/auth-routes.js";
import { AuthService } from "./auth/auth-service.js";
import { SessionRegistry } from "./sessions/session-registry.js";

export interface CreateAppOptions {
  accountFilePath?: string;
  accounts?: AccountRecord[];
  sessionRegistry?: SessionRegistry;
}

export async function createApp(options: CreateAppOptions = {}) {
  const accountStore = options.accounts
    ? AccountStore.fromRecords(options.accounts)
    : await AccountStore.load(
        options.accountFilePath ?? resolve(process.cwd(), "data", "accounts.json"),
      );
  const sessionRegistry = options.sessionRegistry ?? new SessionRegistry();
  const authService = new AuthService(accountStore, sessionRegistry);
  const app = express();

  app.disable("x-powered-by");
  app.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "8kb", strict: true }));
  app.use("/api/auth", createAuthRouter(authService, sessionRegistry));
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
  return app;
}

