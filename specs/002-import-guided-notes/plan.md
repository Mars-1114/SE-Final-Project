# Implementation Plan: 002 - 題目匯入

**Branch**: `002-import-guided-notes` (Spec Kit feature branch name)  
**Date**: 2026-11-19

**Spec**: [spec.md](./spec.md)

**Input**: Feature specification for importing one current Guided Notes from a public Google Sheets link, using the supplied workbook only as a sample, plus the updated Constitution 2.0.0. All users are assumed to operate on a computer; touch interaction is not an acceptance requirement. The importer must discover markers dynamically and pair them by number; no source cell, row, column, sheet order, blank-row count, or question count may be hard-coded. The teacher confirms a name against the immutable validated snapshot. A successful reimport replaces the current note. Refreshing or leaving before confirmation discards the pending preview and name draft.

## Summary

Extend the existing local-first React/Vite client and Node.js/Express API with a teacher-only Guided Notes management flow. The server reads all worksheets from a public Google Sheets document through the Sheets API, scans returned cell values and current coordinates for `$Q<number>_<text>$` and `$A<number>$` markers, validates and pairs all questions by number, and reports source locations for recoverable format errors. A valid import creates a short-lived, server-memory preview; confirmation stores that exact snapshot under the teacher's submitted name without rereading the source. There is at most one current Guided Notes: a successful reimport atomically replaces it, while any rejected operation leaves it unchanged.

Persist the current note as an AES-256-GCM encrypted JSON envelope in a local file, using the Node.js crypto and filesystem APIs already available. Reuse 001's page-specific HttpOnly cookie, page identity, and active teacher session validation for every API request. Keep activity-use protection as an adapter for a future activity feature; this feature does not create activities or classify notes by completion. Use the 002 component, class, and sequence diagrams as the primary architecture blueprints, and keep every management, import, empty, and error state within the four charter viewports with reachable internal overflow.

## Technical Context

**Language/Version**: TypeScript 5.9; Node.js 24.7 or later.  
**Primary Dependencies**: Existing React 19, Vite 8, Tailwind CSS v4, Express 5, `dotenv`, `tsx`, Vitest 5, React Testing Library, and jsdom. Use the Google Sheets API v4 over HTTPS and Node built-in `node:crypto` and `node:fs/promises`; no new workbook or encryption package is planned.  
**Storage**: One encrypted file, `data/guided-notes.enc`, stores zero or one current Guided Notes snapshot. A single-process in-memory registry stores pending validated previews only. Existing `data/accounts.json` and `SessionRegistry` remain owned by 001.  
**Testing**: Vitest server, API, and client tests; integration tests for session authorization, source-reader/parser/storage composition, and mutation behavior; real-browser acceptance checks for the viewport and page flows. Planned commands: `npm run typecheck`, `npm run test:run`, and `npm run build`. This planning task does not execute product tests.  
**Target Platform**: Local Node.js application on Windows; Vite and Express remain loopback-only. Cross-operating-system compatibility is out of scope. The source dependency is Google Sheets API over HTTPS and requires a publicly readable document and a restricted server-side API key.
**Target Viewports**: 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100% browser zoom.  
**Project Type**: Existing single-repository full-stack web application with shared TypeScript contracts.  
**Performance Goals**: Manually time SC-003 in a browser with a readable synthetic 100-question Google Sheet. Include link entry, validation wait, naming and confirmation through the teacher identifying the saved name and question count. Record elapsed seconds and pass/fail against 120 seconds in the implementation report; record source failures separately.

**Constraints**: Only one current note; successful reimport replaces it. Public-link read-only sources only; no Google OAuth, private-document access, source editing, or background synchronization. Every worksheet and cell must be scanned using response-derived coordinates. Never log source URLs, marker text, question content, credentials, API keys, preview tokens, plaintext stored records, or encryption keys. Confirmed notes survive refresh, login, and service restart. Source changes cannot mutate saved snapshots. Failed validation, authentication, active-use checks, or persistence must not partially change the current note. An active-use guard protects rename, overwrite, and deletions. Keep overflow inside operable regions with no page-level scrolling or hidden/clipped content.
**Scale/Scope**: One teacher identity inherited from 001 and zero or one imported Guided Notes containing at least one question. Validate 1-, 3-, and 100-question sources and multiple worksheets per the spec; the source's sample layout is not an input constraint.

## Constitution Check

*Pre-design gate: all principles pass against the accepted specification before Phase 0 research; recheck after Phase 1.*

- **MVP scope — PASS**: The plan covers one current note, source validation and snapshot import, naming, partial question deletion, whole-note deletion, and overwrite on successful reimport. It does not add activity creation, status grouping, source editing, student answering, or other file imports. Evidence: [spec.md](./spec.md), US1–US2, FR-001–FR-021, SC-001–SC-007.
- **Input validation — PASS**: URL/access, exact question numbers, name, question selection, revision matching, and active-flow validation have explicit rules and failure behavior. Evidence: [spec.md](./spec.md), Input Validation, Format Rules, EC-01–EC-14, EC-16, and API contract.
- **Interface language — PASS**: All management actions, empty states, validation results, and errors will use Traditional Chinese and Taiwan usage; source titles and question text remain as entered. Evidence: [spec.md](./spec.md), Project Constraints and FR-018.
- **Viewport fit and reachable overflow — PASS (design)**: The four charter viewports, page-level no-scroll rule, operable internal overflow, and no-hide/no-clip rule cover import, current note, question list, dialogs, empty, and error states. Runtime conformance remains an implementation acceptance check. Evidence: [spec.md](./spec.md), FR-020, EC-15, SC-007, TC-09, and TC-E15.
- **Sensitive data — PASS**: The Google API key and 32-byte storage key are environment-provided; the complete state is authenticated-encrypted at rest; previews are memory-only. Omit source URLs, raw contents, flow and preview tokens, keys, and plaintext records from logs. Return only the contract fields to the authorized teacher page, including flow/preview IDs and display text where needed. Omit keys, full share URLs, session internals and raw storage records from every response. Evidence: [research.md](./research.md), [API contract](./contracts/guided-notes-api.md), and FR-018.
- **Diagram blueprint — PASS**: The three PlantUML sources and their PNG renders exist in `diagrams/`. The plan follows their teacher interface, 001 authorization, source reader, dynamic validator, single current store, and external activity-use guard responsibilities. Evidence: `diagrams/guided-notes-components.puml` / `.png`, `diagrams/guided-notes-classes.puml` / `.png`, and `diagrams/guided-notes-sequence.puml` / `.png`.
- **Test coverage — PASS (specification)**: TC-01–TC-09 and TC-E01–TC-E16 trace feature and edge behavior, including dynamic locations, snapshot lifecycle, activity guard, storage failure, session isolation, and all target viewports. Implementation tests must retain this traceability. Evidence: [spec.md](./spec.md), Verification Plan.
- **Test reporting — PASS**: The plan and [quickstart.md](./quickstart.md) list `npm run typecheck`, `npm run test:run`, and `npm run build`; implementation completion must report exact results and explain any check that cannot run.
- **Proportionate complexity — PASS**: Reuse the existing single Node process, same-origin API, JSON-style local persistence, and session registry. Google API access, one encrypted record, and an in-memory preview registry address accepted requirements without a database, OAuth flow, distributed store, or parser dependency. Evidence: [research.md](./research.md).

## Project Structure

### Documentation (this feature)

```text
specs/002-import-guided-notes/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── guided-notes-api.md
├── checklists/
│   └── requirements.md
└── tasks.md                 # Phase 2 output; not created by speckit-plan
```

### Source Code (repository root)

```text
.env.example                            # Add empty names for Google and encryption keys
.gitignore                               # Add encrypted store and temporary-file patterns
src/
├── client/
│   ├── api/
│   │   └── guided-notes-api.ts          # Typed same-origin management calls
│   ├── components/                      # Import form, preview, list, and confirmation UI
│   ├── pages/
│   │   └── TeacherPage.tsx              # Current Guided Notes management states
│   └── App.tsx                           # Teacher-page navigation/state integration
├── server/
│   ├── auth/
│   │   └── require-teacher-session.ts   # Shared 001 page-session authorization
│   ├── guided-notes/
│   │   ├── guided-notes-routes.ts       # Protected feature endpoints
│   │   ├── guided-notes-service.ts      # Validation, preview, and mutations
│   │   ├── google-sheets-reader.ts      # Fixed Google API endpoint and response mapping
│   │   ├── marker-parser.ts             # Dynamic worksheet scan and Q/A pairing
│   │   ├── import-preview-registry.ts   # Session/page-bound ephemeral snapshots
│   │   └── encrypted-guided-notes-store.ts # Authenticated encryption and atomic persistence
│   └── app.ts                            # Mount feature routes and shared guard
└── shared/
    └── guided-notes-contracts.ts         # Safe request/response and validation types
data/
├── accounts.json                         # Existing 001 local account store
└── guided-notes.enc                      # New local encrypted singleton store; never sent to client
scripts/
└── seed-demo-accounts.ts                 # Existing 001 synthetic account seeder
tests/
├── unit/
│   ├── client/                           # Teacher flow and viewport regressions
│   └── server/                           # Reader, parser, preview, guard, and store tests
└── integration/                          # Protected API and persistence behavior
```

**Structure Decision**: Keep the existing single repository and `src/client`, `src/server`, and `src/shared` boundaries from 001. Add a focused `src/server/guided-notes` feature module and shared request/response types; extend the existing teacher page and API client. Extract the page-bound teacher-session check from the current auth route implementation into a shared helper so the new endpoints revalidate the exact 001 session without duplicating cookie selection. Use injected source, storage, and activity-guard dependencies for deterministic tests. Ignore `data/guided-notes.enc` and uniquely named temporary siblings in `.gitignore`.

## Import, Session, and Persistence Decisions

- **Diagram-led flow**: `guided-notes-components.puml` defines component boundaries; `guided-notes-classes.puml` defines the one-note/question/answer/location relationships; `guided-notes-sequence.puml` defines authorization, source read, validation, preview confirmation, mutations, and activity-use rejection. Keep implementation responsibilities aligned with these diagrams and validate code-to-diagram consistency during implementation.
- **Authentication boundary**: Every feature request carries the current `X-Page-Id` and matching `auth_session_<pageId>` HttpOnly cookie. Select only the matching page cookie and revalidate active teacher identity at each request and immediately before accepting a mutation. Do not accept a role from the browser or fall back to another page's cookie. Leave 001's distinct student-group sessions unaffected.
- **Google Sheets reader**: Accept HTTPS links only after strict URL parsing against the exact Google Sheets host and expected spreadsheet path. Extract the document ID; call only the fixed Sheets API v4 endpoint using a server environment API key in the request header. Request the document title, all worksheet grid values, and merge ranges needed for parsing. Never fetch a caller-supplied host or modify the source. A public-link/organization policy or API failure becomes an actionable Traditional Chinese source error.
- **Dynamic marker scan**: Iterate every returned worksheet row and cell. Read explicit text values only; treat formulas, formatting, images, and unrelated text as non-markers. Derive worksheet name and A1 address from the current response indices; inspect the top-left anchor of a merged cell once. Parse complete markers, validate syntax, and pair exactly one Q and A for each positive non-zero, non-zero-padded question number across the entire workbook. Do not use visible number columns, sample positions, sheet names/order, fixed spacing, or fixed question counts. Collect all recoverable errors in one validation result and never create a preview for an invalid workbook.
- **Preview lifecycle**: On entry or reload, await creation of a server-issued flow scoped to the active teacher session/page. Creating it invalidates the previous flow and its work. Reserve a validation generation before any asynchronous read, recheck session/flow/generation after the read before publishing a preview, and ignore stale responses in the UI. A new validation invalidates any earlier generation and preview. Cancel/leave clears local state immediately and requests server disposal by flow ID; re-entry rotates the server flow even if that request did not arrive. Keep one flow and one immutable preview per teacher session/page in memory. The preview expires after 15 minutes. Confirmation checks flow/generation again inside the mutation coordinator and uses the validated snapshot and submitted name without rereading Google Sheets.
- **Flow initialization order**: Increment a page-local `openSequence` in `sessionStorage` before each new initialization. In the teacher session/page registry, accept higher sequences atomically, return the current flow for a retry with the same sequence, and reject older requests or retries of disposed flows. Retain the highest sequence until the session ends so an old request cannot reopen a flow after disposal. Keep tokens and drafts in component memory.
- **Singleton mutations**: Persist an opaque state revision for both the current note and the empty state. Generate a fresh revision with each successful write and retain the previous revision on failure. Return the complete `{ revision, currentNote }` state after every successful mutation, including whole-note deletion. Validation checks the displayed revision before source access and binds it to the resulting preview. Inside the shared mutation coordinator, compare the bound revision for import or the submitted revision and note ID for edits/deletes before the activity guard and atomic commit. A mismatch returns `STALE_CURRENT_NOTE`; refresh the current state and revalidate the source for another import attempt. Partial deletion removes the selected questions and their paired answer areas and leaves at least one question. Whole-note deletion requires explicit UI confirmation.
- **Encrypted persistence**: Serialize the complete note, including source ID and dynamic locations, as an AES-256-GCM payload with a new random IV on each write. Load the Base64 value in `GUIDED_NOTES_ENCRYPTION_KEY` and require it to decode to exactly 32 bytes; keep only a version, IV, authentication tag, and ciphertext in `data/guided-notes.enc`. Write and sync a unique temporary sibling, close it, then replace the target only after a complete write; never remove the prior file first. Verify replacement behavior on the target Windows platform. Missing/wrong keys, authentication failures, or write/replace errors fail closed and preserve the old record. Serialize operations in this single-process MVP; no cross-process coordination is planned.
- **Activity-use boundary**: Call an injected `ActivityUseGuard` before rename, reimport replacement, question deletion, and whole-note deletion, then recheck immediately before commit inside the shared mutation coordinator. When an activity feature is integrated, activity start and finish transitions must use that same coordinator so an activity cannot start between the guard decision and the note mutation. Feature 002 does not add activity creation, completion tracking, history edits, or status grouping. With no activity feature integrated in the current MVP, the production adapter reports no active use; tests inject both active and inactive outcomes.
- **Viewport and text safety**: Keep the outer document within 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100%. Put long question and error lists in visible internal regions operable by mouse and keyboard. Do not hide or clip content. Render imported text as inert text, never as HTML or executable instructions.
- **Exact question numbers**: Use canonical decimal strings from source markers through matching, storage, API and deletion. Order by digit count and then lexicographically within each digit count. Cover adjacent values above the exact JavaScript integer range in parser and deletion tests.

## Phase 0: Research

See [research.md](./research.md). Decisions cover public Google Sheets access and the fixed API endpoint; dynamic cell scanning and merge handling; the validated snapshot and preview lifetime; encrypted single-file persistence and fail-closed behavior; 001 teacher-session reuse; activity-use guarding; and the four viewport constraints. The research records alternatives and the assumptions that remain outside the MVP, including private-source access and cross-process storage coordination.

## Phase 1: Design & Contracts

- [data-model.md](./data-model.md) defines the singleton current snapshot, questions and paired answer areas, dynamic source locations, transient validation errors/previews, external activity-use guard, and encrypted file envelope.
- [contracts/guided-notes-api.md](./contracts/guided-notes-api.md) defines the protected same-origin API for reading current notes, validating a source, confirming a snapshot, renaming, deleting questions, and deleting the current note.
- [quickstart.md](./quickstart.md) documents local configuration, public source requirements, encryption key setup, the existing login setup, planned automated checks, and manual/real-browser acceptance scenarios.
- Complete code fixes from the data-handling and diagram reviews before recording browser acceptance. If a later fix affects an accepted browser scenario, rerun it on the final code and record the new result before completing verification.
- `diagrams/guided-notes-{components,classes,sequence}.puml` and matching PNG renders remain the architecture blueprint and are referenced above.

## Post-design Constitution Check

- **MVP scope — PASS**: Research and design keep one current note and the accepted management actions; no completion grouping, source mutation, student feature, or activity implementation has been added.
- **Input validation — PASS**: The parser, API contract, and data model cover URL, public access, marker errors, names, stale targets, question selection, expired previews, and mutation failures with stable actionable errors.
- **Interface language — PASS**: Contract examples and quickstart-facing messages use Traditional Chinese; imported titles and question text remain source-authored.
- **Viewport fit and reachable overflow — PASS (design)**: Spec, plan, and quickstart carry all four viewport dimensions and the internal-overflow/no-hide/no-clip behavior for every Guided Notes state. Browser verification remains an implementation acceptance step.
- **Sensitive data — PASS**: Server-only API key, AES-256-GCM key handling, no-store responses, memory-only preview, encrypted singleton storage, and redaction requirements are reflected in design artifacts.
- **Diagram blueprint — PASS**: Research, data model, API contract, and module boundaries map to all three existing 002 PlantUML diagrams and rendered PNGs.
- **Test coverage — PASS (specification)**: The manual and automated acceptance plan maps TC-01–TC-09 and TC-E01–TC-E16 to tests; it includes parser positions, public source failures, session isolation, snapshot behavior, store failure, activity guard, and viewport states.
- **Test reporting — PASS**: [quickstart.md](./quickstart.md) records exact planned commands and completion-report expectations. No product tests were run for this plan artifact.
- **Proportionate complexity — PASS**: One small feature module, one file-backed encrypted record, one in-memory preview registry, one external source API, and one reused session guard fit the local MVP without a database or added parsing dependency.

## Complexity Tracking

No Constitution violations or additional projects are planned. The preview registry, authenticated encryption, and activity-use adapter each exist to meet explicit snapshot, sensitive-data, persistence, or protection requirements documented in the specification.






