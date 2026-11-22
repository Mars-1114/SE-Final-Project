// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buzzerActivityApi } from "../../../src/client/api/buzzer-activity-api.js";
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
      { questionNumber: "1", text: "可選題目", displayOrder: 1, used: false, selected: phase !== "preparing" },
      { questionNumber: "2", text: "已用題目", displayOrder: 2, used: true, selected: false },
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

afterEach(() => vi.restoreAllMocks());

describe("teacher buzzer activity controls", () => {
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
    fireEvent.change(duration, { target: { value: "12" } });
    fireEvent.click(question);
    duration.focus();

    rerender(<TeacherBuzzerActivity activity={activity().revision === "revision-1" ? { ...activity(), revision: "revision-2" } : activity()} {...props} recovering refreshMessage="正在重新取得搶答狀態，請稍候。" />);
    const refreshedDuration = screen.getByLabelText("搶答時間（分鐘）");
    expect(refreshedDuration).toHaveValue(12);
    expect(refreshedDuration).toHaveFocus();
    expect(screen.getByRole("checkbox", { name: "選擇第 1 題" })).toBeChecked();
    expect(screen.getByRole("button", { name: "開始搶答" })).toBeDisabled();

    rerender(<TeacherBuzzerActivity activity={{ ...activity(), revision: "revision-3" }} {...props} recovering={false} />);
    expect(screen.getByLabelText("搶答時間（分鐘）")).toHaveValue(12);
    expect(screen.getByRole("checkbox", { name: "選擇第 1 題" })).toBeChecked();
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
