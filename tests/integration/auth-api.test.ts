import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import { createApp } from "../../src/server/app.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";

const EIGHT_HOURS = 8 * 60 * 60 * 1000;
let temporaryDirectory = "";
let accountFilePath = "";
let testPassword = "";
let server: Server | undefined;
let baseUrl = "";
let cookieJar = new Map<string, string>();
let sessionRegistry: SessionRegistry;
let clock = 10_000;

beforeAll(async () => {
  temporaryDirectory = await mkdtemp(join(tmpdir(), "auth-api-"));
  accountFilePath = join(temporaryDirectory, "accounts.json");
  testPassword = randomBytes(24).toString("base64url");
  const accounts = await createDemoRoster(testPassword);
  await writeFile(accountFilePath, `${JSON.stringify(accounts, null, 2)}\n`, { mode: 0o600 });
});

beforeEach(async () => {
  cookieJar = new Map();
  clock = 10_000;
  sessionRegistry = new SessionRegistry(() => clock);
  await startServer();
});

afterEach(async () => stopServer());

afterAll(async () => {
  await rm(temporaryDirectory, { recursive: true, force: true });
});

async function stopServer(): Promise<void> {
  sessionRegistry?.dispose();
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => (error ? reject(error) : resolve()));
    });
    server = undefined;
  }
}

async function startServer(): Promise<void> {
  const app = await createApp({ accountFilePath, sessionRegistry });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
}

describe("authentication API", () => {
  it("authenticates the teacher and returns only a page-named HttpOnly cookie", async () => {
    const pageId = randomUUID();
    const response = await postLogin("T001", pageId);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.identity).toMatchObject({ accountId: "T001", role: "teacher", groupId: null });
    expect(JSON.stringify(body)).not.toContain("passwordHash");

    const cookie = getSetCookie(response);
    expect(cookie).toContain(`auth_session_${pageId.toLowerCase()}=`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//i);
    expect(cookie).toMatch(/Max-Age=28800/i);
    expect(cookie).not.toMatch(/Domain=/i);
    expect(cookie).not.toMatch(/Secure/i);
    applySetCookie(cookie);

    const restored = await getSession(pageId);
    expect(restored.status).toBe(200);
  });

  it("trims only IDs, preserves password characters, and shares invalid-credential errors", async () => {
    const pageId = randomUUID();
    const good = await postLogin("  S001  ", pageId, testPassword);
    expect(good.status).toBe(200);
    applySetCookie(getSetCookie(good));

    const unknown = await postLogin("UNKNOWN", randomUUID());
    const wrong = await postLogin("S001", randomUUID(), randomBytes(24).toString("base64url"));
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(await unknown.json()).toEqual(await wrong.json());
    expect(getSetCookie(unknown)).toBe("");
    expect(getSetCookie(wrong)).toBe("");

    const blankAccount = await postLogin("   ", randomUUID());
    const blankPassword = await postLogin("S001", randomUUID(), "");
    expect((await blankAccount.json()).error).toBe("請輸入帳號。");
    expect((await blankPassword.json()).error).toBe("請輸入密碼。");
  });

  it("keeps an active group session and every cookie unchanged after a failed takeover", async () => {
    const pageId = randomUUID();
    const loginResponse = await postLogin("S001", pageId);
    applySetCookie(getSetCookie(loginResponse));
    const before = new Map(cookieJar);

    const failed = await postLogin("S002", randomUUID(), randomBytes(24).toString("base64url"));
    expect(failed.status).toBe(401);
    expect(getSetCookie(failed)).toBe("");
    expect(cookieJar).toEqual(before);
    expect((await getSession(pageId)).status).toBe(200);
  });

  it("restores independent teacher/G01/G02 pages from one shared cookie jar", async () => {
    const teacherPage = randomUUID();
    const g01Page = randomUUID();
    const g02Page = randomUUID();

    const teacherResponse = await postLogin("T001", teacherPage);
    const g01Response = await postLogin("S001", g01Page);
    const g02Response = await postLogin("S003", g02Page);
    // Apply responses in the opposite order from request creation.
    applySetCookie(getSetCookie(g02Response));
    applySetCookie(getSetCookie(g01Response));
    applySetCookie(getSetCookie(teacherResponse));

    expect(cookieJar.size).toBe(3);
    expect((await identityFrom(await getSession(teacherPage))).role).toBe("teacher");
    expect((await identityFrom(await getSession(g01Page))).groupId).toBe("G01");
    expect((await identityFrom(await getSession(g02Page))).groupId).toBe("G02");
  });

  it("reverses same-group Set-Cookie application without restoring the replaced page", async () => {
    const olderPage = randomUUID();
    const newerPage = randomUUID();
    const olderResponse = await postLogin("S001", olderPage);
    const newerResponse = await postLogin("S002", newerPage);
    const olderSetCookie = getSetCookie(olderResponse);
    const newerSetCookie = getSetCookie(newerResponse);

    applySetCookie(newerSetCookie);
    applySetCookie(olderSetCookie);
    expect(cookieJar.size).toBe(2);
    expect((await getSession(newerPage)).status).toBe(200);
    const replaced = await getSession(olderPage);
    expect(replaced.status).toBe(409);
    expect(await replaced.json()).toMatchObject({ code: "SESSION_REPLACED" });
    expect(getSetCookie(replaced)).toBe("");
    expect((await getSession(newerPage)).status).toBe(200);
  });

  it("rejects a copied page ID with no matching cookie and does not fall back to another page", async () => {
    const originalPage = randomUUID();
    const response = await postLogin("S001", originalPage);
    applySetCookie(getSetCookie(response));
    const before = new Map(cookieJar);
    const copiedPage = randomUUID();

    const missing = await getSession(copiedPage);
    expect(missing.status).toBe(401);
    expect(getSetCookie(missing)).toBe("");
    expect(cookieJar).toEqual(before);
    expect((await getSession(originalPage)).status).toBe(200);
  });

  it("rejects invalid page selectors and duplicate selected cookies", async () => {
    const pageId = randomUUID();
    const invalid = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { "X-Page-Id": "not-a-uuid" },
    });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error).toBe("分頁識別無效，請重新整理頁面。");

    const loginResponse = await postLogin("T001", pageId);
    const cookie = getSetCookie(loginResponse).split(";")[0]!;
    const duplicated = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { "X-Page-Id": pageId, Cookie: `${cookie}; ${cookie}` },
    });
    expect(duplicated.status).toBe(400);
    expect(await duplicated.json()).toMatchObject({ error: "分頁識別無效，請重新整理頁面。" });
  });

  it("allows only the last accepted same-key session after concurrent logins", async () => {
    const firstPage = randomUUID();
    const secondPage = randomUUID();
    const [firstResponse, secondResponse] = await Promise.all([
      postLogin("S001", firstPage),
      postLogin("S002", secondPage),
    ]);
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);
    applySetCookie(getSetCookie(firstResponse));
    applySetCookie(getSetCookie(secondResponse));

    const outcomes = await Promise.all([getSession(firstPage), getSession(secondPage)]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it("sends revoke and expiry events only to the matching page stream", async () => {
    const oldPage = randomUUID();
    const oldLogin = await postLogin("S003", oldPage);
    applySetCookie(getSetCookie(oldLogin));
    const streamController = new AbortController();
    const stream = await fetch(
      `${baseUrl}/api/auth/events?pageId=${encodeURIComponent(oldPage)}`,
      { headers: { Cookie: cookieHeader() }, signal: streamController.signal },
    );
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    await reader.read(); // connected comment

    const replacement = await postLogin("S004", randomUUID());
    expect(replacement.status).toBe(200);
    const revokedChunk = await reader.read();
    expect(new TextDecoder().decode(revokedChunk.value)).toContain("event: session-revoked");
    streamController.abort();
    await reader.cancel().catch(() => undefined);

    const reconnectPage = randomUUID();
    const reconnectLogin = await postLogin("S003", reconnectPage);
    applySetCookie(getSetCookie(reconnectLogin));
    const reconnectController = new AbortController();
    const connected = await fetch(
      `${baseUrl}/api/auth/events?pageId=${encodeURIComponent(reconnectPage)}`,
      { headers: { Cookie: cookieHeader() }, signal: reconnectController.signal },
    );
    expect(connected.status).toBe(200);
    const connectedReader = connected.body!.getReader();
    await connectedReader.read();
    reconnectController.abort();
    await connectedReader.cancel().catch(() => undefined);
    const reconnectFinalController = new AbortController();
    const reconnectFinal = await fetch(
      `${baseUrl}/api/auth/events?pageId=${encodeURIComponent(reconnectPage)}`,
      { headers: { Cookie: cookieHeader() }, signal: reconnectFinalController.signal },
    );
    expect(reconnectFinal.status).toBe(200);
    reconnectFinalController.abort();

    const expiryPage = randomUUID();
    const expiryLogin = await postLogin("T001", expiryPage);
    applySetCookie(getSetCookie(expiryLogin));
    const expiryController = new AbortController();
    const expiryStream = await fetch(
      `${baseUrl}/api/auth/events?pageId=${encodeURIComponent(expiryPage)}`,
      { headers: { Cookie: cookieHeader() }, signal: expiryController.signal },
    );
    const expiryReader = expiryStream.body!.getReader();
    await expiryReader.read();
    clock += EIGHT_HOURS;
    expect((await getSession(expiryPage)).status).toBe(401);
    const expiredChunk = await expiryReader.read();
    expect(new TextDecoder().decode(expiredChunk.value)).toContain("event: session-expired");
    expiryController.abort();
    await expiryReader.cancel().catch(() => undefined);
  });

  it("keeps the JSON roster when the API is rebuilt around the same file", async () => {
    const before = await readFile(accountFilePath, "utf8");
    const idsBefore = JSON.parse(before).map((record: { id: string }) => record.id);
    expect(idsBefore).toEqual(["T001", "S001", "S002", "S003", "S004"]);
    expect(before).not.toContain(testPassword);
    const pageId = randomUUID();
    const login = await postLogin("S003", pageId);
    expect(login.status).toBe(200);
    applySetCookie(getSetCookie(login));
    expect((await getSession(pageId)).status).toBe(200);
    await stopServer();
    sessionRegistry = new SessionRegistry(() => clock);
    await startServer();
    expect((await getSession(pageId)).status).toBe(401);
    const loggedInAgain = await postLogin("S003", pageId);
    expect(loggedInAgain.status).toBe(200);
    const after = await readFile(accountFilePath, "utf8");
    expect(after).toBe(before);
  });
});

async function postLogin(
  accountId: string,
  pageId: string,
  password = testPassword,
): Promise<Response> {
  return fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId, password, pageId }),
  });
}

async function getSession(pageId: string): Promise<Response> {
  return fetch(`${baseUrl}/api/auth/session`, {
    headers: { "X-Page-Id": pageId, Cookie: cookieHeader() },
  });
}

function cookieHeader(): string {
  return [...cookieJar].map(([name, value]) => `${name}=${value}`).join("; ");
}

function getSetCookie(response: Response): string {
  return response.headers.getSetCookie()[0] ?? "";
}

function applySetCookie(setCookie: string): void {
  if (!setCookie) return;
  const pair = setCookie.split(";", 1)[0]!;
  const separator = pair.indexOf("=");
  cookieJar.set(pair.slice(0, separator), pair.slice(separator + 1));
}

async function identityFrom(response: Response): Promise<Record<string, unknown>> {
  const body = await response.json();
  return body.identity as Record<string, unknown>;
}

