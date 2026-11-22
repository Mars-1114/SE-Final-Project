export type ActivityOperationKind = "teacher-control" | "student-batch" | "recall" | "expiry";

export interface ReservedActivityOperation {
  receivedAtMonotonic: number;
  receiveSequence: number;
}

interface PendingOperation<T> {
  kind: ActivityOperationKind;
  groupCode: string;
  reservation: ReservedActivityOperation;
  tick: number;
  execute: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

/**
 * Orders operations by server ingress time. A timestamp bucket is not settled
 * until monotonic time has moved past it and every reservation made for that
 * bucket has either been enqueued or abandoned.
 */
export class ActivityOperationCoordinator {
  private readonly sequences = new Map<string, number>();
  private readonly admissions = new Map<ReservedActivityOperation, { receivedAt: number; tick: number }>();
  private readonly pending: PendingOperation<unknown>[] = [];
  private currentTick = 0;
  private closedTick = -1;
  private tickCloseScheduled = false;
  private scheduled = false;
  private draining: Promise<void> | null = null;

  reserve(receivedAtMonotonic: number, groupCode = ""): ReservedActivityOperation {
    const receiveSequence = (this.sequences.get(groupCode) ?? 0) + 1;
    this.sequences.set(groupCode, receiveSequence);
    const reservation = { receivedAtMonotonic, receiveSequence };
    this.admissions.set(reservation, { receivedAt: receivedAtMonotonic, tick: this.currentTick });
    this.scheduleTickClose();
    return reservation;
  }

  /** Release a reservation when synchronous validation rejects the request. */
  abandon(reservation: ReservedActivityOperation): void {
    if (!this.admissions.delete(reservation)) return;
    this.scheduleDrain();
  }

  enqueue<T>(
    kind: ActivityOperationKind,
    groupCode: string,
    reservation: ReservedActivityOperation,
    execute: () => Promise<T>,
  ): Promise<T> {
    const admission = this.admissions.get(reservation);
    this.admissions.delete(reservation);
    const result = new Promise<T>((resolve, reject) => {
      this.pending.push({ kind, groupCode, reservation, tick: admission?.tick ?? this.currentTick, execute, resolve, reject } as PendingOperation<unknown>);
    });
    this.scheduleDrain();
    return result;
  }

  private scheduleDrain(delayMs = 0): void {
    if (this.scheduled || this.draining || this.pending.length === 0) return;
    this.scheduled = true;
    setTimeout(() => {
      this.scheduled = false;
      this.drain();
    }, delayMs);
  }

  private scheduleTickClose(): void {
    if (this.tickCloseScheduled) return;
    this.tickCloseScheduled = true;
    const closingTick = this.currentTick;
    setImmediate(() => {
      this.closedTick = Math.max(this.closedTick, closingTick);
      this.currentTick = Math.max(this.currentTick, closingTick + 1);
      this.tickCloseScheduled = false;
      this.scheduleDrain();
    });
  }

  private drain(): void {
    if (this.draining) return;
    this.draining = this.process().finally(() => {
      this.draining = null;
      if (this.pending.length > 0) {
        this.pending.sort(compareOperations);
        const first = this.pending[0]!;
        const hasOpenAdmission = [...this.admissions.values()].some((admission) => admission.receivedAt <= first.reservation.receivedAtMonotonic);
        if (!hasOpenAdmission && this.closedTick >= first.tick) this.scheduleDrain(1);
      }
    });
  }

  private async process(): Promise<void> {
    while (this.pending.length > 0) {
      this.pending.sort(compareOperations);
      const first = this.pending[0]!;
      const hasOpenAdmission = [...this.admissions.values()].some((admission) => admission.receivedAt <= first.reservation.receivedAtMonotonic);
      if (hasOpenAdmission) return;
      if (this.closedTick < first.tick) {
        this.scheduleTickClose();
        return;
      }

      // All reservations for this timestamp have resolved, and the clock has
      // crossed it, so equal-time control/group precedence is now immutable.
      const bucket = this.pending.filter((operation) => operation.reservation.receivedAtMonotonic === first.reservation.receivedAtMonotonic)
        .sort(compareOperations);
      const bucketSet = new Set(bucket);
      for (let index = this.pending.length - 1; index >= 0; index -= 1) {
        if (bucketSet.has(this.pending[index]!)) this.pending.splice(index, 1);
      }
      for (const operation of bucket) {
        try { operation.resolve(await operation.execute()); }
        catch (cause) { operation.reject(cause); }
      }
    }
  }
}

function compareOperations(left: PendingOperation<unknown>, right: PendingOperation<unknown>): number {
  return left.reservation.receivedAtMonotonic - right.reservation.receivedAtMonotonic ||
    priority(left.kind) - priority(right.kind) ||
    (left.kind === "student-batch" && right.kind === "student-batch"
      ? compareText(left.groupCode, right.groupCode)
      : 0) ||
    left.reservation.receiveSequence - right.reservation.receiveSequence;
}

function priority(kind: ActivityOperationKind): number {
  return kind === "teacher-control" ? 0 : kind === "student-batch" ? 1 : kind === "recall" ? 2 : 3;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
