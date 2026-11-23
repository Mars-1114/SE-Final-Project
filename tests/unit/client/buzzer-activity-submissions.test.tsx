// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buzzerActivityApi, BuzzerActivityApiError } from "../../../src/client/api/buzzer-activity-api.js";
import StudentBuzzerActivity from "../../../src/client/components/StudentBuzzerActivity.js";
import type { StudentBuzzerActivityView } from "../../../src/shared/buzzer-activity-contracts.js";
import { loadStudentDraft } from "../../../src/client/buzzer-activity/student-drafts.js";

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
        { questionNumber: "1", text: "題目一", displayOrder: 1, groupNumber: null, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
        { questionNumber: "2", text: "題目二", displayOrder: 2, groupNumber: null, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      ],
      ...overrides,
    },
  };
}

afterEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe("student answer controls", () => {
  it("renders group members together with one shared submit and recall action, while singles keep per-question submission", async () => {
    const user = userEvent.setup();
    const submit = vi.spyOn(buzzerActivityApi, "submit").mockResolvedValue({ results: [
      { questionNumber: "1", status: "accepted" },
      { questionNumber: "2", status: "accepted" },
      { questionNumber: "3", status: "accepted" },
    ] });
    const groupView = liveView({ questions: [
      { questionNumber: "1", text: "組內第一題", displayOrder: 1, groupNumber: "1", ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      { questionNumber: "2", text: "組內第二題", displayOrder: 2, groupNumber: "1", ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      { questionNumber: "3", text: "獨立題", displayOrder: 3, groupNumber: null, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
    ] });
    render(<StudentBuzzerActivity view={groupView} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);

    const groupCard = screen.getByRole("article", { name: "題組 1" });
    expect(groupCard).toHaveTextContent("組內第一題");
    expect(groupCard).toHaveTextContent("組內第二題");
    expect(within(groupCard).getAllByRole("textbox")).toHaveLength(2);
    expect(within(groupCard).queryByRole("button", { name: "送出本題" })).not.toBeInTheDocument();
    expect(within(groupCard).queryByRole("button", { name: /送出題組/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "送出本題" })).toBeInTheDocument();
    expect(screen.queryByText(/排名|順位|rank/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("第 1 題答案"), "第一題答案");
    await user.type(screen.getByLabelText("第 2 題答案"), "第二題答案");
    await user.type(screen.getByLabelText("第 3 題答案"), "同批單題答案");
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(pageId, "round-1", expect.objectContaining({
      answers: [
        { questionNumber: "1", answer: "第一題答案" },
        { questionNumber: "2", answer: "第二題答案" },
        { questionNumber: "3", answer: "同批單題答案" },
      ],
    })));
  });

  it("forwards overlength group and standalone answers in a mixed batch while accepting other units", async () => {
    const user = userEvent.setup();
    const submit = vi.spyOn(buzzerActivityApi, "submit").mockResolvedValue({ results: [
      { questionNumber: "1", status: "rejected", code: "INVALID_ANSWER", error: "題組 1 題目 1 的答案過長。" },
      { questionNumber: "2", status: "rejected", code: "INVALID_ANSWER", error: "題組 1 未完整送出。" },
      { questionNumber: "3", status: "accepted" },
      { questionNumber: "4", status: "accepted" },
      { questionNumber: "5", status: "accepted" },
      { questionNumber: "6", status: "rejected", code: "INVALID_ANSWER", error: "第 6 題答案去除前後空白後，需為 1 到 2,000 個 Unicode 碼點。" },
    ] });
    const groupView = liveView({ questions: [
      { questionNumber: "1", text: "組內第一題", displayOrder: 1, groupNumber: "1", ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      { questionNumber: "2", text: "組內第二題", displayOrder: 2, groupNumber: "1", ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      { questionNumber: "3", text: "第二組第一題", displayOrder: 3, groupNumber: "2", ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      { questionNumber: "4", text: "第二組第二題", displayOrder: 4, groupNumber: "2", ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      { questionNumber: "5", text: "有效單題", displayOrder: 5, groupNumber: null, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      { questionNumber: "6", text: "超長單題", displayOrder: 6, groupNumber: null, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
    ] });
    render(<StudentBuzzerActivity view={groupView} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    const longAnswer = "🙂".repeat(2_001);
    fireEvent.change(screen.getByLabelText("第 1 題答案"), { target: { value: longAnswer } });
    fireEvent.change(screen.getByLabelText("第 2 題答案"), { target: { value: "組內有效草稿" } });
    fireEvent.change(screen.getByLabelText("第 3 題答案"), { target: { value: "第二組有效一" } });
    fireEvent.change(screen.getByLabelText("第 4 題答案"), { target: { value: "第二組有效二" } });
    fireEvent.change(screen.getByLabelText("第 5 題答案"), { target: { value: "單題有效答案" } });
    fireEvent.change(screen.getByLabelText("第 6 題答案"), { target: { value: "🧭".repeat(2_001) } });
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));

    await waitFor(() => expect(submit).toHaveBeenCalledWith(pageId, "round-1", expect.objectContaining({
      answers: [
        { questionNumber: "1", answer: longAnswer },
        { questionNumber: "2", answer: "組內有效草稿" },
        { questionNumber: "3", answer: "第二組有效一" },
        { questionNumber: "4", answer: "第二組有效二" },
        { questionNumber: "5", answer: "單題有效答案" },
        { questionNumber: "6", answer: "🧭".repeat(2_001) },
      ],
    })));
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue(longAnswer);
    expect(screen.getByLabelText("第 2 題答案")).toHaveValue("組內有效草稿");
    expect(screen.getByLabelText("第 1 題答案")).toBeEnabled();
    expect(screen.getByLabelText("第 3 題答案")).toBeDisabled();
    expect(screen.getByLabelText("第 4 題答案")).toBeDisabled();
    expect(screen.getByLabelText("第 5 題答案")).toBeDisabled();
    expect(screen.getByLabelText("第 6 題答案")).toHaveValue("🧭".repeat(2_001));
    expect(screen.getByLabelText("第 6 題答案")).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent("題組 1 題目 1 的答案過長");
    expect(screen.getByRole("alert")).toHaveTextContent("第 6 題答案");
  });

  it("recalls and resubmits the whole group once and locks all members when any one is returned", async () => {
    const user = userEvent.setup();
    const recall = vi.spyOn(buzzerActivityApi, "recall").mockResolvedValue();
    const submit = vi.spyOn(buzzerActivityApi, "submit")
      .mockResolvedValueOnce({ results: [
        { questionNumber: "1", status: "rejected", code: "INVALID_ANSWER", error: "題組 1 未完整送出：缺少第 2 題答案。" },
        { questionNumber: "2", status: "rejected", code: "INVALID_ANSWER", error: "題組 1 未完整送出：缺少第 2 題答案。" },
      ] })
      .mockResolvedValueOnce({ results: [
        { questionNumber: "1", status: "accepted" }, { questionNumber: "2", status: "accepted" },
      ] });
    const props = { pageId, groupCode: "G01", recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const submitted = liveView({ questions: [
      { questionNumber: "1", text: "組內第一題", displayOrder: 1, groupNumber: "1", ownAnswer: { questionNumber: "1", answer: "原答案一", status: "submitted" }, canEdit: false, canSubmit: false, canRecall: true, returned: false },
      { questionNumber: "2", text: "組內第二題", displayOrder: 2, groupNumber: "1", ownAnswer: { questionNumber: "2", answer: "原答案二", status: "submitted" }, canEdit: false, canSubmit: false, canRecall: true, returned: false },
    ] });
    const { rerender } = render(<StudentBuzzerActivity view={submitted} {...props} />);
    const recallButton = screen.getByRole("button", { name: "收回題組 1 並編輯" });
    expect(screen.getAllByRole("button", { name: "收回題組 1 並編輯" })).toHaveLength(1);
    await user.click(recallButton);
    await waitFor(() => expect(recall).toHaveBeenCalledWith(pageId, "round-1", "1", "activity-1"));
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("原答案一");
    expect(screen.getByLabelText("第 2 題答案")).toHaveValue("原答案二");

    rerender(<StudentBuzzerActivity view={liveView({ revision: "recalled", questions: [
      { questionNumber: "1", text: "組內第一題", displayOrder: 1, groupNumber: "1", ownAnswer: { questionNumber: "1", answer: null, status: "recalled" }, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      { questionNumber: "2", text: "組內第二題", displayOrder: 2, groupNumber: "1", ownAnswer: { questionNumber: "2", answer: null, status: "recalled" }, canEdit: true, canSubmit: true, canRecall: false, returned: false },
    ] })} {...props} />);
    fireEvent.change(screen.getByLabelText("第 2 題答案"), { target: { value: "" } });
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));
    await waitFor(() => expect(submit).toHaveBeenNthCalledWith(1, pageId, "round-1", expect.objectContaining({
      answers: [{ questionNumber: "1", answer: "原答案一" }],
    })));
    expect(screen.getByRole("alert")).toHaveTextContent("缺少第 2 題答案");
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("原答案一");
    fireEvent.change(screen.getByLabelText("第 2 題答案"), { target: { value: "原答案二" } });
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(pageId, "round-1", expect.objectContaining({
      answers: [
        { questionNumber: "1", answer: "原答案一" },
        { questionNumber: "2", answer: "原答案二" },
      ],
    })));

    rerender(<StudentBuzzerActivity view={liveView({ revision: "returned-lock", questions: [
      { questionNumber: "1", text: "組內第一題", displayOrder: 1, groupNumber: "1", ownAnswer: { questionNumber: "1", answer: "老師退回", status: "returned" }, canEdit: false, canSubmit: false, canRecall: false, returned: true },
      { questionNumber: "2", text: "組內第二題", displayOrder: 2, groupNumber: "1", ownAnswer: { questionNumber: "2", answer: "原答案二", status: "submitted" }, canEdit: false, canSubmit: false, canRecall: false, returned: false },
    ] })} {...props} />);
    expect(screen.getByText("此題組有答案已被老師退回，無法整組收回或重送。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "收回題組 1 並編輯" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /送出題組/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText("第 1 題答案")).toBeDisabled();
    expect(screen.getByLabelText("第 2 題答案")).toBeDisabled();

    rerender(<StudentBuzzerActivity view={liveView({ phase: "paused", revision: "paused-group", questions: [
      { questionNumber: "1", text: "組內第一題", displayOrder: 1, groupNumber: "1", ownAnswer: null, canEdit: true, canSubmit: false, canRecall: false, returned: false },
      { questionNumber: "2", text: "組內第二題", displayOrder: 2, groupNumber: "1", ownAnswer: null, canEdit: true, canSubmit: false, canRecall: false, returned: false },
    ] })} {...props} />);
    expect(screen.queryByRole("button", { name: /送出題組/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "收回題組 1 並編輯" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("第 1 題答案")).toBeEnabled();
  });

  it("shows only the waiting shell in preparation and the group's own answer plus public winners in ended phases", () => {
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
          {
            questionNumber: "1", text: "已結束題目", displayOrder: 1, groupNumber: null,
            winner: { questionNumber: "1", answer: "另一組的成功答案", groupCode: "G02" },
            ownAnswer: { questionNumber: "1", answer: "本組退回答案", status: "returned" },
          },
          { questionNumber: "2", text: "沒有答案的題目", displayOrder: 2, groupNumber: null, winner: null, ownAnswer: null },
        ],
      },
    };
    render(<StudentBuzzerActivity view={ended} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    expect(screen.getByText("另一組的成功答案")).toBeInTheDocument();
    expect(screen.getByText("G02 搶答成功")).toBeInTheDocument();
    expect(screen.getByText("本組退回答案")).toBeInTheDocument();
    expect(screen.getByText("本組退回答案").parentElement).toHaveTextContent("老師已退回，此題不能再次送出");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /送出|收回/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/提交組別|排名|順位|rank|剩餘時間/i)).not.toBeInTheDocument();
  });

  it("renders the authoritative submitted answer in a locked live field", () => {
    const submitted = liveView({
      questions: [
        { questionNumber: "1", text: "題目一", displayOrder: 1, groupNumber: null, ownAnswer: { questionNumber: "1", answer: "伺服器保存答案", status: "submitted" }, canEdit: false, canSubmit: false, canRecall: true, returned: false },
      ],
    });
    render(<StudentBuzzerActivity view={submitted} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("伺服器保存答案");
    expect(screen.getByLabelText("第 1 題答案")).toBeDisabled();
  });

  it("keeps the same focused textarea, selection, draft, and internal scroll during view updates", async () => {
    const user = userEvent.setup();
    const props = { pageId, groupCode: "G01", recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<StudentBuzzerActivity view={liveView()} {...props} />);
    const input = screen.getByLabelText("第 1 題答案") as HTMLTextAreaElement;
    await user.type(input, "保留游標位置");
    input.setSelectionRange(2, 5);
    fireEvent.select(input);
    const region = screen.getByRole("region", { name: "本輪搶答題目與答案" });
    region.scrollTop = 38;

    rerender(<StudentBuzzerActivity view={liveView({ revision: "revision-2" })} {...props} />);
    const updatedInput = screen.getByLabelText("第 1 題答案");
    expect(updatedInput).toBe(input);
    expect(updatedInput).toHaveValue("保留游標位置");
    expect(updatedInput).toHaveFocus();
    expect(input.selectionStart).toBe(2);
    expect(input.selectionEnd).toBe(5);
    expect(region.scrollTop).toBe(38);
  });

  it("keeps student editing local and stable during refresh recovery while remote actions are disabled", async () => {
    const user = userEvent.setup();
    const props = { pageId, groupCode: "G01", refreshMessage: "正在重新取得搶答狀態，請稍候。", onRefresh: vi.fn() };
    const { rerender } = render(<StudentBuzzerActivity view={liveView()} {...props} recovering={false} />);
    const input = screen.getByLabelText("第 1 題答案") as HTMLTextAreaElement;
    await user.type(input, "尚未送出的草稿");
    input.setSelectionRange(2, 6);
    fireEvent.select(input);

    rerender(<StudentBuzzerActivity view={liveView({ revision: "revision-2" })} {...props} recovering />);
    const recoveredInput = screen.getByLabelText("第 1 題答案") as HTMLTextAreaElement;
    expect(recoveredInput).toBe(input);
    expect(recoveredInput).toBeEnabled();
    expect(recoveredInput).toHaveValue("尚未送出的草稿");
    expect(recoveredInput).toHaveFocus();
    expect(recoveredInput.selectionStart).toBe(2);
    expect(recoveredInput.selectionEnd).toBe(6);
    expect(screen.getByRole("button", { name: "一次送出所有已填答案" })).toBeDisabled();
  });

  it("keeps a receipt-confirmed trimmed answer locked until the authorized view catches up", async () => {
    const user = userEvent.setup();
    vi.spyOn(buzzerActivityApi, "submit").mockResolvedValue({
      results: [{ questionNumber: "1", status: "accepted" }],
    });
    const props = { pageId, groupCode: "G01", recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<StudentBuzzerActivity view={liveView()} {...props} />);
    const input = screen.getByLabelText("第 1 題答案");
    await user.type(input, "  第一行{enter}第二行  ");
    await user.click(screen.getAllByRole("button", { name: "送出本題" })[0]!);

    await waitFor(() => expect(input).toHaveValue("第一行\n第二行"));
    expect(input).toBeDisabled();
    expect(await screen.findByRole("status")).toHaveTextContent("答案已送出並鎖定");

    rerender(<StudentBuzzerActivity view={liveView({ revision: "revision-2" })} {...props} />);
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("第一行\n第二行");
    expect(screen.getByLabelText("第 1 題答案")).toBeDisabled();

    rerender(<StudentBuzzerActivity view={liveView({
      revision: "revision-3",
      questions: [
        { questionNumber: "1", text: "題目一", displayOrder: 1, groupNumber: null, ownAnswer: { questionNumber: "1", answer: "第一行\n第二行", status: "submitted" }, canEdit: false, canSubmit: false, canRecall: true, returned: false },
        { questionNumber: "2", text: "題目二", displayOrder: 2, groupNumber: null, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      ],
    })} {...props} />);
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("第一行\n第二行");
    expect(screen.getByLabelText("第 1 題答案")).toBeDisabled();
  });

  it("shows accepted and rejected questions separately while a mixed batch view is pending", async () => {
    const user = userEvent.setup();
    const submit = vi.spyOn(buzzerActivityApi, "submit").mockResolvedValue({
      results: [
        { questionNumber: "1", status: "accepted" },
        { questionNumber: "2", status: "rejected", code: "ANSWER_ALREADY_SUBMITTED", error: "第 2 題已送出，請先收回。" },
      ],
    });
    render(<StudentBuzzerActivity view={liveView()} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    const first = screen.getByLabelText("第 1 題答案") as HTMLTextAreaElement;
    const second = screen.getByLabelText("第 2 題答案") as HTMLTextAreaElement;
    fireEvent.change(first, { target: { value: "  第一題\n答案  " } });
    fireEvent.change(second, { target: { value: "第二題保留草稿" } });
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(first).toHaveValue("第一題\n答案");
    expect(first).toBeDisabled();
    expect(first.closest("article")).toHaveTextContent("已送出，答案已鎖定");
    expect(second).toHaveValue("第二題保留草稿");
    expect(second).toBeEnabled();
    expect(second.closest("article")).toHaveTextContent("尚未送出");
    expect(screen.getByRole("alert")).toHaveTextContent("第 2 題已送出，請先收回。");
  });

  it("locks an answer with the returned server text when a return arrives during editing", async () => {
    const user = userEvent.setup();
    const props = { pageId, groupCode: "G01", recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const { rerender } = render(<StudentBuzzerActivity view={liveView()} {...props} />);
    const input = screen.getByLabelText("第 1 題答案");
    await user.type(input, "輸入中的文字");
    input.focus();

    rerender(<StudentBuzzerActivity view={liveView({
      revision: "returned",
      questions: [
        { questionNumber: "1", text: "題目一", displayOrder: 1, groupNumber: null, ownAnswer: { questionNumber: "1", answer: "老師退回的原答案", status: "returned" }, canEdit: false, canSubmit: false, canRecall: false, returned: true },
        { questionNumber: "2", text: "題目二", displayOrder: 2, groupNumber: null, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false },
      ],
    })} {...props} />);
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("老師退回的原答案");
    expect(screen.getByLabelText("第 1 題答案")).toBeDisabled();
  });

  it("moves focus to results only when an answer textarea is still focused at round end", () => {
    const props = { pageId, groupCode: "G01", recovering: false, refreshMessage: null, onRefresh: vi.fn() };
    const ended: StudentBuzzerActivityView = {
      role: "student",
      activity: { id: "activity-1", revision: "ended", phase: "round-ended", questions: [] },
    };
    const focusedRender = render(<StudentBuzzerActivity view={liveView()} {...props} />);
    screen.getByLabelText("第 1 題答案").focus();
    focusedRender.rerender(<StudentBuzzerActivity view={ended} {...props} />);
    expect(screen.getByRole("heading", { name: "搶答結果" })).toHaveFocus();
    focusedRender.unmount();

    const unfocusedRender = render(<StudentBuzzerActivity view={liveView()} {...props} />);
    const answer = screen.getByLabelText("第 1 題答案");
    const bulkButton = screen.getByRole("button", { name: "一次送出所有已填答案" });
    answer.focus();
    bulkButton.focus();
    // Apply the phase transition before a delayed blur callback could run.
    unfocusedRender.rerender(<StudentBuzzerActivity view={ended} {...props} />);
    expect(screen.getByRole("heading", { name: "搶答結果" })).not.toHaveFocus();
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
        { questionNumber: "1", text: "題目一", displayOrder: 1, groupNumber: null, ownAnswer: { questionNumber: "1", answer: "已送答案", status: "submitted" }, canEdit: false, canSubmit: false, canRecall: true, returned: false },
        { questionNumber: "2", text: "題目二", displayOrder: 2, groupNumber: null, ownAnswer: { questionNumber: "2", answer: "被退回", status: "returned" }, canEdit: false, canSubmit: false, canRecall: false, returned: true },
      ],
    });
    const { rerender } = render(<StudentBuzzerActivity view={submitted} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={refresh} />);
    expect(screen.getByLabelText("第 2 題答案")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "送出本題" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "收回並編輯" }));
    await waitFor(() => expect(recall).toHaveBeenCalledWith(pageId, "round-1", "1", "activity-1"));
    await waitFor(() => expect(screen.getByLabelText("第 1 題答案")).toHaveValue("已送答案"));
    expect(screen.getByLabelText("第 1 題答案")).toBeEnabled();
    expect(screen.getByLabelText("第 1 題答案").closest("article")).toHaveTextContent("已收回，可修改後再送出");
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender(<StudentBuzzerActivity view={submitted} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={refresh} />);
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("已送答案");
    expect(screen.getByLabelText("第 1 題答案")).toBeEnabled();
    fireEvent.change(screen.getByLabelText("第 1 題答案"), { target: { value: "收回後修改" } });
    rerender(<StudentBuzzerActivity view={liveView({
      revision: "recalled",
      questions: [
        { questionNumber: "1", text: "題目一", displayOrder: 1, groupNumber: null, ownAnswer: { questionNumber: "1", answer: null, status: "recalled" }, canEdit: true, canSubmit: true, canRecall: false, returned: false },
        { questionNumber: "2", text: "題目二", displayOrder: 2, groupNumber: null, ownAnswer: { questionNumber: "2", answer: "被退回", status: "returned" }, canEdit: false, canSubmit: false, canRecall: false, returned: true },
      ],
    })} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={refresh} />);
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("收回後修改");
    expect(screen.getByLabelText("第 1 題答案")).toBeEnabled();
    rerender(<StudentBuzzerActivity view={liveView({
      revision: "returned-after-recall",
      questions: [
        { questionNumber: "1", text: "題目一", displayOrder: 1, groupNumber: null, ownAnswer: { questionNumber: "1", answer: "老師退回的答案", status: "returned" }, canEdit: false, canSubmit: false, canRecall: false, returned: true },
        { questionNumber: "2", text: "題目二", displayOrder: 2, groupNumber: null, ownAnswer: { questionNumber: "2", answer: "被退回", status: "returned" }, canEdit: false, canSubmit: false, canRecall: false, returned: true },
      ],
    })} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={refresh} />);
    expect(screen.getByLabelText("第 1 題答案")).toHaveValue("老師退回的答案");
    expect(screen.getByLabelText("第 1 題答案")).toBeDisabled();
  });

  it("accepts the server's 2,000-code-point limit for a single trimmed supplementary-character answer", async () => {
    const user = userEvent.setup();
    const submit = vi.spyOn(buzzerActivityApi, "submit").mockResolvedValue({ results: [{ questionNumber: "1", status: "accepted" }] });
    render(<StudentBuzzerActivity view={liveView()} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    const answer = ` \n${"😀".repeat(2_000)}\n `;
    const input = screen.getByLabelText("第 1 題答案") as HTMLTextAreaElement;
    expect(input).not.toHaveAttribute("maxLength");
    fireEvent.change(input, { target: { value: answer } });
    await user.click(screen.getAllByRole("button", { name: "送出本題" })[0]!);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith(pageId, "round-1", expect.objectContaining({ answers: [{ questionNumber: "1", answer }] }));
  });

  it("rejects a single answer above 2,000 Unicode code points before submission", async () => {
    const user = userEvent.setup();
    const submit = vi.spyOn(buzzerActivityApi, "submit");
    render(<StudentBuzzerActivity view={liveView()} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("第 1 題答案"), { target: { value: "😀".repeat(2_001) } });
    await user.click(screen.getAllByRole("button", { name: "送出本題" })[0]!);
    expect(await screen.findByRole("alert")).toHaveTextContent("每題答案需為 1 到 2,000 個字元。");
    expect(submit).not.toHaveBeenCalled();
  });

  it("accepts a batch whose trimmed answers are each within 2,000 Unicode code points", async () => {
    const user = userEvent.setup();
    const submit = vi.spyOn(buzzerActivityApi, "submit").mockResolvedValue({
      results: [{ questionNumber: "1", status: "accepted" }, { questionNumber: "2", status: "accepted" }],
    });
    render(<StudentBuzzerActivity view={liveView()} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    const firstAnswer = ` \n${"😀".repeat(2_000)}\n `;
    const secondAnswer = `\n${"字".repeat(1_999)}\n`;
    fireEvent.change(screen.getByLabelText("第 1 題答案"), { target: { value: firstAnswer } });
    fireEvent.change(screen.getByLabelText("第 2 題答案"), { target: { value: secondAnswer } });
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith(pageId, "round-1", expect.objectContaining({ answers: [
      { questionNumber: "1", answer: firstAnswer },
      { questionNumber: "2", answer: secondAnswer },
    ] }));
  });

  it("blocks the entire batch when one trimmed answer exceeds 2,000 Unicode code points", async () => {
    const user = userEvent.setup();
    const submit = vi.spyOn(buzzerActivityApi, "submit");
    render(<StudentBuzzerActivity view={liveView()} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("第 1 題答案"), { target: { value: "合格\n答案" } });
    fireEvent.change(screen.getByLabelText("第 2 題答案"), { target: { value: ` \n${"😀".repeat(2_001)}\n ` } });
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("每題答案需為 1 到 2,000 個字元。");
    expect(submit).not.toHaveBeenCalled();
  });

  it("ignores a deferred submit receipt after switching to a new activity and preserves its draft", async () => {
    const user = userEvent.setup();
    const oldResult = deferred<Awaited<ReturnType<typeof buzzerActivityApi.submit>>>();
    const currentResult = deferred<Awaited<ReturnType<typeof buzzerActivityApi.submit>>>();
    const submit = vi.spyOn(buzzerActivityApi, "submit")
      .mockReturnValueOnce(oldResult.promise)
      .mockReturnValueOnce(currentResult.promise);
    const refresh = vi.fn();
    const props = { pageId, groupCode: "G01", recovering: false, refreshMessage: null, onRefresh: refresh };
    const { rerender } = render(<StudentBuzzerActivity view={liveView()} {...props} />);
    await user.type(screen.getByLabelText("第 1 題答案"), "舊活動答案");
    await user.click(screen.getAllByRole("button", { name: "送出本題" })[0]!);
    expect(submit).toHaveBeenCalledTimes(1);

    const nextView = liveView({ id: "activity-new", roundId: "round-new", revision: "new-revision" });
    rerender(<StudentBuzzerActivity view={nextView} {...props} />);
    const nextInput = screen.getByLabelText("第 1 題答案");
    await user.type(nextInput, "新活動草稿");
    await waitFor(() => expect(loadStudentDraft(pageId, "activity-new", "round-new")?.answersByQuestion["1"]).toBe("新活動草稿"));
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));
    expect(submit).toHaveBeenCalledTimes(2);
    nextInput.focus();

    await act(async () => {
      oldResult.resolve({ results: [{ questionNumber: "1", status: "accepted" }] });
      await oldResult.promise;
    });
    expect(nextInput).toHaveValue("新活動草稿");
    expect(nextInput).toBeEnabled();
    expect(nextInput).toHaveFocus();
    expect(screen.getByRole("button", { name: "一次送出所有已填答案" })).toBeDisabled();
    expect(nextInput.closest("article")).toHaveTextContent("尚未送出");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
    expect(loadStudentDraft(pageId, "activity-new", "round-new")?.answersByQuestion["1"]).toBe("新活動草稿");

    await act(async () => {
      currentResult.resolve({ results: [{ questionNumber: "1", status: "rejected", code: "ANSWER_ALREADY_SUBMITTED", error: "請重新確認狀態。" }] });
      await currentResult.promise;
    });
    expect(nextInput).toHaveValue("新活動草稿");
    expect(nextInput).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent("請重新確認狀態。");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores a deferred recall completion after switching to a new activity and preserves its draft", async () => {
    const user = userEvent.setup();
    const result = deferred<void>();
    const currentSubmitResult = deferred<Awaited<ReturnType<typeof buzzerActivityApi.submit>>>();
    const recall = vi.spyOn(buzzerActivityApi, "recall").mockReturnValue(result.promise);
    const submit = vi.spyOn(buzzerActivityApi, "submit").mockReturnValue(currentSubmitResult.promise);
    const refresh = vi.fn();
    const props = { pageId, groupCode: "G01", recovering: false, refreshMessage: null, onRefresh: refresh };
    const oldView = liveView({
      questions: [
        { questionNumber: "1", text: "舊題目", displayOrder: 1, groupNumber: null, ownAnswer: { questionNumber: "1", answer: "舊活動已送答案", status: "submitted" }, canEdit: false, canSubmit: false, canRecall: true, returned: false },
      ],
    });
    const { rerender } = render(<StudentBuzzerActivity view={oldView} {...props} />);
    await user.click(screen.getByRole("button", { name: "收回並編輯" }));
    expect(recall).toHaveBeenCalledTimes(1);

    const nextView = liveView({ id: "activity-new", roundId: "round-new", revision: "new-revision" });
    rerender(<StudentBuzzerActivity view={nextView} {...props} />);
    const nextInput = screen.getByLabelText("第 1 題答案");
    await user.type(nextInput, "新活動草稿");
    await waitFor(() => expect(loadStudentDraft(pageId, "activity-new", "round-new")?.answersByQuestion["1"]).toBe("新活動草稿"));
    await user.click(screen.getByRole("button", { name: "一次送出所有已填答案" }));
    expect(submit).toHaveBeenCalledTimes(1);
    nextInput.focus();

    await act(async () => {
      result.resolve();
      await result.promise;
    });
    expect(nextInput).toHaveValue("新活動草稿");
    expect(nextInput).toBeEnabled();
    expect(nextInput).toHaveFocus();
    expect(screen.getByRole("button", { name: "一次送出所有已填答案" })).toBeDisabled();
    expect(nextInput.closest("article")).toHaveTextContent("尚未送出");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
    expect(loadStudentDraft(pageId, "activity-new", "round-new")?.answersByQuestion["1"]).toBe("新活動草稿");

    await act(async () => {
      currentSubmitResult.resolve({ results: [{ questionNumber: "1", status: "rejected", code: "ANSWER_ALREADY_SUBMITTED", error: "請重新確認狀態。" }] });
      await currentSubmitResult.promise;
    });
    expect(nextInput).toHaveValue("新活動草稿");
    expect(nextInput).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent("請重新確認狀態。");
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
