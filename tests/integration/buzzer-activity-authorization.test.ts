import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";
import { makeClassroomAggregate } from "../unit/server/buzzer-activity-fixtures.js";
import { createActivityTestPrincipal, createActivityTestWorkspace, serveActivityTestApp } from "./buzzer-activity-harness.js";

const workspaces: Awaited<ReturnType<typeof createActivityTestWorkspace>>[] = [];
const servers: Awaited<ReturnType<typeof serveActivityTestApp>>[] = [];
const spies: Array<ReturnType<typeof vi.spyOn>> = [];

async function setup() {
  const workspace = await createActivityTestWorkspace();
  workspaces.push(workspace);
  await workspace.store.saveAggregate(makeClassroomAggregate());
  const sessions = new SessionRegistry();
  const teacher = createActivityTestPrincipal(sessions, "teacher");
  const g01 = createActivityTestPrincipal(sessions, "student", "G01");
  const g02 = createActivityTestPrincipal(sessions, "student", "G02");
  const accounts = await createDemoRoster(randomBytes(24).toString("base64url"));
  const app = await createApp({ accounts, sessionRegistry: sessions, guidedNotesStore: workspace.store });
  const server = await serveActivityTestApp(app, sessions, [teacher, g01, g02]);
  servers.push(server);
  return { workspace, sessions, server, teacher, g01, g02 };
}

afterEach(async () => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.close()));
});

describe("Buzzer Activity authorization and privacy", () => {
  it("binds requests to their page session and keeps teacher routes role restricted", async () => {
    const test = await setup();
    const state = await (await test.server.request(test.teacher, "/current")).json() as TeacherEnvelope;
    const studentTeacherRoute = await test.server.request(test.g01, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: state.activity!.id,
        expectedPhaseRevision: state.activity!.phaseRevision,
        questionNumbers: ["1"], durationMinutes: 1,
      }),
    });
    expect(studentTeacherRoute.status).toBe(403);
    expect(await studentTeacherRoute.json()).toMatchObject({ code: "ROLE_FORBIDDEN" });

    const wrongPage = { ...test.g01, pageId: randomUUID() };
    const pageMismatch = await test.server.request(wrongPage, "/current");
    expect(pageMismatch.status).toBe(409);

    const started = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: state.activity!.id,
        expectedPhaseRevision: state.activity!.phaseRevision,
        questionNumbers: ["1"], durationMinutes: 1,
      }),
    });
    const startedView = await started.json() as TeacherEnvelope;
    const stale = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: "old-activity",
        expectedPhaseRevision: startedView.activity!.phaseRevision,
        questionNumbers: ["2"], durationMinutes: 1,
      }),
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_ACTIVITY" });

    const teacherSubmit = await test.server.request(test.teacher, "/current/rounds/" + startedView.activity!.currentRoundId + "/submissions", {
      method: "POST",
      body: JSON.stringify({
        activityId: startedView.activity!.id, operationId: "teacher-forbidden",
        answers: [{ questionNumber: "1", answer: "私密答案" }],
      }),
    });
    expect(teacherSubmit.status).toBe(403);
    expect(await teacherSubmit.json()).toMatchObject({ code: "ROLE_FORBIDDEN" });

    const anonymous = await fetch(test.server.baseUrl + "/api/buzzer-activity/current", {
      headers: { "X-Page-Id": test.teacher.pageId },
    });
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toMatchObject({ error: expect.any(String) });
    const replacementTeacher = createActivityTestPrincipal(test.sessions, "teacher", null, "T001");
    const oldSessionRead = await test.server.request(test.teacher, "/current");
    expect(oldSessionRead.status).toBe(409);
    expect((await test.server.request(replacementTeacher, "/current")).status).toBe(200);
    const beforeRevokedSelection = await test.workspace.store.readAggregate();
    const revokedSelection = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: startedView.activity!.id,
        expectedPhaseRevision: startedView.activity!.phaseRevision,
        questionNumbers: ["2"], durationMinutes: 1,
      }),
    });
    expect(revokedSelection.status).toBe(409);
    expect(await test.workspace.store.readAggregate()).toEqual(beforeRevokedSelection);

    test.sessions.revoke(test.g01.session.sessionId);
    const beforeRevokedSubmission = await test.workspace.store.readAggregate();
    const revokedSubmission = await test.server.request(test.g01, `/current/rounds/${startedView.activity!.currentRoundId}/submissions`, {
      method: "POST",
      body: JSON.stringify({
        activityId: startedView.activity!.id, operationId: "revoked-student-session",
        answers: [{ questionNumber: "1", answer: "不可保存的答案" }],
      }),
    });
    expect(revokedSubmission.status).toBe(401);
    expect(await test.workspace.store.readAggregate()).toEqual(beforeRevokedSubmission);
  });

  it("rejects expired teacher selection and student submission without changing activity state", async () => {
    const test = await setup();
    const current = await (await test.server.request(test.teacher, "/current")).json() as TeacherEnvelope;
    const beforeSelection = await test.workspace.store.readAggregate();
    test.teacher.session.expiresAt = Date.now() - 1;
    const expiredSelection = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: current.activity!.id,
        expectedPhaseRevision: current.activity!.phaseRevision,
        questionNumbers: ["1"], durationMinutes: 1,
      }),
    });
    expect(expiredSelection.status).toBe(401);
    expect(await test.workspace.store.readAggregate()).toEqual(beforeSelection);

    const replacementTeacher = createActivityTestPrincipal(test.sessions, "teacher", null, "T001");
    const started = await test.server.request(replacementTeacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: current.activity!.id,
        expectedPhaseRevision: current.activity!.phaseRevision,
        questionNumbers: ["1"], durationMinutes: 1,
      }),
    });
    expect(started.status).toBe(200);
    const startedView = await started.json() as TeacherEnvelope;
    const beforeSubmission = await test.workspace.store.readAggregate();
    test.g01.session.expiresAt = Date.now() - 1;
    const expiredSubmission = await test.server.request(test.g01, `/current/rounds/${startedView.activity!.currentRoundId}/submissions`, {
      method: "POST",
      body: JSON.stringify({
        activityId: startedView.activity!.id, operationId: "expired-student-session",
        answers: [{ questionNumber: "1", answer: "不可保存的答案" }],
      }),
    });
    expect(expiredSubmission.status).toBe(401);
    expect(await test.workspace.store.readAggregate()).toEqual(beforeSubmission);
  });

  it("publishes only activity ID and revision hints and never logs sentinel answers", async () => {
    const test = await setup();
    spies.push(vi.spyOn(console, "log").mockImplementation(() => undefined));
    spies.push(vi.spyOn(console, "info").mockImplementation(() => undefined));
    spies.push(vi.spyOn(console, "warn").mockImplementation(() => undefined));
    spies.push(vi.spyOn(console, "error").mockImplementation(() => undefined));
    const teacherState = await (await test.server.request(test.teacher, "/current")).json() as TeacherEnvelope;
    const start = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: teacherState.activity!.id,
        expectedPhaseRevision: teacherState.activity!.phaseRevision,
        questionNumbers: ["1"], durationMinutes: 1,
      }),
    });
    expect(start.status).toBe(200);
    const startedView = await start.json() as TeacherEnvelope;
    const stream = await test.server.request(test.g01, "/events?pageId=" + encodeURIComponent(test.g01.pageId), {
      headers: { Accept: "text/event-stream" },
    });
    expect(stream.status).toBe(200);
    const submit = await test.server.request(test.g01, "/current/rounds/" + startedView.activity!.currentRoundId + "/submissions", {
      method: "POST",
      body: JSON.stringify({
        activityId: startedView.activity!.id, operationId: "sentinel-operation",
        answers: [{ questionNumber: "1", answer: "私密答案" }],
      }),
    });
    expect(submit.status).toBe(200);
    const reader = stream.body!.getReader();
    const { value } = await reader.read();
    const chunk = new TextDecoder().decode(value);
    const data = chunk.split("\n").find((line) => line.startsWith("data: "));
    expect(data).toBeDefined();
    const payload = JSON.parse(data!.slice(6)) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["activityId", "revision"]);
    expect(JSON.stringify(payload)).not.toContain("私密答案");
    expect(JSON.stringify(spies.map((spy) => spy.mock.calls))).not.toContain("私密答案");
    await reader.cancel();

    const live = await (await test.server.request(test.g01, "/current")).json() as StudentEnvelope;
    expect(JSON.stringify(live)).not.toMatch(/submittedGroupCounts|rank|G02/);
  });
});

type TeacherEnvelope = {
  activity: null | { id: string; phaseRevision: string; currentRoundId: string | null };
};
type StudentEnvelope = { role: "student"; activity: null | Record<string, unknown> };
