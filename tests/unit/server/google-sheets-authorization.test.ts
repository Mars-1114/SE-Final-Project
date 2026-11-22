import { describe, expect, it, vi } from "vitest";
import type { SafeIdentity } from "../../../src/shared/auth-contracts.js";
import { GoogleAuthorizationError, GoogleSheetsAuthorizationService } from "../../../src/server/buzzer-activity/google-sheets-authorization.js";
import { makeActivityFixture } from "./buzzer-activity-fixtures.js";

const teacher: SafeIdentity = { accountId: "T001", name: "合成老師", role: "teacher", groupId: null };

function okJson(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

function makeAuthorization(fetcher: typeof fetch, now: () => number = Date.now) {
  const activity = makeActivityFixture();
  activity.phase = "finished";
  activity.finalizedAt = "2026-11-20T00:01:00.000Z";
  return {
    activity,
    service: new GoogleSheetsAuthorizationService({
      clientId: "synthetic-client-id",
      clientSecret: "synthetic-secret",
      appOrigin: "http://localhost:5173",
      fetch: fetcher,
      now,
      getCurrentActivity: async () => activity,
    }),
  };
}

describe("GoogleSheetsAuthorizationService", () => {
  it("requires one-time picker confirmation for the original editable sheet and reuses the activity binding", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(okJson({ access_token: "short-token", expires_in: 1800, scope: "https://www.googleapis.com/auth/drive.file", token_type: "Bearer" }))
      .mockResolvedValueOnce(okJson({ access_token: "short-token-2", expires_in: 1800, scope: "https://www.googleapis.com/auth/drive.file", token_type: "Bearer" }))
      .mockResolvedValueOnce(okJson({ id: "synthetic-document-id", mimeType: "application/vnd.google-apps.spreadsheet", capabilities: { canEdit: true } }));
    const { activity, service } = makeAuthorization(fetcher);
    const exchange = await service.exchangeCode(teacher, activity.id, "synthetic-code-123");
    expect(exchange).toMatchObject({ sourceDocumentId: "synthetic-document-id", accessToken: "short-token" });
    await expect(service.confirmPickerSelection(teacher, activity.id, exchange.attemptId, "wrong-document"))
      .rejects.toMatchObject({ code: "GOOGLE_AUTHORIZATION_FAILED" });
    await expect(service.confirmPickerSelection(teacher, activity.id, exchange.attemptId, "synthetic-document-id"))
      .rejects.toMatchObject({ code: "GOOGLE_AUTH_REQUIRED" });
    await expect(service.exchangeCode(teacher, activity.id, "synthetic-code-123"))
      .rejects.toMatchObject({ code: "GOOGLE_AUTHORIZATION_FAILED" });

    const secondExchange = await service.exchangeCode(teacher, activity.id, "synthetic-code-456");
    await service.confirmPickerSelection(teacher, activity.id, secondExchange.attemptId, "synthetic-document-id");
    await expect(service.getActiveBinding(teacher, activity)).resolves.toMatchObject({ accessToken: "short-token-2" });
  });

  it("rejects a source the teacher cannot edit and clears cancelled attempts", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(okJson({ access_token: "token", expires_in: 1800, scope: "https://www.googleapis.com/auth/drive.file", token_type: "Bearer" }))
      .mockResolvedValueOnce(okJson({ id: "synthetic-document-id", mimeType: "application/vnd.google-apps.spreadsheet", capabilities: { canEdit: false } }))
      .mockResolvedValueOnce(okJson({ access_token: "token-2", expires_in: 1800, scope: "https://www.googleapis.com/auth/drive.file", token_type: "Bearer" }));
    const { activity, service } = makeAuthorization(fetcher);
    const denied = await service.exchangeCode(teacher, activity.id, "denied-code-123");
    await expect(service.confirmPickerSelection(teacher, activity.id, denied.attemptId, "synthetic-document-id"))
      .rejects.toBeInstanceOf(GoogleAuthorizationError);
    const cancelled = await service.exchangeCode(teacher, activity.id, "cancelled-code-123");
    await expect(service.confirmPickerSelection(teacher, activity.id, cancelled.attemptId, null))
      .resolves.toMatchObject({ authorized: false });
    await expect(service.confirmPickerSelection(teacher, activity.id, cancelled.attemptId, "synthetic-document-id"))
      .rejects.toMatchObject({ code: "GOOGLE_AUTH_REQUIRED" });
  });

  it("drops grants on logout and requires a fresh authorization for a new activity", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(okJson({ access_token: "token", expires_in: 1800, scope: "https://www.googleapis.com/auth/drive.file", token_type: "Bearer" }))
      .mockResolvedValueOnce(okJson({ id: "synthetic-document-id", mimeType: "application/vnd.google-apps.spreadsheet", capabilities: { canEdit: true } }));
    const { activity, service } = makeAuthorization(fetcher);
    const exchange = await service.exchangeCode(teacher, activity.id, "logout-code-123");
    await service.confirmPickerSelection(teacher, activity.id, exchange.attemptId, "synthetic-document-id");
    service.revokeTeacher(teacher.accountId);
    await expect(service.getActiveBinding(teacher, activity)).rejects.toMatchObject({ code: "GOOGLE_AUTH_REQUIRED" });
  });

  it("does not reuse an authorization when a new activity points at the same source file", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(okJson({ access_token: "token", expires_in: 1800, scope: "https://www.googleapis.com/auth/drive.file", token_type: "Bearer" }))
      .mockResolvedValueOnce(okJson({ id: "synthetic-document-id", mimeType: "application/vnd.google-apps.spreadsheet", capabilities: { canEdit: true } }));
    const { activity, service } = makeAuthorization(fetcher);
    const exchange = await service.exchangeCode(teacher, activity.id, "activity-one-code");
    await service.confirmPickerSelection(teacher, activity.id, exchange.attemptId, "synthetic-document-id");
    activity.id = "activity-two";
    await expect(service.getActiveBinding(teacher, activity)).rejects.toMatchObject({ code: "GOOGLE_AUTH_REQUIRED" });
  });

  it("clears the binding after its short-lived Google access token expires", async () => {
    let now = Date.parse("2026-11-20T00:00:00.000Z");
    const fetcher = vi.fn()
      .mockResolvedValueOnce(okJson({ access_token: "token", expires_in: 60, scope: "https://www.googleapis.com/auth/drive.file", token_type: "Bearer" }))
      .mockResolvedValueOnce(okJson({ id: "synthetic-document-id", mimeType: "application/vnd.google-apps.spreadsheet", capabilities: { canEdit: true } }));
    const { activity, service } = makeAuthorization(fetcher, () => now);
    const exchange = await service.exchangeCode(teacher, activity.id, "expiring-code-123");
    await service.confirmPickerSelection(teacher, activity.id, exchange.attemptId, "synthetic-document-id");
    await expect(service.getActiveBinding(teacher, activity)).resolves.toMatchObject({ accessToken: "token" });
    now += 61_000;
    await expect(service.getActiveBinding(teacher, activity)).rejects.toMatchObject({ code: "GOOGLE_AUTH_REQUIRED" });
  });
});
