# Issue #7 validation — web shell and registration

Validated locally on macOS on 2026-12-23 with Node 24.21.0, npm 11.19.0, Vite 8.4.5 and PostgreSQL 18.1. No external deployment, real client records, or financial documents were used.

## Automated checks

- `npm ci`: clean lockfile install and ignored Prisma generation passed; audit reported zero vulnerabilities. Frontend additions are pinned in the web workspace and root lockfile.
- `npm run build`, `npm run lint`, `npm run typecheck`, `npm run format:check`, and `git diff --check`: passed. Both frontend and API production builds succeeded.
- `npm test`: 58 tests passed: 5 infrastructure guards, 14 frontend Vitest/Testing Library tests, and 39 API tests. The root command now invokes both workspaces. Frontend coverage includes validation/focus, normalized request payload with preserved password spaces, pending/double-submit prevention, safe success, zero credential mutation variables and cleared mutation cache, 409/422/429/503/500 handling, network ambiguity, malformed success, route placeholders, and navigation.
- `npm run test:integration`: 31 real PostgreSQL schema/registration tests passed after browser smoke. The guarded runner reset only its marked test schema, reapplied the existing migration and verified no-op reapplication. This also removed the disposable browser fixture. Backend source, schema and infrastructure helpers are unchanged by #7.

## Browser smoke against the real API

Started a temporary local Vite/API pair, supplying the separately owned test database URL only to the API process. Vite `/api` proxy connected the actual form to the actual endpoint. No root environment file or development database was changed.

In a separate Safari window:

1. Loaded `/register` directly; inspected desktop form labels and layout.
2. Submitted the empty form; field errors appeared and focus moved to Your name.
3. Entered a clearly synthetic owner, organization and `example.test` email, using Tab between inputs. Submitted successfully; the API recorded HTTP 201 and the page confirmed account/workspace creation plus “You are not signed in.” Browser password-save prompts were dismissed.
4. Reloaded and submitted the same normalized email; the API recorded HTTP 409. The focused error summary showed an actionable duplicate message and safe request reference, the email field showed its error, and the password was cleared.
5. Resized the window to its narrow native minimum and increased page zoom three steps. Inspected single-column reflow, wrapped navigation, error text, hints, full-width fields and submit button without horizontal clipping. This is a narrow-window/zoom check, not real-device emulation or a measured 375px viewport test.
6. Used Option-Tab from the password field and Return to activate submit; missing-password validation returned focus to the password field. Safari's ordinary Tab preference skips buttons; no user setting was changed.

Temporary servers were stopped after smoke; API shutdown completed. Layout/route tests cover staff/client/login/not-found placeholders without API calls. Direct client-route browser verification was not completed after the test window changed; direct registration loading was verified. Browser screenshots were inspected during smoke but are not committed artifacts.

## Review fix — static preview boundary

Senior review identified that Vite inherits `server.proxy` for preview unless explicitly overridden. The user selected the fix: `preview: { proxy: {} }` now disables that inheritance, matching README's static-preview contract. Frontend typecheck, repository lint, formatting and whitespace checks passed after the change. A temporary preview check served the built `/register` route and sent GET/POST `/api` requests while a harmless sentinel backend listened on port 3001; no requests reached the backend. Both temporary servers were stopped afterward. No database or account was needed for this check.

## Boundaries and follow-up

The frontend stores no credentials in URLs, browser storage, persisted query caches, or mutation variables. It keeps only the live form/in-flight request values, clears the password after submission, and does not retry registration automatically. Network/timeout or malformed-success failures explain that account creation may already have happened. Errors use controlled copy and validated public field names/request IDs rather than raw server messages.

No session, protected dashboard, client self-registration or fabricated business data is introduced. Full onboarding remains M2. Browser testing covered Safari locally, not Chrome/Firefox, actual mobile hardware, screen-reader certification, Linux CI, or the reusable Playwright orchestration planned for #8. No production hosting rewrite/API proxy is provisioned: see [README](../../../README.md#frontend-routes-and-api-integration) for required deployment routing and preview limitations. Frontend/backend registration schemas currently mirror one another and must stay aligned.
