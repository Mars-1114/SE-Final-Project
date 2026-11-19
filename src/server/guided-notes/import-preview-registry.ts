import { randomBytes } from "node:crypto";
import type { GuidedNotesErrorCode } from "../../shared/guided-notes-contracts.js";
import type { ParsedGuidedNotesQuestion } from "./marker-parser.js";

export interface GuidedNotesSnapshot {
  sourceDocumentId: string;
  sourceTitle: string;
  questions: ParsedGuidedNotesQuestion[];
}

export interface ActiveImportPreview {
  previewId: string;
  flowId: string;
  generation: number;
  sessionId: string;
  pageId: string;
  expectedRevision: string;
  snapshot: GuidedNotesSnapshot;
  expiresAt: number;
}

interface FlowRecord {
  flowId: string;
  sequence: number;
  sessionId: string;
  pageId: string;
  generation: number;
  active: boolean;
  preview?: ActiveImportPreview;
}

interface ScopeRecord {
  highestSequence: number;
  activeFlowId?: string;
  lastTouched: number;
}

export class ImportPreviewRegistryError extends Error {
  constructor(readonly code: Extract<GuidedNotesErrorCode, "INVALID_FLOW_SEQUENCE" | "STALE_IMPORT_FLOW" | "PREVIEW_EXPIRED">) {
    super(code);
    this.name = "ImportPreviewRegistryError";
  }
}

const DEFAULT_PREVIEW_TTL_MS = 15 * 60 * 1000;
const SESSION_RETENTION_MS = 8 * 60 * 60 * 1000;

/** In-memory, teacher-session/page-bound flow and immutable preview registry. */
export class ImportPreviewRegistry {
  private readonly scopes = new Map<string, ScopeRecord>();
  private readonly flows = new Map<string, FlowRecord>();
  private readonly previewToFlow = new Map<string, string>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly previewTtlMs = DEFAULT_PREVIEW_TTL_MS,
  ) {}

  initialize(sessionId: string, pageId: string, openSequence: number): { flowId: string } {
    if (!Number.isSafeInteger(openSequence) || openSequence <= 0) {
      throw new ImportPreviewRegistryError("INVALID_FLOW_SEQUENCE");
    }
    this.prune();
    const scopeKey = this.scopeKey(sessionId, pageId);
    const scope = this.scopes.get(scopeKey);
    if (scope && openSequence < scope.highestSequence) throw new ImportPreviewRegistryError("STALE_IMPORT_FLOW");
    if (scope && openSequence === scope.highestSequence) {
      const existing = scope.activeFlowId ? this.flows.get(scope.activeFlowId) : undefined;
      if (existing?.active) {
        scope.lastTouched = this.now();
        return { flowId: existing.flowId };
      }
      throw new ImportPreviewRegistryError("STALE_IMPORT_FLOW");
    }

    if (scope?.activeFlowId) this.invalidateFlow(scope.activeFlowId);
    const flowId = this.token();
    const flow: FlowRecord = { flowId, sequence: openSequence, sessionId, pageId, generation: 0, active: true };
    this.flows.set(flowId, flow);
    this.scopes.set(scopeKey, { highestSequence: openSequence, activeFlowId: flowId, lastTouched: this.now() });
    return { flowId };
  }

  reserveValidation(flowId: string, sessionId: string, pageId: string): number {
    const flow = this.requireActiveFlow(flowId, sessionId, pageId);
    flow.generation += 1;
    if (flow.preview) this.previewToFlow.delete(flow.preview.previewId);
    flow.preview = undefined;
    return flow.generation;
  }

  isCurrentGeneration(flowId: string, generation: number, sessionId: string, pageId: string): boolean {
    const flow = this.flows.get(flowId);
    return Boolean(flow?.active && flow.generation === generation && flow.sessionId === sessionId && flow.pageId === pageId && this.isActiveInScope(flow));
  }

  publishPreview(
    flowId: string,
    generation: number,
    sessionId: string,
    pageId: string,
    expectedRevision: string,
    snapshot: GuidedNotesSnapshot,
  ): ActiveImportPreview {
    const flow = this.requireActiveFlow(flowId, sessionId, pageId);
    if (flow.generation !== generation) throw new ImportPreviewRegistryError("PREVIEW_EXPIRED");
    const preview: ActiveImportPreview = {
      previewId: this.token(),
      flowId,
      generation,
      sessionId,
      pageId,
      expectedRevision,
      snapshot: freezeSnapshot(snapshot),
      expiresAt: this.now() + this.previewTtlMs,
    };
    flow.preview = preview;
    this.previewToFlow.set(preview.previewId, flowId);
    return preview;
  }

  getPreview(previewId: string, sessionId: string, pageId: string): ActiveImportPreview {
    const flowId = this.previewToFlow.get(previewId);
    const flow = flowId ? this.flows.get(flowId) : undefined;
    const preview = flow?.preview;
    if (!flow || !flow.active || !preview || preview.previewId !== previewId ||
      flow.generation !== preview.generation || !this.isActiveInScope(flow) || preview.expiresAt <= this.now()) {
      const currentPreview = flow?.preview;
      if (flow && currentPreview?.previewId === previewId &&
        (currentPreview.expiresAt <= this.now() || !flow.active || !this.isActiveInScope(flow))) {
        flow.preview = undefined;
        this.previewToFlow.delete(previewId);
      }
      throw new ImportPreviewRegistryError("PREVIEW_EXPIRED");
    }
    if (preview.sessionId !== sessionId || preview.pageId !== pageId) throw new ImportPreviewRegistryError("PREVIEW_EXPIRED");
    return preview;
  }

  /** Atomically accept and consume a still-current preview before asynchronous persistence starts. */
  consumePreview(previewId: string, sessionId: string, pageId: string): ActiveImportPreview {
    const preview = this.getPreview(previewId, sessionId, pageId);
    const flow = this.flows.get(preview.flowId)!;
    flow.preview = undefined;
    this.previewToFlow.delete(previewId);
    return preview;
  }

  dispose(flowId: string, sessionId: string, pageId: string): void {
    const flow = this.flows.get(flowId);
    if (!flow || flow.sessionId !== sessionId || flow.pageId !== pageId) return;
    this.invalidateFlow(flowId);
    const scope = this.scopes.get(this.scopeKey(sessionId, pageId));
    if (scope?.activeFlowId === flowId) {
      scope.activeFlowId = undefined;
      scope.lastTouched = this.now();
    }
  }

  private requireActiveFlow(flowId: string, sessionId: string, pageId: string): FlowRecord {
    const flow = this.flows.get(flowId);
    if (!flow || !flow.active || flow.sessionId !== sessionId || flow.pageId !== pageId || !this.isActiveInScope(flow)) {
      throw new ImportPreviewRegistryError("PREVIEW_EXPIRED");
    }
    const scope = this.scopes.get(this.scopeKey(sessionId, pageId));
    if (scope) scope.lastTouched = this.now();
    return flow;
  }

  private isActiveInScope(flow: FlowRecord): boolean {
    return this.scopes.get(this.scopeKey(flow.sessionId, flow.pageId))?.activeFlowId === flow.flowId;
  }

  private invalidateFlow(flowId: string): void {
    const flow = this.flows.get(flowId);
    if (!flow) return;
    flow.active = false;
    if (flow.preview) this.previewToFlow.delete(flow.preview.previewId);
    flow.preview = undefined;
    this.flows.delete(flowId);
  }

  private prune(): void {
    const cutoff = this.now() - SESSION_RETENTION_MS;
    for (const [key, scope] of this.scopes) {
      if (scope.lastTouched < cutoff) {
        if (scope.activeFlowId) this.invalidateFlow(scope.activeFlowId);
        this.scopes.delete(key);
      }
    }
    for (const [previewId, flowId] of this.previewToFlow) {
      const preview = this.flows.get(flowId)?.preview;
      if (!preview || preview.expiresAt <= this.now()) {
        this.previewToFlow.delete(previewId);
        const flow = this.flows.get(flowId);
        if (flow?.preview?.previewId === previewId) flow.preview = undefined;
      }
    }
  }

  private scopeKey(sessionId: string, pageId: string): string {
    return `${sessionId}\u0000${pageId}`;
  }

  private token(): string {
    return randomBytes(32).toString("base64url");
  }
}

function freezeSnapshot(snapshot: GuidedNotesSnapshot): GuidedNotesSnapshot {
  const cloned = structuredClone(snapshot);
  for (const question of cloned.questions) {
    Object.freeze(question.questionLocation);
    Object.freeze(question.answerArea.location);
    Object.freeze(question.answerArea);
    Object.freeze(question);
  }
  Object.freeze(cloned.questions);
  return Object.freeze(cloned);
}
