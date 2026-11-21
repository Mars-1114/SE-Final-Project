// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BuzzerActivityChangedEvent } from "../../../src/shared/buzzer-activity-contracts.js";
import {
  ACTIVITY_REFRESH_MESSAGE,
  ActivityViewRefreshController,
  type ActivityRefreshState,
} from "../../../src/client/buzzer-activity/activity-events.js";
import type { BuzzerActivityView } from "../../../src/client/api/buzzer-activity-api.js";

const teacherView = (revision: string, phase: "preparing" | "rushing" | "paused" = "preparing"): BuzzerActivityView => ({
  role: "teacher",
  activity: {
    id: "activity-1",
    revision,
    phaseRevision: "phase-" + revision,
    guidedNotesName: "合成學習單",
    phase,
    questions: [],
    usedQuestionNumbers: [],
    currentRoundId: null,
    rounds: [],
    summary: { questions: [], answerCount: 0, questionCount: 0, groupDenominator: 2, overallRatePercent: 0 },
  },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function hint(revision: string, activityId = "activity-1"): BuzzerActivityChangedEvent {
  return { activityId, revision };
}

afterEach(() => vi.useRealTimers());

describe("ActivityViewRefreshController", () => {
  it("retires a hung transport at 800 ms, retries at 250 ms, and ignores its late result", async () => {
    vi.useFakeTimers();
    const reads: Array<{ signal: AbortSignal; response: ReturnType<typeof deferred<BuzzerActivityView>> }> = [];
    const states: ActivityRefreshState[] = [];
    const controller = new ActivityViewRefreshController({
      read: (signal) => {
        const response = deferred<BuzzerActivityView>();
        reads.push({ signal, response });
        return response.promise;
      },
      onState: (state) => states.push(state),
    });
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveLength(1);
    reads[0]!.response.resolve(teacherView("authorized"));
    await vi.advanceTimersByTimeAsync(0);
    controller.refreshAfterMutation();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(799);
    expect(reads).toHaveLength(2);
    expect(reads[1]!.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(reads[1]!.signal.aborted).toBe(true);
    expect(states.at(-1)).toMatchObject({ recovering: true, message: ACTIVITY_REFRESH_MESSAGE, view: teacherView("authorized") });
    await vi.advanceTimersByTimeAsync(249);
    expect(reads).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(reads).toHaveLength(3);
    reads[2]!.response.resolve(teacherView("fresh"));
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toMatchObject({ recovering: false, message: null, view: teacherView("fresh") });
    reads[1]!.response.resolve(teacherView("late"));
    await Promise.resolve();
    expect(states.at(-1)?.view).toEqual(teacherView("fresh"));
    controller.dispose();
  });

  it("preempts a stale view immediately for a changed revision and ignores its late body", async () => {
    vi.useFakeTimers();
    const reads: Array<{ signal: AbortSignal; response: ReturnType<typeof deferred<BuzzerActivityView>> }> = [];
    const states: ActivityRefreshState[] = [];
    const controller = new ActivityViewRefreshController({
      read: (signal) => {
        const response = deferred<BuzzerActivityView>();
        reads.push({ signal, response });
        return response.promise;
      },
      onState: (state) => states.push(state),
    });
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    reads[0]!.response.resolve(teacherView("old"));
    await vi.advanceTimersByTimeAsync(0);
    controller.refreshAfterMutation();
    await vi.advanceTimersByTimeAsync(0);
    controller.hint(hint("new"));
    controller.hint(hint("new"));
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveLength(3);
    expect(reads[1]!.signal.aborted).toBe(true);
    reads[1]!.response.resolve(teacherView("stale"));
    reads[2]!.response.resolve(teacherView("new", "paused"));
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)?.view).toEqual(teacherView("new", "paused"));
    controller.dispose();
  });

  it("coalesces same-revision hints behind a slow current read into one trailing refresh", async () => {
    vi.useFakeTimers();
    const reads: Array<ReturnType<typeof deferred<BuzzerActivityView>>> = [];
    const states: ActivityRefreshState[] = [];
    const controller = new ActivityViewRefreshController({
      read: () => {
        const response = deferred<BuzzerActivityView>();
        reads.push(response);
        return response.promise;
      },
      onState: (state) => states.push(state),
    });
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    reads[0]!.resolve(teacherView("rev-1"));
    await vi.advanceTimersByTimeAsync(0);
    controller.refreshAfterMutation();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveLength(2);
    controller.hint(hint("rev-1"));
    controller.hint(hint("rev-1"));
    await vi.advanceTimersByTimeAsync(600);
    reads[1]!.resolve(teacherView("rev-1", "paused"));
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)?.view).toEqual(teacherView("rev-1", "paused"));
    expect(reads).toHaveLength(3);
    reads[2]!.resolve(teacherView("rev-clock"));
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)?.view).toEqual(teacherView("rev-clock"));
    controller.dispose();
  });

  it("keeps controls recovering after disconnect until a post-reconnect authorized view applies", async () => {
    vi.useFakeTimers();
    const reads: Array<ReturnType<typeof deferred<BuzzerActivityView>>> = [];
    const states: ActivityRefreshState[] = [];
    const controller = new ActivityViewRefreshController({
      read: () => {
        const response = deferred<BuzzerActivityView>();
        reads.push(response);
        return response.promise;
      },
      onState: (state) => states.push(state),
    });
    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    reads[0]!.resolve(teacherView("before"));
    await vi.advanceTimersByTimeAsync(0);
    controller.refreshAfterMutation();
    await vi.advanceTimersByTimeAsync(0);
    controller.connectionLost();
    reads[1]!.resolve(teacherView("while-disconnected"));
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toMatchObject({ recovering: true, message: ACTIVITY_REFRESH_MESSAGE });
    controller.reconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveLength(3);
    reads[2]!.resolve(teacherView("after-reconnect"));
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toMatchObject({ recovering: false, message: null, view: teacherView("after-reconnect") });
    controller.dispose();
  });

  it("cancels the active read and retry timers when a page session is replaced", async () => {
    vi.useFakeTimers();
    const oldReads: Array<{ signal: AbortSignal; response: ReturnType<typeof deferred<BuzzerActivityView>> }> = [];
    const oldStates: ActivityRefreshState[] = [];
    const oldSession = new ActivityViewRefreshController({
      read: (signal) => {
        const response = deferred<BuzzerActivityView>();
        oldReads.push({ signal, response });
        return response.promise;
      },
      onState: (state) => oldStates.push(state),
    });
    oldSession.start();
    await vi.advanceTimersByTimeAsync(0);
    oldSession.dispose();
    expect(oldReads[0]!.signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(oldReads).toHaveLength(1);
    oldReads[0]!.response.resolve(teacherView("old-session"));
    await vi.advanceTimersByTimeAsync(0);
    expect(oldStates.at(-1)).toMatchObject({ view: null, recovering: false });

    const newReads: Array<ReturnType<typeof deferred<BuzzerActivityView>>> = [];
    const newStates: ActivityRefreshState[] = [];
    const newSession = new ActivityViewRefreshController({
      read: () => {
        const response = deferred<BuzzerActivityView>();
        newReads.push(response);
        return response.promise;
      },
      onState: (state) => newStates.push(state),
    });
    newSession.start();
    await vi.advanceTimersByTimeAsync(0);
    newReads[0]!.resolve(teacherView("new-session"));
    await vi.advanceTimersByTimeAsync(0);
    expect(newStates.at(-1)?.view).toEqual(teacherView("new-session"));
    oldSession.dispose();
    expect(newStates.at(-1)?.view).toEqual(teacherView("new-session"));
    newSession.dispose();

    let retryCalls = 0;
    const retrySession = new ActivityViewRefreshController({
      read: async () => {
        retryCalls += 1;
        throw new Error("temporary read failure");
      },
      onState: () => undefined,
    });
    retrySession.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(retryCalls).toBe(1);
    retrySession.dispose();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(retryCalls).toBe(1);
  });
});
