// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BuzzerActivityApiError, buzzerActivityApi } from "../../../src/client/api/buzzer-activity-api.js";
import TeacherBuzzerActivity from "../../../src/client/components/TeacherBuzzerActivity.js";
import type { TeacherActivityRecordDto } from "../../../src/shared/buzzer-activity-contracts.js";

const pageId = "11111111-1111-4111-8111-111111111111";
const summary = {
  questions: [{ questionNumber: "1", answerCount: 2, groupCount: 2, groupDenominator: 2, ratePercent: 100, winner: { questionNumber: "1", answer: "G01 answer", groupCode: "G01" } }],
  answerCount: 2,
  questionCount: 1,
  groupDenominator: 2,
  overallRatePercent: 100,
};

function activity(phase: TeacherActivityRecordDto["phase"] = "preparing"): TeacherActivityRecordDto {
  return {
    id: "activity-1",
    revision: "revision-1",
    phaseRevision: "phase-revision-1",
    guidedNotesName: "合成教材",
    phase,
    questions: [
      { questionNumber: "1", text: "可選題目", displayOrder: 1, groupNumber: null, used: false, selected: phase !== "preparing" },
      { questionNumber: "2", text: "已用題目", displayOrder: 2, groupNumber: null, used: true, selected: false },
    ],
    usedQuestionNumbers: phase === "preparing" ? ["2"] : ["1", "2"],
    currentRoundId: phase === "preparing" ? null : "round-1",
    rounds: phase === "preparing" ? [] : [{
      id: "round-1",
      questionNumbers: ["1"],
      durationMinutes: 1,
      status: phase === "rushing" ? "running" : phase === "paused" ? "paused" : "ended",
      clock: { remainingTimeMs: 30_000, projectionFloorMs: 25_000, projectedAt: Date.now(), storageBlocked: false },
      submittedGroupCounts: { "1": 2 },
      submissions: [
        { id: "answer-1", groupCode: "G01", questionNumber: "1", answer: "G01 answer", receivedAt: "2026-11-20T00:00:01.000Z", remainingTimeAtReceiveMs: 20_000, successfulCountSnapshot: 0, rank: 1, status: "submitted" },
        { id: "answer-2", groupCode: "G02", questionNumber: "1", answer: "G02 answer", receivedAt: "2026-11-20T00:00:02.000Z", remainingTimeAtReceiveMs: 19_000, successfulCountSnapshot: 0, rank: 2, status: "submitted" },
      ],
      winners: [{ questionNumber: "1", answer: "G01 answer", groupCode: "G01" }],
    }],
    summary,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.spyOn(buzzerActivityApi, "exportStatus").mockResolvedValue({ activityId: "activity-1", writeSettlement: "settled", recoverableOperation: null });
});

describe("teacher buzzer activity controls", () => {
  it("selects and clears a group as one unit and sends its members with a standalone question", async () => {
    const user = userEvent.setup();
    const grouped = activity();
    grouped.questions = [
      { questionNumber: "1", text: "組內第一題", displayOrder: 1, groupNumber: "1", used: false, selected: false },
      { questionNumber: "2", text: "組內第二題", displayOrder: 2, groupNumber: "1", used: false, selected: false },
      { questionNumber: "3", text: "獨立題", displayOrder: 3, groupNumber: null, used: false, selected: false },
    ];
    grouped.usedQuestionNumbers = [];
    const startRound = vi.spyOn(buzzerActivityApi, "startRound").mockResolvedValue({ role: "teacher", activity: activity("rushing") });
    render(<TeacherBuzzerActivity activity={grouped} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);

    const group = screen.getByRole("checkbox", { name: "選擇題組 1（2 題）" });
    await user.click(group);
    expect(group).toBeChecked();
    await user.click(group);
    expect(group).not.toBeChecked();
    await user.click(group);
    await user.click(screen.getByRole("checkbox", { name: "選擇第 3 題" }));
    await user.click(screen.getByRole("button", { name: "開始搶答" }));

    await waitFor(() => expect(startRound).toHaveBeenCalledWith(pageId, {
      activityId: "activity-1",
      expectedPhaseRevision: "phase-revision-1",
      questionNumbers: ["1", "2", "3"],
      durationMinutes: 5,
    }));
  });

  it.each([
    ["preparing", "準備階段控制", "開始搶答"],
    ["rushing", "本輪控制", "暫停"],
    ["paused", "本輪控制", "繼續搶答"],
    ["round-ended", null, "返回準備階段"],
  ] as const)("keeps the %s primary action outside long-content scroll regions", (phase, controlLabel, actionLabel) => {
    render(<TeacherBuzzerActivity activity={activity(phase)} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    const action = screen.getByRole("button", { name: actionLabel });
    expect(action.closest(".overflow-y-auto")).toBeNull();
    expect(screen.getByRole("region", { name: "題目導覽" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("region", { name: "題目內容與答案明細" })).toHaveAttribute("tabindex", "0");
    if (controlLabel) expect(screen.getByRole("region", { name: controlLabel })).toContainElement(action);
  });

  it("selects unused questions and validates integer duration before start", async () => {
    const user = userEvent.setup();
    const startRound = vi.spyOn(buzzerActivityApi, "startRound").mockResolvedValue({ role: "teacher", activity: activity("rushing") });
    const refresh = vi.fn();
    render(<TeacherBuzzerActivity activity={activity()} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={refresh} />);
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[1]).toBeDisabled();
    expect(screen.getByRole("button", { name: "開始搶答" })).toBeDisabled();
    await user.click(checkboxes[0]!);
    expect(screen.getByRole("button", { name: "開始搶答" })).toBeEnabled();
    await user.click(checkboxes[0]!);
    expect(screen.getByRole("button", { name: "開始搶答" })).toBeDisabled();
    await user.click(checkboxes[0]!);
    const duration = screen.getByLabelText("搶答時間（分鐘）");
    await user.clear(duration);
    await user.type(duration, "1.5");
    expect(screen.getByRole("button", { name: "開始搶答" })).toBeDisabled();
    await user.clear(duration);
    await user.type(duration, "2");
    await user.click(screen.getByRole("button", { name: "開始搶答" }));
    await waitFor(() => expect(startRound).toHaveBeenCalledWith(pageId, {
      activityId: "activity-1",
      expectedPhaseRevision: "phase-revision-1",
      questionNumbers: ["1"],
      durationMinutes: 2,
    }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("preserves the duration draft, selection and focus while a same-phase view recovers", () => {
    const props = { pageId, recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<TeacherBuzzerActivity activity={activity()} {...props} />);
    const duration = screen.getByLabelText("搶答時間（分鐘）");
    const question = screen.getByRole("checkbox", { name: "選擇第 1 題" });
    const navigation = screen.getByRole("region", { name: "題目導覽" });
    const answerDetails = screen.getByRole("region", { name: "題目內容與答案明細" });
    fireEvent.change(duration, { target: { value: "12" } });
    fireEvent.click(question);
    duration.focus();
    navigation.scrollTop = 48;
    answerDetails.scrollTop = 96;

    rerender(<TeacherBuzzerActivity activity={activity().revision === "revision-1" ? { ...activity(), revision: "revision-2" } : activity()} {...props} recovering refreshMessage="正在重新取得搶答狀態，請稍候。" />);
    const refreshedDuration = screen.getByLabelText("搶答時間（分鐘）");
    expect(refreshedDuration).toHaveValue(12);
    expect(refreshedDuration).toHaveFocus();
    expect(screen.getByRole("checkbox", { name: "選擇第 1 題" })).toBeChecked();
    expect(screen.getByRole("button", { name: "開始搶答" })).toBeDisabled();
    expect(screen.getByRole("region", { name: "題目導覽" })).toHaveProperty("scrollTop", 48);
    expect(screen.getByRole("region", { name: "題目內容與答案明細" })).toHaveProperty("scrollTop", 96);

    rerender(<TeacherBuzzerActivity activity={{ ...activity(), revision: "revision-3" }} {...props} recovering={false} />);
    expect(screen.getByLabelText("搶答時間（分鐘）")).toHaveValue(12);
    expect(screen.getByRole("checkbox", { name: "選擇第 1 題" })).toBeChecked();
    expect(screen.getByRole("region", { name: "題目導覽" })).toHaveProperty("scrollTop", 48);
    expect(screen.getByRole("region", { name: "題目內容與答案明細" })).toHaveProperty("scrollTop", 96);
  });

  it("shows live counts, per-question details, rank order and a return action", async () => {
    const user = userEvent.setup();
    const returnAnswer = vi.spyOn(buzzerActivityApi, "returnAnswer").mockResolvedValue({ role: "teacher", activity: activity("rushing") });
    const refresh = vi.fn();
    render(<TeacherBuzzerActivity activity={activity("rushing")} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={refresh} />);
    expect(screen.getByText(/目前提交組別 2 組/)).toBeInTheDocument();
    expect(screen.getByText(/第 1 順位 · G01 · 已提交/)).toBeInTheDocument();
    expect(screen.getByText(/第 2 順位 · G02 · 已提交/)).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "退回答案" })[0]!);
    await waitFor(() => expect(returnAnswer).toHaveBeenCalledWith(pageId, {
      activityId: "activity-1",
      expectedRevision: "revision-1",
      roundId: "round-1",
      questionNumber: "1",
      groupCode: "G01",
    }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the summary read-only phase and allows returning an ended answer", async () => {
    const user = userEvent.setup();
    const returnAnswer = vi.spyOn(buzzerActivityApi, "returnAnswer").mockResolvedValue({ role: "teacher", activity: activity("finished") });
    render(<TeacherBuzzerActivity activity={activity("round-ended")} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/整體作答率 100%（2\/2）/)).toBeInTheDocument();
    expect(screen.getByText(/成功答案（G01）/)).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "退回答案" })[0]!);
    await waitFor(() => expect(returnAnswer).toHaveBeenCalled());
  });

  it("offers export only after a round ends and reports the separate result counts", async () => {
    const user = userEvent.setup();
    const exportResults = vi.spyOn(buzzerActivityApi, "exportResults").mockResolvedValue({
      activityId: "activity-1", operationId: "operation-1", exportedAt: "2026-11-20T00:02:00.000Z",
      writtenResultCount: 1, placeholderCount: 2, unchangedResultCount: 1, writeSettlement: "settled",
    });
    const props = { pageId, recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<TeacherBuzzerActivity activity={activity("rushing")} {...props} />);
    expect(screen.queryByRole("button", { name: "匯出至原學習單" })).not.toBeInTheDocument();
    rerender(<TeacherBuzzerActivity activity={activity("round-ended")} {...props} />);
    const button = await screen.findByRole("button", { name: "匯出至原學習單" });
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.getByText(/請暫停編輯原 Google Sheets，並請協作者暫停編輯/)).toBeInTheDocument();
    await user.click(button);
    await waitFor(() => expect(exportResults).toHaveBeenCalledWith(pageId, {
      activityId: "activity-1", expectedRevision: "revision-1", operationId: expect.any(String),
    }));
    expect(await screen.findByText(/寫入答案 1 題 · 原佔位符 2 題 · 未變更答案 1 題/)).toBeInTheDocument();
  });

  it("keeps the focused export action in the tab order while same-activity status refreshes run", async () => {
    let finishStatus!: (value: { activityId: string; writeSettlement: "settled"; recoverableOperation: null }) => void;
    vi.spyOn(buzzerActivityApi, "exportStatus")
      .mockResolvedValueOnce({ activityId: "activity-1", writeSettlement: "settled", recoverableOperation: null })
      .mockReturnValueOnce(new Promise((resolve) => { finishStatus = resolve; }));
    const exportResults = vi.spyOn(buzzerActivityApi, "exportResults");
    const props = { pageId, recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<TeacherBuzzerActivity activity={activity("round-ended")} {...props} />);
    const button = await screen.findByRole("button", { name: "匯出至原學習單" });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    button.focus();

    rerender(<TeacherBuzzerActivity activity={{ ...activity("round-ended"), revision: "revision-2" }} {...props} />);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(exportResults).not.toHaveBeenCalled();

    await act(async () => finishStatus({ activityId: "activity-1", writeSettlement: "settled", recoverableOperation: null }));
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    expect(button).toHaveFocus();
  });

  it("discards an out-of-order status response from an older activity revision", async () => {
    let finishFirst!: (value: { activityId: string; writeSettlement: "pending"; recoverableOperation: { operationId: string; expectedRevision: string } }) => void;
    let finishSecond!: (value: { activityId: string; writeSettlement: "settled"; recoverableOperation: null }) => void;
    vi.spyOn(buzzerActivityApi, "exportStatus")
      .mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { finishSecond = resolve; }));
    const props = { pageId, recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<TeacherBuzzerActivity activity={activity("finished")} {...props} />);
    await waitFor(() => expect(buzzerActivityApi.exportStatus).toHaveBeenCalledTimes(1));
    rerender(<TeacherBuzzerActivity activity={{ ...activity("finished"), revision: "revision-2" }} {...props} />);
    await waitFor(() => expect(buzzerActivityApi.exportStatus).toHaveBeenCalledTimes(2));

    await act(async () => finishSecond({ activityId: "activity-1", writeSettlement: "settled", recoverableOperation: null }));
    await act(async () => finishFirst({
      activityId: "activity-1", writeSettlement: "pending", recoverableOperation: { operationId: "stale-op", expectedRevision: "revision-1" },
    }));

    const button = await screen.findByRole("button", { name: "匯出至原學習單" });
    expect(button).toHaveAttribute("aria-disabled", "false");
    expect(screen.queryByText(/原學習單仍有一筆匯出尚未確認完成/)).not.toBeInTheDocument();
  });

  it("discards stale export summaries and errors after activity or revision replacement", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (value: { activityId: string; operationId: string; exportedAt: string; writtenResultCount: number; placeholderCount: number; unchangedResultCount: number; writeSettlement: "settled" }) => void;
    let rejectSecond!: (reason: Error) => void;
    const exportResults = vi.spyOn(buzzerActivityApi, "exportResults")
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockReturnValueOnce(new Promise((_resolve, reject) => { rejectSecond = reject; }));
    let statusCall = 0;
    vi.spyOn(buzzerActivityApi, "exportStatus").mockImplementation(async () => {
      statusCall += 1;
      return { activityId: statusCall === 1 ? "activity-1" : "activity-2", writeSettlement: "settled", recoverableOperation: null };
    });
    const props = { pageId, recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<TeacherBuzzerActivity activity={activity("round-ended")} {...props} />);
    let button = await screen.findByRole("button", { name: "匯出至原學習單" });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    await user.click(button);
    await waitFor(() => expect(exportResults).toHaveBeenCalledTimes(1));

    const replacement = { ...activity("round-ended"), id: "activity-2", revision: "replacement-revision" };
    rerender(<TeacherBuzzerActivity activity={replacement} {...props} />);
    await waitFor(() => expect(statusCall).toBe(2));
    resolveFirst({ activityId: "activity-1", operationId: "old-op", exportedAt: "2026-11-20T00:02:00.000Z", writtenResultCount: 1, placeholderCount: 1, unchangedResultCount: 0, writeSettlement: "settled" });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    expect(screen.queryByText("匯出完成。")).not.toBeInTheDocument();
    expect(screen.queryByText(/寫入答案 1 題/)).not.toBeInTheDocument();

    await user.click(button);
    await waitFor(() => expect(exportResults).toHaveBeenCalledTimes(2));
    rerender(<TeacherBuzzerActivity activity={{ ...replacement, revision: "replacement-revision-2" }} {...props} />);
    await waitFor(() => expect(statusCall).toBe(3));
    rejectSecond(new BuzzerActivityApiError(409, "舊活動錯誤", "SOURCE_CELL_CONFLICT"));
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    expect(screen.queryByText("舊活動錯誤")).not.toBeInTheDocument();
    expect(screen.queryByText("匯出完成。")).not.toBeInTheDocument();
  });

  it.each(["pending success", "pending error"] as const)("refreshes current activity status without applying an old %s", async (outcomeKind) => {
    const user = userEvent.setup();
    let resolveOld!: (value: {
      activityId: string; operationId: string; exportedAt: string; writtenResultCount: number;
      placeholderCount: number; unchangedResultCount: number; writeSettlement: "pending";
    }) => void;
    let rejectOld!: (reason: Error) => void;
    const oldRequest = new Promise<{
      activityId: string; operationId: string; exportedAt: string; writtenResultCount: number;
      placeholderCount: number; unchangedResultCount: number; writeSettlement: "pending";
    }>((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
    const exportResults = vi.spyOn(buzzerActivityApi, "exportResults").mockReturnValueOnce(oldRequest);
    let statusCalls = 0;
    vi.spyOn(buzzerActivityApi, "exportStatus").mockImplementation(async () => {
      statusCalls += 1;
      return {
        activityId: statusCalls === 1 ? "activity-1" : "activity-2",
        writeSettlement: "settled",
        recoverableOperation: null,
      };
    });
    const props = { pageId, recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<TeacherBuzzerActivity activity={activity("finished")} {...props} />);
    const button = await screen.findByRole("button", { name: "匯出至原學習單" });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    await user.click(button);
    await waitFor(() => expect(exportResults).toHaveBeenCalledTimes(1));

    const replacement = { ...activity("finished"), id: "activity-2", revision: "replacement-revision" };
    rerender(<TeacherBuzzerActivity activity={replacement} {...props} />);
    await waitFor(() => expect(statusCalls).toBe(2));
    expect(screen.queryByText(/仍有一筆匯出尚未確認完成/)).not.toBeInTheDocument();
    expect(screen.queryByText(/屬於其他活動或老師的匯出尚未確認/)).not.toBeInTheDocument();

    if (outcomeKind === "pending success") {
      resolveOld({
        activityId: "activity-1", operationId: "old-op", exportedAt: "2026-11-20T00:02:00.000Z",
        writtenResultCount: 1, placeholderCount: 0, unchangedResultCount: 0, writeSettlement: "pending",
      });
    } else {
      rejectOld(new BuzzerActivityApiError(503, "舊活動待確認", "EXPORT_OUTCOME_UNCONFIRMED", [], "pending"));
    }

    await waitFor(() => expect(statusCalls).toBe(3));
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    expect(button).toHaveTextContent("匯出至原學習單");
    expect(screen.queryByText(/仍有一筆匯出尚未確認完成/)).not.toBeInTheDocument();
    expect(screen.queryByText(/屬於其他活動或老師的匯出尚未確認/)).not.toBeInTheDocument();
    expect(screen.queryByText("舊活動待確認")).not.toBeInTheDocument();
    expect(screen.queryByText(/Google 批次仍未確認結束/)).not.toBeInTheDocument();
  });

  it("keeps a known pending write blocked when status refresh fails until a fresh settled status arrives", async () => {
    const user = userEvent.setup();
    const exportStatus = vi.spyOn(buzzerActivityApi, "exportStatus")
      .mockResolvedValueOnce({ activityId: "activity-1", writeSettlement: "settled", recoverableOperation: null })
      .mockRejectedValueOnce(new Error("synthetic status failure"))
      .mockResolvedValueOnce({ activityId: "activity-1", writeSettlement: "settled", recoverableOperation: null });
    const exportResults = vi.spyOn(buzzerActivityApi, "exportResults").mockResolvedValue({
      activityId: "activity-1", operationId: "pending-op", exportedAt: "2026-11-20T00:02:00.000Z",
      writtenResultCount: 1, placeholderCount: 0, unchangedResultCount: 0, writeSettlement: "pending",
    });
    const props = { pageId, recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<TeacherBuzzerActivity activity={activity("finished")} {...props} />);
    const initialButton = await screen.findByRole("button", { name: "匯出至原學習單" });
    await waitFor(() => expect(initialButton).toHaveAttribute("aria-disabled", "false"));
    await user.click(initialButton);
    expect(await screen.findByText(/Google 批次仍未確認結束/)).toBeInTheDocument();
    expect(await screen.findByText("無法確認原學習單的匯出狀態。")).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "檢查匯出狀態" });
    expect(retry).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(retry);
    expect(exportResults).toHaveBeenCalledTimes(1);

    rerender(<TeacherBuzzerActivity activity={{ ...activity("finished"), revision: "revision-2" }} {...props} />);
    await waitFor(() => expect(exportStatus).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByRole("button", { name: "匯出至原學習單" })).toHaveAttribute("aria-disabled", "false"));
    expect(screen.queryByText(/原學習單仍有一筆匯出尚未確認完成/)).not.toBeInTheDocument();
  });

  it("restores the pending operation after refresh and sends the same ID for status-only recovery", async () => {
    const user = userEvent.setup();
    vi.spyOn(buzzerActivityApi, "exportStatus").mockResolvedValue({
      activityId: "activity-1", writeSettlement: "pending", recoverableOperation: { operationId: "pending-op", expectedRevision: "revision-0" },
    });
    const exportResults = vi.spyOn(buzzerActivityApi, "exportResults").mockResolvedValue({
      activityId: "activity-1", operationId: "pending-op", exportedAt: "2026-11-20T00:02:00.000Z",
      writtenResultCount: 1, placeholderCount: 0, unchangedResultCount: 0, writeSettlement: "pending",
    });
    render(<TeacherBuzzerActivity activity={activity("finished")} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    const retry = await screen.findByRole("button", { name: "檢查匯出狀態" });
    await waitFor(() => expect(retry).toBeEnabled());
    await user.click(retry);
    await waitFor(() => expect(exportResults).toHaveBeenCalledWith(pageId, {
      activityId: "activity-1", expectedRevision: "revision-0", operationId: "pending-op",
    }));
    expect(await screen.findByText(/Google 批次仍未確認結束/)).toBeInTheDocument();
  });

  it("asks everyone to pause sheet edits after reload in a phase without export controls", async () => {
    vi.spyOn(buzzerActivityApi, "exportStatus").mockResolvedValue({
      activityId: "activity-1", writeSettlement: "pending", recoverableOperation: null,
    });
    render(<TeacherBuzzerActivity activity={activity("preparing")} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("老師與協作者暫停編輯原 Google Sheets");
    expect(status).toHaveTextContent("暫停退回答案");
    expect(screen.queryByRole("button", { name: "匯出至原學習單" })).not.toBeInTheDocument();
  });

  it("clears pending-only messaging when same-revision polling settles and preserves the export summary", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.spyOn(buzzerActivityApi, "exportStatus")
      .mockResolvedValueOnce({ activityId: "activity-1", writeSettlement: "settled", recoverableOperation: null })
      .mockResolvedValueOnce({ activityId: "activity-1", writeSettlement: "pending", recoverableOperation: { operationId: "pending-poll-op", expectedRevision: "revision-1" } })
      .mockResolvedValueOnce({ activityId: "activity-1", writeSettlement: "settled", recoverableOperation: null });
    const exportResults = vi.spyOn(buzzerActivityApi, "exportResults").mockResolvedValue({
      activityId: "activity-1", operationId: "pending-poll-op", exportedAt: "2026-11-20T00:02:00.000Z",
      writtenResultCount: 1, placeholderCount: 0, unchangedResultCount: 0, writeSettlement: "pending",
    });
    render(<TeacherBuzzerActivity activity={activity("finished")} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);

    const button = screen.getByRole("button", { name: "匯出至原學習單" });
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "false"));
    fireEvent.click(button);
    await waitFor(() => expect(exportResults).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(buzzerActivityApi.exportStatus).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Google 批次仍未確認結束/)).toBeInTheDocument();
    expect(screen.getByText(/寫入答案 1 題 · 原佔位符 0 題 · 未變更答案 0 題/)).toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await waitFor(() => expect(buzzerActivityApi.exportStatus).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText(/Google 批次仍未確認結束/)).not.toBeInTheDocument());
    expect(screen.queryByText(/仍有一筆匯出尚未確認完成/)).not.toBeInTheDocument();
    expect(screen.getByText(/寫入答案 1 題 · 原佔位符 0 題 · 未變更答案 0 題/)).toBeInTheDocument();
  });

  it("suppresses repeated export clicks while the request is still in flight", async () => {
    const user = userEvent.setup();
    let finish!: (value: { activityId: string; operationId: string; exportedAt: string; writtenResultCount: number; placeholderCount: number; unchangedResultCount: number; writeSettlement: "settled" }) => void;
    const exportResults = vi.spyOn(buzzerActivityApi, "exportResults").mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<TeacherBuzzerActivity activity={activity("round-ended")} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    const button = await screen.findByRole("button", { name: "匯出至原學習單" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(exportResults).toHaveBeenCalledTimes(1));
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    expect(exportResults).toHaveBeenCalledTimes(1);
    finish({ activityId: "activity-1", operationId: "operation-1", exportedAt: "2026-11-20T00:02:00.000Z", writtenResultCount: 1, placeholderCount: 1, unchangedResultCount: 0, writeSettlement: "settled" });
    expect(await screen.findByText("匯出完成。")).toBeInTheDocument();
  });

  it("shows a recoverable source conflict without reporting success", async () => {
    const user = userEvent.setup();
    vi.spyOn(buzzerActivityApi, "exportResults").mockRejectedValue(new BuzzerActivityApiError(409, "為避免覆蓋已修改的內容，匯出未進行；請檢查該題原填答儲存格。", "SOURCE_CELL_CONFLICT"));
    render(<TeacherBuzzerActivity activity={activity("finished")} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    const button = await screen.findByRole("button", { name: "匯出至原學習單" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await screen.findByText(/為避免覆蓋已修改的內容/)).toBeInTheDocument();
    expect(screen.queryByText("匯出完成。")).not.toBeInTheDocument();
  });

  it("explains an exhausted question set and still allows activity finalization", () => {
    const exhausted = activity();
    exhausted.usedQuestionNumbers = ["1", "2"];
    exhausted.questions = exhausted.questions.map((question) => ({ ...question, used: true }));
    render(<TeacherBuzzerActivity activity={exhausted} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByText("目前沒有可選題目；仍可結束活動。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "結束活動" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "開始搶答" })).toBeDisabled();
  });
});
