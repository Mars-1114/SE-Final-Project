export type BuzzerResultsExportErrorCode =
  | "AUTH_REQUIRED"
  | "ROLE_FORBIDDEN"
  | "INVALID_EXPORT_REQUEST"
  | "ORIGIN_FORBIDDEN"
  | "GOOGLE_AUTH_REQUIRED"
  | "GOOGLE_AUTHORIZATION_FAILED"
  | "GOOGLE_FILE_NOT_WRITABLE"
  | "SOURCE_DOCUMENT_NOT_FOUND"
  | "INVALID_PHASE"
  | "STALE_ACTIVITY"
  | "EXPORT_IN_PROGRESS"
  | "EXPORT_IDEMPOTENCY_CONFLICT"
  | "EXPORT_OPERATION_EXPIRED"
  | "SOURCE_CELL_MOVED"
  | "SOURCE_MAPPING_UNVERIFIED"
  | "SOURCE_CELL_CONFLICT"
  | "DUPLICATE_TARGET_CELL"
  | "GOOGLE_UNAVAILABLE"
  | "EXPORT_OUTCOME_UNCONFIRMED"
  | "EXPORT_STATE_UNAVAILABLE";

export interface BuzzerResultsExportErrorResponse {
  error: string;
  code: BuzzerResultsExportErrorCode;
  questionNumbers?: string[];
  writeSettlement?: "pending" | "settled";
}

export interface BuzzerResultsExportStatusResponse {
  activityId: string | null;
  writeSettlement: "pending" | "settled";
  recoverableOperation: {
    operationId: string;
    expectedRevision: string;
  } | null;
}

export interface BuzzerResultsExportRequest {
  activityId: string;
  expectedRevision: string;
  operationId: string;
}

export interface ExportSummary {
  exportedAt: string;
  writtenResultCount: number;
  /** Number of questions whose resulting cell contains its original placeholder. */
  placeholderCount: number;
  /** Valid answer cells already equal to the desired result and not rewritten. */
  unchangedResultCount: number;
}

export interface BuzzerResultsExportResponse extends ExportSummary {
  activityId: string;
  operationId: string;
  writeSettlement: "pending" | "settled";
}

export interface AuthorizationExchangeRequest {
  activityId: string;
  code: string;
}

/** Short-lived token returned only to the protected teacher page for Picker. */
export interface AuthorizationExchangeResponse {
  activityId: string;
  attemptId: string;
  sourceDocumentId: string;
  accessToken: string;
  expiresAt: string;
}

export interface AuthorizationConfirmRequest {
  activityId: string;
  attemptId: string;
  selectedDocumentId: string | null;
}

export interface AuthorizationConfirmResponse {
  activityId: string;
  authorized: boolean;
  expiresAt?: string;
}
