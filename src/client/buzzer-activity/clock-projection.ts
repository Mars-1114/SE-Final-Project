import type { BuzzerClockDto } from "../../shared/buzzer-activity-contracts.js";

/** Locally projects a server clock snapshot without crossing its committed floor. */
export function projectRemainingTime(clock: BuzzerClockDto, now = Date.now()): number {
  if (clock.storageBlocked) return Math.max(0, clock.projectionFloorMs);
  const elapsed = Math.max(0, now - clock.projectedAt);
  return Math.max(clock.projectionFloorMs, clock.remainingTimeMs - elapsed);
}
