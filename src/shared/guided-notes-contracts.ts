import type { SafeIdentity } from "./auth-contracts.js";

export interface GuidedNotesQuestionDto {
  number: string;
  text: string;
  groupNumber: string | null;
}

export interface GuidedNotesCurrentDto {
  id: string;
  name: string;
  sourceTitle: string;
  importedAt: string;
  questionCount: number;
  questions: GuidedNotesQuestionDto[];
}

export interface GuidedNotesCurrentStateDto {
  revision: string;
  currentNote: GuidedNotesCurrentDto | null;
}

export type GuidedNotesCurrentResponse = GuidedNotesCurrentStateDto;

export interface GuidedNotesSourceLocation {
  worksheetTitle: string;
  cellAddress: string;
}

export interface GuidedNotesFormatError {
  worksheetTitle: string;
  cellAddress: string;
  questionNumber?: string;
  groupNumber?: string;
  reason: string;
  correctionHint: string;
}

export interface GuidedNotesErrorResponse {
  error: string;
  code?: GuidedNotesErrorCode;
  errors?: GuidedNotesFormatError[];
}

export type GuidedNotesErrorCode =
  | "INVALID_SOURCE_URL"
  | "SOURCE_NOT_FOUND"
  | "SOURCE_NOT_READABLE"
  | "SOURCE_UNAVAILABLE"
  | "INVALID_FORMAT"
  | "INVALID_NAME"
  | "INVALID_FLOW_SEQUENCE"
  | "STALE_IMPORT_FLOW"
  | "PREVIEW_EXPIRED"
  | "STALE_CURRENT_NOTE"
  | "GUIDED_NOTES_IN_USE"
  | "INVALID_QUESTION_SELECTION"
  | "STORAGE_UNAVAILABLE"
  | "TEACHER_REQUIRED";

export interface GuidedNotesImportRequest {
  googleSheetsUrl: string;
  flowId: string;
  expectedRevision: string;
}

export interface GuidedNotesImportFlowRequest {
  openSequence: number;
}

export interface GuidedNotesImportFlowResponse {
  flowId: string;
}

export interface GuidedNotesImportPreviewDto {
  previewId: string;
  sourceTitle: string;
  questionCount: number;
}

export interface GuidedNotesConfirmImportRequest {
  name: string;
}

export interface GuidedNotesRenameRequest {
  expectedNoteId: string;
  expectedRevision: string;
  name: string;
}

export interface GuidedNotesDeleteQuestionsRequest {
  expectedNoteId: string;
  expectedRevision: string;
  questionNumbers: string[];
}

export interface GuidedNotesDeleteCurrentRequest {
  expectedNoteId: string;
  expectedRevision: string;
}

export interface GuidedNotesImportSuccessResponse extends GuidedNotesCurrentStateDto {
  currentNote: GuidedNotesCurrentDto;
}

export interface GuidedNotesIdentityContext {
  identity: SafeIdentity;
  pageId: string;
}
