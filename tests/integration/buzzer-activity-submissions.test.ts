import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import { ActivityClock } from "../../src/server/buzzer-activity/activity-clock.js";
import type { BuzzerActivityRecord } from "../../src/server/buzzer-activity/activity-model.js";
import { createBuzzerActivityRouter } from "../../src/server/buzzer-activity/buzzer-activity-routes.js";
import { BuzzerActivityService } from "../../src/server/buzzer-activity/buzzer-activity-service.js";
import { ClassroomMutationCoordinator } from "../../src/server/classroom-mutation-coordinator.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";
import { makeClassroomAggregate, makeQuestionGroupsGuidedNotesFixture } from "../unit/server/buzzer-activity-fixtures.js";
import type { CurrentGuidedNotesRecord } from "../../src/server/guided-notes/encrypted-guided-notes-store.js";
import { createActivityTestPrincipal, createActivityTestWorkspace, serveActivityTestApp } from "./buzzer-activity-harness.js";
import type { StudentBuzzerActivityView } from "../../src/shared/buzzer-activity-contracts.js";

const workspaces: Awaited<ReturnType<typeof createActivityTestWorkspace>>[] = [];
const servers: Awaited<ReturnType<typeof serveActivityTestApp>>[] = [];
const activityServices: BuzzerActivityService[] = [];

async function setup(questionNumbers = ["1", "2", "3"], note?: CurrentGuidedNotesRecord) {
  const workspace = await createActivityTestWorkspace();
  workspaces.push(workspace);
  await workspace.store.saveAggregate(makeClassroomAggregate(note));
  const sessions = new SessionRegistry();
  const teacher = createActivityTestPrincipal(sessions, "teacher");
  const g01 = createActivityTestPrincipal(sessions, "student", "G01");
  const g02 = createActivityTestPrincipal(sessions, "student", "G02");
  const accounts = await createDemoRoster(randomBytes(24).toString("base64url"));
  let monotonic = 0;
  let wall = Date.parse("2026-11-20T00:00:00.000Z");
  const clock = new ActivityClock({ nowMonotonic: () => monotonic, nowWall: () => wall, tickIntervalMs: 60_000 });
  const coordinator = new ClassroomMutationCoordinator();
  const activityService = new BuzzerActivityService({
    store: workspace.store, coordinator, groups: ["G01", "G02"],
    now: () => wall, nowMonotonic: () => monotonic, clock,
  });
  activityServices.push(activityService);
  const app = await createApp({
    accounts,
    sessionRegistry: sessions,
    guidedNotesStore: workspace.store,
    mutationCoordinator: coordinator,
    buzzerActivityRouter: createBuzzerActivityRouter({ sessions, service: activityService }),
  });
  const server = await serveActivityTestApp(app, sessions, [teacher, g01, g02]);
  servers.push(server);
  const current = await server.request(teacher, "/current");
  const activity = (await current.json() as TeacherViewEnvelope).activity!;
  const started = await server.request(teacher, "/current/rounds", {
    method: "POST",
    body: JSON.stringify({
      activityId: activity.id,
      expectedPhaseRevision: activity.phaseRevision,
      questionNumbers,
      durationMinutes: 1,
    }),
  });
  expect(started.status).toBe(200);
  const startedActivity = (await started.json() as TeacherViewEnvelope).activity!;
  return {
    workspace, sessions, server, teacher, g01, g02, activity: startedActivity,
    roundId: startedActivity.currentRoundId!,
  };
}

afterEach(async () => {
  for (const service of activityServices.splice(0)) service.dispose();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(workspaces.splice(0).map((workspace) => workspace.close()));
});

describe("Buzzer Activity submission API", () => {
  it("rejects an invalid group atomically while accepting other complete groups and standalone answers", async () => {
    const test = await setup(["1", "2", "3", "4", "5", "6"], makeQuestionGroupsGuidedNotesFixture());
    const roundPath = "/current/rounds/" + test.roundId + "/submissions";
    const before = await test.workspace.store.readAggregate();
    const invalidMember = "😀".repeat(2_001);
    const requestBody = {
      activityId: test.activity.id,
      operationId: "mixed-group-length",
      answers: [
        { questionNumber: "1", answer: invalidMember },
        { questionNumber: "2", answer: "同組另一題" },
        { questionNumber: "3", answer: "第二組第一題" },
        { questionNumber: "4", answer: "第二組第二題" },
        { questionNumber: "5", answer: "獨立題答案" },
        { questionNumber: "6", answer: invalidMember },
      ],
    };
    const response = await test.server.request(test.g01, roundPath, {
      method: "POST",
      body: JSON.stringify(requestBody),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ results: [
      { questionNumber: "1", status: "rejected", code: "INVALID_ANSWER", error: expect.stringContaining("第 1 題答案超過") },
      { questionNumber: "2", status: "rejected", code: "INVALID_ANSWER" },
      { questionNumber: "3", status: "accepted" },
      { questionNumber: "4", status: "accepted" },
      { questionNumber: "5", status: "accepted" },
      { questionNumber: "6", status: "rejected", code: "INVALID_ANSWER", error: expect.stringContaining("第 6 題答案") },
    ] });
    const after = await test.workspace.store.readAggregate();
    expect(after).not.toEqual(before);
    const savedRound = (after.activities[0] as BuzzerActivityRecord).rounds[0]!;
    expect(savedRound.submissions.map((item) => item.questionNumber)).toEqual(["3", "4", "5"]);
    expect(savedRound.submissions.map((item) => item.receivedAt)).toEqual([
      savedRound.submissions[0]!.receivedAt,
      savedRound.submissions[0]!.receivedAt,
      savedRound.submissions[0]!.receivedAt,
    ]);
    expect(savedRound.operations[0]!.questionNumbers).toEqual(["3", "4", "5"]);
    const replay = await test.server.request(test.g01, roundPath, { method: "POST", body: JSON.stringify(requestBody) });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ results: [
      { questionNumber: "1", status: "rejected" },
      { questionNumber: "2", status: "rejected" },
      { questionNumber: "3", status: "accepted" },
      { questionNumber: "4", status: "accepted" },
      { questionNumber: "5", status: "accepted" },
      { questionNumber: "6", status: "rejected" },
    ] });
    expect(await test.workspace.store.readAggregate()).toEqual(after);

    const g01View = await (await test.server.request(test.g01, "/current")).json() as StudentBuzzerActivityView;
    const g02View = await (await test.server.request(test.g02, "/current")).json() as StudentBuzzerActivityView;
    if (!g01View.activity || g01View.activity.phase !== "rushing" || !g02View.activity || g02View.activity.phase !== "rushing") {
      throw new Error("Expected both groups to receive the current live round.");
    }
    expect(g01View.activity.questions.find((question) => question.questionNumber === "3")?.ownAnswer).toMatchObject({ answer: "第二組第一題" });
    expect(g02View.activity.questions.every((question) => question.ownAnswer === null)).toBe(true);
    expect(JSON.stringify(g01View)).not.toMatch(/rank|submittedGroupCounts|G02/);
  });

  it("returns missing member numbers while accepting other units in a mixed incomplete-group batch", async () => {
    const test = await setup(["1", "2", "3", "4", "5"], makeQuestionGroupsGuidedNotesFixture());
    const response = await test.server.request(test.g01, `/current/rounds/${test.roundId}/submissions`, {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id,
        operationId: "mixed-incomplete-group",
        answers: [
          { questionNumber: "1", answer: "只填組一第一題" },
          { questionNumber: "3", answer: "組二第一題" },
          { questionNumber: "4", answer: "組二第二題" },
          { questionNumber: "5", answer: "獨立題" },
        ],
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ results: [
      { questionNumber: "1", status: "rejected", code: "INVALID_ANSWER" },
      { questionNumber: "2", status: "rejected", code: "INVALID_ANSWER", error: expect.stringContaining("缺少第 2 題") },
      { questionNumber: "3", status: "accepted" },
      { questionNumber: "4", status: "accepted" },
      { questionNumber: "5", status: "accepted" },
    ] });
    const savedActivity = (await test.workspace.store.readAggregate()).activities[0] as BuzzerActivityRecord;
    expect(savedActivity.rounds[0]!.submissions.map((item) => item.questionNumber)).toEqual(["3", "4", "5"]);
  });

  it("atomically commits an eligible batch subset, orders its receipt, and replays idempotently", async () => {
    const test = await setup();
    const roundPath = "/current/rounds/" + test.roundId + "/submissions";
    const initial = await test.server.request(test.g01, roundPath, {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id, operationId: "seed-op",
        answers: [
          { questionNumber: "1", answer: "  已提交一  " },
          { questionNumber: "2", answer: "已提交二" },
        ],
      }),
    });
    expect(initial.status).toBe(200);
    const beforeReturn = await (await test.server.request(test.teacher, "/current")).json() as TeacherViewEnvelope;
    const returnResponse = await test.server.request(test.teacher, "/current/answers/return", {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id,
        expectedRevision: beforeReturn.activity!.revision,
        roundId: test.roundId, questionNumber: "2", groupCode: "G01",
      }),
    });
    expect(returnResponse.status).toBe(200);

    const requestBody = {
      activityId: test.activity.id, operationId: "partial-op",
      answers: [
        { questionNumber: "3", answer: "第三題答案" },
        { questionNumber: "2", answer: "退回題目重送" },
        { questionNumber: "1", answer: "重複答案" },
      ],
    };
    const response = await test.server.request(test.g01, roundPath, { method: "POST", body: JSON.stringify(requestBody) });
    expect(response.status).toBe(200);
    const receipt = await response.json() as { results: Array<{ questionNumber: string; status: string; error?: string }> };
    expect(receipt.results).toMatchObject([
      { questionNumber: "1", status: "rejected", error: expect.stringContaining("已送出") },
      { questionNumber: "2", status: "rejected", error: expect.stringContaining("退回") },
      { questionNumber: "3", status: "accepted" },
    ]);
    expect(JSON.stringify(receipt)).not.toContain("第三題答案");

    const savedOnce = await test.workspace.store.readAggregate();
    const replay = await test.server.request(test.g01, roundPath, { method: "POST", body: JSON.stringify(requestBody) });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(receipt);
    expect(await test.workspace.store.readAggregate()).toEqual(savedOnce);

    const conflict = await test.server.request(test.g01, roundPath, {
      method: "POST",
      body: JSON.stringify({ ...requestBody, answers: [{ questionNumber: "3", answer: "改過的答案" }] }),
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });

    const beforeAllConflict = await test.workspace.store.readAggregate();
    const allConflict = await test.server.request(test.g01, roundPath, {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id, operationId: "all-conflict-op",
        answers: [
          { questionNumber: "2", answer: "退回" },
          { questionNumber: "1", answer: "重複" },
        ],
      }),
    });
    expect(allConflict.status).toBe(409);
    expect(await allConflict.json()).toMatchObject({
      code: "ANSWER_ALREADY_SUBMITTED",
      results: [
        { questionNumber: "1", status: "rejected", code: "ANSWER_ALREADY_SUBMITTED" },
        { questionNumber: "2", status: "rejected", code: "ANSWER_RETURNED" },
      ],
    });
    expect(await test.workspace.store.readAggregate()).toEqual(beforeAllConflict);
  });

  it("rejects an idempotent retry after a different round becomes current", async () => {
    const test = await setup(["1"]);
    const oldRoundId = test.roundId;
    const oldRoundPath = "/current/rounds/" + oldRoundId + "/submissions";
    const body = {
      activityId: test.activity.id,
      operationId: "round-one-retry",
      answers: [{ questionNumber: "1", answer: "第一輪答案" }],
    };
    const first = await test.server.request(test.g01, oldRoundPath, { method: "POST", body: JSON.stringify(body) });
    expect(first.status).toBe(200);

    const ended = await test.server.request(test.teacher, `/current/rounds/${oldRoundId}/end`, {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, expectedPhaseRevision: test.activity.phaseRevision }),
    });
    const endedView = await ended.json() as TeacherViewEnvelope;
    const preparing = await test.server.request(test.teacher, "/current/return-to-preparation", {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, expectedPhaseRevision: endedView.activity!.phaseRevision }),
    });
    const preparingView = await preparing.json() as TeacherViewEnvelope;
    const nextRoundResponse = await test.server.request(test.teacher, "/current/rounds", {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id,
        expectedPhaseRevision: preparingView.activity!.phaseRevision,
        questionNumbers: ["2"],
        durationMinutes: 1,
      }),
    });
    expect(nextRoundResponse.status).toBe(200);
    const nextRound = await nextRoundResponse.json() as TeacherViewEnvelope;
    expect(nextRound.activity!.currentRoundId).not.toBe(oldRoundId);

    const beforeRetry = await test.workspace.store.readAggregate();
    const retry = await test.server.request(test.g01, oldRoundPath, { method: "POST", body: JSON.stringify(body) });
    expect(retry.status).toBe(409);
    expect(await retry.json()).toMatchObject({ code: "INVALID_PHASE" });
    expect(await test.workspace.store.readAggregate()).toEqual(beforeRetry);
  });

  it("recalls and resubmits, promotes the next winner after return, and narrows the ended student DTO", async () => {
    const test = await setup();
    const roundPath = "/current/rounds/" + test.roundId + "/submissions";
    const post = (principal: typeof test.g01, operationId: string, answer: string) => test.server.request(
      principal, roundPath,
      { method: "POST", body: JSON.stringify({ activityId: test.activity.id, operationId, answers: [{ questionNumber: "1", answer }] }) },
    );
    expect((await post(test.g01, "g01-first", "G01 草稿答案")).status).toBe(200);
    const recalled = await test.server.request(test.g01, roundPath + "/1", {
      method: "DELETE", body: JSON.stringify({ activityId: test.activity.id }),
    });
    expect(recalled.status).toBe(204);
    expect((await post(test.g01, "g01-second", "G01 正式答案")).status).toBe(200);
    expect((await post(test.g02, "g02-first", "G02 遞補答案")).status).toBe(200);
    expect((await test.server.request(test.g02, roundPath, {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, operationId: "g02-third", answers: [{ questionNumber: "3", answer: "結束後退回的答案" }] }),
    })).status).toBe(200);

    const teacherBeforeReturn = await (await test.server.request(test.teacher, "/current")).json() as TeacherViewEnvelope;
    const returnResponse = await test.server.request(test.teacher, "/current/answers/return", {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id, expectedRevision: teacherBeforeReturn.activity!.revision,
        roundId: test.roundId, questionNumber: "1", groupCode: "G01",
      }),
    });
    expect(returnResponse.status).toBe(200);
    const returnedView = await returnResponse.json() as TeacherViewEnvelope;
    expect(returnedView.activity!.rounds[0]!.winners).toEqual([
      { questionNumber: "1", answer: "G02 遞補答案", groupCode: "G02" },
      { questionNumber: "3", answer: "結束後退回的答案", groupCode: "G02" },
    ]);
    const rows = returnedView.activity!.rounds[0]!.submissions;
    expect(rows.find((row) => row.groupCode === "G01")).toMatchObject({ status: "returned", rank: 1 });
    expect(rows.find((row) => row.groupCode === "G02")).toMatchObject({ status: "submitted", rank: 2 });

    const lockedResubmit = await post(test.g01, "g01-third", "不能重送");
    expect(lockedResubmit.status).toBe(409);
    expect(await lockedResubmit.json()).toMatchObject({
      results: [{ questionNumber: "1", status: "rejected", code: "ANSWER_RETURNED" }],
    });
    const studentLive = await (await test.server.request(test.g01, "/current")).json() as StudentViewEnvelope;
    expect(JSON.stringify(studentLive)).not.toMatch(/submittedGroupCounts|rank|G02 遞補答案/);

    const ended = await test.server.request(test.teacher, "/current/rounds/" + test.roundId + "/end", {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, expectedPhaseRevision: returnedView.activity!.phaseRevision }),
    });
    expect(ended.status).toBe(200);
    const beforeEndedWrite = await test.workspace.store.readAggregate();
    const rejectedAfterEnd = await test.server.request(test.g01, roundPath, {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, operationId: "after-round-end", answers: [{ questionNumber: "2", answer: "已結束" }] }),
    });
    expect(rejectedAfterEnd.status).toBe(409);
    expect(await rejectedAfterEnd.json()).toMatchObject({ code: "SUBMISSION_CLOSED" });
    expect(await test.workspace.store.readAggregate()).toEqual(beforeEndedWrite);
    const studentEnded = await (await test.server.request(test.g01, "/current")).json() as StudentViewEnvelope;
    expect(studentEnded).toMatchObject({
      role: "student",
      activity: {
        id: test.activity.id, revision: expect.any(String), phase: "round-ended",
        questions: [
          {
            questionNumber: "1",
            winner: { questionNumber: "1", answer: "G02 遞補答案", groupCode: "G02" },
            ownAnswer: { questionNumber: "1", answer: "G01 正式答案", status: "returned" },
          },
          { questionNumber: "2", winner: null, ownAnswer: null },
          { questionNumber: "3", winner: { questionNumber: "3", answer: "結束後退回的答案", groupCode: "G02" }, ownAnswer: null },
        ],
      },
    });
    expect(JSON.stringify(studentEnded)).not.toMatch(/submittedGroupCounts|rank|remainingTimeAtReceiveMs/);

    const studentG02Ended = await (await test.server.request(test.g02, "/current")).json() as StudentViewEnvelope;
    expect(studentG02Ended).toMatchObject({
      activity: { questions: [
        { questionNumber: "1", ownAnswer: { questionNumber: "1", answer: "G02 遞補答案", status: "submitted" } },
        { questionNumber: "2", ownAnswer: null },
        { questionNumber: "3", ownAnswer: { questionNumber: "3", answer: "結束後退回的答案", status: "submitted" } },
      ] },
    });
    expect(JSON.stringify(studentG02Ended)).not.toContain("G01 正式答案");
    expect(JSON.stringify(studentG02Ended)).not.toMatch(/submittedGroupCounts|rank|remainingTimeAtReceiveMs/);

    const returnEnded = await test.server.request(test.teacher, "/current/answers/return", {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id, expectedRevision: (await (await test.server.request(test.teacher, "/current")).json() as TeacherViewEnvelope).activity!.revision,
        roundId: test.roundId, questionNumber: "1", groupCode: "G02",
      }),
    });
    expect(returnEnded.status).toBe(200);
    const endedAfterReturn = await returnEnded.json() as TeacherViewEnvelope;
    expect(endedAfterReturn.activity!.phase).toBe("round-ended");
    expect(endedAfterReturn.activity!.rounds[0]!.winners.find((winner) => winner.questionNumber === "1")).toBeUndefined();

    const returnToPreparation = await test.server.request(test.teacher, "/current/return-to-preparation", {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, expectedPhaseRevision: endedAfterReturn.activity!.phaseRevision }),
    });
    expect(returnToPreparation.status).toBe(200);
    const ready = await returnToPreparation.json() as TeacherViewEnvelope;
    const finish = await test.server.request(test.teacher, "/current/finish", {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, expectedPhaseRevision: ready.activity!.phaseRevision }),
    });
    expect(finish.status).toBe(200);
    const finished = await finish.json() as TeacherViewEnvelope;
    const returnFinished = await test.server.request(test.teacher, "/current/answers/return", {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id, expectedRevision: finished.activity!.revision,
        roundId: test.roundId, questionNumber: "3", groupCode: "G02",
      }),
    });
    expect(returnFinished.status).toBe(200);
    const finishedAfterReturn = await returnFinished.json() as TeacherViewEnvelope;
    expect(finishedAfterReturn.activity!.phase).toBe("finished");
    expect(finishedAfterReturn.activity!.rounds[0]!.winners.find((winner) => winner.questionNumber === "3")).toBeUndefined();
    const studentFinished = await (await test.server.request(test.g02, "/current")).json() as StudentViewEnvelope;
    const studentFinishedActivity = studentFinished.activity;
    if (!studentFinishedActivity || studentFinishedActivity.phase !== "finished") throw new Error("Expected a finished student view.");
    expect(studentFinishedActivity.questions.find((question) => question.questionNumber === "3")?.ownAnswer).toEqual({
      questionNumber: "3", answer: "結束後退回的答案", status: "returned",
    });
    expect(JSON.stringify(studentFinished)).not.toContain("G01 正式答案");
  });

  it("rejects malformed, blank, overlong, and unselected answers without changing encrypted state", async () => {
    const test = await setup();
    const roundPath = "/current/rounds/" + test.roundId + "/submissions";
    const cases = [
      { code: "INVALID_ANSWER", answers: [{ questionNumber: "1", answer: "   " }] },
      { code: "INVALID_ANSWER", answers: [{ questionNumber: "1", answer: "😀".repeat(2_001) }] },
      { code: "INVALID_ACTIVITY_REQUEST", answers: [{ questionNumber: "1", answer: "a" }, { questionNumber: "1", answer: "b" }] },
    ];
    for (const [index, item] of cases.entries()) {
      const before = await test.workspace.store.readAggregate();
      const response = await test.server.request(test.g01, roundPath, {
        method: "POST",
        body: JSON.stringify({ activityId: test.activity.id, operationId: "bad-" + index, answers: item.answers }),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: item.code });
      expect(await test.workspace.store.readAggregate()).toEqual(before);
    }
    const unknownQuestion = await test.server.request(test.g01, roundPath, {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id, operationId: "wrong-question",
        answers: [{ questionNumber: "9", answer: "答案" }],
      }),
    });
    expect(unknownQuestion.status).toBe(400);
    expect(await unknownQuestion.json()).toMatchObject({ code: "INVALID_QUESTION_SELECTION" });

    const boundaries = await test.server.request(test.g02, roundPath, {
      method: "POST",
      body: JSON.stringify({
        activityId: test.activity.id,
        operationId: "valid-boundaries",
        answers: [
          { questionNumber: "1", answer: "a" },
          { questionNumber: "2", answer: ` \n${"😀".repeat(2_000)}\n ` },
          { questionNumber: "3", answer: "第一行\n第二行" },
        ],
      }),
    });
    expect(boundaries.status).toBe(200);
    expect(await boundaries.json()).toMatchObject({ results: [
      { questionNumber: "1", status: "accepted" },
      { questionNumber: "2", status: "accepted" },
      { questionNumber: "3", status: "accepted" },
    ] });
  });

  it("rejects submit and recall through the real routes while paused without changing saved state", async () => {
    const test = await setup();
    const roundPath = "/current/rounds/" + test.roundId + "/submissions";
    const initial = await test.server.request(test.g01, roundPath, {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, operationId: "before-pause", answers: [{ questionNumber: "1", answer: "保留的答案" }] }),
    });
    expect(initial.status).toBe(200);
    const paused = await test.server.request(test.teacher, "/current/rounds/" + test.roundId + "/pause", {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, expectedPhaseRevision: test.activity.phaseRevision }),
    });
    expect(paused.status).toBe(200);
    const beforeRejectedOperations = await test.workspace.store.readAggregate();
    const rejectedSubmit = await test.server.request(test.g01, roundPath, {
      method: "POST",
      body: JSON.stringify({ activityId: test.activity.id, operationId: "during-pause", answers: [{ questionNumber: "2", answer: "暫停期間" }] }),
    });
    expect(rejectedSubmit.status).toBe(409);
    expect(await rejectedSubmit.json()).toMatchObject({ code: "SUBMISSION_CLOSED" });
    const rejectedRecall = await test.server.request(test.g01, roundPath + "/1", {
      method: "DELETE", body: JSON.stringify({ activityId: test.activity.id }),
    });
    expect(rejectedRecall.status).toBe(409);
    expect(await rejectedRecall.json()).toMatchObject({ code: "SUBMISSION_CLOSED" });
    expect(await test.workspace.store.readAggregate()).toEqual(beforeRejectedOperations);
  });

  it("serializes concurrent pages from the same group to one successful answer", async () => {
    const test = await setup();
    const secondStudentPage = createActivityTestPrincipal(test.sessions, "student", "G01", "S002");
    const roundPath = "/current/rounds/" + test.roundId + "/submissions";
    const bodies = [
      { activityId: test.activity.id, operationId: "same-group-page-a", answers: [{ questionNumber: "1", answer: "頁面甲答案" }] },
      { activityId: test.activity.id, operationId: "same-group-page-b", answers: [{ questionNumber: "1", answer: "頁面乙答案" }] },
    ];
    const [first, second] = await Promise.all([
      test.server.request(test.g01, roundPath, { method: "POST", body: JSON.stringify(bodies[0]) }),
      test.server.request(secondStudentPage, roundPath, { method: "POST", body: JSON.stringify(bodies[1]) }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const aggregate = await test.workspace.store.readAggregate();
    const activity = (aggregate.activities as Array<{ id: string; rounds: Array<{ submissions: Array<{ groupCode: string; questionNumber: string }> }> }>).find((item) => item.id === test.activity.id)!;
    expect(activity.rounds[0]!.submissions.filter((item) => item.groupCode === "G01" && item.questionNumber === "1")).toHaveLength(1);
  });
});

type TeacherViewEnvelope = {
  activity: null | {
    id: string;
    revision: string;
    phaseRevision: string;
    phase: string;
    currentRoundId: string | null;
    rounds: Array<{
      winners: Array<{ questionNumber: string; answer: string; groupCode: string }>;
      submissions: Array<{ groupCode: string; rank: number | null; status: string }>;
    }>;
  };
};

type StudentViewEnvelope = StudentBuzzerActivityView;
