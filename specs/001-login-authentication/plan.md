# Implementation Plan: 登入驗證

**Branch**: `001-login-authentication` (Spec Kit feature branch name)  
**Date**: 2026-11-16  
**Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-login-authentication/spec.md`, including the user's requested Vite, React, TypeScript, Node.js, Tailwind CSS, Vitest, localhost runtime, JSON account storage, and permanent synthetic test roster.

## Summary

Build a local-first login web app with a React and TypeScript single-page client and a Node.js/Express API. The API reads pre-provisioned identities from a persistent JSON file, verifies password hashes, and maintains one active server-side session for the teacher account and one per student group. A Vite proxy keeps browser API calls same-origin during local development. The fixed synthetic roster contains `T001`, `S001`–`S004` in two groups; its JSON file is created once from a local environment password and is never reset at server startup. The browser retains only a non-secret per-tab identifier in `sessionStorage`; an opaque session cookie remains HttpOnly. Vitest covers the acceptance and edge-case cases in the spec.

## Technical Context

**Language/Version**: TypeScript 5.x for client and server; Node.js 24.7+ (native asynchronous Argon2 API).  
**Primary Dependencies**: React, Vite, `@vitejs/plugin-react`, Tailwind CSS v4 with `@tailwindcss/vite`, Express, `dotenv`, `tsx`, Vitest, React Testing Library, and `jsdom`. Password hashing uses Node's built-in `node:crypto` Argon2id API.  
**Storage**: `data/accounts.json` for persistent account records; in-memory maps in the single Node process for active sessions.  
**Testing**: Vitest; Node environment for server tests and jsdom for React form tests. Run `npm run test:run`; type-check with `npm run typecheck`.  
**Target Platform**: Local development on Windows, macOS, or Linux; browser and Node API bind to loopback only (`localhost` / `127.0.0.1`).  
**Project Type**: Single-repository full-stack web application with shared TypeScript contracts.  
**Performance Goals**: Five provisioned test users; successful local login should complete within one second at p95 on a typical development machine. There is no throughput or multi-host target.  
**Constraints**: No hosted service or external database; no account-management UI; never expose hashes or credentials to the client/logs. One Node process owns session state. A server restart invalidates sessions and requires a new login, while it preserves `accounts.json`. Use an eight-hour absolute session limit for a classroom-length local run.  
**Scale/Scope**: One teacher and four synthetic students in two fixed groups; login, role selection, session replacement, refresh recovery, and validation only.

## Constitution Check

*Pre-design gate: all required principles pass before research; rechecked after Phase 1.*

- **MVP scope — PASS**: The plan implements only the specified login, role, group, session uniqueness, refresh recovery, JSON account persistence, and the user-requested five-record fixture. No quiz or account-management feature is added. Evidence: [spec.md](./spec.md), FR-001–FR-011.
- **Input validation — PASS**: Required-field messages and the shared invalid-credential message are specified. The API contract also defines invalid request shapes. Evidence: [spec.md](./spec.md), EC-01–EC-06; [contracts/auth-api.md](./contracts/auth-api.md).
- **Interface language — PASS**: The login UI, validation errors, and role placeholders use Traditional Chinese and Taiwan usage. Evidence: [spec.md](./spec.md), Project Constraints.
- **Sensitive data — PASS**: Argon2id hashes and salts stay in the server-only JSON file; an untracked local environment value is used only by the first-run seeder; session IDs are in HttpOnly cookies; logs and responses redact credentials. Evidence: [research.md](./research.md), [data-model.md](./data-model.md).
- **Diagram blueprint — PASS**: The component, class, and sequence `.puml` files and their PNG renders exist in `./diagrams/`. The design follows their login page, authentication service, account/group data, active-session registry, and role selector responsibilities. The page identifier in this plan is a refinement needed to preserve page-level uniqueness when browsers share cookies across tabs. Evidence: `diagrams/login-components.puml` / `.png`, `diagrams/login-classes.puml` / `.png`, `diagrams/login-sequence.puml` / `.png`.
- **Test coverage — PASS**: TC-01–TC-11 cover all specified success, failure, concurrency, replacement, refresh, and persistent-fixture behaviors. Evidence: [spec.md](./spec.md), Verification Plan.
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
│   ├── auth/                # Login state and per-tab binding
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

## Phase 0: Research

See [research.md](./research.md). Decisions resolve the password-hashing algorithm, runtime baseline, account-file initialization, cookie/session model, session expiry, tab identity, local server topology, Tailwind integration, and Vitest environments.

## Phase 1: Design & Contracts

- [data-model.md](./data-model.md) defines accounts, roles, groups, active sessions, validation, relationships, state transitions, and the fixed test roster.
- [contracts/auth-api.md](./contracts/auth-api.md) defines the login and session-recovery API exposed by the app.
- [quickstart.md](./quickstart.md) documents local setup, first-run JSON creation, test commands, and end-to-end acceptance scenarios.

## Post-design Constitution Check

- **MVP scope — PASS**: Artifacts remain within the revised spec and explicitly requested local test roster.
- **Input validation — PASS**: The contract preserves field-specific empty errors and the same generic error for unknown IDs and wrong passwords.
- **Interface language — PASS**: User-visible examples and errors are Traditional Chinese.
- **Sensitive data — PASS**: Neither response DTOs nor logs expose hashes, raw session IDs, or submitted passwords; the seed password comes from local environment configuration.
- **Diagram blueprint — PASS**: Server components map to the three existing diagrams. The account JSON realizes provisioned identity data; the registry realizes the active-session component; role selection remains server-derived.
- **Test coverage — PASS**: TC-01–TC-11 are traceable and listed in the quickstart validation guide.
- **Test reporting — PASS**: Vitest and type-check commands are documented.
- **Proportionate complexity — PASS**: No external database, distributed session infrastructure, extra product area, or public deployment is planned.
