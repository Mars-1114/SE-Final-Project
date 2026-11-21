// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buzzerActivityApi, BuzzerActivityApiError } from "../../../src/client/api/buzzer-activity-api.js";
import StudentBuzzerActivity from "../../../src/client/components/StudentBuzzerActivity.js";
import type { StudentBuzzerActivityView } from "../../../src/shared/buzzer-activity-contracts.js";

const pageId = "11111111-1111-4111-8111-111111111111";
const clock = { remainingTimeMs: 30_000, projectionFloorMs: 25_000, projectedAt: Date.now(), storageBlocked: false };

function liveView(overrides: Partial<Extract<NonNullable<StudentBuzzerActivityView["activity"]>, { phase: "rushing" | "paused" }>> = {}): StudentBuzzerActivityView {
  return {
    role: "student",
    activity: {
      id: "activity-1",
      revision: "revision-1",
      phase: "rushing",
      roundId: "round-1",
      clock,
      questions: [
        { questionNumber: "1", text: "題目一", displayOrder: 1, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
        { questionNumber: "2", text: "題目二", displayOrder: 2, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      ],
      ...overrides,
    },
  };
}

afterEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("student answer controls", () => {
  it("shows only the waiting shell in preparation and only winners in ended phases", () => {
    const preparing: StudentBuzzerActivityView = {
      role: "student",
      activity: { id: "activity-1", revision: "prep", phase: "preparing", waitMessage: "老師正在準備題目。" },
    };
    const { unmount } = render(
      <StudentBuzzerActivity view={preparing} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />,
    );
    expect(screen.getByText("老師正在準備題目。")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/提交組別|順位/)).not.toBeInTheDocument();
    unmount();

    const ended: StudentBuzzerActivityView = {
      role: "student",
      activity: {
        id: "activity-1",
        revision: "ended",
        phase: "round-ended",
        questions: [
          { questionNumber: "1", text: "已結束題目", displayOrder: 1, winner: { questionNumber: "1", answer: "另一組的成功答案", groupCode: "G02" } },
          { questionNumber: "2", text: "沒有答案的題目", displayOrder: 2, winner: null },
        ],
      },
    };
    render(<StudentBuzzerActivity view={ended} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    expect(screen.getByText("另一組的成功答案")).toBeInTheDocument();
    expect(screen.getByText("G02 搶答成功")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /送出|收回/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/提交組別|順位|剩餘時間/)).not.toBeInTheDocument();
  });

  it("sends only filled questions from the bulk action and refreshes after confirmation", async () => {
    const user = userEvent.setup();
    const submit = vi.spyOn(buzzerActivityApi, "submit").mockResolvedValue({
      results: [{ questionNumber: "1", status: "accepted" }],
    });
    const refresh = vi.fn();
    render(<StudentBuzzerActivity view={liveView()} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={refresh} />);
    await user.type(screen.getByLabelText("第 1 題答案"), "第一題答案");
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith(pageId, "round-1", expect.objectContaining({
      activityId: "activity-1",
      answers: [{ questionNumber: "1", answer: "第一題答案" }],
    }));
    expect(await screen.findByRole("status")).toHaveTextContent("答案已送出並鎖定");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows per-question conflict feedback and preserves an unaccepted draft", async () => {
    const user = userEvent.setup();
    vi.spyOn(buzzerActivityApi, "submit").mockRejectedValue(new BuzzerActivityApiError(
      409,
      "部分答案衝突",
      "ANSWER_ALREADY_SUBMITTED",
      [{ questionNumber: "1", status: "rejected", code: "ANSWER_ALREADY_SUBMITTED", error: "第 1 題已送出，請先收回。" }],
    ));
    const refresh = vi.fn();
    render(<StudentBuzzerActivity view={liveView()} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={refresh} />);
    const input = screen.getByLabelText("第 1 題答案");
    await user.type(input, "保留在本頁的答案");
    await user.click(screen.getAllByRole("button", { name: "送出本題" })[0]!);
    expect(await screen.findByRole("alert")).toHaveTextContent("第 1 題已送出，請先收回。");
    expect(input).toHaveValue("保留在本頁的答案");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("restores the recalled answer for editing and locks teacher-returned questions", async () => {
    const user = userEvent.setup();
    const recall = vi.spyOn(buzzerActivityApi, "recall").mockResolvedValue();
    const refresh = vi.fn();
    const submitted = liveView({
      questions: [
        { questionNumber: "1", text: "題目一", displayOrder: 1, ownAnswer: { questionNumber: "1", answer: "已送答案", status: "submitted" }, canEdit: false, canSubmit: false, canRecall: true, returned: false },
        { questionNumber: "2", text: "題目二", displayOrder: 2, ownAnswer: { questionNumber: "2", answer: "被退回", status: "returned" }, canEdit: false, canSubmit: false, canRecall: false, returned: true },
      ],
    });
    render(<StudentBuzzerActivity view={submitted} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={refresh} />);
    expect(screen.getByLabelText("第 2 題答案")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "送出本題" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "收回並編輯" }));
    await waitFor(() => expect(recall).toHaveBeenCalledWith(pageId, "round-1", "1", "activity-1"));
    await waitFor(() => expect(screen.getByLabelText("第 1 題答案")).toHaveValue("已送答案"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("projects the visible countdown no lower than the durable clock floor", () => {
    const view = liveView({
      clock: { ...clock, remainingTimeMs: 25_500, projectionFloorMs: 25_000, projectedAt: 1000 },
    });
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(5_000);
    render(<StudentBuzzerActivity view={view} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    expect(screen.getByText("00:25")).toBeInTheDocument();
    nowSpy.mockRestore();
  });
});
