import { describe, expect, it } from "vitest";
import { ImportPreviewRegistry, ImportPreviewRegistryError } from "../../../src/server/guided-notes/import-preview-registry.js";

const snapshot = {
  sourceDocumentId: "synthetic-id",
  sourceTitle: "合成教材",
  questions: [{
    number: "1",
    text: "題目",
    groupNumber: null,
    questionLocation: { worksheetTitle: "A", cellAddress: "X99" },
    answerArea: { questionNumber: "1", location: { worksheetTitle: "B", cellAddress: "C2" } },
  }],
};

describe("ImportPreviewRegistry", () => {
  it("binds flows and previews to the exact teacher session and page", () => {
    const registry = new ImportPreviewRegistry(() => 100);
    const flowId = registry.initialize("session-a", "page-a", 1).flowId;
    const generation = registry.reserveValidation(flowId, "session-a", "page-a");
    const preview = registry.publishPreview(flowId, generation, "session-a", "page-a", "rev-a", snapshot);
    expect(() => registry.getPreview(preview.previewId, "session-b", "page-a"))
      .toThrowError(ImportPreviewRegistryError);
    expect(() => registry.getPreview(preview.previewId, "session-a", "page-b"))
      .toThrowError(ImportPreviewRegistryError);
    expect(registry.getPreview(preview.previewId, "session-a", "page-a").snapshot.questions[0]?.number).toBe("1");
  });

  it("accepts reverse-arriving initializations by sequence, retries idempotently and rejects a disposed sequence", () => {
    const registry = new ImportPreviewRegistry();
    const newest = registry.initialize("s", "p", 2).flowId;
    expect(() => registry.initialize("s", "p", 1)).toThrowError(ImportPreviewRegistryError);
    expect(registry.initialize("s", "p", 2).flowId).toBe(newest);
    registry.dispose(newest, "s", "p");
    expect(() => registry.initialize("s", "p", 2)).toThrowError(ImportPreviewRegistryError);
    expect(registry.initialize("s", "p", 3).flowId).not.toBe(newest);
    expect(() => registry.initialize("s", "p", Number.MAX_SAFE_INTEGER + 1)).toThrowError(ImportPreviewRegistryError);
  });

  it("rotates the flow and invalidates its preview and pending generation", () => {
    const registry = new ImportPreviewRegistry();
    const oldFlow = registry.initialize("s", "p", 1).flowId;
    const oldGeneration = registry.reserveValidation(oldFlow, "s", "p");
    const oldPreview = registry.publishPreview(oldFlow, oldGeneration, "s", "p", "rev", snapshot);
    const newFlow = registry.initialize("s", "p", 2).flowId;
    expect(newFlow).not.toBe(oldFlow);
    expect(registry.isCurrentGeneration(oldFlow, oldGeneration, "s", "p")).toBe(false);
    expect(() => registry.getPreview(oldPreview.previewId, "s", "p")).toThrowError(ImportPreviewRegistryError);
    expect(registry.reserveValidation(newFlow, "s", "p")).toBe(1);
  });

  it("keeps only the latest validation and rejects reverse completion of an older read", () => {
    const registry = new ImportPreviewRegistry();
    const flow = registry.initialize("s", "p", 1).flowId;
    const firstGeneration = registry.reserveValidation(flow, "s", "p");
    const secondGeneration = registry.reserveValidation(flow, "s", "p");
    expect(() => registry.publishPreview(flow, firstGeneration, "s", "p", "rev", snapshot))
      .toThrowError(ImportPreviewRegistryError);
    expect(registry.isCurrentGeneration(flow, secondGeneration, "s", "p")).toBe(true);
    const second = registry.publishPreview(flow, secondGeneration, "s", "p", "rev", snapshot);
    registry.dispose(flow, "s", "p");
    const newer = registry.initialize("s", "p", 2).flowId;
    expect(newer).not.toBe(flow);
    expect(() => registry.getPreview(second.previewId, "s", "p")).toThrowError(ImportPreviewRegistryError);
  });

  it("expires previews, consumes each once, and makes late disposal of an old flow harmless", () => {
    let now = 0;
    const registry = new ImportPreviewRegistry(() => now, 20);
    const old = registry.initialize("s", "p", 1).flowId;
    const generation = registry.reserveValidation(old, "s", "p");
    registry.publishPreview(old, generation, "s", "p", "rev", snapshot);
    const current = registry.initialize("s", "p", 2).flowId;
    registry.dispose(old, "s", "p");
    expect(registry.reserveValidation(current, "s", "p")).toBe(1);
    const currentPreview = registry.publishPreview(current, 1, "s", "p", "rev", snapshot);
    registry.consumePreview(currentPreview.previewId, "s", "p");
    expect(() => registry.getPreview(currentPreview.previewId, "s", "p")).toThrowError(ImportPreviewRegistryError);
    const expiringFlow = registry.initialize("s", "p", 3).flowId;
    const expiringGeneration = registry.reserveValidation(expiringFlow, "s", "p");
    const expiring = registry.publishPreview(expiringFlow, expiringGeneration, "s", "p", "rev", snapshot);
    now = 21;
    expect(() => registry.getPreview(expiring.previewId, "s", "p")).toThrowError(ImportPreviewRegistryError);
  });
});
