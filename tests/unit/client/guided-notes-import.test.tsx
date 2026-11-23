// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuidedNotesCurrentStateDto } from "../../../src/shared/guided-notes-contracts.js";
import { GuidedNotesApiError } from "../../../src/client/api/guided-notes-api.js";
import TeacherPage from "../../../src/client/pages/TeacherPage.js";

const api = vi.hoisted(() => ({
  current: vi.fn(), initializeFlow: vi.fn(), validateImport: vi.fn(), confirmImport: vi.fn(), disposeFlow: vi.fn(),
  rename: vi.fn(), deleteQuestions: vi.fn(), deleteCurrent: vi.fn(),
}));
vi.mock("../../../src/client/api/guided-notes-api.js", () => ({
  guidedNotesApi: api,
  GuidedNotesApiError: class MockGuidedNotesApiError extends Error {
    constructor(readonly status: number, message: string, readonly code?: string, readonly errors?: unknown[]) { super(message); }
  },
}));

const PAGE_ID = "11111111-1111-4111-8111-111111111111";
const teacher = { accountId: "T001", name: "林老師", role: "teacher" as const, groupId: null };
const emptyState: GuidedNotesCurrentStateDto = { revision: "rev-empty", currentNote: null };
const importedState: GuidedNotesCurrentStateDto = {
  revision: "rev-imported",
  currentNote: { id: "note-1", name: "單元一", sourceTitle: "合成教材", importedAt: "2026-11-19T00:00:00.000Z", questionCount: 1, questions: [{ number: "7", text: "題目", groupNumber: null }] },
};

beforeEach(() => {
  api.current.mockResolvedValue(emptyState);
  api.initializeFlow.mockResolvedValue({ flowId: "flow-current" });
  api.validateImport.mockResolvedValue({ previewId: "preview-current", sourceTitle: "合成教材", questionCount: 1 });
  api.confirmImport.mockResolvedValue(importedState);
  api.disposeFlow.mockResolvedValue(undefined);
  api.rename.mockResolvedValue(importedState);
  api.deleteQuestions.mockResolvedValue(importedState);
  api.deleteCurrent.mockResolvedValue(emptyState);
});
afterEach(() => {
  window.sessionStorage.clear();
  vi.resetAllMocks();
  api.disposeFlow.mockResolvedValue(undefined);
});

function renderTeacher() { return render(<TeacherPage identity={teacher} pageId={PAGE_ID} />); }

describe("Guided Notes import form", () => {
  it("validates a link, shows the title/count, allows a name edit and serializes confirmation clicks", async () => {
    const user = userEvent.setup();
    let resolveConfirm!: (state: GuidedNotesCurrentStateDto) => void;
    api.confirmImport.mockImplementation(() => new Promise((resolve) => { resolveConfirm = resolve; }));
    renderTeacher();
    await user.type(await screen.findByLabelText("Google Sheets 分享連結"), "https://docs.google.com/spreadsheets/d/syntheticid123/edit");
    await user.click(screen.getByRole("button", { name: "驗證學習單" }));
    await waitFor(() => expect(api.validateImport).toHaveBeenCalledWith(PAGE_ID, {
      googleSheetsUrl: "https://docs.google.com/spreadsheets/d/syntheticid123/edit",
      flowId: "flow-current",
      expectedRevision: "rev-empty",
    }));
    expect(await screen.findByText("來源文件：合成教材")).toBeInTheDocument();
    expect(screen.getByText("共 1 題")).toBeInTheDocument();
    const name = screen.getByLabelText("學習單名稱");
    await user.clear(name);
    await user.type(name, "修正名稱");
    const confirm = screen.getByRole("button", { name: "確認匯入" });
    await user.click(confirm);
    await waitFor(() => expect(api.confirmImport).toHaveBeenCalledTimes(1));
    expect(api.confirmImport).toHaveBeenCalledWith(PAGE_ID, "preview-current", "修正名稱");
    expect(confirm).toBeDisabled();
    resolveConfirm(importedState);
    expect(await screen.findByText("已匯入「單元一」，共 1 題。"));
    expect(screen.getByText("第 7 題")).toBeInTheDocument();
  });

  it("keeps the existing note visible when confirmation fails", async () => {
    const user = userEvent.setup();
    api.current.mockResolvedValue({
      ...emptyState,
      revision: "rev-existing",
      currentNote: { id: "old", name: "保留教材", sourceTitle: "來源", importedAt: "now", questionCount: 1, questions: [{ number: "2", text: "保留題目", groupNumber: null }] },
    });
    api.confirmImport.mockRejectedValue(new Error("寫入失敗"));
    renderTeacher();
    const link = await screen.findByLabelText("Google Sheets 分享連結");
    await user.type(link, "https://docs.google.com/spreadsheets/d/syntheticid123/edit");
    await user.click(screen.getByRole("button", { name: "驗證學習單" }));
    await screen.findByLabelText("學習單名稱");
    await user.click(screen.getByRole("button", { name: "確認匯入" }));
    expect(await screen.findByRole("heading", { name: "保留教材" })).toBeInTheDocument();
    expect(screen.getByText("保留題目")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("服務暫時無法使用");
  });

  it("shows Traditional Chinese source and located format errors", async () => {
    const user = userEvent.setup();
    api.validateImport
      .mockRejectedValueOnce(new GuidedNotesApiError(422, "學習單格式有誤，請修正標記。", "INVALID_FORMAT", [{
        worksheetTitle: "移動後的工作表", cellAddress: "AB24", questionNumber: "7", reason: "缺少填答區。", correctionHint: "新增 $A7$。",
      }]))
      .mockRejectedValueOnce(new GuidedNotesApiError(503, "Google Sheets 暫時無法連線，請稍後重試。", "SOURCE_UNAVAILABLE"));
    renderTeacher();
    await user.type(await screen.findByLabelText("Google Sheets 分享連結"), "https://docs.google.com/spreadsheets/d/syntheticid123/edit");
    await user.click(screen.getByRole("button", { name: "驗證學習單" }));
    expect(screen.getByLabelText("格式錯誤清單").textContent).toContain("移動後的工作表 · AB24 · 題號 7");
    expect(screen.getByText("新增 $A7$。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "驗證學習單" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Google Sheets 暫時無法連線");
  });

  it("persists only the page-local sequence and clears the name draft on refresh", async () => {
    const user = userEvent.setup();
    const first = renderTeacher();
    await screen.findByLabelText("Google Sheets 分享連結");
    await waitFor(() => expect(api.initializeFlow).toHaveBeenCalledWith(PAGE_ID, 1));
    await waitFor(() => expect(screen.getByLabelText("Google Sheets 分享連結")).toBeEnabled());
    expect(window.sessionStorage.getItem(`guided-notes-open-sequence:${PAGE_ID}`)).toBe("1");
    await user.type(screen.getByLabelText("Google Sheets 分享連結"), "https://docs.google.com/spreadsheets/d/syntheticid123/edit");
    await user.click(screen.getByRole("button", { name: "驗證學習單" }));
    await screen.findByLabelText("學習單名稱");
    await user.clear(screen.getByLabelText("學習單名稱"));
    await user.type(screen.getByLabelText("學習單名稱"), "未確認草稿");
    first.unmount();
    api.current.mockResolvedValue(emptyState);
    const second = renderTeacher();
    await screen.findByLabelText("Google Sheets 分享連結");
    await waitFor(() => expect(api.initializeFlow).toHaveBeenLastCalledWith(PAGE_ID, 2));
    expect(window.sessionStorage.length).toBe(1);
    expect(window.sessionStorage.getItem(`guided-notes-open-sequence:${PAGE_ID}`)).toBe("2");
    expect(screen.queryByDisplayValue("未確認草稿")).not.toBeInTheDocument();
    second.unmount();
  });

  it("retries flow initialization with the same sequence", async () => {
    const user = userEvent.setup();
    api.initializeFlow.mockRejectedValueOnce(new Error("暫時無法連線")).mockResolvedValueOnce({ flowId: "flow-retry" });
    renderTeacher();
    await user.click(await screen.findByRole("button", { name: "重試準備匯入" }));
    await waitFor(() => expect(api.initializeFlow).toHaveBeenCalledTimes(2));
    expect(api.initializeFlow.mock.calls).toEqual([[PAGE_ID, 1], [PAGE_ID, 1]]);
    expect(window.sessionStorage.getItem(`guided-notes-open-sequence:${PAGE_ID}`)).toBe("1");
    expect(await screen.findByLabelText("Google Sheets 分享連結")).toBeEnabled();
  });

  it("ignores a late older flow initialization after the newer page entry", async () => {
    let resolveFirst!: (flow: { flowId: string }) => void;
    let resolveSecond!: (flow: { flowId: string }) => void;
    api.initializeFlow
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
    const first = renderTeacher();
    await waitFor(() => expect(api.initializeFlow).toHaveBeenCalledTimes(1));
    first.unmount();
    renderTeacher();
    await waitFor(() => expect(api.initializeFlow).toHaveBeenCalledTimes(2));
    resolveSecond({ flowId: "flow-new" });
    await waitFor(() => expect(screen.getByLabelText("Google Sheets 分享連結")).toBeEnabled());
    resolveFirst({ flowId: "flow-old" });
    await waitFor(() => expect(api.disposeFlow).toHaveBeenCalledWith(PAGE_ID, "flow-old"));
    expect(screen.getByLabelText("Google Sheets 分享連結")).toBeEnabled();
  });

  it("reloads state and requires another validation after a stale revision", async () => {
    const user = userEvent.setup();
    api.validateImport.mockRejectedValueOnce(new GuidedNotesApiError(409, "已更新", "STALE_CURRENT_NOTE"));
    api.current.mockResolvedValueOnce(emptyState).mockResolvedValueOnce({ ...emptyState, revision: "rev-new" });
    renderTeacher();
    await user.type(await screen.findByLabelText("Google Sheets 分享連結"), "https://docs.google.com/spreadsheets/d/syntheticid123/edit");
    await user.click(screen.getByRole("button", { name: "驗證學習單" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("請再次驗證來源");
    expect(api.current).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText("學習單名稱")).not.toBeInTheDocument();
  });
});
