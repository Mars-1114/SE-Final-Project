// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import GuidedNotesCurrentPanel from "../../../src/client/components/GuidedNotesCurrentPanel.js";
import type { GuidedNotesCurrentStateDto } from "../../../src/shared/guided-notes-contracts.js";

const state: GuidedNotesCurrentStateDto = {
  revision: "revision-shown",
  currentNote: {
    id: "note-1", name: "單元一", sourceTitle: "來源教材", importedAt: "now", questionCount: 2,
    questions: [{ number: "2", text: "第二題文字" }, { number: "10", text: "第十題文字" }],
  },
};

describe("Guided Notes management controls", () => {
  it("captures the displayed note revision when renaming", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    render(<GuidedNotesCurrentPanel state={state} busy={false} onRename={onRename} onDeleteQuestions={vi.fn()} onDeleteCurrent={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "重新命名" }));
    const input = screen.getByLabelText("新名稱");
    await user.clear(input);
    await user.type(input, "新名稱");
    await user.click(screen.getByRole("button", { name: "儲存名稱" }));
    expect(onRename).toHaveBeenCalledWith("note-1", "revision-shown", "新名稱");
  });

  it("shows target count, preserves original numbers and confirms only selected questions", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<GuidedNotesCurrentPanel state={state} busy={false} onRename={vi.fn()} onDeleteQuestions={onDelete} onDeleteCurrent={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "刪除題目" }));
    expect(screen.getByText("單元一 · 選取 0 題")).toBeInTheDocument();
    await user.click(screen.getByLabelText(/第 10 題/));
    expect(screen.getByRole("button", { name: "確認刪除 1 題" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "確認刪除 1 題" }));
    expect(onDelete).toHaveBeenCalledWith("note-1", "revision-shown", ["10"]);
  });

  it("guides away from deleting the final question and cancels without mutation", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<GuidedNotesCurrentPanel state={{ ...state, currentNote: { ...state.currentNote!, questionCount: 1, questions: [state.currentNote!.questions[0]!] } }} busy={false} onRename={vi.fn()} onDeleteQuestions={onDelete} onDeleteCurrent={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "刪除題目" }));
    await user.click(screen.getByLabelText(/第 2 題/));
    expect(screen.getByRole("status")).toHaveTextContent("至少需保留一道題目");
    expect(screen.getByRole("button", { name: "確認刪除 1 題" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation for whole-note deletion and supports cancellation", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const { rerender } = render(<GuidedNotesCurrentPanel state={state} busy={false} onRename={vi.fn()} onDeleteQuestions={vi.fn()} onDeleteCurrent={onDelete} />);
    await user.click(screen.getByRole("button", { name: "刪除整份" }));
    expect(screen.getByText(/將刪除「單元一」及其 2 道題目/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(onDelete).not.toHaveBeenCalled();
    rerender(<GuidedNotesCurrentPanel state={state} busy={false} onRename={vi.fn()} onDeleteQuestions={vi.fn()} onDeleteCurrent={onDelete} />);
    await user.click(screen.getByRole("button", { name: "刪除整份" }));
    await user.click(screen.getByRole("button", { name: "確認刪除整份" }));
    expect(onDelete).toHaveBeenCalledWith("note-1", "revision-shown");
  });

  it("shows a Traditional Chinese empty state without completion grouping", () => {
    render(<GuidedNotesCurrentPanel state={{ revision: "empty", currentNote: null }} busy={false} message="教材暫時無法修改" onRename={vi.fn()} onDeleteQuestions={vi.fn()} onDeleteCurrent={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "目前沒有 Guided Notes" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("教材暫時無法修改");
    expect(screen.queryByText(/已完成|未完成/)).not.toBeInTheDocument();
  });

  it("renders imported markup-like question text as inert text", () => {
    const payload = "<img src=x onerror=alert(1)>";
    const unsafeLookingState = {
      ...state,
      currentNote: { ...state.currentNote!, questions: [{ number: "2", text: payload }], questionCount: 1 },
    };
    render(<GuidedNotesCurrentPanel state={unsafeLookingState} busy={false} onRename={vi.fn()} onDeleteQuestions={vi.fn()} onDeleteCurrent={vi.fn()} />);
    expect(screen.getByText(payload)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
