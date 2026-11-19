import type { Request, Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireActiveTeacherSession } from "../../../src/server/auth/require-teacher-session.js";
import { SessionRegistry } from "../../../src/server/sessions/session-registry.js";

const registries: SessionRegistry[] = [];
const teacherPageId = "11111111-1111-4111-8111-111111111111";
const otherPageId = "22222222-2222-4222-8222-222222222222";

function makeRegistry(now?: () => number): SessionRegistry {
  const registry = new SessionRegistry(now);
  registries.push(registry);
  return registry;
}

function teacherIdentity() {
  return { accountId: "T001", name: "教師", role: "teacher" as const, groupId: null };
}

function studentIdentity() {
  return { accountId: "S001", name: "學生", role: "student" as const, groupId: "G01" };
}

function makeRequest(pageId: string | undefined, cookie?: string): Request {
  return {
    get: vi.fn((header: string) => header === "X-Page-Id" ? pageId : undefined),
    headers: { cookie },
  } as unknown as Request;
}

function makeResponse(): { response: Response; status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> } {
  const status = vi.fn();
  const json = vi.fn();
  const response = { status, json };
  status.mockReturnValue(response);
  return { response: response as unknown as Response, status, json };
}

describe("teacher session guard", () => {
  afterEach(() => {
    registries.splice(0).forEach((registry) => registry.dispose());
  });

  it("returns the server-derived teacher identity from the matching page cookie", () => {
    const registry = makeRegistry();
    const session = registry.replace("teacher:T001", teacherIdentity(), teacherPageId);
    const { response, status } = makeResponse();

    const result = requireActiveTeacherSession(
      makeRequest(teacherPageId, `auth_session_${teacherPageId}=${session.sessionId}`),
      response,
      registry,
    );

    expect(result).toEqual({ pageId: teacherPageId, sessionId: session.sessionId, identity: teacherIdentity() });
    expect(status).not.toHaveBeenCalled();
  });

  it("rejects a student as a teacher without trusting request-supplied roles", () => {
    const registry = makeRegistry();
    const session = registry.replace("student-group:G01", studentIdentity(), teacherPageId);
    const { response, status, json } = makeResponse();

    const result = requireActiveTeacherSession(
      makeRequest(teacherPageId, `auth_session_${teacherPageId}=${session.sessionId}`),
      response,
      registry,
    );

    expect(result).toBeUndefined();
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({ error: "僅限老師管理 Guided Notes。", code: "TEACHER_REQUIRED" });
  });

  it("rejects missing, malformed, duplicate, and other-page cookies without fallback", () => {
    const registry = makeRegistry();
    const session = registry.replace("teacher:T001", teacherIdentity(), teacherPageId);
    const cases = [
      { pageId: teacherPageId, cookie: undefined, expectedStatus: 401 },
      { pageId: undefined, cookie: `auth_session_${teacherPageId}=${session.sessionId}`, expectedStatus: 400 },
      { pageId: teacherPageId, cookie: `auth_session_${teacherPageId}=bad`, expectedStatus: 400 },
      { pageId: teacherPageId, cookie: `auth_session_${teacherPageId}=${session.sessionId}; auth_session_${teacherPageId}=${session.sessionId}`, expectedStatus: 400 },
      { pageId: otherPageId, cookie: `auth_session_${teacherPageId}=${session.sessionId}`, expectedStatus: 401 },
    ];

    for (const item of cases) {
      const { response, status } = makeResponse();
      expect(requireActiveTeacherSession(makeRequest(item.pageId, item.cookie), response, registry)).toBeUndefined();
      expect(status).toHaveBeenCalledWith(item.expectedStatus);
    }
  });

  it("rejects an expired session using the existing 001 message", () => {
    let now = 10_000;
    const registry = makeRegistry(() => now);
    const session = registry.replace("teacher:T001", teacherIdentity(), teacherPageId);
    now = session.expiresAt;
    const { response, status, json } = makeResponse();

    expect(requireActiveTeacherSession(
      makeRequest(teacherPageId, `auth_session_${teacherPageId}=${session.sessionId}`),
      response,
      registry,
    )).toBeUndefined();
    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith({ error: "登入已逾期，請重新登入。" });
  });

  it("rejects replaced sessions and mismatched page bindings", () => {
    const registry = makeRegistry();
    const replaced = registry.replace("teacher:T001", teacherIdentity(), teacherPageId);
    registry.replace("teacher:T001", teacherIdentity(), otherPageId);
    const replacedResponse = makeResponse();
    expect(requireActiveTeacherSession(
      makeRequest(teacherPageId, `auth_session_${teacherPageId}=${replaced.sessionId}`),
      replacedResponse.response,
      registry,
    )).toBeUndefined();
    expect(replacedResponse.status).toHaveBeenCalledWith(409);

    const mismatch = registry.replace("teacher:T001", teacherIdentity(), teacherPageId);
    const mismatchResponse = makeResponse();
    expect(requireActiveTeacherSession(
      makeRequest(otherPageId, `auth_session_${otherPageId}=${mismatch.sessionId}`),
      mismatchResponse.response,
      registry,
    )).toBeUndefined();
    expect(mismatchResponse.status).toHaveBeenCalledWith(409);
  });
});
