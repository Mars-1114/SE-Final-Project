import type {
  BuzzerActivityErrorResponse,
  BuzzerSubmissionReceipt,
  BuzzerPhaseCommandRequest,
  ReturnBuzzerAnswerRequest,
  StartBuzzerRoundRequest,
  StudentBuzzerActivityView,
  SubmitBuzzerAnswersRequest,
  TeacherBuzzerActivityView,
} from "../../shared/buzzer-activity-contracts.js";

export type BuzzerActivityView = TeacherBuzzerActivityView | StudentBuzzerActivityView;

export class BuzzerActivityApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly results?: BuzzerSubmissionReceipt["results"],
  ) {
    super(message);
    this.name = "BuzzerActivityApiError";
  }
}

export interface BuzzerActivityApi {
  current(pageId: string, signal?: AbortSignal): Promise<BuzzerActivityView>;
  startRound(pageId: string, request: StartBuzzerRoundRequest): Promise<TeacherBuzzerActivityView>;
  pauseRound(pageId: string, roundId: string, request: BuzzerPhaseCommandRequest): Promise<TeacherBuzzerActivityView>;
  continueRound(pageId: string, roundId: string, request: BuzzerPhaseCommandRequest): Promise<TeacherBuzzerActivityView>;
  endRound(pageId: string, roundId: string, request: BuzzerPhaseCommandRequest): Promise<TeacherBuzzerActivityView>;
  finishActivity(pageId: string, request: BuzzerPhaseCommandRequest): Promise<TeacherBuzzerActivityView>;
  returnToPreparation(pageId: string, request: BuzzerPhaseCommandRequest): Promise<TeacherBuzzerActivityView>;
  submit(pageId: string, roundId: string, request: SubmitBuzzerAnswersRequest): Promise<BuzzerSubmissionReceipt>;
  recall(pageId: string, roundId: string, questionNumber: string, activityId: string): Promise<void>;
  returnAnswer(pageId: string, request: ReturnBuzzerAnswerRequest): Promise<TeacherBuzzerActivityView>;
}

export const buzzerActivityApi: BuzzerActivityApi = {
  current: (pageId, signal) => call(pageId, "/current", "GET", undefined, 200, signal),
  startRound: (pageId, request) => call(pageId, "/current/rounds", "POST", request),
  pauseRound: (pageId, roundId, request) => call(pageId, `/current/rounds/${encodeURIComponent(roundId)}/pause`, "POST", request),
  continueRound: (pageId, roundId, request) => call(pageId, `/current/rounds/${encodeURIComponent(roundId)}/continue`, "POST", request),
  endRound: (pageId, roundId, request) => call(pageId, `/current/rounds/${encodeURIComponent(roundId)}/end`, "POST", request),
  finishActivity: (pageId, request) => call(pageId, "/current/finish", "POST", request),
  returnToPreparation: (pageId, request) => call(pageId, "/current/return-to-preparation", "POST", request),
  submit: (pageId, roundId, request) => call(pageId, `/current/rounds/${encodeURIComponent(roundId)}/submissions`, "POST", request),
  recall: async (pageId, roundId, questionNumber, activityId) => {
    await call<void>(pageId, `/current/rounds/${encodeURIComponent(roundId)}/submissions/${encodeURIComponent(questionNumber)}`, "DELETE", { activityId }, 204);
  },
  returnAnswer: (pageId, request) => call(pageId, "/current/answers/return", "POST", request),
};

async function call<T>(
  pageId: string,
  path: string,
  method = "GET",
  body?: unknown,
  expectedStatus = 200,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const response = await fetcher(`/api/buzzer-activity${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    signal,
    headers: {
      "X-Page-Id": pageId,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 204 && expectedStatus === 204) return undefined as T;
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw new BuzzerActivityApiError(response.status, "服務暫時無法使用，請稍後重試。"); }
  if (!response.ok) {
    const error = isErrorResponse(payload) ? payload : undefined;
    throw new BuzzerActivityApiError(
      response.status,
      error?.error ?? "服務暫時無法使用，請稍後重試。",
      error?.code,
      error?.results,
    );
  }
  if (response.status !== expectedStatus) throw new BuzzerActivityApiError(response.status, "服務回應格式無效。");
  return payload as T;
}

function isErrorResponse(value: unknown): value is BuzzerActivityErrorResponse {
  return typeof value === "object" && value !== null && "error" in value && typeof value.error === "string";
}
