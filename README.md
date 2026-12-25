# LendLoop

**Borrow what you need. Lend what you don't.**

LendLoop is a small neighborhood tool-lending app. Neighbors list tools, others request them for a date range, owners approve or decline, and two n8n workflows handle notifications and overdue reminders.

Stack: Next.js 16 (App Router) · Clerk · Convex · n8n · TypeScript · Tailwind CSS

---

## Features

**Public (no sign-in)**
- Landing page with a read-only list of tools available right now. It shows only the tool name and category, never the owner.
- "Sign in to lend or borrow" button (Clerk).

**Signed-in users**
- List a tool (name, category, condition, short description), edit it, delete it.
- Browse all tools with availability, filter by category, see "Trusted Lender" badges.
- Request a tool for a date range. Overlapping dates, past dates, your own tools and loans longer than 30 days are rejected.
- Approve or decline requests on your tools, and mark a loan as returned.
- Cancel your own request while it is pending.
- Views: **My listings**, **My requests**, **Incoming requests**.
- Each loan shows recent automation activity, for example "Reminder sent 2 days ago (mock-log)".

**Admins**
- Remove any listing, view all loans, mark a person as "Trusted Lender".

---

## Architecture

```
 Browser (Next.js App Router, React)
   │  Clerk session ──► Clerk (sign-in, JWT)
   │  useQuery / useMutation over WebSocket, with the Clerk JWT
   ▼
 Convex (database + functions)
   ├─ queries / mutations ── every one checks the caller (requireUser / requireAdmin)
   ├─ notify.sendLoanEvent (action, scheduled after a mutation commits)
   │      └─ POST signed JSON ──────────────► n8n  Workflow 1: Request notification
   │                                               verify HMAC → message → send (mock)
   │      ◄── POST /n8n/events (signed) ────────── write back "notification sent"
   └─ HTTP actions (convex/http.ts)
          ◄── POST /n8n/overdue-loans (signed) ─ n8n  Workflow 2: Overdue reminders (daily 09:00)
          ◄── POST /n8n/events (signed) ──────── write back "reminder sent"
                                                  n8n  Workflow 3: Error handler (alerts on failures)
```

**Why this split**
- Convex holds all data and all permission checks. The Next.js pages are thin clients; hiding a button is only for usability.
- Mutations never call n8n directly. They schedule an action that runs after the transaction commits, so a slow or broken n8n never blocks or rolls back a user's action.
- n8n never touches the database. It talks to two narrow, signed HTTP endpoints.

### Data model (`convex/schema.ts`)

| Table | Key fields | Notes |
|---|---|---|
| `users` | `tokenIdentifier`, `name`, `email?`, `role` (`admin` \| `user`), `trustedLender` | Created on first sign-in from the verified Clerk token. Role is never taken from the client. |
| `tools` | `ownerId`, `name`, `category`, `condition`, `description` | Availability is computed from loans, not stored, so it can't drift. |
| `loans` | `toolId`, `ownerId`, `borrowerId`, `startDate`, `endDate`, `status` | `status`: pending → approved / declined / cancelled → returned. Dates are `YYYY-MM-DD` strings (inclusive). |
| `automationEvents` | `loanId`, `kind`, `status`, `idempotencyKey`, `channel`, `occurredAt` | What the automations did. `idempotencyKey` is unique per real-world action. |

### Access control

Every public Convex function starts with `requireUser(ctx)` or `requireAdmin(ctx)` (`convex/lib/auth.ts`), then checks ownership:

| Action | Who | Where enforced |
|---|---|---|
| See public list | anyone | `tools.listPublic` returns name + category only |
| Create a listing | signed-in user (owner = caller) | `tools.create` |
| Edit a listing | owner only | `tools.update` |
| Delete a listing | owner or admin | `tools.remove` |
| Request a tool | signed-in user, not the owner | `loans.request` |
| Approve / decline / mark returned | tool owner only | `loans.decide`, `loans.markReturned` |
| Cancel a pending request | borrower only | `loans.cancel` |
| View all loans, list users, set Trusted Lender | admin only | `loans.all`, `admin.*` |
| Make someone admin | nobody from the browser | `users.promoteToAdmin` is an internal function, run from the CLI or dashboard |

These rules are covered by tests in `convex/lendloop.test.ts`.

---

## Automations (n8n)

Workflow files are in `n8n/workflows/`. They contain no secrets: Code nodes read secrets from environment variables.

### 1. Request notification (`1-request-notification.json`)
Trigger: Convex calls the n8n webhook when a request is created or its status changes (requested, approved, declined, cancelled, returned).

`Webhook → Verify signature → valid? → Respond 200 → Build message → Send notification (mock) → Sign write-back → Write back to Convex`

- Invalid signature or a timestamp older than 5 minutes gets a 401 and stops there.
- A new request goes to the owner; every later change goes to the borrower.
- The payload has only what the message needs: recipient first name and email, tool name, dates, status. No user ids, no other users' data.
- Delivery is a logged mock (`console.log` in the n8n execution). Swapping in an Email or Slack node only needs n8n credentials.

### 2. Overdue reminders (`2-overdue-reminders.json`)
Trigger: every day at 09:00 (timezone from `GENERIC_TIMEZONE`).

`Schedule → Sign request → POST /n8n/overdue-loans → one item per loan → Send reminder (mock) → Sign write-back → POST /n8n/events`

- Convex returns approved loans past their end date, leaving out loans that already got a reminder today.
- Each write-back uses the key `overdue:<loanId>:<date>`, so a retry or a manual re-run on the same day doesn't create a duplicate reminder.

### 3. Error handler (`3-error-handler.json`)
Set as the error workflow of workflows 1 and 2. It logs an alert with the workflow name, failing node and execution link. In production it would post to Slack or page someone.

### Reliability
- **Convex → n8n:** `notify.sendLoanEvent` retries 5 times with exponential backoff (2, 4, 8, 16 s). If all attempts fail, it records a `failed` automation event, which shows on the loan.
- **n8n → Convex:** HTTP Request nodes retry 3 times, 3 s apart. If they still fail, the error workflow runs.
- **Idempotency:** `automation.recordEvent` looks up the `idempotencyKey` first. A repeat returns `duplicate`; a `sent` after an earlier `failed` updates that same row.

### Signing (both directions)
- Header `x-lendloop-timestamp`: Unix seconds.
- Header `x-lendloop-signature`: `sha256=` + hex HMAC-SHA256 of `${timestamp}.${body}`.
- Receivers reject a missing header, a bad signature, or a timestamp more than 5 minutes off (replay protection), and compare in constant time.
- Two separate secrets: `LENDLOOP_CONVEX_TO_N8N_SECRET` (Convex signs, n8n verifies) and `LENDLOOP_N8N_TO_CONVEX_SECRET` (n8n signs, Convex verifies). A leak of one doesn't let an attacker forge the other direction.

---

## Security and data minimization

- **Least data in each place.** The public list exposes name and category only. The admin user list has no emails. n8n gets first name, email, tool name and dates, nothing else. Clerk ids never reach the UI.
- **Server-side authorization.** Ownership and role checks run inside Convex functions on every call. The owner of a new tool always comes from the token, never from the request.
- **No privilege escalation.** New users are always `user`. There is no public function that changes a role.
- **Input validation.** Convex validators restrict categories, conditions and statuses to known values; text fields are trimmed and length-limited; dates are validated.
- **Signed integrations.** HMAC on every webhook in both directions, with replay protection.
- **Secrets.** Kept in Convex environment variables, `.env.local`, and `.env.n8n` (all git-ignored), never in code or exported workflow JSON.
- **Failures are visible.** Failed deliveries are stored on the loan and the n8n error workflow alerts.

---

## Local setup

### Prerequisites
- Node.js 20+ and npm
- Docker Desktop (for n8n)
- A free Clerk account. A Convex account is optional for local development.

### 1. Install
```bash
git clone <this repo> lendloop
cd lendloop
npm install
```

### 2. Clerk
1. In the Clerk dashboard, create an application (email sign-in is enough).
2. Open **Integrations → Convex** and activate it. Copy the **Frontend API URL** (looks like `https://verb-noun-00.clerk.accounts.dev`).
3. Copy `.env.local.example` to `.env.local` and fill in `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from **API keys**.

### 3. Convex
```bash
npx convex dev
```
Choose a local deployment (no account needed) or log in for a cloud one. This writes `CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` to `.env.local` and keeps running. In a second terminal, set the environment variables:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://verb-noun-00.clerk.accounts.dev
npx convex env set LENDLOOP_CONVEX_TO_N8N_SECRET "$(openssl rand -hex 32)"
npx convex env set LENDLOOP_N8N_TO_CONVEX_SECRET "$(openssl rand -hex 32)"
npx convex env set N8N_REQUEST_WEBHOOK_URL http://localhost:5678/webhook/lendloop-loan-event
npx convex env list   # copy the two secret values for step 5
```

With a cloud Convex deployment, Convex can't reach `localhost`. Use n8n Cloud or a tunnel (for example `cloudflared tunnel --url http://localhost:5678`) and set `N8N_REQUEST_WEBHOOK_URL` to that public URL.

### 4. Run the app
```bash
npm run dev
```
Open http://localhost:3000 and sign in once. To make yourself admin:
```bash
npx convex run users:promoteToAdmin '{"email":"you@example.com"}'
```
(If your Clerk token has no email claim, set `role` to `admin` on your row in the Convex dashboard's data view.)

### 5. n8n
```bash
cp .env.n8n.example .env.n8n      # paste the two secrets from step 3
docker compose up -d
```
Open http://localhost:5678 and create the owner account. Then import the workflows, either in the UI (**Import from file**) or with:
```bash
docker compose exec n8n n8n import:workflow --separate --input=/workflows
```
Finally, **Publish** all three workflows (n8n 2.x calls this Publish; older versions call it Activate). Workflows 1 and 2 already point at "LendLoop - Error handler" in **Settings → Error workflow**; the error handler must be published too, or it will not run. Or from the CLI:
```bash
docker compose exec n8n n8n publish:workflow --id=4e97075309cf5a6c   # error handler
docker compose exec n8n n8n publish:workflow --id=1394cbc42a23560b   # request notification
docker compose exec n8n n8n publish:workflow --id=bc46d9e69dc35606   # overdue reminders
docker compose restart n8n
```

### 6. Try it
Use two browser profiles (two users). User A lists a tool, user B requests it, user A approves. Check the n8n **Executions** list for the notification run and the loan card for "Notification sent …". To test reminders without waiting a day, create a loan whose end date has passed (or edit `endDate` in the Convex dashboard) and click **Execute workflow** on workflow 2.

### Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | Clerk frontend key |
| `CLERK_SECRET_KEY` | `.env.local` | Clerk server key (used by `proxy.ts`) |
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` | `.env.local` | Written by `npx convex dev` |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env | Clerk issuer that Convex trusts |
| `N8N_REQUEST_WEBHOOK_URL` | Convex env | n8n webhook for loan events (if unset, notifications are skipped) |
| `LENDLOOP_CONVEX_TO_N8N_SECRET` | Convex env + `.env.n8n` | Signs Convex → n8n |
| `LENDLOOP_N8N_TO_CONVEX_SECRET` | Convex env + `.env.n8n` | Signs n8n → Convex |
| `CONVEX_SITE_URL` | `.env.n8n` | Base URL of Convex HTTP actions (`…convex.site`, or `http://host.docker.internal:3211` locally) |
| `GENERIC_TIMEZONE` | `.env.n8n` | Timezone for the daily schedule |

---

## Tests

```bash
npm test          # Convex function tests (convex-test + Vitest)
npm run typecheck # app and Convex
npm run lint
```
The tests cover the public list's data minimization, owner-only edits, admin-only views, the borrow flow, date overlap rules, HMAC rejection, the overdue endpoint's fields, and idempotent write-backs.

---

## What I would change for production

- **Real delivery.** Replace the mock nodes with email (Resend/SES) or Slack, with credentials in n8n Credentials, plus per-user notification preferences and unsubscribe.
- **Hosted n8n with a stable URL.** n8n Cloud or self-hosted behind TLS, with basic auth on the editor, encrypted credentials (`N8N_ENCRYPTION_KEY`) and Postgres instead of SQLite.
- **Verify the raw body.** n8n currently re-serializes the parsed JSON to check the signature. That works because Convex sends compact JSON, but verifying the raw bytes (Webhook node "Raw body" option) is stricter.
- **Secret rotation.** Accept two secrets during a rotation window, and keep them in a secrets manager.
- **Outbox pattern.** Store pending notifications in a table and retry them with the Convex Workpool component, so retries survive deploys and can be inspected.
- **Rate limiting** on request creation and on the HTTP endpoints, and pagination for large lists.
- **Audit log** of admin actions (removals, Trusted Lender changes) with who and when.
- **Time zones.** Dates are compared in UTC today. Store each user's time zone so "overdue" matches their local day.
- **Separate dev and prod** Clerk instances and Convex deployments, with CI running tests, type checks and `convex deploy`.
- **Monitoring.** Ship Convex and n8n logs to a log service and alert on failed automation events.
