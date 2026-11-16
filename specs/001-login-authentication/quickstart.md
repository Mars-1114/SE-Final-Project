# Quickstart: 登入驗證

This guide is for the planned localhost MVP. It describes setup and validation; it does not include implementation code.

## Prerequisites

- Node.js 24.7 or later and npm.
- A browser on the same computer.
- No external database or hosted service.

## Initial setup

1. Install dependencies from the repository root with `npm install`.
2. Create a local `.env.local` file and set a private `DEMO_INITIAL_PASSWORD` value shared by the five synthetic accounts. This is for local testing only; do not reuse a real password, commit the file, or print the value.
3. Run `npm run seed:demo` once. It creates `data/accounts.json` containing five fixed records: `T001`, `S001`, `S002`, `S003`, and `S004`. The password is Argon2id-hashed with a unique salt for each account. The seeder fails if the file already exists.
4. Keep `data/accounts.json` in place. API startup reads it and must not regenerate or overwrite it.

## Run on localhost

Use two terminals from the repository root:

```text
npm run api:dev
npm run dev
```

Open `http://localhost:5173`. The Vite server binds only to loopback and forwards `/api` requests to the Node API on `127.0.0.1:3001`.

## Validate the feature

Run the planned checks:

```text
npm run typecheck
npm run test:run
npm run build
```

Vitest coverage must trace to TC-01–TC-11. It should include server password/account/session tests, API tests, and React form tests. Tests use synthetic identities; do not print or commit the initial password.

Manual scenarios:

1. Log in with `T001` using the local setup password; confirm the teacher interface and refresh the page. The interface should return as the teacher while the session is valid.
2. Log in with `S001`; confirm the student interface and `G01` assignment. Repeat with `S003` to confirm `G02`.
3. In two tabs, log in as `S001` and then as `S002`. The second successful login replaces the first `G01` session. The first tab returns to login on session validation, and refresh cannot restore its former session.
4. Repeat with `S003` and `S004` to exercise `G02`. A login for `G02` must not replace an active `G01` session.
5. While `S001` is active, attempt a same-group login with an incorrect password in another tab. It must show the generic credential error and leave `S001` active.
6. Try an unknown ID and a wrong password; confirm both show `帳號或密碼錯誤，請重新輸入。`. Check blank account/password messages separately.
7. Submit two successful same-group logins concurrently. After both finish, only the session installed by the last accepted registry operation may access the student view.
8. Verify `data/accounts.json` has the five fixed IDs, one teacher, two students per group, and hashes only. Restart the API and verify the same records remain. Existing sessions require a new login after the restart.

For exact field and status behavior, see [auth-api.md](./contracts/auth-api.md); for account and session invariants, see [data-model.md](./data-model.md).
