import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountStore } from "../../../src/server/accounts/account-store.js";
import { createDemoRoster } from "../../../src/server/accounts/demo-roster.js";
import { AuthService } from "../../../src/server/auth/auth-service.js";
import { SessionRegistry } from "../../../src/server/sessions/session-registry.js";
import type { SessionEventName } from "../../../src/server/sessions/session-registry.js";

const registries: SessionRegistry[] = [];

afterEach(() => {
  registries.splice(0).forEach((registry) => registry.dispose());
});

function makeRegistry(now?: () => number): SessionRegistry {
  const registry = new SessionRegistry(now);
  registries.push(registry);
  return registry;
}

function identity(accountId: string, groupId: string | null) {
  return {
    accountId,
    name: accountId,
    role: groupId === null ? "teacher" as const : "student" as const,
    groupId,
  };
}

describe("SessionRegistry", () => {
  it("replaces the same login key, notifies the old page, and leaves other keys active", () => {
    const registry = makeRegistry();
    const oldSession = registry.replace("student-group:G01", identity("S001", "G01"), randomUUID());
    const oldSink = { send: vi.fn<(event: SessionEventName) => void>(), close: vi.fn() };
    registry.subscribe(oldSession.sessionId, oldSink);
    const unrelated = registry.replace("student-group:G02", identity("S003", "G02"), randomUUID());
    const replacement = registry.replace("student-group:G01", identity("S002", "G01"), randomUUID());

    expect(oldSink.send).toHaveBeenCalledWith("session-revoked");
    expect(oldSink.close).toHaveBeenCalledOnce();
    expect(registry.validate(oldSession.sessionId, oldSession.pageId).status).toBe("replaced");
    expect(registry.validate(replacement.sessionId, replacement.pageId).status).toBe("active");
    expect(registry.validate(unrelated.sessionId, unrelated.pageId).status).toBe("active");
  });

  it("keeps replacement successful when a disconnected event sink throws", () => {
    const registry = makeRegistry();
    const oldSession = registry.replace("student-group:G01", identity("S001", "G01"), randomUUID());
    const brokenSink = {
      send: vi.fn(() => {
        throw new Error("socket is already closed");
      }),
      close: vi.fn(() => {
        throw new Error("socket is already closed");
      }),
    };
    registry.subscribe(oldSession.sessionId, brokenSink);

    const replacement = registry.replace("student-group:G01", identity("S002", "G01"), randomUUID());

    expect(brokenSink.send).toHaveBeenCalledWith("session-revoked");
    expect(brokenSink.close).toHaveBeenCalledOnce();
    expect(registry.validate(oldSession.sessionId, oldSession.pageId).status).toBe("replaced");
    expect(registry.validate(replacement.sessionId, replacement.pageId).status).toBe("active");
  });

  it("accepts independent teacher, G01, and G02 sessions", () => {
    const registry = makeRegistry();
    const teacher = registry.replace("teacher:T001", identity("T001", null), randomUUID());
    const g01 = registry.replace("student-group:G01", identity("S001", "G01"), randomUUID());
    const g02 = registry.replace("student-group:G02", identity("S003", "G02"), randomUUID());

    expect(registry.validate(teacher.sessionId, teacher.pageId).status).toBe("active");
    expect(registry.validate(g01.sessionId, g01.pageId).status).toBe("active");
    expect(registry.validate(g02.sessionId, g02.pageId).status).toBe("active");
  });

  it("rejects a page binding mismatch and keeps only one concurrent replacement", async () => {
    const registry = makeRegistry();
    const original = registry.replace("teacher:T001", identity("T001", null), randomUUID());
    expect(registry.validate(original.sessionId, randomUUID()).status).toBe("page-mismatch");

    const [first, second] = await Promise.all([
      Promise.resolve(registry.replace("teacher:T001", identity("T001", null), randomUUID())),
      Promise.resolve(registry.replace("teacher:T001", identity("T001", null), randomUUID())),
    ]);
    expect(registry.validate(first.sessionId, first.pageId).status).toBe("replaced");
    expect(registry.validate(second.sessionId, second.pageId).status).toBe("active");
  });

  it("emits expiry and rejects the session after the absolute deadline", () => {
    let now = 1_000;
    const registry = makeRegistry(() => now);
    const session = registry.replace("student-group:G02", identity("S003", "G02"), randomUUID());
    const sink = { send: vi.fn<(event: SessionEventName) => void>(), close: vi.fn() };
    registry.subscribe(session.sessionId, sink);

    now = session.expiresAt;
    expect(registry.validate(session.sessionId, session.pageId).status).toBe("expired");
    expect(sink.send).toHaveBeenCalledWith("session-expired");
    expect(sink.close).toHaveBeenCalledOnce();
  });

  it("does not replace an active session after a failed credential check", async () => {
    const password = randomBytes(24).toString("base64url");
    const records = await createDemoRoster(password);
    const store = AccountStore.fromRecords(records);
    const registry = makeRegistry();
    const service = new AuthService(store, registry);
    const current = registry.replace("student-group:G01", identity("S001", "G01"), randomUUID());

    await expect(service.login("S002", randomBytes(24).toString("base64url"), randomUUID())).rejects.toThrow(
      "帳號或密碼錯誤，請重新輸入。",
    );
    expect(registry.validate(current.sessionId, current.pageId).status).toBe("active");
  });
});

