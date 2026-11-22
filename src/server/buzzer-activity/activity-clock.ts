import type { ClassroomMutationCoordinator } from "../classroom-mutation-coordinator.js";
import type { ClassroomAggregatePort } from "./buzzer-activity-service.js";
import { createRevision, type BuzzerActivityRecord, type BuzzerRound } from "./activity-model.js";

export const CHECKPOINT_INTERVAL_MS = 4_000;
export const CHECKPOINT_ADVANCE_LIMIT_MS = 5_000;
export const CHECKPOINT_RETRY_INTERVAL_MS = 1_000;

export interface ActivityClockSnapshot {
  remainingTimeMs: number;
  projectionFloorMs: number;
  projectedAt: number;
  storageBlocked: boolean;
}

interface ClockSegment {
  savedRemainingMs: number;
  segmentStartedAt: number;
  lastCommitAt: number;
  lastAttemptAt: number;
  heldRemainingMs: number | null;
}

export interface ActivityClockOptions {
  nowMonotonic?: () => number;
  nowWall?: () => number;
  onTick?: () => void | Promise<void>;
  tickIntervalMs?: number;
}

/** Monotonic countdown runtime. Durable checkpoints are committed by the shared activity service. */
export class ActivityClock {
  private readonly nowMonotonic: () => number;
  private readonly nowWall: () => number;
  private readonly onTick: () => void | Promise<void>;
  private readonly tickIntervalMs: number;
  private readonly segments = new Map<string, ClockSegment>();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(options: ActivityClockOptions = {}) {
    this.nowMonotonic = options.nowMonotonic ?? (() => performance.now());
    this.nowWall = options.nowWall ?? Date.now;
    this.onTick = options.onTick ?? (() => undefined);
    this.tickIntervalMs = options.tickIntervalMs ?? 250;
  }

  start(roundId: string, remainingMs: number): void {
    const now = this.nowMonotonic();
    this.segments.set(roundId, {
      savedRemainingMs: Math.max(0, Math.floor(remainingMs)),
      segmentStartedAt: now,
      lastCommitAt: now,
      lastAttemptAt: now,
      heldRemainingMs: null,
    });
    this.ensureTimer();
  }

  stop(roundId: string): void {
    this.segments.delete(roundId);
    if (this.segments.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.segments.clear();
  }

  snapshot(roundId: string): ActivityClockSnapshot | undefined {
    const segment = this.segments.get(roundId);
    if (!segment) return undefined;
    const now = this.nowMonotonic();
    const projectionFloorMs = Math.max(0, segment.savedRemainingMs - CHECKPOINT_ADVANCE_LIMIT_MS);
    const elapsed = Math.max(0, now - segment.segmentStartedAt);
    const overdue = now - segment.lastCommitAt >= CHECKPOINT_ADVANCE_LIMIT_MS;
    if (overdue && projectionFloorMs > 0 && segment.heldRemainingMs === null) segment.heldRemainingMs = projectionFloorMs;
    const remainingTimeMs = segment.heldRemainingMs ?? Math.max(projectionFloorMs, segment.savedRemainingMs - elapsed);
    return {
      remainingTimeMs: Math.max(0, Math.floor(remainingTimeMs)),
      projectionFloorMs,
      projectedAt: this.nowWall(),
      storageBlocked: segment.heldRemainingMs !== null,
    };
  }

  snapshotAt(roundId: string, monotonicTimestamp: number): ActivityClockSnapshot | undefined {
    const segment = this.segments.get(roundId);
    if (!segment) return undefined;
    const receivedAt = Math.min(this.nowMonotonic(), monotonicTimestamp);
    const projectionFloorMs = Math.max(0, segment.savedRemainingMs - CHECKPOINT_ADVANCE_LIMIT_MS);
    const elapsed = Math.max(0, receivedAt - segment.segmentStartedAt);
    const overdue = receivedAt - segment.lastCommitAt >= CHECKPOINT_ADVANCE_LIMIT_MS;
    const remaining = overdue
      ? projectionFloorMs
      : Math.max(projectionFloorMs, segment.savedRemainingMs - elapsed);
    return {
      remainingTimeMs: Math.max(0, Math.floor(segment.heldRemainingMs ?? remaining)),
      projectionFloorMs,
      projectedAt: this.nowWall() - Math.max(0, this.nowMonotonic() - receivedAt),
      storageBlocked: segment.heldRemainingMs !== null || (overdue && projectionFloorMs > 0),
    };
  }

  deadlineAt(roundId: string): number | undefined {
    const segment = this.segments.get(roundId);
    return segment ? segment.segmentStartedAt + segment.savedRemainingMs : undefined;
  }

  monotonicNow(): number {
    return this.nowMonotonic();
  }

  checkpointDue(roundId: string): boolean {
    const segment = this.segments.get(roundId);
    if (!segment) return false;
    const now = this.nowMonotonic();
    const snapshot = this.snapshot(roundId);
    const interval = snapshot?.storageBlocked ? CHECKPOINT_RETRY_INTERVAL_MS : CHECKPOINT_INTERVAL_MS;
    return now - segment.lastAttemptAt >= interval;
  }

  sampleForCheckpoint(roundId: string): number | undefined {
    const segment = this.segments.get(roundId);
    if (!segment) return undefined;
    const snapshot = this.snapshot(roundId);
    if (!snapshot) return undefined;
    segment.lastAttemptAt = this.nowMonotonic();
    return snapshot.remainingTimeMs;
  }

  checkpointCommitted(roundId: string, remainingMs: number): void {
    const segment = this.segments.get(roundId);
    if (!segment) return;
    const now = this.nowMonotonic();
    const committedSample = Math.max(0, Math.min(segment.savedRemainingMs, Math.floor(remainingMs)));
    // A checkpoint can finish seconds after it sampled the clock. Keep the
    // progress already shown to clients; the persisted sample may be at most
    // five seconds ahead and is therefore still within the recovery bound.
    const currentRemaining = this.snapshot(roundId)?.remainingTimeMs ?? committedSample;
    const bounded = Math.min(committedSample, currentRemaining);
    segment.savedRemainingMs = bounded;
    segment.segmentStartedAt = now;
    segment.lastCommitAt = now;
    segment.lastAttemptAt = now;
    segment.heldRemainingMs = null;
  }

  checkpointFailed(roundId: string): void {
    const segment = this.segments.get(roundId);
    if (!segment) return;
    segment.lastAttemptAt = this.nowMonotonic();
    const floor = Math.max(0, segment.savedRemainingMs - CHECKPOINT_ADVANCE_LIMIT_MS);
    if (floor > 0 && this.nowMonotonic() - segment.lastCommitAt >= CHECKPOINT_ADVANCE_LIMIT_MS) {
      segment.heldRemainingMs = floor;
    }
  }

  private ensureTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void Promise.resolve(this.onTick()).catch(() => undefined);
    }, this.tickIntervalMs);
    this.timer.unref?.();
  }
}

/** Recover running rounds before routes begin accepting requests. Downtime is not deducted. */
export async function recoverRunningRounds(
  store: ClassroomAggregatePort,
  coordinator: ClassroomMutationCoordinator,
  now: () => number = Date.now,
): Promise<void> {
  await coordinator.run(async () => {
    const aggregate = await store.readAggregate();
    let changed = false;
    const activities = aggregate.activities.map((entry) => {
      if (!isActivity(entry) || entry.id !== aggregate.currentActivityId || entry.phase !== "rushing") return entry;
      const round = entry.rounds.find((item) => item.id === entry.currentRoundId);
      if (!round || round.status !== "running") return entry;
      changed = true;
      const recoveredRound: BuzzerRound = {
        ...round,
        status: "paused",
        checkpointedAt: new Date(now()).toISOString(),
      };
      const recoveredActivity: BuzzerActivityRecord = {
        ...entry,
        revision: createRevision(),
        phaseRevision: createRevision(),
        phase: "paused",
        rounds: entry.rounds.map((candidate) => candidate.id === round.id ? recoveredRound : candidate),
      };
      return recoveredActivity;
    });
    if (changed) {
      await store.saveAggregate({
        ...aggregate,
        classroomRevision: createRevision(),
        activities,
      });
    }
  });
}

function isActivity(value: unknown): value is BuzzerActivityRecord {
  return typeof value === "object" && value !== null && "phase" in value && "rounds" in value &&
    Array.isArray(value.rounds) && "id" in value && typeof value.id === "string";
}
