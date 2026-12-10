# LendLoop

**Borrow what you need. Lend what you don't.**

A neighbourhood tool-lending board. Neighbours list tools they are happy to lend, ask to borrow
each other's tools for a date range, and approve, decline and close loans. n8n handles the
notifications and the overdue reminders.

Stack: Next.js 16 (App Router), Clerk, Convex, n8n, TypeScript.

- [How this meets the brief](#how-this-meets-the-brief)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [Architecture](#architecture)
- [Roles and access control](#roles-and-access-control)
- [Automation with n8n](#automation-with-n8n)
- [Security and data-minimisation decisions](#security-and-data-minimisation-decisions)
- [Tests](#tests)
- [Running this in production](PRODUCTION.md)

## How this meets the brief

| Brief | Where |
|---|---|
| Public page with the free tools (name and category only) and a Clerk sign-in button | `app/page.tsx`, `tools.publicAvailable` |
| List, request for dates, approve or decline, mark returned | `convex/tools.ts`, `convex/loans.ts`, `app/(app)/*` |
| Availability, category filter, My listings, My requests, Incoming requests | `/board`, `/lend`, `/requests` |
| admin and user roles enforced in Convex | `convex/lib/auth.ts`, checked in every function, covered by tests |
| Request notification workflow (signed webhook, minimal fields) | `convex/automation.ts`, `n8n/workflows/request-notification.json` |
| Daily overdue reminders with idempotent write-back | `convex/http.ts`, `n8n/workflows/overdue-reminders.json` |
| HMAC both ways, secrets only in env, retries, error workflow | [Security](#security-and-data-minimisation-decisions), [Automation](#automation-with-n8n) |
| Bonus: automation activity on each loan | `components/LoanRow.tsx` |
| Production note | [PRODUCTION.md](PRODUCTION.md) |

## Quick start

You need Node 22+, Docker (for n8n) and a Clerk account. Keep the repo somewhere Docker can
see: Docker Desktop and Colima share your home folder by default.

```bash
npm install
```

**1. Clerk.** Create an application at [dashboard.clerk.com](https://dashboard.clerk.com) and
put its keys in `.env.local` (see [`.env.example`](.env.example)). In the Clerk dashboard,
activate the **Convex integration** (or create a JWT template named `convex`); this is what lets
Convex verify Clerk's tokens. Note the **Frontend API URL**: it is the issuer Convex trusts.

**2. Convex.** Run a **local** Convex backend; it writes `NEXT_PUBLIC_CONVEX_URL` to
`.env.local`. Local matters: Convex has to reach the n8n webhook on `localhost:5678`, which a
cloud deployment cannot (use a tunnel such as `cloudflared` if you want a cloud deployment).

```bash
npx convex dev --configure new --dev-deployment local    # with a Convex account
CONVEX_AGENT_MODE=anonymous npx convex dev               # or with no account at all
```

In a second terminal, configure the deployment (these live on Convex, not in any file):

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
npx convex env set ADMIN_EMAILS you@example.com
npx convex run seed:demo  # optional: three neighbours, six tools, one overdue loan, one pending request
```

**3. App.**

```bash
npm run dev               # http://localhost:3000
```

Sign in with the address in `ADMIN_EMAILS` to see the Admin page. Sign in from a second browser
profile as a regular user to try both sides of a loan.

**4. n8n.**

```bash
cp n8n/.env.example n8n/.env               # fill it: openssl rand -hex 32 for each secret
openssl rand -hex 32 | tr -d '\n' > n8n/encryption_key  # a Docker secret, never in the environment
                                           # (keep it: an n8n_data volume made with another key won't start)
docker compose up -d                       # n8n on http://localhost:5678
docker compose exec n8n n8n import:workflow --separate --input=/workflows
for id in lendloopNotify01 lendloopOverdue1 lendloopErrors01; do
  docker compose exec n8n n8n publish:workflow --id=$id
done
docker compose restart n8n                 # load the published versions
```

Open http://localhost:5678 and create the n8n owner account straight away. The editor is bound
to localhost, but until that account exists anyone who can reach it could claim it.

Publish all three. In n8n 2.x production runs use a workflow's published version, so an
unpublished error handler never fires. Then point Convex at the webhook and share the secrets,
using the same values as in `n8n/.env`:

```bash
npx convex env set N8N_REQUEST_WEBHOOK_URL http://localhost:5678/webhook/lendloop/request-events
npx convex env set N8N_WEBHOOK_SIGNING_SECRET <LENDLOOP_WEBHOOK_SIGNING_SECRET>
npx convex env set AUTOMATION_API_SECRET <LENDLOOP_AUTOMATION_API_SECRET>
```

Without n8n configured the app still works: each loan shows its notices as, for example,
"Request notice to owner skipped: automation not configured".

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL` | `.env.local` | Convex client URL (written by `npx convex dev`) |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | `.env.local` | Clerk keys |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL` | `.env.local` | `/sign-in`, `/sign-up` |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex | Clerk Frontend API URL; the only issuer Convex accepts |
| `ADMIN_EMAILS` | Convex | Comma-separated verified emails promoted to admin on sign-in |
| `N8N_REQUEST_WEBHOOK_URL` | Convex | n8n webhook for loan events |
| `N8N_WEBHOOK_SIGNING_SECRET` | Convex | Signs Convex to n8n requests |
| `AUTOMATION_API_SECRET` | Convex | Verifies n8n to Convex requests |
| `n8n/encryption_key` (file) | Docker secret | n8n's encryption key, read via `N8N_ENCRYPTION_KEY_FILE` |
| `LENDLOOP_WEBHOOK_SIGNING_SECRET` | `n8n/.env` | Same value as `N8N_WEBHOOK_SIGNING_SECRET` |
| `LENDLOOP_AUTOMATION_API_SECRET` | `n8n/.env` | Same value as `AUTOMATION_API_SECRET` |
| `LENDLOOP_CONVEX_SITE_URL` | `n8n/.env` | Convex HTTP actions URL (`http://host.docker.internal:3211` locally, `https://<deployment>.convex.site` in the cloud) |

Two secrets, one per direction, so a leaked webhook secret cannot be used to write to Convex.

## Architecture

```
 Browser (Next.js, Clerk UI)
   |  Clerk session -> Convex JWT (aud "convex")
   v
 Convex  ---------------------------------------------------------------+
   queries / mutations  (every one checks the caller: convex/lib/auth.ts) |
   tables: users, tools, loans, automationEvents                          |
   |                                              ^                       |
   | loan created or changed:                     | HTTP actions, HMAC-signed:
   | scheduled action, HMAC-signed POST           |  POST /automation/overdue-loans
   v                                              |  POST /automation/reminder-status
 n8n  Request notification ---> notify (mock)     |
      Overdue reminders (daily 09:00) ------------+--> remind (mock) --> write back
      Error handler <--- any failed LendLoop run
```

- **Next.js** renders the UI. The public page needs no session. Signed-in pages live under
  `app/(app)`, whose layout checks the Clerk session on the server and redirects to sign-in.
- **Clerk** owns identity. Convex verifies Clerk's JWT on every call (`convex/auth.config.ts`).
- **Convex** owns data and rules. `users.store` creates the user row on first sign-in; roles are
  stored there, not in the client.
- **n8n** owns side effects: telling people things. It never reads the database directly; it
  receives a minimal event or calls two narrow, signed endpoints.

Data model (`convex/schema.ts`):

| Table | Holds |
|---|---|
| `users` | Clerk token id, display name, email, `role` (admin or user), `trustedLender` |
| `tools` | Owner, name, category, condition, short description, soft-delete fields |
| `loans` | Tool, owner, borrower, start and end day, status: requested, approved, declined, cancelled, returned |
| `automationEvents` | One row per notification or reminder, keyed for idempotency, with status and attempts |

Availability is derived, not stored: a tool is on loan from the start date of an approved loan
until it is marked returned. A loan approved for later dates does not hide the tool today.

## Roles and access control

Every rule is enforced inside the Convex function that performs the action, from the verified
token. The UI only hides buttons; the server is what refuses.

| Action | user | admin |
|---|---|---|
| See the public list (name and category of free tools) | yes, signed out too | yes |
| Browse all tools, filter by category | yes | yes |
| Create, edit, delete a listing | own only | own; can **remove any** |
| Request to borrow | others' tools, future dates, no overlap | same |
| Approve or decline a request | own tools only | own tools only |
| Cancel a request | own requests only | own requests only |
| Cancel a booking (approved, not started) | as borrower or lender | as borrower or lender |
| Mark a loan returned (once started) | as the lender | as the lender |
| View all loans, mark a Trusted Lender | no | yes |

Admins are named by `ADMIN_EMAILS`, a Convex environment variable, and only a verified email
counts. It is checked live on every admin action, so removing an address revokes admin rights on
the very next call; the stored role only mirrors it for display. Admin powers
are deliberately limited to moderation: an admin cannot approve loans on someone else's behalf.

Rules enforced in code:

- no borrowing your own tool, and no start date in the past (one day of slack, because the
  browser sends the user's local day and the server compares in UTC);
- loans of 30 days at most;
- no request or approval that overlaps an approved loan, and approving a request declines the
  other pending requests for overlapping dates;
- no approving a request whose dates have passed;
- no deleting a tool that is out on loan;
- an approved loan is a booking until its start day: either side can cancel it, and it can only
  be marked returned once it has started.

## Automation with n8n

Exported workflows are in [`n8n/workflows`](n8n/workflows):

**Request notification** (`request-notification.json`). Every create or status change on a loan
schedules a Convex action that POSTs a signed event to the n8n webhook. n8n verifies the HMAC
over the raw body (constant-time compare, five-minute timestamp window), answers 401 if it does
not match, builds the message and sends it. The mock sender logs it (`docker compose logs n8n`);
swap in a Send Email, Slack or Discord node with an n8n credential and nothing else changes.

The webhook answers only after the message is sent, so a failure reaches Convex. Convex records
the attempt, retries with exponential backoff (5 attempts, 10-second timeout each) and ends the
loan's notice as "failed" if none succeed. Delivery is at-least-once with deduplication: n8n
remembers each event id it has sent, so a Convex retry or a replayed request for an event already
sent gets `200 duplicate` and sends nothing, and a retry for a loan whose status has since
changed is skipped instead of sending a stale notice. When a listing is removed, each borrower
with a pending request or an upcoming booking gets a removal notice.

**Overdue reminders** (`overdue-reminders.json`). Daily at 09:00 UTC (or on demand through the
"Run now" trigger: `n8n execute --id=lendloopOverdue1`), n8n signs a request to
`/automation/overdue-loans`, sends one reminder per loan, and writes each result back to
`/automation/reminder-status`. A borrower with no address is recorded as failed for that loan
without stopping the rest. Loans already reminded that day are left out, so a second run sends
nothing twice. Both HTTP calls retry three times. The fetch is a signed POST rather than a GET
so the signature covers the day being asked about, not just the URL.

**Error handler** (`error-handler.json`). Both workflows name it as their error workflow. It logs
one structured line per failed run (workflow, execution, failing node, message) to n8n's stdout
(`CODE_ENABLE_STDOUT=true`), and n8n keeps the failed execution. Swap the log for an alert node
to page someone.

The app shows recent automation on each loan, for example "Approval notice to borrower sent
3 min ago", "Overdue reminder sent 2 days ago" or "Request notice to owner failed after 5 tries".

## Security and data-minimisation decisions

- **Server-side authorisation.** Roles and ownership are checked in every Convex function
  (`convex/lib/auth.ts`, `requireViewer` and `requireAdmin`). Tests call each rule as the wrong
  user.
- **Signed in both directions.** HMAC-SHA256 over `timestamp.rawBody`, sent as
  `X-LendLoop-Timestamp` and `X-LendLoop-Signature: sha256=...`. The receiver checks the
  signature before parsing anything, compares in constant time, and rejects timestamps older
  than five minutes. Each direction has its own secret.
- **Idempotent on both sides.** Reminders are keyed on loan and day; notifications on loan and
  event. A retried or replayed write-back updates the same row and returns `duplicate: true`.
  The overdue fetch skips loans already reminded that day, and n8n skips notification event ids
  it has already sent. Delivery is at-least-once, deduplicated: a reminder whose write-back
  fails all three tries can be sent again on a re-run that day.
- **Secrets stay out of code and exports.** Convex secrets are deployment environment variables.
  n8n's Code nodes read the two signing secrets from the container environment, so the exported
  JSON contains none. That means unblocking environment access for Code nodes, so nothing else
  secret is in that environment: n8n's encryption key comes from a Docker secret file
  (`N8N_ENCRYPTION_KEY_FILE`). `.env*` files and the key file are git-ignored.
- **Minimal data to n8n.** A notification carries the recipient's first name and email, the
  tool name, the dates and the event, nothing else. The overdue endpoint returns only what a
  reminder needs, plus the lender's first name. n8n never gets ids of other users, descriptions
  or history. n8n discards successful runs as they finish (they are marked deleted at once and
  purged shortly after, since they would hold names and addresses), keeps failed runs for 7 days
  for inspection, and its logs carry event ids and subjects, never addresses.
- **Minimal data in the UI.** The signed-out page returns only the name and category of free
  tools: no owner, no description, no ids. Signed-in neighbours see each other's first names.
  An email address reaches the browser in one case only: once a loan is approved, the two people
  on it see each other's address so they can arrange the handover.
- **Validated input.** Convex validators for every argument, length limits on free text,
  calendar-day validation on dates. Rule violations raise a `ConvexError` with a message meant
  for the user, so it survives production error redaction.
- **Timeouts.** Every outbound call has a timeout and every attempt is recorded before it is
  made, so nothing can hang or fail without a trace.
- **Soft deletes.** Removed listings keep their loan history; pending requests and upcoming
  bookings on them are cancelled and each borrower is told. A loan already in progress stays
  open so the tool can come back, and its row shows "Listing removed".

## Tests

```bash
npm test
```

29 tests with `convex-test` run against the real functions and schema:

- **Roles:** admin promotion; signed-out callers; editing or deleting another user's listing;
  admin removal; owner-only approve, decline and return; admin-only views and Trusted Lender.
- **Roles, continued:** admin rights revoked on the next call once an address leaves
  `ADMIN_EMAILS`; an unverified email never promoted.
- **Lending rules:** own tool, past dates with one day of slack, double booking, auto-decline of
  overlapping requests, no approving stale dates, future loans not hiding a tool today,
  cancelling bookings from either side, no returning a booking before it starts.
- **Data minimisation:** the exact fields on the public list and in the webhook payload; the
  handover email shown only after approval and only to the two people on the loan.
- **Outbound webhook:** signed, minimal payload to the right person; retries with backoff that
  end visibly failed; a hung webhook times out; removal and booking-cancelled notices reach the
  borrower; a retry for a loan that has moved on is skipped.
- **Inbound endpoints:** unsigned, forged and stale requests rejected; the overdue payload;
  idempotent write-back; returned and already-reminded loans excluded.
- **Errors:** validation messages reach the user.

`npx tsc --noEmit` and `npm run lint` are clean.

## Project layout

```
app/                    Next.js routes; app/(app) holds the signed-in pages
components/             Header, sign-in gate, loan row, small UI kit
convex/                 schema, functions, HTTP endpoints, tests
  lib/auth.ts           who is calling, and what they may do
  lib/signing.ts        HMAC signing and verification
  automation.ts         webhook sender with retries, overdue query, idempotent write-back
  http.ts               signed endpoints for n8n
n8n/workflows/          exported workflows (no secrets)
docker-compose.yml      n8n
PRODUCTION.md           what changes before this runs for real
```
