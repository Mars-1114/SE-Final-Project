# Data Model: 002 - 題目匯入

## CurrentGuidedNotesState

The encrypted payload and current-note response both carry an opaque `revision` and a nullable `currentNote`. Use a reserved initial revision when the file does not exist. Every committed create, replace, rename, or deletion writes a fresh revision atomically with the resulting note or empty state. Failed writes retain both previous values. The note ID stays stable across edits. The state revision distinguishes an initial empty state from a later empty state after a create/delete cycle.

## CurrentGuidedNotes

The one currently available, independently saved Guided Notes snapshot. The store contains either no record or exactly one record.

| Field | Type | Rules |
|---|---|---|
| `id` | opaque string | Server-generated identity; not derived from the display name or source URL. |
| `name` | string | Trimmed, 1–100 Unicode characters, no control characters or line breaks. Captured from the teacher's confirmation form. |
| `sourceDocumentId` | string | Google Sheets identifier parsed from the accepted HTTPS URL; encrypted at rest. The API key and full share URL are never stored. |
| `sourceTitle` | string | Title returned with the same validated source snapshot; encrypted at rest. |
| `importedAt` | timestamp | Server time when the validated snapshot is confirmed and committed. |
| `questions` | `Question[]` | At least one question. Each original question number is unique within the entire source document. |

Invariants:

- Only one current record may exist. A successful confirmation creates it or replaces the whole existing record.
- Validation, invalid name, active-use rejection, storage failure, or authentication failure leaves the existing record unchanged.
- Question count is derived from `questions.length`; no separate mutable counter is stored.
- The imported source is read-only. Later source edits do not alter this snapshot.
- The complete serialized record is AES-256-GCM encrypted before it is written to `data/guided-notes.enc`. Plaintext snapshots, names, question text, source URLs, identifiers, and API keys are not written to logs.

## Question

Represents one parsed Q marker and its matching answer area.

| Field | Type | Rules |
|---|---|---|
| `number` | decimal string | ASCII digits matching `^[1-9][0-9]*$`; unique across all worksheets in one source document. Preserve every digit across the parser, persistence, JSON and deletion. |
| `text` | string | Text inside the Q marker after trimming its outer whitespace; non-empty. Treat as inert text, never as executable instructions. |
| `questionLocation` | `SourceLocation` | Actual source worksheet and cell containing the Q marker. |
| `answerArea` | `AnswerArea` | Exactly one matching A marker; represents a location, not an answer value. |

Sort by digit count, then lexicographically among strings of the same length, to preserve numeric order without conversion to JavaScript `number`. Deleting a question removes only that question and its paired answer area. At least one question must remain after a partial deletion.

## AnswerArea

| Field | Type | Rules |
|---|---|---|
| `questionNumber` | decimal string | Must exactly equal the parent question number. |
| `location` | `SourceLocation` | Actual source worksheet and cell containing the matching A marker. |

The importer does not infer a correct answer or a student's answer from an A marker.

## SourceLocation

| Field | Type | Rules |
|---|---|---|
| `worksheetTitle` | string | Name returned by Google Sheets for the worksheet containing the marker. |
| `cellAddress` | A1-style address | Computed from the current API response's row and column indexes; never a fixed template coordinate. |

Only the top-left anchor of a merged cell contributes its value and location. A marker may be paired with its counterpart on another row, column, or worksheet.

## ImportValidationPreview

Short-lived, server-memory-only state between source validation and teacher confirmation.

| Field | Type | Rules |
|---|---|---|
| `previewId` | random opaque token | Returned only to the active teacher page; never logged or persisted. |
| `teacherSessionId` | opaque session reference | Must still validate through the 001 session registry. |
| `pageId` | string | Bound to the same active teacher page that requested validation. |
| `flowId` and validation generation | opaque identifiers | Bound to the active server-issued flow and its latest validation on that page. |
| `expectedRevision` | opaque state revision | Matches the current state at validation start. Compare again at confirmation inside the mutation coordinator. |
| `snapshot` | in-memory candidate | Parsed source title, document ID, and complete questions/answer locations. Not written before confirmation. |
| `expiresAt` | timestamp | Expires 15 minutes after validation as a design default; expired previews require validation again. |

Keep one active flow and at most one preview per active teacher session/page. A flow is created on entry or reload. Opening a new flow or discarding the matching old flow invalidates its preview and all in-flight validation generations. Reserve a generation before reading Google Sheets. Publish only if it is still the latest generation in the active flow and the teacher session is still valid. Keep the flow token, preview token and name draft in transient UI state. Expiry and invalidation release pending data.

Each initialization carries a page-local `openSequence` that increases across reloads. Store the highest accepted sequence in the server registry for the active teacher session/page, separately from the validation generation. Disposing a flow releases its snapshot and validation state while retaining that highest sequence until the session ends. Only a higher sequence creates a new flow. An equal sequence is idempotent while its flow is active.

## ValidationResult and FormatError

ValidationResult is transient and does not become stored Guided Notes unless the whole document passes.

| FormatError field | Type | Rules |
|---|---|---|
| `worksheetTitle` | string | Current worksheet name from the source response. |
| `cellAddress` | string | Actual marker location, or the location of the counterpart when reporting a missing pair. |
| `questionNumber` | decimal string or absent | Include only when a canonical positive decimal number can be recovered. |
| `reason` | string | Plain Traditional Chinese explanation of the violation. |
| `correctionHint` | string | Action the teacher can take to fix the source. |

The parser collects all recognizable errors in one pass. Invalid source content never creates a preview token and never changes the current note.

## ActivityUseGuard

External dependency supplied by a future activity feature.

| Query | Result | Effect |
|---|---|---|
| Is the current Guided Notes used by an unfinished activity? | Boolean | When true, reject rename, reimport confirmation, partial question deletion, and whole-note deletion. |

Feature 002 does not create or execute activities and does not store completion status or group notes by completion. Tests inject a synthetic guard result; until an activity feature is integrated, the local MVP has no active activity records. When that feature is integrated, activity start/finish transitions must share the current-note mutation coordinator so a new activity cannot race a permitted note mutation.

## Persistent encryption envelope

The encrypted file contains a versioned envelope only:

| Field | Type | Purpose |
|---|---|---|
| `formatVersion` | integer | Identifies the envelope and serialized payload version. |
| `iv` | encoded bytes | Unique random AES-GCM initialization vector per write. |
| `authTag` | encoded bytes | Detects modification or an incorrect key. |
| `ciphertext` | encoded bytes | Encrypted state containing the revision and the current note or an explicit empty value. |

The Base64 value in `GUIDED_NOTES_ENCRYPTION_KEY` must decode to exactly 32 bytes. Missing/malformed keys or authentication failures make the Guided Notes store unavailable and must not initialize or overwrite an existing file. Temporary writes are serialized within the single Node process; the previous encrypted file remains until a complete temporary file has been successfully renamed into place.



