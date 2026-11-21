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
  return {
    id: "activity-1", revision: "revision-1", phaseRevision: "phase-revision-1",
    guidedNotesName: "長內容教材",
    phase,
    questions: [{ questionNumber: "1", text: "長題目內容 ".repeat(80), displayOrder: 1, used: ended || live, selected: live }],
    usedQuestionNumbers: live || ended ? ["1"] : [],
    currentRoundId: live ? "round-1" : null,
    rounds: live || ended ? [{
      id: "round-1", questionNumbers: ["1"], durationMinutes: 1,
      status: live ? (phase === "paused" ? "paused" : "running") : "ended",
      clock: { remainingTimeMs: 10_000, projectionFloorMs: 10_000, projectedAt: Date.now(), storageBlocked: false },
      submittedGroupCounts: { "1": 1 },
      submissions: [{
        id: "submission-1", groupCode: "G01", questionNumber: "1", answer: "長答案內容 ".repeat(300),
        receivedAt: "2026-11-20T00:00:01.000Z", remainingTimeAtReceiveMs: 8_000,
        successfulCountSnapshot: 0, rank: 1, status: "submitted",
      }],
      winners: [{ questionNumber: "1", answer: "長答案內容 ".repeat(300), groupCode: "G01" }],
    }] : [],
    summary: {
      questions: [{ questionNumber: "1", answerCount: 1, groupCount: 1, groupDenominator: 2, ratePercent: 50, winner: { questionNumber: "1", answer: "長答案內容 ".repeat(300), groupCode: "G01" } }],
      answerCount: ended ? 1 : 0, questionCount: ended ? 1 : 0, groupDenominator: 2, overallRatePercent: ended ? 50 : 0,
    },
  } as TeacherActivityRecordDto;
}

afterEach(() => cleanup());

describe("buzzer activity overflow regions", () => {
  it.each(phases)("keeps the teacher %s content in a keyboard-focusable internal scroll region", (phase) => {
    render(<TeacherBuzzerActivity activity={teacherActivity(phase)} pageId={pageId} recovering={false} refreshMessage={null} onRefresh={() => undefined} />);
    const region = screen.getByRole("region", { name: "搶答活動控制與結果" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.className).toContain("overflow-y-auto");
    expect(region.className).toContain("min-h-0");
    if (phase === "preparing") expect(screen.getByText(/長題目內容/)).toBeInTheDocument();
    if (phase === "rushing" || phase === "paused" || phase === "round-ended" || phase === "finished") {
      expect(screen.getAllByText(/長答案內容/).length).toBeGreaterThan(0);
    }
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
          questions: [{ questionNumber: "1", text: "長題目內容 ".repeat(80), displayOrder: 1, ownAnswer: null, canEdit: true, canSubmit: true, canRecall: false, returned: false }],
        },
      };
      const rendered = render(<StudentBuzzerActivity view={view} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={() => undefined} />);
      const region = screen.getByRole("region", { name: "本輪搶答題目與答案" });
      expect(region).toHaveAttribute("tabindex", "0");
      expect(region.className).toContain("overflow-y-auto");
      expect(screen.getByLabelText("第 1 題答案")).toBeInTheDocument();
      rendered.unmount();
    }

    const ended = {
      role: "student" as const,
      activity: { id: "activity-1", revision: "ended", phase: "finished" as const, questions: [{ questionNumber: "1", text: "長題目內容", displayOrder: 1, winner: { questionNumber: "1", answer: "長答案內容 ".repeat(300), groupCode: "G02" } }] },
    };
    render(<StudentBuzzerActivity view={ended} pageId={pageId} groupCode="G01" recovering={false} refreshMessage={null} onRefresh={() => undefined} />);
    const results = screen.getByRole("region", { name: "搶答成功答案與組別" });
    expect(results).toHaveAttribute("tabindex", "0");
    expect(results.className).toContain("overflow-y-auto");
    expect(screen.getByText("G02 搶答成功")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
