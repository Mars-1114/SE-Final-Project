# Implementation Plan: 登入驗證

**Branch**: `001-login-authentication` (Spec Kit feature branch name)  
**Date**: 2026-11-16  
**Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-login-authentication/spec.md`, including the user's requested Vite, React, TypeScript, Node.js, Tailwind CSS, Vitest, localhost runtime, JSON account storage, and permanent synthetic test roster.

## Summary

Build a local-first login web app with a React and TypeScript single-page client and a Node.js/Express API. The API reads pre-provisioned identities from a persistent JSON file, verifies password hashes, and maintains one active server-side session for the teacher account and one per student group. A Vite proxy keeps browser API calls same-origin during local development. The fixed synthetic roster contains `T001`, `S001`–`S004` in two groups; its JSON file is created once from a local environment password and is never reset at server startup. The browser retains a non-secret page identifier in `sessionStorage` and holds an exclusive Web Lock for that identifier before session restoration; each page uses a distinct `auth_session_<pageId>` HttpOnly cookie. The server selects only the cookie for the validated page ID and rechecks its stored binding and active login key; different-group tabs therefore retain independent credentials in the same browser cookie jar, including when login responses arrive in reverse order. Server-sent events notify replaced pages immediately. The page shell must fit the specified viewport baselines without page-level scrolling; any overflow remains accessible through operable internal regions. Vitest and manual browser checks cover the acceptance and edge-case cases in the spec.

## Technical Context

**Language/Version**: TypeScript 5.x for client and server; Node.js 24.7+ (native asynchronous Argon2 API).  
**Primary Dependencies**: React, Vite, `@vitejs/plugin-react`, Tailwind CSS v4 with `@tailwindcss/vite`, Express, `dotenv`, `tsx`, Vitest, React Testing Library, and `jsdom`. Password hashing uses Node's built-in `node:crypto` Argon2id API.  
**Storage**: `data/accounts.json` for persistent account records; in-memory maps in the single Node process for active sessions.  
**Testing**: Vitest; Node environment for server tests and jsdom for React form tests. Run `npm run test:run`; type-check with `npm run typecheck`.  
**Target Platform**: Local development on Windows, macOS, or Linux; browser and Node API bind to loopback only (`localhost` / `127.0.0.1`).

**Target Viewports**: 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100% browser zoom.

**Browser Identity Support**: The browser must support Web Locks API; the client fails closed if it is unavailable.
**Project Type**: Single-repository full-stack web application with shared TypeScript contracts.  
**Performance Goals**: No independent latency or throughput acceptance target is set for this five-account localhost MVP. Argon2id uses the selected OWASP baseline; there is no multi-host target.
**Constraints**: No hosted service or external database; no account-management UI; never expose hashes or credentials to the client/logs. One Node process owns session state. A server restart invalidates sessions and requires a new login, while it preserves `accounts.json`. Use an eight-hour absolute session limit for a classroom-length local run. Require the Web Locks browser API for page identity and fail closed when unavailable. At every target viewport, the document must not scroll; content overflow belongs in an operable internal region and must not be hidden or clipped.
**Scale/Scope**: One teacher and four synthetic students in two fixed groups; login, role selection, session replacement, refresh recovery, validation, and viewport-constrained UI only.

## Constitution Check

*Pre-design gate: all required principles pass before research; rechecked after Phase 1.*

- **MVP scope — PASS**: The plan implements only the specified login, role, group, session uniqueness, refresh recovery, JSON account persistence, the user-requested five-record fixture, and the viewport acceptance requirement. No quiz or account-management feature is added. Evidence: [spec.md](./spec.md), FR-001–FR-013.
- **Input validation — PASS**: Required-field messages and the shared invalid-credential message are specified. The API contract also defines invalid request shapes. Evidence: [spec.md](./spec.md), EC-01–EC-06; [contracts/auth-api.md](./contracts/auth-api.md).
- **Interface language — PASS**: The login UI, validation errors, and role placeholders use Traditional Chinese and Taiwan usage. Evidence: [spec.md](./spec.md), Project Constraints.
- **Viewport fit and reachable overflow — PASS (design)**: [spec.md](./spec.md) defines four target viewports, FR-013, EC-10, SC-006, and TC-15; the document shell has no page-level scrolling and overflow stays operable in internal regions. Runtime conformance remains an implementation acceptance check.
- **Sensitive data — PASS**: Argon2id hashes and salts stay in the server-only JSON file; an untracked local environment value is used only by the first-run seeder; session IDs are in page-named HttpOnly cookies; logs and responses redact credentials. Evidence: [research.md](./research.md), [data-model.md](./data-model.md).
- **Diagram blueprint — PASS**: The component, class, and sequence `.puml` files and their PNG renders exist in `./diagrams/`. The design follows their login page, authentication service, account/group data, active-session registry, role selector, and previous-page revocation responsibilities. The page identity coordinator uses an exclusive Web Lock for copied tab storage and reacquires it before session restoration after page resume; SSE handles immediate revocation. Evidence: `diagrams/login-components.puml` / `.png`, `diagrams/login-classes.puml` / `.png`, `diagrams/login-sequence.puml` / `.png`.
- **Test coverage — PASS (specification)**: TC-01–TC-15 cover the specified success, failure, concurrency, replacement, refresh, persistent-fixture, copied-page-identity, page-resume, and viewport-layout behaviors. Evidence: [spec.md](./spec.md), Verification Plan. T027 covers DOM and accessibility regressions, T028 implements the layout, and T029 verifies TC-15 in a real browser.
- **Test reporting — PASS**: The planned test and type-check commands are `npm run test:run` and `npm run typecheck`; implementation completion must report exact results. Evidence: [quickstart.md](./quickstart.md).
- **Proportionate complexity — PASS**: A single Express process, a JSON account store, in-memory sessions, and one Vite proxy fit a five-account localhost MVP; no database, distributed store, or external identity provider is introduced. Evidence: [research.md](./research.md).

## Project Structure

### Documentation (this feature)

```text
specs/001-login-authentication/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── auth-api.md
```

### Source Code (repository root)

```text
.gitignore                    # Excludes .env.local and data/accounts.json
src/
├── client/
│   ├── api/                 # Typed same-origin API client
│   ├── auth/                # Login state and Web Locks page identity
│   ├── components/          # Login form and shared UI
│   ├── pages/               # Login and role-specific placeholder views
│   └── App.tsx
├── server/
│   ├── accounts/            # JSON loader, schema checks, demo seeder
│   ├── auth/                # Argon2id verification and auth routes
│   ├── sessions/            # Active-session registry and expiry
│   ├── app.ts
│   └── index.ts
└── shared/
    └── auth-contracts.ts    # Safe request/response and role types
data/
└── accounts.json            # Local persistent file; never sent to client
scripts/
└── seed-demo-accounts.ts    # Creates the fixed test roster only if absent
tests/
├── unit/
│   ├── client/
│   └── server/
└── integration/
```

**Structure Decision**: Use one repository with `src/client`, `src/server`, and `src/shared`. This keeps the user-selected React/Vite and Node.js stack together, lets both sides share safe API types, and supports one local JSON store. Vite serves the client on `127.0.0.1:5173` and proxies `/api` to the Node API on `127.0.0.1:3001`; both ports are loopback-only. The app is started with separate client and API commands so no process manager is required.

## Session isolation and validation decisions

- FR-012 and TC-14 make explicit that teacher, G01, and G02 tabs may stay authenticated in the same browser. Cookie names are `auth_session_<canonical-lowercase-pageId>`; attributes remain HttpOnly, SameSite=Lax, Path=/, host-only, with an eight-hour maximum age for localhost HTTP.
- FR-013 and TC-15 add viewport containment to the page design: verify all login, status/error, teacher, and student states at 390×844, 768×1024, 1280×720, and 1280×600 CSS pixels at 100% zoom. Keep the outer document within each viewport; route any necessary overflow through visible, operable internal regions without hiding or clipping content.
- API routes select exactly the cookie matching a validated page ID (header for session/protected calls; query for EventSource), then verify the secret session ID, stored page binding, expiry, and active login-key mapping. No fallback cookie selection is allowed. Missing/invalid/duplicate input behavior and cookie preservation on errors and other-page logins are defined in contracts/auth-api.md.
- Different tabs set distinct cookie names. The registry’s accepted-login order remains authoritative for same-key replacement even if responses arrive out of order. Within one page, the client permits only one outstanding login submission.
- T011 must use a shared cookie jar and reverse response application order, with both different-key and same-key cases. T021 must exercise real-browser multi-tab refresh, background resume, and SSE reconnect; mocks alone do not verify cookie sharing.
- **Viewport acceptance**: TC-15 requires real-browser checks of all login and role states at each specified viewport. T029 executes the quickstart procedure after the T027 tests and T028 layout implementation are ready.
- The three PlantUML sources and PNGs describe page lock acquisition, server cookie selection, session replacement, SSE revocation, and gated restoration before implementation. T022 remains the final code-to-blueprint verification gate.

## Phase 0: Research

See [research.md](./research.md). Decisions resolve the password-hashing algorithm, runtime baseline, account-file initialization, cookie/session model, session expiry, cloned-tab identity collisions and page lifecycle, server-sent revocation, local server topology, Tailwind integration, and Vitest environments.

## Phase 1: Design & Contracts

- [data-model.md](./data-model.md) defines accounts, roles, groups, active sessions, validation, relationships, state transitions, and the fixed test roster.
- [contracts/auth-api.md](./contracts/auth-api.md) defines the login and session-recovery API exposed by the app.
- [quickstart.md](./quickstart.md) documents local setup, first-run JSON creation, test commands, and end-to-end acceptance scenarios.

## Post-design Constitution Check

- **MVP scope — PASS**: Artifacts remain within the revised spec and explicitly requested local test roster.
- **Input validation — PASS**: The contract preserves field-specific empty errors and the same generic error for unknown IDs and wrong passwords.
- **Interface language — PASS**: User-visible examples and errors are Traditional Chinese.
- **Viewport fit and reachable overflow — PASS (design)**: Target sizes and layout behavior are defined by FR-013, EC-10, SC-006, TC-15, and [quickstart.md](./quickstart.md). Actual UI conformance has not been re-run as part of this documentation-only update.
- **Sensitive data — PASS**: Neither response DTOs nor logs expose hashes, raw session IDs, or submitted passwords; the seed password comes from local environment configuration.
- **Diagram blueprint — PASS**: Server components map to the three diagrams, including the page identity coordinator and SSE path to the replaced page. The account JSON realizes provisioned identity data; the registry realizes active-session replacement; role selection remains server-derived.
- **Test coverage — PASS (specification)**: TC-01–TC-15 are traceable and listed in the quickstart validation guide. T027–T029 cover the viewport follow-up. T031 reruns the full verification suite after the layout changes.
- **Test reporting — PASS**: Vitest and type-check commands are documented.
- **Proportionate complexity — PASS**: No external database, distributed session infrastructure, extra product area, or public deployment is planned.
