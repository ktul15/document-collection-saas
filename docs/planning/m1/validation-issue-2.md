# Issue #2 validation record

**State:** Workspace implementation validated locally; mandatory review/user selection and merge are still pending. GitHub issue/project state remains authoritative.

## Toolchain and dependency selection

Executed on macOS with Node **24.21.0** and npm **11.19.0**. Registry metadata was checked with `npm view <package> version engines peerDependencies --json` before pinning direct dependencies. Selected TypeScript **6.0.3** because typescript-eslint **8.77.0** declares TypeScript `<6.1.0` support; the latest TypeScript major was not adopted without parser compatibility. React/React DOM **19.3.1**, Vite **8.4.5**, its React plugin **6.4.0**, Express **5.3.0**, and Vitest **5.1.2** are pinned in their workspace manifests. One root lockfile resolves both workspaces.

## Executed checks

| Command | Result |
|---|---|
| `npm ci` | Passed from the root lockfile; 300 packages installed, 303 audited, zero reported vulnerabilities. Linux/CI installation has not been tested. |
| `npm run lint` | Passed typed ESLint and React rules with zero warnings. |
| `npm run format:check` | Passed for the configured source/config/README scope. Existing spec, AGENTS.md, docs, lockfile, and generated output are excluded. |
| `npm run typecheck` | Passed web/browser, Vite/Node configuration, API, and test type checks. |
| `npm test` | Passed two API smoke tests: listener-free module import/app construction and unavailable registration route. |
| `npm run build` | Passed frontend asset build and API compilation; API output excludes tests. |
| `git diff --check` | Passed after correcting Markdown trailing whitespace. |

Supertest binds an ephemeral local socket: the sandbox initially denied it with `EPERM`; rerunning with local socket access passed. This was an execution-environment restriction, not a skipped test. No database or mock database was involved.

## HTTP and process smoke checks

Executed `python3 /tmp/issue2-runtime-check.py`, a temporary local validation helper, with loopback socket access:

- `npm run dev` served frontend HTML and transformed React entry/application modules on port 5173 and API 404 responses on port 3001.
- Ctrl+C stopped both development processes; checked that neither port remained open.
- `npm run start --workspace @document-collection/api` served from compiled ESM output; no tests were emitted into production output.
- `npm run preview --workspace @document-collection/web` served built asset references on port 4173.
- With API port 3001 occupied, root development startup exited nonzero and stopped its Vite companion.

The API development runner does not watch files; restart after backend edits. This preserves immediate startup-error propagation without adding another process supervisor. Vite provides frontend reload.

## Negative command checks and ignore rules

Executed `python3 /tmp/issue2-failure-check.py`, another temporary helper. Injected temporary invalid source or failing tests, then removed every probe in cleanup:

- Root lint returned exit 1 for an explicit `any` violation.
- Root typecheck and build each returned exit 2 for invalid web TypeScript.
- Root format check returned exit 1 for unformatted source.
- Root test returned exit 1 for a deliberately failing test.
- `git check-ignore` confirmed dependencies, generated output, local environment files, service data, coverage, and TypeScript cache files are ignored, while `.env.example` remains trackable.

These helpers are ad hoc local verification, not maintained test-suite files. Standard commands above remain the reproducible contributor checks. The initial HTTP helper had a Python name-shadowing error; it was corrected before the complete successful smoke run. `python3 /tmp/issue2-docs-check.py` additionally passed JSON, local-link, code-fence, exact-version, probe-cleanup, and unchanged-AGENTS.md checks for the initial 30 changed files. Following senior review and user approval, AGENTS.md was updated to match the actual scaffold and commands; the final documentation check covers 31 files and verifies its mandatory workflow rules are preserved.

## Limitations and handoff

No browser-rendering, visual, accessibility, database integration, service startup, authentication, upload, or worker tests were run. Frontend evidence is HTTP/module serving and production compilation only. Compose services belong to #3, validated configuration/health/lifecycle and worker startup to #4, Prisma schema to #5, registration to #6, the UI shell/forms to #7, and shared database/browser testing infrastructure to #8. No migrations, environment secrets, cloud configuration, or deployments are introduced by this change.

## Later planning change

The Compose reference above records the scope at issue #2 validation time. Issue #15 and [ADR 0005](../../decisions/0005-defer-docker.md) subsequently defer Docker: issue #3 now covers native/local PostgreSQL, with local email setup in M2 and private storage setup in M4. This changes no recorded issue #2 test result.
