## Goal

Build the responsive UI shell and registration form.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

2 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/2
- https://github.com/ktul15/document-collection-saas/issues/4
- https://github.com/ktul15/document-collection-saas/issues/6

## Expected files

apps/web/src/app/; apps/web/src/components/; apps/web/src/features/auth/; apps/web/src/api/

## Scope

- Configure React Router, TanStack Query, React Hook Form/Zod, and Tailwind with a small accessible component foundation.
- Provide public landing/auth routes and clearly labeled staff/client layout placeholders.
- Connect registration to the real API with pending, validation, server-error, and success states.
- Explain the M1 registration-only state; do not show an authenticated workspace or fabricate session/dashboard data.

## Acceptance criteria

- [ ] Registration form submits to the actual backend and shows actionable failures.
- [ ] Keyboard navigation, form labels, and mobile-width layout are usable.
- [ ] Placeholder routes do not imply authentication or server authorization is complete.

## Verification

Run frontend lint/typecheck/build; test form states with Vitest and perform a documented browser smoke check against the API.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
