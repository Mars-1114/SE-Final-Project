import { randomBytes } from "node:crypto";
import type { SafeIdentity } from "../../shared/auth-contracts.js";

export type SessionState = "active" | "replaced" | "expired";
export type SessionEventName = "session-revoked" | "session-expired";

export interface ActiveSession {
  sessionId: string;
  loginKey: string;
  identity: SafeIdentity;
  pageId: string;
  createdAt: number;
  expiresAt: number;
  state: SessionState;
}

export interface SessionEventSink {
  send(event: SessionEventName): void;
  close(): void;
}

export type SessionLookup =
  | { status: "active"; session: ActiveSession }
  | { status: "missing" | "expired" | "replaced" | "page-mismatch" };

const SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000;

export class SessionRegistry {
  private readonly activeByLoginKey = new Map<string, ActiveSession>();
  private readonly sessionsById = new Map<string, ActiveSession>();
  private readonly streamsBySessionId = new Map<string, Set<SessionEventSink>>();
  private readonly expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly now: () => number = Date.now) {}

  replace(loginKey: string, identity: SafeIdentity, pageId: string): ActiveSession {
    const now = this.now();
    const prior = this.activeByLoginKey.get(loginKey);
    if (prior && prior.expiresAt <= now) this.expire(prior);
    else if (prior) this.markReplaced(prior);

    const session: ActiveSession = {
      sessionId: randomBytes(32).toString("base64url"),
      loginKey,
      identity,
      pageId,
      createdAt: now,
      expiresAt: now + SESSION_LIFETIME_MS,
      state: "active",
    };
    this.sessionsById.set(session.sessionId, session);
    this.activeByLoginKey.set(loginKey, session);
    this.scheduleExpiry(session);
    return session;
  }

  validate(sessionId: string, pageId: string): SessionLookup {
    const session = this.sessionsById.get(sessionId);
    if (!session) return { status: "missing" };
    if (session.expiresAt <= this.now()) {
      if (session.state === "active") this.expire(session);
      else this.removeSession(session.sessionId);
      return { status: "expired" };
    }
    if (session.state === "replaced") return { status: "replaced" };
    if (session.state === "expired") return { status: "expired" };
    if (session.pageId !== pageId) return { status: "page-mismatch" };
    if (this.activeByLoginKey.get(session.loginKey)?.sessionId !== sessionId) {
      this.markReplaced(session);
      return { status: "replaced" };
    }
    return { status: "active", session };
  }

  subscribe(sessionId: string, sink: SessionEventSink): () => void {
    const session = this.sessionsById.get(sessionId);
    if (!session || session.state !== "active") {
      sink.close();
      return () => undefined;
    }

    const streams = this.streamsBySessionId.get(sessionId) ?? new Set<SessionEventSink>();
    streams.add(sink);
    this.streamsBySessionId.set(sessionId, streams);
    return () => {
      const current = this.streamsBySessionId.get(sessionId);
      current?.delete(sink);
      if (current?.size === 0) this.streamsBySessionId.delete(sessionId);
    };
  }

  getActiveForLoginKey(loginKey: string): ActiveSession | undefined {
    return this.activeByLoginKey.get(loginKey);
  }

  revoke(sessionId: string): ActiveSession | undefined {
    const session = this.sessionsById.get(sessionId);
    if (!session || session.state !== "active") return undefined;
    this.markReplaced(session);
    this.removeSession(sessionId);
    return session;
  }

  dispose(): void {
    for (const timer of this.expiryTimers.values()) clearTimeout(timer);
    this.expiryTimers.clear();
    for (const streams of this.streamsBySessionId.values()) {
      for (const stream of streams) {
        try {
          stream.close();
        } catch {
          // A disconnected stream must not prevent registry cleanup.
        }
      }
    }
    this.streamsBySessionId.clear();
    this.activeByLoginKey.clear();
    this.sessionsById.clear();
  }

  private markReplaced(session: ActiveSession): void {
    session.state = "replaced";
    if (this.activeByLoginKey.get(session.loginKey)?.sessionId === session.sessionId) {
      this.activeByLoginKey.delete(session.loginKey);
    }
    this.notify(session.sessionId, "session-revoked");
  }

  private expire(session: ActiveSession): void {
    if (session.state === "expired") return;
    const wasActive = session.state === "active";
    session.state = "expired";
    if (this.activeByLoginKey.get(session.loginKey)?.sessionId === session.sessionId) {
      this.activeByLoginKey.delete(session.loginKey);
    }
    if (wasActive) this.notify(session.sessionId, "session-expired");
    else this.removeSession(session.sessionId);
  }

  private scheduleExpiry(session: ActiveSession): void {
    const timer = setTimeout(() => {
      this.expiryTimers.delete(session.sessionId);
      const current = this.sessionsById.get(session.sessionId);
      if (!current) return;
      if (current.state === "active") this.expire(current);
      else this.removeSession(current.sessionId);
    }, SESSION_LIFETIME_MS);
    timer.unref?.();
    this.expiryTimers.set(session.sessionId, timer);
  }

  private notify(sessionId: string, event: SessionEventName): void {
    const streams = this.streamsBySessionId.get(sessionId);
    if (!streams) return;
    this.streamsBySessionId.delete(sessionId);
    for (const stream of streams) {
      try {
        stream.send(event);
      } catch {
        // A broken response must not prevent the replacement from succeeding.
      } finally {
        try {
          stream.close();
        } catch {
          // The session state change is authoritative even if close fails.
        }
      }
    }
  }

  private removeSession(sessionId: string): void {
    this.sessionsById.delete(sessionId);
    const timer = this.expiryTimers.get(sessionId);
    if (timer) clearTimeout(timer);
    this.expiryTimers.delete(sessionId);
    this.streamsBySessionId.delete(sessionId);
  }
}

