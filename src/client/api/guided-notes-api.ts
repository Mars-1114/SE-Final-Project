import type {
  GuidedNotesCurrentStateDto,
  GuidedNotesDeleteCurrentRequest,
  GuidedNotesDeleteQuestionsRequest,
  GuidedNotesErrorResponse,
  GuidedNotesFormatError,
  GuidedNotesImportPreviewDto,
  GuidedNotesRenameRequest,
} from "../../shared/guided-notes-contracts.js";

export class GuidedNotesApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly errors?: GuidedNotesFormatError[],
  ) {
    super(message);
    this.name = "GuidedNotesApiError";
  }
}

export interface GuidedNotesApi {
  current(pageId: string): Promise<GuidedNotesCurrentStateDto>;
  initializeFlow(pageId: string, openSequence: number): Promise<{ flowId: string }>;
  validateImport(pageId: string, request: { googleSheetsUrl: string; flowId: string; expectedRevision: string }): Promise<GuidedNotesImportPreviewDto>;
  confirmImport(pageId: string, previewId: string, name: string): Promise<GuidedNotesCurrentStateDto>;
  disposeFlow(pageId: string, flowId: string): Promise<void>;
  rename(pageId: string, request: GuidedNotesRenameRequest): Promise<GuidedNotesCurrentStateDto>;
  deleteQuestions(pageId: string, request: GuidedNotesDeleteQuestionsRequest): Promise<GuidedNotesCurrentStateDto>;
  deleteCurrent(pageId: string, request: GuidedNotesDeleteCurrentRequest): Promise<GuidedNotesCurrentStateDto>;
}

export const guidedNotesApi: GuidedNotesApi = {
  current: (pageId) => call(pageId, "/current"),
  initializeFlow: (pageId, openSequence) => call(pageId, "/import-flows", "POST", { openSequence }),
  validateImport: (pageId, request) => call(pageId, "/import-previews", "POST", request),
  confirmImport: (pageId, previewId, name) => call(pageId, `/import-previews/${encodeURIComponent(previewId)}/confirm`, "POST", { name }),
  disposeFlow: async (pageId, flowId) => { await call<undefined>(pageId, `/import-flows/${encodeURIComponent(flowId)}`, "DELETE", undefined, 204); },
  rename: (pageId, request) => call(pageId, "/current/name", "PATCH", request),
  deleteQuestions: (pageId, request) => call(pageId, "/current/questions", "DELETE", request),
  deleteCurrent: (pageId, request) => call(pageId, "/current", "DELETE", request),
};

async function call<T>(
  pageId: string,
  path: string,
  method = "GET",
  body?: unknown,
  expectedStatus = 200,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const response = await fetcher(`/api/guided-notes${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "X-Page-Id": pageId,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 204 && expectedStatus === 204) return undefined as T;
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw new GuidedNotesApiError(response.status, "服務暫時無法使用，請稍後重試。"); }
  if (!response.ok) {
    const errorBody = isErrorResponse(payload) ? payload : undefined;
    throw new GuidedNotesApiError(
      response.status,
      errorBody?.error ?? "服務暫時無法使用，請稍後重試。",
      errorBody?.code,
      errorBody?.errors,
    );
  }
  if (response.status !== expectedStatus) throw new GuidedNotesApiError(response.status, "服務回應格式無效。");
  return payload as T;
}

function isErrorResponse(value: unknown): value is GuidedNotesErrorResponse {
  return typeof value === "object" && value !== null && "error" in value && typeof value.error === "string";
}
