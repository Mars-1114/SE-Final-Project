import { describe, expect, it } from "vitest";
import { ClassroomMutationCoordinator } from "../../../src/server/classroom-mutation-coordinator.js";
import { ActivityClock, recoverRunningRounds } from "../../../src/server/buzzer-activity/activity-clock.js";
import { createBuzzerActivity, createRound } from "../../../src/server/buzzer-activity/activity-model.js";
import type { ClassroomAggregate } from "../../../src/server/guided-notes/encrypted-guided-notes-store.js";
import { makeClassroomAggregate, makeGuidedNotesFixture } from "./buzzer-activity-fixtures.js";

describe("ActivityClock", () => {
  it("advances monotonically only to the positive floor and freezes until a checkpoint commits", () => {
    let monotonic = 100;
    let wall = 10_000;
    const clock = new ActivityClock({
      nowMonotonic: () => monotonic,
      nowWall: () => wall,
      tickIntervalMs: 60_000,
    });
    clock.start("round-1", 20_000);
    monotonic += 4_000;
    wall += 4_000;
    expect(clock.snapshot("round-1")).toMatchObject({ remainingTimeMs: 16_000, projectionFloorMs: 15_000, storageBlocked: false });
    expect(clock.checkpointDue("round-1")).toBe(true);
    expect(clock.sampleForCheckpoint("round-1")).toBe(16_000);
    monotonic += 1_000;
    wall += 1_000;
    expect(clock.snapshot("round-1")).toMatchObject({ remainingTimeMs: 15_000, projectionFloorMs: 15_000, storageBlocked: true });
    clock.checkpointFailed("round-1");
    monotonic += 1_000;
    wall += 1_000;
    expect(clock.snapshot("round-1")?.remainingTimeMs).toBe(15_000);
    expect(clock.checkpointDue("round-1")).toBe(true);
    expect(clock.sampleForCheckpoint("round-1")).toBe(15_000);
    clock.checkpointFailed("round-1");
    monotonic += 1_000;
    expect(clock.snapshot("round-1")?.remainingTimeMs).toBe(15_000);
    clock.checkpointCommitted("round-1", 15_000);
    expect(clock.snapshot("round-1")).toMatchObject({ remainingTimeMs: 15_000, projectionFloorMs: 10_000, storageBlocked: false });
    clock.dispose();
  });

  it("uses an inclusive zero deadline and reports the receive-time sample", () => {
    let monotonic = 0;
    const clock = new ActivityClock({ nowMonotonic: () => monotonic, nowWall: () => 50_000, tickIntervalMs: 60_000 });
    clock.start("round-2", 1_000);
    monotonic = 1_000;
    expect(clock.snapshotAt("round-2", 1_000)).toMatchObject({ remainingTimeMs: 0, projectionFloorMs: 0, projectedAt: 50_000 });
    expect(clock.deadlineAt("round-2")).toBe(1_000);
    monotonic = 1_001;
    expect(clock.snapshotAt("round-2", 1_000)?.remainingTimeMs).toBe(0);
    clock.dispose();
  });

  it("preserves elapsed progress when a delayed checkpoint commits", () => {
    let monotonic = 0;
    const clock = new ActivityClock({ nowMonotonic: () => monotonic, tickIntervalMs: 60_000 });
    clock.start("delayed-round", 20_000);
    monotonic = 4_000;
    const sampled = clock.sampleForCheckpoint("delayed-round");
    expect(sampled).toBe(16_000);

    monotonic = 6_000;
    expect(clock.snapshot("delayed-round")).toMatchObject({ remainingTimeMs: 15_000, storageBlocked: true });
    clock.checkpointCommitted("delayed-round", sampled!);
    expect(clock.snapshot("delayed-round")).toMatchObject({ remainingTimeMs: 15_000, projectionFloorMs: 10_000, storageBlocked: false });

    monotonic = 7_000;
    expect(clock.snapshot("delayed-round")?.remainingTimeMs).toBe(14_000);
    clock.dispose();
  });

  it("does not hold or block an expired clock when its floor is zero", () => {
    let monotonic = 0;
    const clock = new ActivityClock({ nowMonotonic: () => monotonic, tickIntervalMs: 60_000 });
    clock.start("zero-floor-round", 4_000);
    monotonic = 5_000;
    expect(clock.snapshot("zero-floor-round")).toMatchObject({ remainingTimeMs: 0, projectionFloorMs: 0, storageBlocked: false });
    clock.checkpointFailed("zero-floor-round");
    expect(clock.snapshotAt("zero-floor-round", 4_000)).toMatchObject({ remainingTimeMs: 0, storageBlocked: false });
    clock.dispose();
  });

  it("recovers only the current running round to its saved checkpoint and leaves archives untouched", async () => {
    const aggregate = makeClassroomAggregate() as ClassroomAggregate;
    const active = createBuzzerActivity(makeGuidedNotesFixture(1), 1_000);
    const started = createRound(active, ["1"], 1, 2_000);
    const archived = {
      ...started.activity,
      id: "archived-activity",
      phase: "rushing" as const,
      currentRoundId: started.round.id,
    };
    aggregate.currentActivityId = started.activity.id;
    aggregate.activities = [started.activity, archived];
    let saved: ClassroomAggregate | undefined;
    const store = {
      async readAggregate() { return structuredClone(aggregate); },
      async saveAggregate(next: ClassroomAggregate) { saved = structuredClone(next); },
    };
    await recoverRunningRounds(store as never, new ClassroomMutationCoordinator(), () => 90_000);
    expect(saved?.currentActivityId).toBe(started.activity.id);
    const current = saved?.activities.find((item) => (item as { id: string }).id === started.activity.id) as typeof started.activity;
    const prior = saved?.activities.find((item) => (item as { id: string }).id === "archived-activity") as typeof archived;
    expect(current.phase).toBe("paused");
    expect(current.phaseRevision).not.toBe(started.activity.phaseRevision);
    expect(current.rounds[0]).toMatchObject({ remainingAtCheckpointMs: 60_000, status: "paused", checkpointedAt: new Date(90_000).toISOString() });
    expect(prior.phase).toBe("rushing");
    expect(prior.rounds[0]?.status).toBe("running");
  });

  it("keeps an already paused round's checkpoint exact during recovery", async () => {
    const aggregate = makeClassroomAggregate() as ClassroomAggregate;
    const active = createBuzzerActivity(makeGuidedNotesFixture(1), 1_000);
    const started = createRound(active, ["1"], 1, 2_000);
    const pausedActivity = {
      ...started.activity,
      phase: "paused" as const,
      rounds: [{ ...started.round, status: "paused" as const, remainingAtCheckpointMs: 37_125 }],
    };
    aggregate.currentActivityId = pausedActivity.id;
    aggregate.activities = [pausedActivity];
    let writes = 0;
    const store = {
      async readAggregate() { return structuredClone(aggregate); },
      async saveAggregate() { writes += 1; },
    };
    await recoverRunningRounds(store as never, new ClassroomMutationCoordinator(), () => 90_000);
    expect(writes).toBe(0);
    expect((aggregate.activities[0] as typeof pausedActivity).rounds[0]?.remainingAtCheckpointMs).toBe(37_125);
  });
});
