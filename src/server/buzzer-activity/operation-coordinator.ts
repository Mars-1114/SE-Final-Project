export type ActivityOperationKind = "teacher-control" | "student-batch" | "recall" | "expiry";

export interface ReservedActivityOperation {
  receivedAtMonotonic: number;
  receiveSequence: number;
}

interface PendingOperation<T> {
  kind: ActivityOperationKind;
  groupCode: string;
  reservation: ReservedActivityOperation;
  execute: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

/** Orders operations captured during one event-loop tick before they enter the durable mutation lock. */
export class ActivityOperationCoordinator {
  private readonly sequences = new Map<string, number>();
  private readonly pending: PendingOperation<unknown>[] = [];
  private scheduled = false;
  private draining: Promise<void> | null = null;

  reserve(receivedAtMonotonic: number, groupCode = ""): ReservedActivityOperation {
    const receiveSequence = (this.sequences.get(groupCode) ?? 0) + 1;
    this.sequences.set(groupCode, receiveSequence);
    return { receivedAtMonotonic, receiveSequence };
  }

  enqueue<T>(
    kind: ActivityOperationKind,
    groupCode: string,
    reservation: ReservedActivityOperation,
    execute: () => Promise<T>,
  ): Promise<T> {
    const result = new Promise<T>((resolve, reject) => {
      this.pending.push({ kind, groupCode, reservation, execute, resolve, reject } as PendingOperation<unknown>);
    });
    if (!this.scheduled && !this.draining) {
      this.scheduled = true;
      setImmediate(() => {
        this.scheduled = false;
        this.drain();
      });
    }
    return result;
  }

  private drain(): void {
    if (this.draining) return;
    this.draining = this.process().finally(() => {
      this.draining = null;
      if (this.pending.length > 0 && !this.scheduled) {
        this.scheduled = true;
        setImmediate(() => {
          this.scheduled = false;
          this.drain();
        });
      }
    });
  }

  private async process(): Promise<void> {
    while (this.pending.length > 0) {
      const batch = this.pending.splice(0).sort(compareOperations);
      for (const operation of batch) {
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
