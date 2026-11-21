import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import { ActivityClock } from "../../src/server/buzzer-activity/activity-clock.js";
import { createBuzzerActivityRouter } from "../../src/server/buzzer-activity/buzzer-activity-routes.js";
import { BuzzerActivityService } from "../../src/server/buzzer-activity/buzzer-activity-service.js";
import { ClassroomMutationCoordinator } from "../../src/server/classroom-mutation-coordinator.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";
import { makeClassroomAggregate } from "../unit/server/buzzer-activity-fixtures.js";
import { createActivityTestPrincipal, createActivityTestWorkspace, serveActivityTestApp } from "./buzzer-activity-harness.js";

const workspaces: Awaited<ReturnType<typeof createActivityTestWorkspace>>[] = [];
const servers: Array<Awaited<ReturnType<typeof serveActivityTestApp>>> = [];
const services: BuzzerActivityService[] = [];

afterEach(async () => {
  for (const service of services.splice(0)) service.dispose();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.close()));
});

describe("Buzzer Activity storage-blocked operations", () => {
  it("rejects submit and recall at the durable clock floor without changing state", async () => {
    const workspace = await createActivityTestWorkspace();
    workspaces.push(workspace);
    await workspace.store.saveAggregate(makeClassroomAggregate());
    const sessions = new SessionRegistry();
    const teacher = createActivityTestPrincipal(sessions, "teacher");
    const student = createActivityTestPrincipal(sessions, "student", "G01");
    let monotonic = 0;
    const clock = new ActivityClock({ nowMonotonic: () => monotonic, nowWall: () => 1_800_000_000_000, tickIntervalMs: 60_000 });
    const coordinator = new ClassroomMutationCoordinator();
    const service = new BuzzerActivityService({ store: workspace.store, coordinator, groups: ["G01", "G02"], clock });
    services.push(service);
    const accounts = await createDemoRoster(randomBytes(24).toString("base64url"));
    const app = await createApp({
      accounts,
      sessionRegistry: sessions,
      guidedNotesStore: workspace.store,
      mutationCoordinator: coordinator,
      buzzerActivityRouter: createBuzzerActivityRouter({ sessions, service }),
    });
    const server = await serveActivityTestApp(app, sessions, [teacher, student]);
    servers.push(server);
    const before = await (await server.request(teacher, "/current")).json() as TeacherEnvelope;
    const start = await server.request(teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({ activityId: before.activity!.id, expectedPhaseRevision: before.activity!.phaseRevision, questionNumbers: ["1", "2"], durationMinutes: 1 }),
    });
    const running = await start.json() as TeacherEnvelope;
    const roundId = running.activity!.currentRoundId!;
    const submitted = await server.request(student, "/current/rounds/" + roundId + "/submissions", {
      method: "POST",
      body: JSON.stringify({ activityId: running.activity!.id, operationId: "before-storage-floor", answers: [{ questionNumber: "1", answer: "已確認答案" }] }),
    });
    expect(submitted.status).toBe(200);

    monotonic = 5_000;
    const blockedView = await (await server.request(student, "/current")).json() as { activity: { phase: string; clock: { storageBlocked: boolean } } };
    expect(blockedView.activity).toMatchObject({ phase: "rushing", clock: { storageBlocked: true } });
    const beforeRejectedOperations = await workspace.store.readAggregate();
    const rejectedSubmit = await server.request(student, "/current/rounds/" + roundId + "/submissions", {
      method: "POST",
      body: JSON.stringify({ activityId: running.activity!.id, operationId: "at-storage-floor", answers: [{ questionNumber: "2", answer: "不可送出" }] }),
    });
    expect(rejectedSubmit.status).toBe(503);
    expect(await rejectedSubmit.json()).toMatchObject({ code: "STORAGE_UNAVAILABLE" });
    const rejectedRecall = await server.request(student, "/current/rounds/" + roundId + "/submissions/1", {
      method: "DELETE", body: JSON.stringify({ activityId: running.activity!.id }),
    });
    expect(rejectedRecall.status).toBe(503);
    expect(await rejectedRecall.json()).toMatchObject({ code: "STORAGE_UNAVAILABLE" });
    expect(await workspace.store.readAggregate()).toEqual(beforeRejectedOperations);
  });
});

type TeacherEnvelope = { activity: null | { id: string; phaseRevision: string; currentRoundId: string | null } };
