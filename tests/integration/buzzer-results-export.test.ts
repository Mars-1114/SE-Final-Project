import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDemoRoster } from "../../src/server/accounts/demo-roster.js";
import { SessionRegistry } from "../../src/server/sessions/session-registry.js";
import { createActivityTestPrincipal, createActivityTestWorkspace, serveActivityTestApp } from "./buzzer-activity-harness.js";
import { makeActivityFixture, makeClassroomAggregate, makeRoundFixture } from "../unit/server/buzzer-activity-fixtures.js";
import type { BuzzerActivityRecord } from "../../src/server/buzzer-activity/activity-model.js";

let close: (() => Promise<void>) | undefined;

interface BatchBodyInspection {
  requests?: Array<{
    updateCells?: {
      range?: { sheetId?: number; startRowIndex?: number; startColumnIndex?: number };
      fields?: string;
      rows?: Array<{ values?: Array<{ userEnteredValue?: { stringValue?: string } }> }>;
    };
  }>;
}

afterEach(async () => { await close?.(); close = undefined; vi.unstubAllEnvs(); });

describe("buzzer results export routes", () => {
  it("keeps status read-only and teacher-only, and rejects OAuth exchange without same-origin protection", async () => {
    const sessions = new SessionRegistry();
    const teacher = createActivityTestPrincipal(sessions, "teacher");
    const student = createActivityTestPrincipal(sessions, "student", "G01");
    const workspace = await createActivityTestWorkspace();
    await workspace.store.saveAggregate(makeClassroomAggregate());
    const app = await createApp({ accounts: await createDemoRoster("synthetic-test-password-123"), sessionRegistry: sessions, guidedNotesStore: workspace.store });
    const server = await serveActivityTestApp(app, sessions, [teacher, student]);
    close = async () => { await server.close(); await workspace.close(); };

    const status = await server.request(teacher, "/current/export/status");
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ activityId: "activity-synthetic", writeSettlement: "settled", recoverableOperation: null });

    const studentStatus = await server.request(student, "/current/export/status");
    expect(studentStatus.status).toBe(403);
    expect(await studentStatus.json()).toMatchObject({ code: "ROLE_FORBIDDEN" });

    const rejectedOrigin = await server.request(teacher, "/current/export/authorization/exchange", {
      method: "POST",
      headers: { Origin: "https://attacker.invalid", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ activityId: "activity-synthetic", code: "synthetic-code-123" }),
    });
    expect(rejectedOrigin.status).toBe(403);
    expect(await rejectedOrigin.json()).toMatchObject({ code: "ORIGIN_FORBIDDEN" });

    const missingHeader = await server.request(teacher, "/current/export/authorization/confirm", {
      method: "POST",
      headers: { Origin: "http://localhost:5173" },
      body: JSON.stringify({ activityId: "activity-synthetic", attemptId: "unused", selectedDocumentId: null }),
    });
    expect(missingHeader.status).toBe(403);
  });

  it("revokes teacher Google grants through the successful page-bound logout route", async () => {
    const sessions = new SessionRegistry();
    const teacher = createActivityTestPrincipal(sessions, "teacher");
    const workspace = await createActivityTestWorkspace();
    const app = await createApp({ accounts: await createDemoRoster("synthetic-test-password-123"), sessionRegistry: sessions, guidedNotesStore: workspace.store });
    const server = await serveActivityTestApp(app, sessions, [teacher]);
    close = async () => { await server.close(); await workspace.close(); };
    const response = await fetch(`${server.baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        "X-Page-Id": teacher.pageId,
        Cookie: `auth_session_${teacher.pageId}=${teacher.session.sessionId}`,
      },
    });
    expect(response.status).toBe(204);
    expect(sessions.validate(teacher.session.sessionId, teacher.pageId)).toMatchObject({ status: "missing" });
  });

  it("exchanges a protected GIS code, confirms the original sheet and writes one atomic result batch", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "synthetic-client");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "synthetic-secret");
    vi.stubEnv("GOOGLE_OAUTH_APP_ORIGIN", "http://localhost:5173");
    const googleCalls: string[] = [];
    const batchBodies: BatchBodyInspection[] = [];
    let canEdit = true;
    const sheetTitleById = new Map([[2, "合成答案"], [3, "第二工作表"]]);
    const googleCells = new Map([["合成答案!B1", "$A1$"], ["第二工作表!B2", "$A2$"], ["合成答案!B3", "$A3$"]]);
    const googleFetch: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      googleCalls.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (url.pathname === "/token") return new Response(JSON.stringify({
        access_token: "synthetic-picker-token", expires_in: 1800,
        scope: "https://www.googleapis.com/auth/drive.file", token_type: "Bearer",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.pathname.includes("/drive/v3/files/")) return new Response(JSON.stringify({
        id: "synthetic-document-id", mimeType: "application/vnd.google-apps.spreadsheet", capabilities: { canEdit },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.pathname.includes("/spreadsheets/") && url.searchParams.get("includeGridData") === "true" && url.searchParams.has("ranges")) {
        const ranges = url.searchParams.getAll("ranges");
        const gridSheets = new Map<string, Array<Record<string, unknown>>>();
        for (const range of ranges) {
          const parsed = range.match(/^'((?:[^']|'')+)'!([A-Z]+)([1-9][0-9]*)$/u);
          if (!parsed) continue;
          const title = parsed[1]!.replace(/''/gu, "'");
          const row = Number(parsed[3]) - 1;
          const column = columnIndex(parsed[2]!);
          const key = `${title}!${parsed[2]}${parsed[3]}`;
          const value = googleCells.get(key);
          const cell = value === undefined ? {} : { userEnteredValue: { stringValue: value } };
          const data = { startRow: row, startColumn: column, rowData: [{ values: [cell] }] };
          gridSheets.set(title, [...(gridSheets.get(title) ?? []), data]);
        }
        return new Response(JSON.stringify({
          spreadsheetId: "synthetic-document-id",
          sheets: [...sheetTitleById].map(([sheetId, title]) => ({ properties: { sheetId, title }, data: gridSheets.get(title) ?? [] })),
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.pathname.endsWith(":batchUpdate")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as BatchBodyInspection;
        batchBodies.push(body);
        for (const request of body.requests ?? []) {
          const update = request.updateCells;
          const range = update?.range;
          const title = typeof range?.sheetId === "number" ? sheetTitleById.get(range.sheetId) : undefined;
          const row = typeof range?.startRowIndex === "number" ? range.startRowIndex + 1 : undefined;
          const column = typeof range?.startColumnIndex === "number" ? columnLabel(range.startColumnIndex) : undefined;
          const value = update?.rows?.[0]?.values?.[0]?.userEnteredValue?.stringValue;
          if (title && row && column && typeof value === "string") googleCells.set(`${title}!${column}${row}`, value);
        }
        return new Response(JSON.stringify({ spreadsheetId: "synthetic-document-id", replies: [{}] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.pathname.includes("/spreadsheets/")) return new Response(JSON.stringify({
        spreadsheetId: "synthetic-document-id", sheets: [
          { properties: { sheetId: 2, title: "合成答案" } },
          { properties: { sheetId: 3, title: "第二工作表" } },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("{}", { status: 404 });
    };

    const sessions = new SessionRegistry();
    const teacher = createActivityTestPrincipal(sessions, "teacher");
    const student = createActivityTestPrincipal(sessions, "student", "G01");
    const workspace = await createActivityTestWorkspace();
    await workspace.store.saveAggregate(makeEndedAggregate());
    const app = await createApp({
      accounts: await createDemoRoster("synthetic-test-password-123"),
      sessionRegistry: sessions,
      guidedNotesStore: workspace.store,
      googleFetch,
    });
    const server = await serveActivityTestApp(app, sessions, [teacher, student]);
    close = async () => { await server.close(); await workspace.close(); };

    const status = await server.request(teacher, "/current/export/status");
    expect(status.status).toBe(200);
    expect(googleCalls).toHaveLength(0);

    const authHeaders = { Origin: "http://localhost:5173", "X-Requested-With": "XMLHttpRequest" };
    const exchangeResponse = await server.request(teacher, "/current/export/authorization/exchange", {
      method: "POST", headers: authHeaders,
      body: JSON.stringify({ activityId: "activity-synthetic", code: "synthetic-oauth-code" }),
    });
    expect(exchangeResponse.status).toBe(200);
    const exchange = await exchangeResponse.json() as { attemptId: string; sourceDocumentId: string };
    expect(exchange.sourceDocumentId).toBe("synthetic-document-id");
    const confirmed = await server.request(teacher, "/current/export/authorization/confirm", {
      method: "POST", headers: authHeaders,
      body: JSON.stringify({ activityId: "activity-synthetic", attemptId: exchange.attemptId, selectedDocumentId: exchange.sourceDocumentId }),
    });
    expect(confirmed.status).toBe(200);

    const exported = await server.request(teacher, "/current/export", {
      method: "POST",
      body: JSON.stringify({ activityId: "activity-synthetic", expectedRevision: "ended-revision", operationId: "synthetic-export-1" }),
    });
    expect(exported.status, JSON.stringify(await exported.clone().json())).toBe(200);
    expect(await exported.json()).toMatchObject({ writtenResultCount: 1, placeholderCount: 2, unchangedResultCount: 0, writeSettlement: "settled" });
    expect(batchBodies[0]?.requests).toHaveLength(1);
    expect(batchBodies[0]?.requests?.[0]?.updateCells?.fields).toBe("userEnteredValue");
    expect(batchBodies[0]?.requests?.[0]?.updateCells?.rows?.[0]?.values?.[0]?.userEnteredValue?.stringValue).toBe("第一行\n第二行_G01");
    expect(googleCells.get("合成答案!B1")).toBe("第一行\n第二行_G01");
    expect(googleCells.get("第二工作表!B2")).toBe("$A2$");
    expect(googleCells.get("合成答案!B3")).toBe("$A3$");

    const returnedFirst = await server.request(teacher, "/current/answers/return", {
      method: "POST",
      body: JSON.stringify({ activityId: "activity-synthetic", expectedRevision: "ended-revision", roundId: "round-synthetic", questionNumber: "1", groupCode: "G01" }),
    });
    const afterFirstReturn = await returnedFirst.json() as { activity: { revision: string } };
    const replacementExport = await server.request(teacher, "/current/export", {
      method: "POST",
      body: JSON.stringify({ activityId: "activity-synthetic", expectedRevision: afterFirstReturn.activity.revision, operationId: "synthetic-export-2" }),
    });
    expect(await replacementExport.json()).toMatchObject({ writtenResultCount: 1, placeholderCount: 2, unchangedResultCount: 0 });
    expect(googleCells.get("合成答案!B1")).toBe("遞補答案_G02");

    const currentView = await (await server.request(teacher, "/current")).json() as { activity: { revision: string } };
    const returnedLast = await server.request(teacher, "/current/answers/return", {
      method: "POST",
      body: JSON.stringify({ activityId: "activity-synthetic", expectedRevision: currentView.activity.revision, roundId: "round-synthetic", questionNumber: "1", groupCode: "G02" }),
    });
    const afterLastReturn = await returnedLast.json() as { activity: { revision: string } };
    const restoreExport = await server.request(teacher, "/current/export", {
      method: "POST",
      body: JSON.stringify({ activityId: "activity-synthetic", expectedRevision: afterLastReturn.activity.revision, operationId: "synthetic-export-3" }),
    });
    expect(await restoreExport.json()).toMatchObject({ writtenResultCount: 0, placeholderCount: 3, unchangedResultCount: 0 });
    expect(googleCells.get("合成答案!B1")).toBe("$A1$");
    const unchangedExport = await server.request(teacher, "/current/export", {
      method: "POST",
      body: JSON.stringify({ activityId: "activity-synthetic", expectedRevision: afterLastReturn.activity.revision, operationId: "synthetic-export-4" }),
    });
    expect(await unchangedExport.json()).toMatchObject({ writtenResultCount: 0, placeholderCount: 3, unchangedResultCount: 0 });
    expect(batchBodies).toHaveLength(3);

    const replayOld = await server.request(teacher, "/current/export", {
      method: "POST",
      body: JSON.stringify({ activityId: "activity-synthetic", expectedRevision: "ended-revision", operationId: "synthetic-export-1" }),
    });
    expect(replayOld.status).toBe(409);
    expect(await replayOld.json()).toMatchObject({ code: "EXPORT_OPERATION_EXPIRED" });
    const replayLatest = await server.request(teacher, "/current/export", {
      method: "POST",
      body: JSON.stringify({ activityId: "activity-synthetic", expectedRevision: afterLastReturn.activity.revision, operationId: "synthetic-export-4" }),
    });
    expect(await replayLatest.json()).toMatchObject({ writtenResultCount: 0, placeholderCount: 3 });
    expect(batchBodies).toHaveLength(3);

    const reusedCode = await server.request(teacher, "/current/export/authorization/exchange", {
      method: "POST", headers: authHeaders,
      body: JSON.stringify({ activityId: "activity-synthetic", code: "synthetic-oauth-code" }),
    });
    expect(reusedCode.status).toBe(400);
    const deniedExchangeResponse = await server.request(teacher, "/current/export/authorization/exchange", {
      method: "POST", headers: authHeaders,
      body: JSON.stringify({ activityId: "activity-synthetic", code: "second-oauth-code" }),
    });
    const deniedExchange = await deniedExchangeResponse.json() as { attemptId: string };
    canEdit = false;
    const deniedConfirm = await server.request(teacher, "/current/export/authorization/confirm", {
      method: "POST", headers: authHeaders,
      body: JSON.stringify({ activityId: "activity-synthetic", attemptId: deniedExchange.attemptId, selectedDocumentId: "synthetic-document-id" }),
    });
    expect(deniedConfirm.status).toBe(403);
    expect(await deniedConfirm.json()).toMatchObject({ code: "GOOGLE_FILE_NOT_WRITABLE" });

    const studentView = await (await server.request(student, "/current")).json() as Record<string, unknown>;
    expect(JSON.stringify(studentView)).not.toMatch(/sourceSnapshot|exportState|exportedAt|operationId/);
  });
});

function makeEndedAggregate() {
  const aggregate = makeClassroomAggregate();
  const activity = makeActivityFixture() as BuzzerActivityRecord;
  activity.sourceSnapshot!.mappings[1]!.worksheetTitle = "第二工作表";
  aggregate.guidedNotesState.currentNote!.questions[1]!.answerArea.location.worksheetTitle = "第二工作表";
  activity.phase = "finished";
  activity.revision = "ended-revision";
  activity.currentRoundId = "round-synthetic";
  activity.finalizedAt = "2026-11-20T00:01:00.000Z";
  activity.usedQuestionNumbers = ["1", "2", "3"];
  const round: BuzzerActivityRecord["rounds"][number] = makeRoundFixture(["1", "2", "3"]) as unknown as BuzzerActivityRecord["rounds"][number];
  round.status = "ended";
  round.endedAt = "2026-11-20T00:01:00.000Z";
  round.submissions = [{
    id: "answer-1", operationId: "submit-1", roundId: "round-synthetic", questionNumber: "1", groupCode: "G01",
    answerText: "第一行\n第二行", receivedAt: "2026-11-20T00:00:01.000Z", receiveSequence: 1,
    remainingTimeAtReceiveMs: 50_000, successfulCountSnapshot: 0, status: "submitted", recalledAt: null, returnedAt: null,
  }, {
    id: "answer-2", operationId: "submit-2", roundId: "round-synthetic", questionNumber: "1", groupCode: "G02",
    answerText: "遞補答案", receivedAt: "2026-11-20T00:00:02.000Z", receiveSequence: 2,
    remainingTimeAtReceiveMs: 49_000, successfulCountSnapshot: 0, status: "submitted", recalledAt: null, returnedAt: null,
  }];
  activity.rounds = [round];
  aggregate.activities = [activity];
  aggregate.currentActivityId = activity.id;
  return aggregate;
}

function columnLabel(zeroBased: number): string {
  let value = zeroBased + 1;
  let label = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

function columnIndex(label: string): number {
  let index = 0;
  for (const char of label) index = index * 26 + char.charCodeAt(0) - 64;
  return index - 1;
}
