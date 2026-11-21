import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import type { Express } from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { join } from "node:path";
import type { Role, SafeIdentity } from "../../src/shared/auth-contracts.js";
import { EncryptedGuidedNotesStore } from "../../src/server/guided-notes/encrypted-guided-notes-store.js";
import { SessionRegistry, type ActiveSession } from "../../src/server/sessions/session-registry.js";
import { makeControllableClock } from "../unit/server/buzzer-activity-fixtures.js";

export interface ActivityTestPrincipal {
  pageId: string;
  session: ActiveSession;
  identity: SafeIdentity;
}

export async function createActivityTestWorkspace() {
  const directory = await mkdtemp(join(process.cwd(), "data", "buzzer-activity-"));
  const key = randomBytes(32).toString("base64");
  const store = new EncryptedGuidedNotesStore({
    filePath: join(directory, "guided-notes.enc"),
    encodedKey: key,
  });
  return {
    directory,
    store,
    clock: makeControllableClock(),
    async close() { await rm(directory, { recursive: true, force: true }); },
  };
}

export function createActivityTestPrincipal(
  sessions: SessionRegistry,
  role: Role,
  groupId: string | null = role === "teacher" ? null : "G01",
  accountId = role === "teacher" ? "T001" : `S-${groupId}`,
  pageId = randomUUID(),
): ActivityTestPrincipal {
  const identity: SafeIdentity = { accountId, name: `合成${accountId}`, role, groupId };
  return { pageId, identity, session: sessions.replace(`${role}:${accountId}`, identity, pageId) };
}

export async function serveActivityTestApp(
  app: Express,
  sessions: SessionRegistry,
  principals: ActivityTestPrincipal[],
) {
  const server: Server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const request = (principal: ActivityTestPrincipal, path: string, init: RequestInit = {}) => fetch(
    `${baseUrl}/api/buzzer-activity${path}`,
    {
      ...init,
      headers: {
        "X-Page-Id": principal.pageId,
        Cookie: `auth_session_${principal.pageId}=${principal.session.sessionId}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    },
  );
  const requestGuidedNotes = (principal: ActivityTestPrincipal, path: string, init: RequestInit = {}) => fetch(
    baseUrl + "/api/guided-notes" + path,
    {
      ...init,
      headers: {
        "X-Page-Id": principal.pageId,
        Cookie: "auth_session_" + principal.pageId + "=" + principal.session.sessionId,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    },
  );
  return {
    baseUrl,
    principals,
    request,
    requestGuidedNotes,
    async close() {
      sessions.dispose();
      await new Promise<void>((resolve, reject) => server.close((cause) => cause ? reject(cause) : resolve()));
    },
  };
}
