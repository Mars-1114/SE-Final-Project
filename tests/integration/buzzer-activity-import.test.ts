import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import { createBuzzerActivityRouter } from "../../src/server/buzzer-activity/buzzer-activity-routes.js";
import { BuzzerActivityService, type ClassroomAggregatePort } from "../../src/server/buzzer-activity/buzzer-activity-service.js";
import { ClassroomMutationCoordinator } from "../../src/server/classroom-mutation-coordinator.js";
import { createGuidedNotesRouter } from "../../src/server/guided-notes/guided-notes-routes.js";
import { GuidedNotesService } from "../../src/server/guided-notes/guided-notes-service.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";
import type { ClassroomAggregate, CurrentGuidedNotesStore } from "../../src/server/guided-notes/encrypted-guided-notes-store.js";
import { makeClassroomAggregate } from "../unit/server/buzzer-activity-fixtures.js";
import { createActivityTestPrincipal, createActivityTestWorkspace, serveActivityTestApp } from "./buzzer-activity-harness.js";
import { validWorkbook } from "./guided-notes-harness.js";

const workspaces: Awaited<ReturnType<typeof createActivityTestWorkspace>>[] = [];
const servers: Awaited<ReturnType<typeof serveActivityTestApp>>[] = [];
const activityServices: BuzzerActivityService[] = [];

function failureInjectableStore(store: CurrentGuidedNotesStore): ClassroomAggregatePort & { failOneWrite(): void } {
  let failNext = false;
  return {
    readAggregate: () => store.readAggregate!(),
    async saveAggregate(aggregate: ClassroomAggregate) {
      if (failNext) {
        failNext = false;
        throw new Error("synthetic aggregate write failure");
      }
      await store.saveAggregate!(aggregate);
    },
    readState: () => store.readState(),
    saveState: (state) => store.saveState(state),
    read: () => store.read(),
    save: (record) => store.save(record),
    failOneWrite() { failNext = true; },
  };
}

async function setup() {
  const workspace = await createActivityTestWorkspace();
  workspaces.push(workspace);
  await workspace.store.saveAggregate(makeClassroomAggregate());
  const store = failureInjectableStore(workspace.store);
  const coordinator = new ClassroomMutationCoordinator();
  const sessions = new SessionRegistry();
  const teacher = createActivityTestPrincipal(sessions, "teacher");
  const activityService = new BuzzerActivityService({ store, coordinator, groups: ["G01", "G02"] });
  activityServices.push(activityService);
  const guidedNotesService = new GuidedNotesService({
    store,
    coordinator,
    activityUseGuard: activityService,
    sourceReader: { read: async () => ({ documentId: "replacement-source", workbook: validWorkbook("替換教材", "替換題目") }) },
  });
  const accounts = await createDemoRoster(randomBytes(24).toString("base64url"));
  const app = await createApp({
    accounts,
    sessionRegistry: sessions,
    guidedNotesStore: store,
    mutationCoordinator: coordinator,
    guidedNotesRouter: createGuidedNotesRouter({ sessions, service: guidedNotesService }),
    buzzerActivityRouter: createBuzzerActivityRouter({ sessions, service: activityService }),
  });
  const server = await serveActivityTestApp(app, sessions, [teacher]);
  servers.push(server);
  return { workspace, store, server, teacher, activityService };
}

async function createPreview(test: Awaited<ReturnType<typeof setup>>, sequence: number) {
  const flowResponse = await test.server.requestGuidedNotes(test.teacher, "/import-flows", {
    method: "POST", body: JSON.stringify({ openSequence: sequence }),
  });
  const flow = await flowResponse.json() as { flowId: string };
  const stateResponse = await test.server.requestGuidedNotes(test.teacher, "/current");
  const state = await stateResponse.json() as { revision: string };
  const previewResponse = await test.server.requestGuidedNotes(test.teacher, "/import-previews", {
    method: "POST",
    body: JSON.stringify({
      googleSheetsUrl: "https://docs.google.com/spreadsheets/d/abcdefghij12345/edit?usp=sharing",
      flowId: flow.flowId,
      expectedRevision: state.revision,
    }),
  });
  expect(previewResponse.status).toBe(200);
  return (await previewResponse.json() as { previewId: string }).previewId;
}

afterEach(async () => {
  for (const service of activityServices.splice(0)) service.dispose();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.close()));
});

describe("Guided Notes import and activity-use guard", () => {
  it("blocks current-note mutations through every active phase and atomically replaces only after finalization", async () => {
    const test = await setup();
    const original = await (await test.server.requestGuidedNotes(test.teacher, "/current")).json() as NoteView;
    const activityBefore = await (await test.server.request(test.teacher, "/current")).json() as TeacherView;
    const previewId = await createPreview(test, 1);

    const expectBlockedMutations = async () => {
      const aggregateSnapshot = await test.workspace.store.readAggregate();
      const mutations = [
        test.server.requestGuidedNotes(test.teacher, "/current/name", {
          method: "PATCH",
          body: JSON.stringify({ expectedNoteId: original.currentNote!.id, expectedRevision: original.revision, name: "不應改名" }),
        }),
        test.server.requestGuidedNotes(test.teacher, "/current/questions", {
          method: "DELETE",
          body: JSON.stringify({ expectedNoteId: original.currentNote!.id, expectedRevision: original.revision, questionNumbers: ["1"] }),
        }),
        test.server.requestGuidedNotes(test.teacher, "/current", {
          method: "DELETE",
          body: JSON.stringify({ expectedNoteId: original.currentNote!.id, expectedRevision: original.revision }),
        }),
        test.server.requestGuidedNotes(test.teacher, "/import-previews/" + previewId + "/confirm", {
          method: "POST", body: JSON.stringify({ name: "不應替換" }),
        }),
      ];
      const responses = await Promise.all(mutations);
      for (const response of responses) {
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ code: "GUIDED_NOTES_IN_USE" });
      }
      expect(await test.server.requestGuidedNotes(test.teacher, "/current").then((response) => response.json())).toEqual(original);
      expect(await test.workspace.store.readAggregate()).toEqual(aggregateSnapshot);
    };

    await expectBlockedMutations();
    const start = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: activityBefore.activity!.id,
        expectedPhaseRevision: activityBefore.activity!.phaseRevision,
        questionNumbers: ["1"], durationMinutes: 1,
      }),
    });
    const running = await start.json() as TeacherView;
    await expectBlockedMutations();
    const pause = await test.server.request(test.teacher, "/current/rounds/" + running.activity!.currentRoundId + "/pause", {
      method: "POST",
      body: JSON.stringify({ activityId: running.activity!.id, expectedPhaseRevision: running.activity!.phaseRevision }),
    });
    const paused = await pause.json() as TeacherView;
    await expectBlockedMutations();
    const end = await test.server.request(test.teacher, "/current/rounds/" + paused.activity!.currentRoundId + "/end", {
      method: "POST",
      body: JSON.stringify({ activityId: paused.activity!.id, expectedPhaseRevision: paused.activity!.phaseRevision }),
    });
    const ended = await end.json() as TeacherView;
    await expectBlockedMutations();

    const returnPrep = await test.server.request(test.teacher, "/current/return-to-preparation", {
      method: "POST",
      body: JSON.stringify({ activityId: ended.activity!.id, expectedPhaseRevision: ended.activity!.phaseRevision }),
    });
    const ready = await returnPrep.json() as TeacherView;
    const finish = await test.server.request(test.teacher, "/current/finish", {
      method: "POST",
      body: JSON.stringify({ activityId: ready.activity!.id, expectedPhaseRevision: ready.activity!.phaseRevision }),
    });
    const finished = await finish.json() as TeacherView;

    const allowedRename = await test.server.requestGuidedNotes(test.teacher, "/current/name", {
      method: "PATCH",
      body: JSON.stringify({ expectedNoteId: original.currentNote!.id, expectedRevision: original.revision, name: "已結束後允許修改" }),
    });
    expect(allowedRename.status).toBe(200);
    const renamed = await allowedRename.json() as NoteView;
    expect(renamed.currentNote?.name).toBe("已結束後允許修改");

    const replacementPreview = await createPreview(test, 2);
    const beforeFailure = await test.workspace.store.readAggregate();
    test.store.failOneWrite();
    const failedConfirm = await test.server.requestGuidedNotes(test.teacher, "/import-previews/" + replacementPreview + "/confirm", {
      method: "POST", body: JSON.stringify({ name: "故障替換" }),
    });
    expect(failedConfirm.status).toBe(503);
    expect(await test.workspace.store.readAggregate()).toEqual(beforeFailure);

    const retryPreview = await createPreview(test, 3);
    const replaced = await test.server.requestGuidedNotes(test.teacher, "/import-previews/" + retryPreview + "/confirm", {
      method: "POST", body: JSON.stringify({ name: "新版教材" }),
    });
    expect(replaced.status).toBe(200);
    const newNote = await replaced.json() as NoteView;
    expect(newNote.currentNote).toMatchObject({ name: "新版教材", sourceTitle: "替換教材", questions: [{ text: "替換題目" }] });
    const aggregate = await test.workspace.store.readAggregate();
    expect(aggregate.currentActivityId).not.toBe(finished.activity!.id);
    expect(aggregate.activities).toHaveLength(2);
    expect((aggregate.activities[0] as { id: string }).id).toBe(activityBefore.activity!.id);
    expect((aggregate.activities[0] as { phase: string }).phase).toBe("finished");
    expect((aggregate.activities[1] as { phase: string }).phase).toBe("preparing");
    const stale = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: finished.activity!.id,
        expectedPhaseRevision: finished.activity!.phaseRevision,
        questionNumbers: ["2"], durationMinutes: 1,
      }),
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "STALE_ACTIVITY" });
  });
});

type NoteView = {
  revision: string;
  currentNote: null | { id: string; name: string; sourceTitle: string; questions: Array<{ text: string }> };
};
type TeacherView = { activity: null | { id: string; phaseRevision: string; currentRoundId: string | null } };
