// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { buzzerActivityApi } from "../../../src/client/api/buzzer-activity-api.js";
import { authorizeOriginalSheet } from "../../../src/client/buzzer-activity/google-sheets-authorization.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  delete (window as Window & { google?: unknown }).google;
  delete (window as Window & { gapi?: unknown }).gapi;
});

function setupPicker(selectedId: string | null) {
  const setOAuthToken = vi.fn();
  let pickerCallback: ((event: { action?: string; docs?: Array<{ id?: string }> }) => void) | undefined;
  class PickerBuilder {
    addView() { return this; }
    setOAuthToken(token: string) { setOAuthToken(token); return this; }
    setDeveloperKey() { return this; }
    setAppId() { return this; }
    setCallback(callback: typeof pickerCallback) { pickerCallback = callback; return this; }
    build() { return { setVisible: (visible: boolean) => {
      if (!visible) return;
      if (selectedId === null) pickerCallback?.({ action: "cancel" });
      else pickerCallback?.({ action: "picked", docs: [{ id: selectedId }] });
    } }; }
  }
  Object.defineProperty(window, "google", { configurable: true, value: {
    accounts: { oauth2: { initCodeClient: ({ callback }: { callback: (response: { code: string }) => void }) => ({ requestCode: () => callback({ code: "synthetic-code" }) }) } },
    picker: { ViewId: { SPREADSHEETS: "spreadsheets" }, Action: { PICKED: "picked", CANCEL: "cancel" }, PickerBuilder },
  } });
  Object.defineProperty(window, "gapi", { configurable: true, value: { load: (_name: string, callback: () => void) => callback() } });
  return { setOAuthToken };
}

function mockExchangeAndConfirm(authorized = true) {
  const exchange = vi.spyOn(buzzerActivityApi, "exchangeGoogleAuthorization").mockResolvedValue({
    activityId: "activity-1", attemptId: "attempt-1", sourceDocumentId: "source-sheet", accessToken: "picker-token", expiresAt: "2026-11-20T00:30:00.000Z",
  });
  const confirm = vi.spyOn(buzzerActivityApi, "confirmGoogleAuthorization").mockResolvedValue({ activityId: "activity-1", authorized });
  return { exchange, confirm };
}

describe("authorizeOriginalSheet", () => {
  it("exchanges the GIS popup code and clears the temporary Picker token after choosing the original file", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "synthetic-client");
    vi.stubEnv("VITE_GOOGLE_PICKER_API_KEY", "synthetic-picker-key");
    vi.stubEnv("VITE_GOOGLE_CLOUD_PROJECT_NUMBER", "1234567890");
    const picker = setupPicker("source-sheet");
    const { exchange, confirm } = mockExchangeAndConfirm();
    await expect(authorizeOriginalSheet("page-1", "activity-1")).resolves.toBe(true);
    expect(exchange).toHaveBeenCalledWith("page-1", { activityId: "activity-1", code: "synthetic-code" });
    expect(confirm).toHaveBeenCalledWith("page-1", { activityId: "activity-1", attemptId: "attempt-1", selectedDocumentId: "source-sheet" });
    expect(picker.setOAuthToken.mock.calls.map(([token]) => token)).toEqual(["picker-token", ""]);
  });

  it("confirms Picker cancellation so the server can discard the short-lived attempt", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "synthetic-client");
    vi.stubEnv("VITE_GOOGLE_PICKER_API_KEY", "synthetic-picker-key");
    vi.stubEnv("VITE_GOOGLE_CLOUD_PROJECT_NUMBER", "1234567890");
    setupPicker(null);
    const { confirm } = mockExchangeAndConfirm(false);
    await expect(authorizeOriginalSheet("page-1", "activity-1")).resolves.toBe(false);
    expect(confirm).toHaveBeenCalledWith("page-1", { activityId: "activity-1", attemptId: "attempt-1", selectedDocumentId: null });
  });

  it("rejects missing Google configuration before opening a popup", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "");
    vi.stubEnv("VITE_GOOGLE_PICKER_API_KEY", "");
    vi.stubEnv("VITE_GOOGLE_CLOUD_PROJECT_NUMBER", "");
    await expect(authorizeOriginalSheet("page-1", "activity-1")).rejects.toThrow("尚未完成設定");
  });
});
