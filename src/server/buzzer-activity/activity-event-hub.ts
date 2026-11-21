import type { BuzzerActivityChangedEvent } from "../../shared/buzzer-activity-contracts.js";

export type ActivityEventSink = (event: BuzzerActivityChangedEvent) => void;

/** Best-effort fan-out; payloads contain no answers, groups, counts or ranks. */
export class ActivityEventHub {
  private readonly sinks = new Set<ActivityEventSink>();

  subscribe(sink: ActivityEventSink): () => void {
    this.sinks.add(sink);
    return () => this.sinks.delete(sink);
  }

  publish(event: BuzzerActivityChangedEvent): void {
    for (const sink of this.sinks) {
      try {
        sink(event);
      } catch {
        this.sinks.delete(sink);
      }
    }
  }

  close(): void {
    this.sinks.clear();
  }
}
