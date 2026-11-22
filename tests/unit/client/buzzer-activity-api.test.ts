import { afterEach, expect, it, vi } from "vitest";
import { buzzerActivityApi } from "../../../src/client/api/buzzer-activity-api.js";

afterEach(() => vi.unstubAllGlobals());

it("preserves write settlement on export errors so the UI can retain a pending write fence", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
    error: "無法確認匯出結果。",
    code: "EXPORT_OUTCOME_UNCONFIRMED",
    writeSettlement: "pending",
  }), { status: 503, headers: { "Content-Type": "application/json" } })));

  await expect(buzzerActivityApi.exportResults("page-synthetic", {
    activityId: "activity-synthetic",
    expectedRevision: "revision-synthetic",
    operationId: "operation-synthetic",
  })).rejects.toMatchObject({
    status: 503,
    code: "EXPORT_OUTCOME_UNCONFIRMED",
    writeSettlement: "pending",
  });
});
