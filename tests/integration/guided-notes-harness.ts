import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { join } from "node:path";
import { createGuidedNotesRouter } from "../../src/server/guided-notes/guided-notes-routes.js";
import { GuidedNotesService, type ActivityUseGuard, type GuidedNotesSourceReader } from "../../src/server/guided-notes/guided-notes-service.js";
import { EncryptedGuidedNotesStore, type CurrentGuidedNotesStore } from "../../src/server/guided-notes/encrypted-guided-notes-store.js";
import type { GoogleSheetsWorkbook } from "../../src/server/guided-notes/google-sheets-reader.js";
import { ImportPreviewRegistry } from "../../src/server/guided-notes/import-preview-registry.js";
import { createApp } from "../../src/server/app.js";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";
import { buildSheetsApiWorkbook, stringCell } from "../unit/server/guided-notes-fixtures.js";

export function validWorkbook(title = "合成教材", text = "合成題目"): GoogleSheetsWorkbook {
  return buildSheetsApiWorkbook([
    stringCell("任意工作表", 5, 8, "$Q1_" + text + "$"),
    stringCell("另一工作表", 17, 2, "$A1$"),
  ], { documentTitle: title });
}

export interface GuidedNotesHarnessOptions {
  reader?: GuidedNotesSourceReader;
  workbook?: GoogleSheetsWorkbook;
  activityUseGuard?: ActivityUseGuard;
  now?: () => number;
  store?: CurrentGuidedNotesStore;
  registry?: ImportPreviewRegistry;
}

export async function createGuidedNotesHarness(options: GuidedNotesHarnessOptions = {}) {
  const directory = await mkdtemp(join(process.cwd(), "data", "guided-notes-api-"));
  const pageId = randomUUID();
  const sessions = new SessionRegistry(options.now);
  const session = sessions.replace("teacher:T001", {
    accountId: "T001", name: "教師", role: "teacher", groupId: null,
  }, pageId);
  let currentWorkbook = options.workbook ?? validWorkbook();
  let readCount = 0;
  const countingReader: GuidedNotesSourceReader = {
    read: async (url) => {
      readCount += 1;
      if (options.reader) return options.reader.read(url);
      return { documentId: "synthetic-sheet-id", workbook: currentWorkbook };
    },
  };
  const store = options.store ?? new EncryptedGuidedNotesStore({
    filePath: join(directory, "guided-notes.enc"),
    encodedKey: randomBytes(32).toString("base64"),
  });
  const service = new GuidedNotesService({
    store,
    sourceReader: countingReader,
    activityUseGuard: options.activityUseGuard,
    registry: options.registry,
    now: options.now,
  });
  const accounts = await createDemoRoster(randomBytes(24).toString("base64url"));
  const app = await createApp({ accounts, sessionRegistry: sessions, guidedNotesRouter: createGuidedNotesRouter({ sessions, service }) });
  const server: Server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const request = (path: string, init: RequestInit = {}) => fetch(`${baseUrl}/api/guided-notes${path}`, {
    ...init,
    headers: {
      "X-Page-Id": pageId,
      Cookie: `auth_session_${pageId}=${session.sessionId}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  return {
    directory, pageId, sessions, session, store, service, request,
    getReadCount: () => readCount,
    setWorkbook: (value: GoogleSheetsWorkbook) => { currentWorkbook = value; },
    async close() {
      sessions.dispose();
      await new Promise<void>((resolve, reject) => server.close((cause) => cause ? reject(cause) : resolve()));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

