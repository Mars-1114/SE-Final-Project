import dotenv from "dotenv";
import { createApp } from "./app.js";
import type { SessionRegistry } from "./sessions/session-registry.js";

dotenv.config({ path: ".env.local" });

const PORT = 3001;
const HOST = "127.0.0.1";

try {
  const app = await createApp();
  const server = app.listen(PORT, HOST, () => {
    console.info(`Authentication API listening on http://${HOST}:${PORT}`);
  });
  const sessions = app.locals.sessionRegistry as SessionRegistry;
  const activityService = app.locals.buzzerActivityService as { dispose(): void };

  const shutdown = () => {
    sessions.dispose();
    activityService.dispose();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch (error) {
  const message = error instanceof Error ? error.message : "Unknown startup error";
  console.error(`Authentication API could not start: ${message}`);
  process.exitCode = 1;
}

