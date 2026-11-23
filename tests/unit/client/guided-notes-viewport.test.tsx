// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import ImportGuidedNotesForm from "../../../src/client/components/ImportGuidedNotesForm.js";
import GuidedNotesCurrentPanel from "../../../src/client/components/GuidedNotesCurrentPanel.js";
import type { GuidedNotesCurrentStateDto, GuidedNotesFormatError } from "../../../src/shared/guided-notes-contracts.js";

const longText = "長題目內容".repeat(100);
const noteState: GuidedNotesCurrentStateDto = {
  revision: "rev",
  currentNote: {
    id: "note", name: "長教材", sourceTitle: "來源", importedAt: "now", questionCount: 2,
    questions: [{ number: "1", text: longText, groupNumber: null }, { number: "20", text: longText, groupNumber: null }],
  },
};

describe("Guided Notes internal overflow and viewport structure", () => {
  it("keeps long, located format errors in a focusable internal region", () => {
    const errors: GuidedNotesFormatError[] = Array.from({ length: 30 }, (_, index) => ({
      worksheetTitle: `非常長的工作表名稱 ${index}`,
      cellAddress: `AA${index + 1}`,
      questionNumber: String(index + 1),
      reason: longText,
      correctionHint: longText,
    }));
    const { container } = render(<ImportGuidedNotesForm busy={false} errors={errors} onValidate={vi.fn()} />);
    const errorRegion = screen.getByLabelText("格式錯誤清單");
    expect(errorRegion).toHaveAttribute("tabIndex", "0");
    expect(errorRegion).toHaveClass("overflow-y-auto");
    expect(container.querySelector("main")).toBeNull();
    expect(screen.getByText(/非常長的工作表名稱 29/)).toBeInTheDocument();
  });

  it("keeps long question lists and management selections in keyboard-operable internal regions", async () => {
    const user = userEvent.setup();
    const { container } = render(<GuidedNotesCurrentPanel state={noteState} busy={false} onRename={vi.fn()} onDeleteQuestions={vi.fn()} onDeleteCurrent={vi.fn()} />);
    const list = screen.getByLabelText("題目清單");
    expect(list).toHaveAttribute("tabIndex", "0");
    expect(list).toHaveClass("overflow-y-auto");
    expect(container.querySelector("main")).toBeNull();
    expect(screen.getAllByText(longText)).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "刪除題目" }));
    const selectionRegion = screen.getByLabelText("題目選擇清單");
    expect(selectionRegion).toHaveAttribute("tabIndex", "0");
    expect(selectionRegion).toHaveClass("overflow-y-auto");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
