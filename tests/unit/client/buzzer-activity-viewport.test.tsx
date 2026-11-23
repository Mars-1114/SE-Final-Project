// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import StudentBuzzerActivity from "../../../src/client/components/StudentBuzzerActivity.js";
import TeacherBuzzerActivity from "../../../src/client/components/TeacherBuzzerActivity.js";
import type { TeacherActivityRecordDto } from "../../../src/shared/buzzer-activity-contracts.js";

const pageId = "11111111-1111-4111-8111-111111111111";
const phases = ["preparing", "rushing", "paused", "round-ended", "finished"] as const;

function teacherActivity(phase: TeacherActivityRecordDto["phase"]): TeacherActivityRecordDto {
  const live = phase === "rushing" || phase === "paused";
  const ended = phase === "round-ended" || phase === "finished";
  const questionNumbers = Array.from({ length: 20 }, (_, index) => String(index + 1));
  const answer = "長答案內容 ".repeat(300);
  return {
    id: "activity-1", revision: "revision-1", phaseRevision: "phase-revision-1",
    guidedNotesName: "長內容教材",
    phase,
    questions: questionNumbers.map((questionNumber, index) => ({ questionNumber, text: "長題目內容 ".repeat(80), displayOrder: index + 1, groupNumber: null, used: ended || live, selected: live && index === 0 })),
    usedQuestionNumbers: live || ended ? questionNumbers : [],
    currentRoundId: live ? "round-1" : null,
    rounds: live || ended ? [{
      id: "round-1", questionNumbers, durationMinutes: 1,
      status: live ? (phase === "paused" ? "paused" : "running") : "ended",
      clock: { remainingTimeMs: 10_000, projectionFloorMs: 10_000, projectedAt: Date.now(), storageBlocked: false },
      submittedGroupCounts: Object.fromEntries(questionNumbers.map((questionNumber) => [questionNumber, 2])),
      submissions: questionNumbers.flatMap((questionNumber, index) => [
        { id: "submission-" + index + "-1", groupCode: "G01", questionNumber, answer, receivedAt: "2026-11-20T00:00:01.000Z", remainingTimeAtReceiveMs: 8_000, successfulCountSnapshot: 0, rank: 1, status: "submitted" },
        { id: "submission-" + index + "-2", groupCode: "G02", questionNumber, answer, receivedAt: "2026-11-20T00:00:02.000Z", remainingTimeAtReceiveMs: 7_000, successfulCountSnapshot: 0, rank: 2, status: "submitted" },
      ]),
      winners: questionNumbers.map((questionNumber) => ({ questionNumber, answer, groupCode: "G01" })),
    }] : [],
    summary: {
      questions: questionNumbers.map((questionNumber) => ({ questionNumber, answerCount: 2, groupCount: 2, groupDenominator: 2, ratePercent: 100, winner: { questionNumber, answer, groupCode: "G01" } })),
      answerCount: ended ? 40 : 0, questionCount: ended ? 20 : 0, groupDenominator: 2, overallRatePercent: ended ? 100 : 0,
    },
  } as TeacherActivityRecordDto;
}

afterEach(() => cleanup());

describe("buzzer activity overflow regions", () => {
  it.each(phases)("keeps the teacher %s content in a keyboard-focusable internal scroll region", (phase) => {
    render(<TeacherBuzzerActivity activity={teacherActivity(phase)} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={() => undefined} />);
    const navigation = screen.getByRole("region", { name: "題目導覽" });
    const detail = screen.getByRole("region", { name: "題目內容與答案明細" });
    for (const region of [navigation, detail]) {
      expect(region).toHaveAttribute("tabindex", "0");
      expect(region.className).toContain("overflow-y-auto");
      expect(region.className).toContain("min-h-0");
    }
    if (phase === "preparing") expect(screen.getByRole("checkbox", { name: "選擇第 20 題" })).toBeInTheDocument();
    else expect(screen.getByRole("button", { name: /第 1 輪 · 第 20 題/ })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "題目導覽" })).not.toContainElement(screen.getByRole("region", { name: "題目內容與答案明細" }));
    if (phase === "preparing") {
      expect(screen.getByRole("button", { name: "開始搶答" }).closest('[aria-label="準備階段控制"]')).not.toBeNull();
      expect(screen.getByText(/長題目內容/)).toBeInTheDocument();
    }
    if (phase === "rushing" || phase === "paused" || phase === "round-ended" || phase === "finished") {
      expect(screen.getAllByText(/長答案內容/).length).toBeGreaterThan(0);
    }
    if (phase === "rushing") expect(screen.getByRole("button", { name: "暫停" }).closest('[aria-label="本輪控制"]')).not.toBeNull();
    if (phase === "paused") expect(screen.getByRole("button", { name: "繼續搶答" }).closest('[aria-label="本輪控制"]')).not.toBeNull();
    if (phase === "round-ended") expect(screen.getByRole("button", { name: "返回準備階段" })).toBeInTheDocument();
  });

  it("keeps student waiting, rushing, paused, and ended views phase-scoped and scrollable", () => {
    const waiting = { role: "student" as const, activity: { id: "activity-1", revision: "prep", phase: "preparing" as const, waitMessage: "老師正在準備題目。" } };
    const { unmount } = render(<StudentBuzzerActivity view={waiting} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={() => undefined} />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    unmount();

    for (const phase of ["rushing", "paused"] as const) {
      const view = {
        role: "student" as const,
        activity: {
          id: "activity-1", revision: phase, phase, roundId: "round-1",
          clock: { remainingTimeMs: 10_000, projectionFloorMs: 10_000, projectedAt: Date.now(), storageBlocked: false },
          questions: [
            { questionNumber: "1", text: "長題目內容 ".repeat(80), displayOrder: 1, groupNumber: "1", ownAnswer: null, canEdit: true, canSubmit: phase === "rushing", canRecall: false, returned: false },
            { questionNumber: "2", text: "第二個長題目內容 ".repeat(80), displayOrder: 2, groupNumber: "1", ownAnswer: null, canEdit: true, canSubmit: phase === "rushing", canRecall: false, returned: false },
          ],
        },
      };
      const rendered = render(<StudentBuzzerActivity view={view} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={() => undefined} />);
      const region = screen.getByRole("region", { name: "本輪搶答題目與答案" });
      expect(region).toHaveAttribute("tabindex", "0");
      expect(region.className).toContain("overflow-y-auto");
      expect(region.closest("section")).toHaveClass("h-full", "min-h-0");
      expect(screen.getByLabelText("第 1 題答案")).toBeInTheDocument();
      expect(screen.getByLabelText("第 2 題答案")).toBeInTheDocument();
      const groupCard = screen.getByRole("article", { name: "題組 1" });
      expect(groupCard).toHaveTextContent("第二個長題目內容");
      expect(groupCard.className).toContain("p-4");
      rendered.unmount();
    }

    for (const phase of ["round-ended", "finished"] as const) {
      const ended = {
        role: "student" as const,
        activity: { id: "activity-1", revision: phase, phase, questions: [{ questionNumber: "1", text: "長題目內容", displayOrder: 1, groupNumber: null, winner: { questionNumber: "1", answer: "長答案內容 ".repeat(300), groupCode: "G02" }, ownAnswer: null }] },
      };
      const resultView = render(<StudentBuzzerActivity view={ended} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={() => undefined} />);
      const results = screen.getByRole("region", { name: "搶答成功答案與組別" });
      expect(results).toHaveAttribute("tabindex", "0");
      expect(results.className).toContain("overflow-y-auto");
      expect(screen.getByText("G02 搶答成功")).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      resultView.unmount();
    }
  });
});
