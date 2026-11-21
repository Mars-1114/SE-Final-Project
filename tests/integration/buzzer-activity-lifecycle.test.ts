import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";
import { makeClassroomAggregate } from "../unit/server/buzzer-activity-fixtures.js";
import { createActivityTestPrincipal, createActivityTestWorkspace, serveActivityTestApp } from "./buzzer-activity-harness.js";

const workspaces: Awaited<ReturnType<typeof createActivityTestWorkspace>>[] = [];
const servers: Awaited<ReturnType<typeof serveActivityTestApp>>[] = [];

async function setup() {
  const workspace = await createActivityTestWorkspace();
  workspaces.push(workspace);
  await workspace.store.saveAggregate(makeClassroomAggregate());
  const sessions = new SessionRegistry();
  const teacher = createActivityTestPrincipal(sessions, "teacher");
  const student = createActivityTestPrincipal(sessions, "student", "G01");
  const accounts = await createDemoRoster(randomBytes(24).toString("base64url"));
  const app = await createApp({ accounts, sessionRegistry: sessions, guidedNotesStore: workspace.store });
  const server = await serveActivityTestApp(app, sessions, [teacher, student]);
  servers.push(server);
  return { workspace, server, teacher, student };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.close()));
});

describe("Buzzer Activity lifecycle API", () => {
  it("synchronizes phase views, enforces used questions, and finalizes without reopening", async () => {
    const test = await setup();
    const before = await (await test.server.request(test.teacher, "/current")).json() as TeacherEnvelope;
    const activityId = before.activity!.id;
    const beforeInvalidDurations = await test.workspace.store.readAggregate();
    for (const durationMinutes of [undefined, "five", 1.5, 0, -1, 181, 1_000_000]) {
      const invalidDuration = await test.server.request(test.teacher, "/current/rounds", {
        method: "POST",
        body: JSON.stringify({ activityId, expectedPhaseRevision: before.activity!.phaseRevision, questionNumbers: ["1"], durationMinutes }),
      });
      expect(invalidDuration.status).toBe(400);
      expect(await invalidDuration.json()).toMatchObject({ code: "INVALID_DURATION" });
    }
    expect(await test.workspace.store.readAggregate()).toEqual(beforeInvalidDurations);
    const waiting = await (await test.server.request(test.student, "/current")).json() as StudentEnvelope;
    expect(waiting).toMatchObject({
      role: "student",
      activity: { id: activityId, phase: "preparing", waitMessage: expect.any(String) },
    });
    expect(JSON.stringify(waiting)).not.toMatch(/questionSnapshot|submittedGroupCounts|rank|questions/);

    const emptySelection = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: before.activity!.phaseRevision, questionNumbers: [], durationMinutes: 1 }),
    });
    expect(emptySelection.status).toBe(400);
    expect(await emptySelection.json()).toMatchObject({ code: "INVALID_QUESTION_SELECTION" });

    const started = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId, expectedPhaseRevision: before.activity!.phaseRevision,
        questionNumbers: ["1"], durationMinutes: 1,
      }),
    });
    expect(started.status).toBe(200);
    const rushingTeacher = await started.json() as TeacherEnvelope;
    const rushingStudent = await (await test.server.request(test.student, "/current")).json() as StudentEnvelope;
    expect(rushingStudent.activity).toMatchObject({ phase: "rushing", questions: [{ questionNumber: "1" }] });
    expect(JSON.stringify(rushingStudent)).not.toMatch(/submittedGroupCounts|rank|G02/);

    const paused = await test.server.request(test.teacher, "/current/rounds/" + rushingTeacher.activity!.currentRoundId + "/pause", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: rushingTeacher.activity!.phaseRevision }),
    });
    expect(paused.status).toBe(200);
    const pausedTeacher = await paused.json() as TeacherEnvelope;
    expect((await (await test.server.request(test.student, "/current")).json() as StudentEnvelope).activity).toMatchObject({ phase: "paused" });

    const continued = await test.server.request(test.teacher, "/current/rounds/" + pausedTeacher.activity!.currentRoundId + "/continue", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: pausedTeacher.activity!.phaseRevision }),
    });
    expect(continued.status).toBe(200);
    const continuedTeacher = await continued.json() as TeacherEnvelope;
    const ended = await test.server.request(test.teacher, "/current/rounds/" + continuedTeacher.activity!.currentRoundId + "/end", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: continuedTeacher.activity!.phaseRevision }),
    });
    expect(ended.status).toBe(200);
    const roundEnded = await ended.json() as TeacherEnvelope;
    expect(roundEnded.activity!.phase).toBe("round-ended");

    const returned = await test.server.request(test.teacher, "/current/return-to-preparation", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: roundEnded.activity!.phaseRevision }),
    });
    expect(returned.status).toBe(200);
    const preparation = await returned.json() as TeacherEnvelope;
    expect(preparation.activity!.phase).toBe("preparing");
    expect(preparation.activity!.questions.find((question) => question.questionNumber === "1")?.used).toBe(true);

    const beforeInvalid = await test.workspace.store.readAggregate();
    const mixed = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId, expectedPhaseRevision: preparation.activity!.phaseRevision,
        questionNumbers: ["2", "1"], durationMinutes: 1,
      }),
    });
    expect(mixed.status).toBe(400);
    expect(await mixed.json()).toMatchObject({ code: "INVALID_QUESTION_SELECTION" });
    expect(await test.workspace.store.readAggregate()).toEqual(beforeInvalid);

    const secondRound = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId, expectedPhaseRevision: preparation.activity!.phaseRevision,
        questionNumbers: ["2"], durationMinutes: 1,
      }),
    });
    expect(secondRound.status).toBe(200);
    const secondRoundView = await secondRound.json() as TeacherEnvelope;
    const secondEnd = await test.server.request(test.teacher, "/current/rounds/" + secondRoundView.activity!.currentRoundId + "/end", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: secondRoundView.activity!.phaseRevision }),
    });
    const secondEnded = await secondEnd.json() as TeacherEnvelope;
    const prepAgain = await test.server.request(test.teacher, "/current/return-to-preparation", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: secondEnded.activity!.phaseRevision }),
    });
    const readyForThird = await prepAgain.json() as TeacherEnvelope;
    const thirdRound = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: readyForThird.activity!.phaseRevision, questionNumbers: ["3"], durationMinutes: 1 }),
    });
    expect(thirdRound.status).toBe(200);
    const thirdRoundView = await thirdRound.json() as TeacherEnvelope;
    const thirdEnd = await test.server.request(test.teacher, "/current/rounds/" + thirdRoundView.activity!.currentRoundId + "/end", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: thirdRoundView.activity!.phaseRevision }),
    });
    const thirdEnded = await thirdEnd.json() as TeacherEnvelope;
    const returnAfterAllUsed = await test.server.request(test.teacher, "/current/return-to-preparation", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: thirdEnded.activity!.phaseRevision }),
    });
    const readyToFinish = await returnAfterAllUsed.json() as TeacherEnvelope;
    expect(readyToFinish.activity!.questions.every((question) => question.used)).toBe(true);
    const allUsedAggregate = await test.workspace.store.readAggregate();
    const noUnusedQuestions = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: readyToFinish.activity!.phaseRevision, questionNumbers: ["1"], durationMinutes: 1 }),
    });
    expect(noUnusedQuestions.status).toBe(400);
    expect(await noUnusedQuestions.json()).toMatchObject({ code: "INVALID_QUESTION_SELECTION" });
    expect(await test.workspace.store.readAggregate()).toEqual(allUsedAggregate);
    const finished = await test.server.request(test.teacher, "/current/finish", {
      method: "POST",
      body: JSON.stringify({ activityId, expectedPhaseRevision: readyToFinish.activity!.phaseRevision }),
    });
    expect(finished.status).toBe(200);
    const finalTeacher = await finished.json() as TeacherEnvelope;
    expect(finalTeacher.activity!.phase).toBe("finished");
    const finishedStudent = await (await test.server.request(test.student, "/current")).json() as StudentEnvelope;
    expect(finishedStudent.activity).toMatchObject({ phase: "finished" });
    expect(JSON.stringify(finishedStudent)).not.toMatch(/submittedGroupCounts|rank|remainingTimeAtReceiveMs|ownAnswer|status/);

    const staleStart = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: "archived-activity", expectedPhaseRevision: finalTeacher.activity!.phaseRevision,
        questionNumbers: ["3"], durationMinutes: 1,
      }),
    });
    expect(staleStart.status).toBe(409);
    expect(await staleStart.json()).toMatchObject({ code: "STALE_ACTIVITY" });
  });
});

type TeacherEnvelope = {
  activity: null | {
    id: string; revision: string; phaseRevision: string; phase: string; currentRoundId: string | null;
    questions: Array<{ questionNumber: string; used: boolean }>;
  };
};
type StudentEnvelope = { role: "student"; activity: null | Record<string, unknown> };
