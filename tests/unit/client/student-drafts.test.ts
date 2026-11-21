// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  clearAllStudentDrafts,
  clearStudentDraft,
  clearStudentDraftsForPage,
  loadStudentDraft,
  saveStudentDraft,
} from "../../../src/client/buzzer-activity/student-drafts.js";

afterEach(() => window.sessionStorage.clear());

describe("page-scoped student drafts", () => {
  it("restores only an exact page, activity and round namespace", () => {
    saveStudentDraft({ pageId: "page-a", activityId: "activity-a", roundId: "round-1", answersByQuestion: { "1": "草稿一" } });
    saveStudentDraft({ pageId: "page-a", activityId: "activity-a", roundId: "round-2", answersByQuestion: { "1": "另一輪" } });
    saveStudentDraft({ pageId: "page-b", activityId: "activity-a", roundId: "round-1", answersByQuestion: { "1": "複製頁" } });
    expect(loadStudentDraft("page-a", "activity-a", "round-1")?.answersByQuestion).toEqual({ "1": "草稿一" });
    expect(loadStudentDraft("page-a", "activity-b", "round-1")).toBeNull();
    expect(loadStudentDraft("page-b", "activity-a", "round-1")?.answersByQuestion).toEqual({ "1": "複製頁" });
  });

  it("clears only the matching round, page on logout or all drafts for a different device session", () => {
    saveStudentDraft({ pageId: "page-a", activityId: "activity-a", roundId: "round-1", answersByQuestion: { "1": "草稿一" } });
    saveStudentDraft({ pageId: "page-a", activityId: "activity-a", roundId: "round-2", answersByQuestion: { "2": "草稿二" } });
    saveStudentDraft({ pageId: "page-b", activityId: "activity-a", roundId: "round-1", answersByQuestion: { "1": "其他頁" } });
    clearStudentDraft("page-a", "activity-a", "round-1");
    expect(loadStudentDraft("page-a", "activity-a", "round-1")).toBeNull();
    expect(loadStudentDraft("page-a", "activity-a", "round-2")).not.toBeNull();
    clearStudentDraftsForPage("page-a");
    expect(loadStudentDraft("page-a", "activity-a", "round-2")).toBeNull();
    expect(loadStudentDraft("page-b", "activity-a", "round-1")).not.toBeNull();
    clearAllStudentDrafts();
    expect(window.sessionStorage.length).toBe(0);
  });

  it("discards malformed stored drafts without reading them into a live page", () => {
    window.sessionStorage.setItem(
      "buzzer-activity-draft:page-a:activity-a:round-1",
      JSON.stringify({ pageId: "page-a", activityId: "wrong", roundId: "round-1", answersByQuestion: { "bad": "答案" } }),
    );
    expect(loadStudentDraft("page-a", "activity-a", "round-1")).toBeNull();
  });
});
