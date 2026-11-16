# Research: 登入驗證

## 1. Client and local server topology

**Decision**: Build one Vite React TypeScript client and one Express Node.js API in this repository. Bind the Vite and API servers to loopback only. During development Vite proxies `/api` to the API, keeping browser requests same-origin.

**Rationale**: Vite provides a React TypeScript starter and local development server. The Vite server configuration exposes an explicit host option, so the app can listen on `127.0.0.1` rather than accepting LAN traffic. A same-origin proxy avoids a separate browser CORS configuration and lets the API set its session cookie on the app origin.

**Alternatives considered**: A separate frontend/backend repository would duplicate setup and types for this small MVP. Binding to `0.0.0.0` would expose a local classroom demo to the network without a requirement to do so. A hosted backend or database is outside the request.

**Sources**: [Vite Getting Started](https://vite.dev/guide/), [Vite server options](https://vite.dev/config/server-options).

## 2. React, TypeScript, Tailwind CSS, and Vitest

**Decision**: Use the official Vite React plugin, TypeScript for both client and server, Tailwind CSS v4 through `@tailwindcss/vite`, and Vitest using the Vite configuration. Keep server tests in Node and use jsdom for DOM/form tests.

**Rationale**: The choices match the user's requested stack. Vite supports React Fast Refresh and TypeScript transpilation, but does not type-check TypeScript, so the build/check scripts must run `tsc` separately. Tailwind's current Vite integration uses a dedicated Vite plugin and a CSS import. Vitest uses Vite configuration and supports separate browser-like test environments.

**Alternatives considered**: Tailwind v3/PostCSS adds configuration that is unnecessary for this Vite app. A separate test runner would create another configuration surface. Browser end-to-end tooling is not required to cover this MVP's service, API, and form acceptance cases.

**Sources**: [React TypeScript guide](https://react.dev/learn/typescript), [Vite features](https://vite.dev/guide/features), [Tailwind CSS with Vite](https://tailwindcss.com/docs/installation/using-vite), [Vitest guide](https://vitest.dev/guide/), [Vitest test environments](https://vitest.dev/config/environment).

## 3. Password hashing and runtime baseline

**Decision**: Require Node.js 24.7 or later and use the asynchronous built-in `node:crypto` Argon2id API. Store an algorithm/parameter-tagged hash with a unique random 16-byte salt for each account. Use Argon2id parameters of 19 MiB memory, 2 passes, 1 lane, and a 32-byte output; tune only if measured local login time exceeds the one-second goal. Compare derived values with a fixed-time comparison after verifying equal lengths.

**Rationale**: OWASP recommends Argon2id for new password storage and lists 19 MiB, two passes, and parallelism one as a minimum configuration. Node's v24.7+ crypto API includes asynchronous Argon2 and random salt inputs, avoiding an additional hashing package and native add-on. Hashing occurs only in the server process; JSON and API responses never contain plaintext passwords.

**Alternatives considered**: Node's built-in scrypt is appropriate when Argon2id is unavailable, with OWASP's recommended work factors. It is not selected because the app can require the Node 24.7+ runtime and use the preferred Argon2id algorithm directly. Fast general-purpose hashes such as SHA-256 are not password-storage algorithms.

**Sources**: [Node.js v24 Crypto API](https://nodejs.org/download/release/v24.22.1/docs/api/crypto.html#crypto-argon2algorithm-parameters-callback), [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

## 4. Persistent JSON accounts and fixed local roster

**Decision**: Store the account roster at `data/accounts.json`. A one-time `seed:demo` command creates exactly one teacher and two groups of two students using stable IDs (`T001`, `S001`, `S002`, `S003`, `S004`) and synthetic names. The five synthetic accounts share a local-only initial test password. The command reads `DEMO_INITIAL_PASSWORD` from an untracked local environment file, hashes it separately with a random salt for each row, and writes only hashes. It fails if the file already exists; server startup reads and validates the file but never resets it. The file persists across server restarts and is excluded from Git because it holds credential hashes.

**Rationale**: The stable roster meets the request for permanent test data without checking raw passwords into the repository. First-run creation is explicit, and refusing to overwrite an existing file prevents a restart from destroying the dataset. The server account loader validates the JSON shape and unique IDs, and never serves the password-hash field to the browser.

**Alternatives considered**: Generating a random roster at every startup violates stability. Committing known plaintext credentials violates the project's sensitive-data rule. A database would add operational setup for five immutable MVP accounts. A checked-in hash file would bind the roster to an undisclosed fixed password and make safe rotation awkward.

**Sources**: [Node.js Crypto API](https://nodejs.org/api/crypto.html), [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

## 5. Session state, replacement, refresh, and per-tab identity

**Decision**: Keep active session records in server-side maps in the single Node process. The browser receives only an opaque cryptographically random session ID in an `HttpOnly`, `SameSite=Lax`, `Path=/` cookie. Because cookies are shared across tabs, each tab also creates a non-secret random page ID in `sessionStorage` and sends it in `X-Page-Id`; the server binds the session to that page ID. The page ID is not a credential. The app checks `/api/auth/session` on load/refresh and every three seconds while authenticated. A mismatched or revoked page receives `409 SESSION_REPLACED`; the client returns to login without clearing the cookie that may belong to another current tab. Protected requests are validated server-side and rejected immediately after revocation. Sessions have an eight-hour absolute expiry; refresh does not extend it. A server restart clears sessions and requires login again.

After password verification completes, the service synchronously replaces the active session for the login key: `teacher:<accountId>` for the teacher or `student-group:<groupId>` for a student. In that same non-async registry operation it revokes the previous record and stores the new record. A failed credential check never calls the replacement operation. In the single Node process, the synchronous map update is the linearization point for nearly concurrent successes; the last successful request accepted by that operation remains active.

**Rationale**: Server-side session state permits immediate revocation and refresh-time validation. An HttpOnly cookie keeps the session secret out of browser JavaScript and Web Storage. The separate page ID handles the browser behavior where a cookie update in one tab is automatically sent by other tabs: a superseded tab cannot refresh into the new tab's identity. The absolute limit caps long-lived sessions while avoiding a sliding-expiry mechanism during a classroom activity.

**Alternatives considered**: Storing a session token in `localStorage` or `sessionStorage` makes it readable to JavaScript and does not meet the cookie-based session guidance. A stateless JWT makes per-account/group revocation and the concurrency edge case needlessly complex. A persistent or distributed session store is unnecessary for one localhost process. The in-memory session limitation is explicit: this design is not for clustered or multi-host deployment.

**Sources**: [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [Express session middleware](https://expressjs.com/en/resources/middleware/session/), [Express security best practices](https://expressjs.com/en/advanced/best-practice-security/).

## 6. Generic login errors and account privacy

**Decision**: Return the same user-facing Traditional Chinese message for an unknown ID and an incorrect password. Never return role, group, account existence, hashes, or submitted credentials on a failed attempt; redact request bodies in logs.

**Rationale**: This preserves FR-004/FR-009 and avoids revealing whether an ID is registered. Field-level empty-value errors remain distinct and actionable as specified.

**Alternatives considered**: Detailed “unknown account” messages make diagnosis easier but disclose account existence and conflict with the specification.

## 7. Test strategy

**Decision**: Use Vitest for unit and API integration tests. Use Node for password, file-store, session-registry, and Express tests; use jsdom and React Testing Library for the login form. Tests map to TC-01–TC-11 and use only synthetic data and environment-provided test passwords.

**Rationale**: Vitest shares the Vite toolchain while supporting Node and DOM environments. Vite does not type-check TypeScript, so type checking is a separate command and is not substituted by tests.

**Alternatives considered**: Browser automation would be an additional dependency and is unnecessary for this feature's planned acceptance checks; it may be added later if a real-browser regression requirement arises.

**Sources**: [Vitest guide](https://vitest.dev/guide/), [Vitest configuration environments](https://vitest.dev/config/environment), [Vite TypeScript features](https://vite.dev/guide/features).
