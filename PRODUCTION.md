# Running LendLoop in production

What I would change before real neighbours used it.

## Identity and access

- Move roles from `ADMIN_EMAILS` to Clerk organisation roles or a Convex-managed role table with an
  audited admin action to grant them, so promoting someone does not need a deploy.
- Require verified email for borrowing, and add rate limits on requests per user
  (`@convex-dev/rate-limiter`).
- Log admin actions (removals, Trusted Lender changes) to an append-only audit table that admins
  can read but not edit.

## Automation and reliability

- Replace the self-rescheduling retry with `@convex-dev/workpool` or `@convex-dev/action-retrier`
  for bounded parallelism, jitter and an `onComplete` hook, and alert when an event ends failed.
- Run n8n in queue mode with Postgres (not SQLite) and Redis, behind TLS, with basic auth or SSO on
  the editor, and pin the image version.
- Store the two signing secrets in a secret manager and rotate them with a dual-secret window:
  verify against the new and old secret for a day, then drop the old one.
- Move n8n's sent-event memory from workflow static data to a table (or Redis). Static data is
  last-writer-wins across executions that run at the same moment, as when one approval also
  declines overlapping requests, so an id can occasionally be lost and a later retry of that
  event would be sent again.
- Include the HTTP method and path in the signed string as well as the timestamp and body, so a
  signature can never be valid for another endpoint (today each endpoint's body schema already
  rejects a body meant for another).
- Tell a lender when an admin removes their listing; today a loan in progress stays open and
  shows "Listing removed", but no notice is sent.
- Add a nonce table on the Convex side to reject exact replays inside the five-minute window
  (today replays are harmless because write-backs are idempotent, but explicit is better).
- Send real messages through a transactional email provider with bounce handling, an unsubscribe
  link, and per-user notification preferences.
- Ship n8n and Convex logs to one place (Datadog or Sentry) with the loan id as the correlation id.

## Data

- Keep loan dates in the neighbourhood's time zone instead of UTC, so "overdue" matches local days.
- Add retention: purge `automationEvents` after 90 days and anonymise users who delete their
  account (Clerk `user.deleted` webhook into Convex).
- Add pagination to the board and the admin loan list before they grow past a few hundred rows.

## Delivery

- CI: type-check, lint and `npm test` on every pull request; deploy Convex with
  `npx convex deploy` and Next.js on Vercel from main.
- Preview deployments per branch with their own Convex preview deployment and a test n8n.
- Playwright end-to-end tests for the two-browser lend and borrow flow with Clerk test users.
