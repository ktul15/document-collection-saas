# Issue #37 validation — guarded synthetic M2 demo

Validated locally on 2026-12-28 with Node 24.21.0/npm 11.19.0 and the existing native PostgreSQL 18 cluster. Feature branch: `feature/37-guarded-synthetic-M2-demo-seeds`; clean starting HEAD and live remote `dev` both `707463e36c6f154d3da7df0589d2347d417e6b1c`. Issue scope read live from GitHub. No Git/GitHub mutations were performed.

## Checks actually run

| Command/check | Result |
| --- | --- |
| `npm run lint` | Passed; after a CLI-only diagnostic change, focused ESLint on `infra/postgres/demo.js` passed. |
| `npm run typecheck` | Passed, both workspaces including new seed TypeScript. |
| `npm run format:check` | Passed; focused Prettier after the CLI diagnostic change also passed. |
| `npm run test:unit` | Passed: 21 infrastructure, 72 web and 117 API tests. |
| `node --test infra/postgres/demo.test.js` | 4 passed, including rerun after CLI diagnostic change. |
| `npm run build` | Passed, web and API production builds. |
| `npm run prisma:validate` / `npm run prisma:generate` | Passed; generated ignored client only, no schema/migration changes. |
| `npm run db:start` / `npm run db:prepare-tests` | Passed with local service permissions; development data was not reset. |
| `npm run test:integration` | Passed: 12 files, 159 tests, including 4 new seed tests; existing migration replay/upgrade, queue and SMTP checks passed. |
| `npm run demo:setup` / `npm run demo:seed` (twice) | Passed against the newly provisioned, separately marked demo database. |
| CLI acceptance via Node assertions | Passed: repeated setup/seed preserve all rows; wrong reset confirmation fails without writes; exactly confirmed reset empties demo application data; reseed restores stable baseline (excluding newly salted password hashes); migration history retained; development row/history snapshot unchanged; generated login password absent from CLI output. |

Focused seed tests verify persisted counts/IDs, unchanged repeat runs including edits, no seeded bearer/mail records, real Argon2id verification and login, multi-workspace discovery, archived/revoked access denial, cross-tenant/client denial, rollback on constraint failure, unknown-data refusal and overlapping seed/reset refusal. Guard tests cover production (process and root-file values), wrong confirmation/extra arguments, ambiguous exported URLs, foreign host/port/database/role/protocol/query/fragment, unmarked/foreign ownership, elevated roles and inherited memberships.

The initial sandboxed database-start attempt could not bind its probe; rerunning with service permissions succeeded. An initial read-only acceptance snapshot assumed all current tables existed in development; its older schema lacked invitations. The snapshot was corrected to include absent-table state, then the full acceptance check passed. No development migration/reset was run.

## Limits and delivery

Browser tests were not run: no browser behavior changed; real login/authorization and existing backend regressions were exercised by integration tests. Demo setup/reset was exercised locally only, not in CI or a deployed/public environment. The project cluster remains running; the demo database is seeded. Normal root `.env` is unchanged; generated private demo connection/password files remain ignored under `.local/postgres/`.

Senior-code-reviewer findings and user fix selection are the remaining pre-commit gate. GitHub issue/project updates, staging, commits, pushes, PRs, actual PR CI inspection and merges remain with the user. No CI, merge or issue-completion claim is made.
