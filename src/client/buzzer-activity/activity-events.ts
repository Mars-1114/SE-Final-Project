import { useEffect, useRef, useState } from "react";
import type { BuzzerActivityChangedEvent } from "../../shared/buzzer-activity-contracts.js";
import { BuzzerActivityApiError, buzzerActivityApi, type BuzzerActivityView } from "../api/buzzer-activity-api.js";

export const ACTIVITY_VIEW_TIMEOUT_MS = 800;
export const ACTIVITY_VIEW_RETRY_MS = 250;
export const ACTIVITY_REFRESH_MESSAGE = "正在重新取得搶答狀態，請稍候。";

export interface ActivityRefreshState {
  view: BuzzerActivityView | null;
  recovering: boolean;
  message: string | null;
}

export interface ActivityViewRefreshControllerOptions {
  read: (signal: AbortSignal) => Promise<BuzzerActivityView>;
  onState: (state: ActivityRefreshState) => void;
  onUnauthorized?: () => void;
  timeoutMs?: number;
  retryMs?: number;
}

interface ActiveRead {
  id: number;
  controller: AbortController;
  timeout: ReturnType<typeof setTimeout>;
  pair: string | null;
  connectionGeneration: number;
}

/** Owns one logical GET per authenticated page and ignores every retired completion. */
export class ActivityViewRefreshController {
  private readonly read: ActivityViewRefreshControllerOptions["read"];
  private readonly onState: ActivityViewRefreshControllerOptions["onState"];
  private readonly onUnauthorized: () => void;
  private readonly timeoutMs: number;
  private readonly retryMs: number;
  private current: ActiveRead | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private queuedDispatch = false;
  private requestId = 0;
  private active = false;
  private pendingRefresh = false;
  private recovering = false;
  private lastView: BuzzerActivityView | null = null;
  private appliedPair: string | null = null;
  private lastHintPair: string | null = null;
  private awaitingReconnectView = false;
  private streamDisconnected = false;
  private connectionGeneration = 0;

  constructor(options: ActivityViewRefreshControllerOptions) {
    this.read = options.read;
    this.onState = options.onState;
    this.onUnauthorized = options.onUnauthorized ?? (() => undefined);
    this.timeoutMs = options.timeoutMs ?? ACTIVITY_VIEW_TIMEOUT_MS;
    this.retryMs = options.retryMs ?? ACTIVITY_VIEW_RETRY_MS;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.scheduleDispatch();
  }

  hint(event: BuzzerActivityChangedEvent): void {
    if (!this.active || typeof event.revision !== "string" ||
      !(event.activityId === null || typeof event.activityId === "string")) return;
    const pair = `${event.activityId ?? ""}\u0000${event.revision}`;
    const repeated = pair === this.lastHintPair;
    this.lastHintPair = pair;

    if (this.current) {
      if (repeated || pair === this.current.pair || pair === this.appliedPair) {
        this.pendingRefresh = true;
        return;
      }
      this.recovering = true;
      this.emit(ACTIVITY_REFRESH_MESSAGE);
      this.retireCurrent();
      this.scheduleDispatch();
      return;
    }

    if (this.queuedDispatch) {
      return;
    }
    this.recovering = true;
    this.emit(ACTIVITY_REFRESH_MESSAGE);
    this.cancelRetry();
    this.scheduleDispatch();
  }

  reconnect(): void {
    if (!this.active) return;
    this.recovering = true;
    this.awaitingReconnectView = true;
    this.streamDisconnected = false;
    this.connectionGeneration += 1;
    this.pendingRefresh = false;
    this.emit(ACTIVITY_REFRESH_MESSAGE);
    this.cancelRetry();
    this.retireCurrent();
    this.scheduleDispatch();
  }

  connectionLost(): void {
    if (!this.active) return;
    this.recovering = true;
    this.awaitingReconnectView = true;
    if (!this.streamDisconnected) this.connectionGeneration += 1;
    this.streamDisconnected = true;
    this.emit(ACTIVITY_REFRESH_MESSAGE);
  }

  refreshAfterMutation(): void {
    if (!this.active) return;
    this.recovering = true;
    this.pendingRefresh = false;
    this.emit(ACTIVITY_REFRESH_MESSAGE);
    this.cancelRetry();
    this.retireCurrent();
    this.scheduleDispatch();
  }

  dispose(): void {
    this.active = false;
    this.pendingRefresh = false;
    this.queuedDispatch = false;
    this.cancelRetry();
    this.retireCurrent();
    this.lastView = null;
    this.appliedPair = null;
    this.lastHintPair = null;
    this.awaitingReconnectView = false;
    this.streamDisconnected = false;
    this.connectionGeneration += 1;
    this.recovering = false;
    this.onState({ view: null, recovering: false, message: null });
  }

  private scheduleDispatch(): void {
    if (!this.active || this.queuedDispatch) return;
    this.queuedDispatch = true;
    queueMicrotask(() => {
      this.queuedDispatch = false;
      if (this.active && !this.current) void this.dispatch();
    });
  }

  private async dispatch(): Promise<void> {
    if (!this.active || this.current) return;
    this.cancelRetry();
    const id = ++this.requestId;
    const controller = new AbortController();
    const request: ActiveRead = {
      id,
      controller,
      pair: this.lastHintPair ?? this.appliedPair,
      connectionGeneration: this.connectionGeneration,
      timeout: setTimeout(() => this.timeout(request), this.timeoutMs),
    };
    this.current = request;
    try {
      const view = await this.read(controller.signal);
      if (!this.active || this.current !== request || request.id !== this.requestId) return;
      clearTimeout(request.timeout);
      this.current = undefined;
      this.lastView = view;
      this.appliedPair = viewPair(view);
      if (!this.streamDisconnected && request.connectionGeneration === this.connectionGeneration) {
        this.awaitingReconnectView = false;
      }
      this.recovering = this.awaitingReconnectView;
      this.emit(this.recovering ? ACTIVITY_REFRESH_MESSAGE : null);
      if (this.pendingRefresh) {
        this.pendingRefresh = false;
        this.scheduleDispatch();
      }
    } catch (cause) {
      if (!this.active || this.current !== request || request.id !== this.requestId) return;
      clearTimeout(request.timeout);
      this.current = undefined;
      if (cause instanceof BuzzerActivityApiError && (cause.status === 401 || cause.status === 409)) {
        this.lastView = null;
        this.appliedPair = null;
        this.recovering = false;
        this.emit(cause.message);
        this.onUnauthorized();
        return;
      }
      this.recovering = true;
      this.emit(ACTIVITY_REFRESH_MESSAGE);
      this.scheduleRetry();
    }
  }

  private timeout(request: ActiveRead): void {
    if (!this.active || this.current !== request) return;
    this.retireCurrent();
    this.recovering = true;
    this.emit(ACTIVITY_REFRESH_MESSAGE);
    if (this.pendingRefresh) {
      this.pendingRefresh = false;
      this.scheduleDispatch();
    } else {
      this.scheduleRetry();
    }
  }

  private scheduleRetry(): void {
    if (!this.active || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.active) this.scheduleDispatch();
    }, this.retryMs);
  }

  private cancelRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  private retireCurrent(): void {
    const current = this.current;
    if (!current) return;
    this.current = undefined;
    clearTimeout(current.timeout);
    current.controller.abort();
  }

  private emit(message: string | null): void {
    this.onState({ view: this.lastView, recovering: this.recovering, message });
  }
}

export function useBuzzerActivity(
  pageId: string,
  sessionKey: string,
  onUnauthorized: () => void,
) {
  const [state, setState] = useState<ActivityRefreshState>({ view: null, recovering: true, message: ACTIVITY_REFRESH_MESSAGE });
  const controllerRef = useRef<ActivityViewRefreshController | null>(null);

  useEffect(() => {
    let disconnected = false;
    const controller = new ActivityViewRefreshController({
      read: (signal) => buzzerActivityApi.current(pageId, signal),
      onState: setState,
      onUnauthorized,
    });
    controllerRef.current = controller;
    controller.start();
    const source = typeof EventSource === "undefined"
      ? null
      : new EventSource(`/api/buzzer-activity/events?pageId=${encodeURIComponent(pageId)}`);
    source?.addEventListener("activity-changed", (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent<string>).data) as BuzzerActivityChangedEvent;
        controller.hint(payload);
      } catch {
        controller.refreshAfterMutation();
      }
    });
    if (source) {
      source.onopen = () => {
        if (disconnected) controller.reconnect();
        disconnected = false;
      };
      source.onerror = () => {
        disconnected = true;
        controller.connectionLost();
      };
    }
    return () => {
      source?.close();
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [pageId, sessionKey, onUnauthorized]);

  return {
    ...state,
    refreshAfterMutation: () => controllerRef.current?.refreshAfterMutation(),
  };
}

function viewPair(view: BuzzerActivityView): string | null {
  if (!view.activity) return null;
  return `${view.activity.id}\u0000${view.activity.revision}`;
}
