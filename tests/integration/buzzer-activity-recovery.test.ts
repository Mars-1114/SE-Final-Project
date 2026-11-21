import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import type { BuzzerActivityRecord } from "../../src/server/buzzer-activity/activity-model.js";
import type { BuzzerActivityService } from "../../src/server/buzzer-activity/buzzer-activity-service.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";
import { makeClassroomAggregate } from "../unit/server/buzzer-activity-fixtures.js";
import { createActivityTestPrincipal, createActivityTestWorkspace, serveActivityTestApp } from "./buzzer-activity-harness.js";

const workspaces: Awaited<ReturnType<typeof createActivityTestWorkspace>>[] = [];
const servers: Array<Awaited<ReturnType<typeof serveActivityTestApp>>> = [];
const appServices: BuzzerActivityService[] = [];

afterEach(async () => {
  for (const service of appServices.splice(0)) service.dispose();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.close()));
});

describe("Buzzer Activity restart recovery", () => {
  it("recovers a running activity to paused at its durable checkpoint and preserves answers", async () => {
    const workspace = await createActivityTestWorkspace();
    workspaces.push(workspace);
    await workspace.store.saveAggregate(makeClassroomAggregate());
    const accounts = await createDemoRoster(randomBytes(24).toString("base64url"));
    const firstSessions = new SessionRegistry();
    const firstTeacher = createActivityTestPrincipal(firstSessions, "teacher");
    const firstStudent = createActivityTestPrincipal(firstSessions, "student", "G01");
    const firstApp = await createApp({ accounts, sessionRegistry: firstSessions, guidedNotesStore: workspace.store });
    appServices.push(firstApp.locals.buzzerActivityService as BuzzerActivityService);
    const firstServer = await serveActivityTestApp(firstApp, firstSessions, [firstTeacher, firstStudent]);
    servers.push(firstServer);

    const before = await (await firstServer.request(firstTeacher, "/current")).json() as TeacherEnvelope;
    const started = await firstServer.request(firstTeacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({ activityId: before.activity!.id, expectedPhaseRevision: before.activity!.phaseRevision, questionNumbers: ["1"], durationMinutes: 1 }),
    });
    expect(started.status).toBe(200);
    const live = await started.json() as TeacherEnvelope;
    const submitted = await firstServer.request(firstStudent, "/current/rounds/" + live.activity!.currentRoundId + "/submissions", {
      method: "POST",
      body: JSON.stringify({ activityId: live.activity!.id, operationId: "survives-restart", answers: [{ questionNumber: "1", answer: "重啟後保留的答案" }] }),
    });
    expect(submitted.status).toBe(200);

    const runningState = await workspace.store.readAggregate();
    const activities = runningState.activities as BuzzerActivityRecord[];
    const runningActivity = activities.find((item) => item.id === live.activity!.id)!;
    const runningRound = runningActivity.rounds[0]!;
    const durableRemainingMs = runningRound.remainingAtCheckpointMs;
    await workspace.store.saveAggregate({
      ...runningState,
      activities: activities.map((item) => item.id === runningActivity.id
        ? { ...runningActivity, rounds: runningActivity.rounds.map((round) => round.id === runningRound.id
          ? { ...round, checkpointedAt: "2000-01-01T00:00:00.000Z" }
          : round) }
        : item),
    });

    appServices.shift()!.dispose();
    await firstServer.close();
    servers.splice(servers.indexOf(firstServer), 1);

    const recoveredSessions = new SessionRegistry();
    const recoveredTeacher = createActivityTestPrincipal(recoveredSessions, "teacher");
    const recoveredStudent = createActivityTestPrincipal(recoveredSessions, "student", "G01");
    const recoveredApp = await createApp({ accounts, sessionRegistry: recoveredSessions, guidedNotesStore: workspace.store });
    appServices.push(recoveredApp.locals.buzzerActivityService as BuzzerActivityService);
    const recoveredServer = await serveActivityTestApp(recoveredApp, recoveredSessions, [recoveredTeacher, recoveredStudent]);
    servers.push(recoveredServer);

    const teacherView = await (await recoveredServer.request(recoveredTeacher, "/current")).json() as TeacherEnvelope;
    expect(teacherView.activity).toMatchObject({ phase: "paused", currentRoundId: runningRound.id });
    expect(teacherView.activity!.rounds[0]).toMatchObject({ status: "paused", clock: { remainingTimeMs: durableRemainingMs, storageBlocked: false } });
    expect(teacherView.activity!.rounds[0]!.submissions).toMatchObject([
      { groupCode: "G01", questionNumber: "1", answer: "重啟後保留的答案", status: "submitted" },
    ]);
    const studentView = await (await recoveredServer.request(recoveredStudent, "/current")).json() as { activity: { phase: string; questions: Array<{ ownAnswer: { answer: string } | null }> } };
    expect(studentView.activity).toMatchObject({ phase: "paused", questions: [{ ownAnswer: { answer: "重啟後保留的答案" } }] });

    const continued = await recoveredServer.request(recoveredTeacher, "/current/rounds/" + runningRound.id + "/continue", {
      method: "POST",
      body: JSON.stringify({ activityId: runningActivity.id, expectedPhaseRevision: teacherView.activity!.phaseRevision }),
    });
    expect(continued.status).toBe(200);
    expect((await continued.json() as TeacherEnvelope).activity!.phase).toBe("rushing");
  });
});

type TeacherEnvelope = {
  activity: null | {
    id: string;
    phaseRevision: string;
    phase: string;
    currentRoundId: string | null;
    rounds: Array<{
      id: string;
      status: string;
      clock: { remainingTimeMs: number; storageBlocked: boolean };
      submissions: Array<{ groupCode: string; questionNumber: string; answer: string; status: string }>;
    }>;
  };
};
