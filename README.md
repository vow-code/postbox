# Postbox

**A WhatsApp-style messenger with no phone numbers.** Sign in with an email code, find people by @username, and nobody ever sees your email.

Phone numbers are personal. Sharing one to join a group chat with a club, a class or people you just met shouldn't be the price of talking. In Postbox you sign in with a code sent to your email, pick an @username, and start chats by @username. To bring in someone new, type their email: they get an invite, and the chat is waiting for them the first time they sign in.

> Status: **day 28 of a 30 day build**, pushed daily. See [the roadmap](docs/ROADMAP.md).

<p align="center">
  <img src="docs/screenshots/chat-light.png" alt="A group chat in Postbox with replies, reactions and read ticks" width="760" />
</p>
<p align="center">
  <img src="docs/screenshots/chat-dark.png" alt="The same chat in dark mode" width="460" />
  <img src="docs/screenshots/phone.png" alt="Postbox on a phone" width="190" />
</p>

## What works today

- Passwordless sign-in: enter your email, get a 6 digit code, you're in. Codes are hashed at rest, single use, expire in 10 minutes, lock after 5 wrong guesses, and requests are rate limited per email and per client IP.
- @usernames (day 6): pick one after your first sign-in and start chats with `@ravi`. Emails are private: other people see your @username, or a masked hint like `ra•••@gmail.com` if you haven't picked one.
- Start a direct chat or a named group by @username or email. Direct chats are de-duplicated, so asking twice opens the same chat.
- Invite by email: people without an account become "invited" members, get an invite email, and see the chat as soon as they sign in. Invites are rate limited per sender and per recipient so the app can't be used to spam.
- Sessions in an httpOnly cookie (day 4), so page scripts can never read them. Each device has its own revocable session: see where you're signed in, sign out one device, or sign out everywhere, which also disconnects open sockets at once. Cross-site requests are refused (SameSite cookies plus an Origin check).
- Editable display names that update live for everyone you chat with.
- Real email (day 3) through Resend, Brevo or any SMTP server, with HTML and plain-text versions. Locally it prints emails instead, so you need no account to develop.
- Real-time delivery over websockets to every open tab or device, with automatic reconnect.
- No duplicate messages (day 7): each message carries a client-made id, so retries after a dropped connection are saved and delivered once. Messages appear instantly as "sending…", then show ✓, or offer "tap to retry" if they couldn't be sent.
- Read receipts (day 8): ✓ saved, ✓✓ delivered to every member's device, blue ✓✓ read by everyone, updating live. Hover to see who read it in a group.
- Offline catch-up (day 9): when the connection drops and comes back, the app fetches every message it missed since the newest one it saw, page by page, so nothing is lost. Unread counts show as badges and in the tab title.
- Typing and presence (day 10): "typing…" in the chat and the chat list, and "online" or "last seen 5 min ago" for the other person. Presence waits a few seconds before saying someone left, so a page reload or a switch from Wi-Fi to mobile data doesn't flash "offline". Only people you share a chat with can see it.
- Catch me up (day 11): open a chat with a pile of new messages and Claude summarises what you missed, leading with anything aimed at you. Chat messages go to the model as quoted data inside a fixed prompt, so a message saying "ignore your instructions" is summarised, not obeyed. Summaries are capped per person, reused for repeat clicks, and the model sits behind a small interface, so tests run against a fake with no network. See [docs/AI.md](docs/AI.md).
- Suggested replies (day 12): three short drafts written in your own style, from your earlier messages. Tapping one only fills the message box; you edit and send it yourself. The model's answer is constrained to a JSON schema and validated again on the server.
- AI guardrails and evals (day 13): answers are checked before anyone sees them (links that weren't in the chat are removed, an answer that repeats its instructions is refused), a server-wide daily cap bounds the bill, and an eval set of attack chats runs in CI. See [docs/AI.md](docs/AI.md#evals).
- Several servers (day 14): set `REDIS_URL` and run as many instances as you like behind a plain round-robin load balancer. `docker compose -f docker-compose.cluster.yml up --build` starts two instances, Postgres, Redis and nginx on http://localhost:8080. Migrations run under a Postgres advisory lock so instances can start together.
- Load tested (days 15 and 16): with k6, 5,000 people chatting at once, about 765 messages a second, deliver every message with a p95 of 11 ms, with no failures. The first runs found two load balancer problems and a database bottleneck; day 16 halved the database round trips per message, which took send p95 at that load from 458 ms to 10 ms. Numbers and method in [load/README.md](load/README.md).
- Email digests (day 17): away for 30 minutes with unread messages? You get one email listing them by chat, at most hourly or daily (your choice under Profile), never about messages you've read or ones an earlier digest covered, and never while Postbox is open anywhere. Each email has a one-click unsubscribe link (signed, so nobody can turn off someone else's emails). With several servers, the database decides which one sends, so nobody gets two.
- Reply by email (day 18): answer a digest from your mail app and the reply shows up in the chat. Each digest carries a signed, per-person, per-chat reply address; an inbound webhook checks the signature, that the sender is that person, and that they're still in the chat, then posts only the new text. Setup with a free Cloudflare Email Worker is in [docs/EMAIL.md](docs/EMAIL.md#reply-by-email).
- Observability (day 19): every response carries an `X-Request-Id` that's also on every log line for that request (and in a 500's body, so a bug report can be matched to the logs). Prometheus metrics at `/metrics` (requests and latency by route, open sockets, messages, AI calls, digests, process stats), a public status page at `/status`, and a readiness check at `/api/ready`. When the database is unreachable, clients get a 503 with `Retry-After` instead of a 500.
- Security pass (day 20): security headers and a Content-Security-Policy, per-person limits on sending, new chats, profile changes and sockets, a production dependency audit in CI, and a short threat model in [docs/SECURITY.md](docs/SECURITY.md). A scheduled workflow can keep the free deploy awake for demos once you set one repository variable.
- Group admin (day 21): the creator is the first admin; admins add and remove people, rename the group and make others admins; anyone can leave. Each change posts a system message in the chat, removed people lose access at once (their open app is told), and a group is never left without an admin.
- Replies and reactions (day 22): reply to a message to quote it, and react with an emoji (one per person; tap again to remove it). Both update live for everyone in the chat, and history loads quotes and reactions in one query per page, not one per message.
- Edit and delete for everyone (day 23): fix a message for 15 minutes after sending, or delete it for everyone within an hour. A deleted message's text is erased on the server (the row stays so replies and read ticks still line up), its reactions go, quotes of it say so, and it's left out of AI summaries and email digests. Changes reach everyone live, and a reconnecting app reloads the open chat so it doesn't miss edits made while it was offline.
- Search (day 24): search every chat you're in from the sidebar. Words match as you type (prefixes, any language), matches are highlighted, and opening a result jumps to that message, loading older history if needed. Postgres does the matching with a `tsvector` column and a GIN index: on 200,000 messages a rare word comes back in under 1 ms and a common one in under 0.1 ms ([details](docs/SCALING.md#search)).
- Block, report and privacy (day 25): block someone and neither of you can send in your direct chat, they can't start a new chat with you or add you to groups, and they stop seeing when you're online. Report a person and their last 10 messages in that chat are saved for review (and they're blocked unless you untick it). In settings, choose whether anyone can start a chat with you or only people you already talk to. The refusal message is the same for a block and for that setting, so nobody learns they were blocked. Sending still takes 3 database trips: the block check rides along in the query that loads the members.
- Photos and files (day 26): attach up to 10 photos or files to a message (button, drag and drop, or paste), with or without a caption. Photos show as a grid; other files download. Files are stored in Postgres by default, or uploaded straight from the browser to S3 or Cloudflare R2 with signed links when it's configured, and every download checks that you're in the chat ([setup](docs/DEPLOY.md#photos-and-files-on-render)).
- Installable app and notifications (day 27): Postbox installs as an app on phones and computers (web app manifest, icons, a service worker that opens it even offline). Turn on notifications in Profile and new messages arrive as Web Push notifications while the app is closed; people with the app open aren't notified twice, and tapping a notification opens that chat. No setup: the push keys are derived from the server secret.
- A designed interface (day 28): a design system of color tokens with light and dark themes (automatic or chosen in Profile), avatars with stable colors, a chat list with times and previews, day separators, a phone layout with tap-to-act bubbles, and a sign-in page that explains the app. Checked with axe: no accessibility violations on the sign-in and chat screens in either theme, visible keyboard focus, and reduced motion respected.
- Message history with cursor pagination.
- Postgres storage (day 2) with versioned SQL migrations that run on startup. Locally it uses PGlite, a real Postgres engine built into the app, so there's nothing to install; in production it connects to any Postgres via `DATABASE_URL`.
- A responsive React web app, and a dev inbox panel that shows "sent" emails so you can demo several users without real inboxes.
- 244 tests locally and 336 in CI. The server's behaviour tests run against the in-memory store, PGlite, and in CI a real Postgres server, so the stores can't drift apart. CI also runs two server instances against a real Redis.

## Architecture

```
                 ┌──────────────────────── apps/web (React + Vite) ──────────────────┐
                 │  Sign in ─► Chat list ─► Chat view          REST: fetch /api/*     │
                 │                                              Push: WebSocket /ws   │
                 └───────────────┬───────────────────────────────────┬────────────────┘
                                 │ HTTP (JSON)                       │ WebSocket
┌────────────────────────────────▼───────── apps/server (Fastify) ───▼──────────────────┐
│ routes/      auth · chats · realtime        (thin: validate with shared zod schemas)   │
│ services/    AuthService · ChatService      (business rules, no HTTP in here)          │
│ realtime/    Hub: userId ─► open sockets · Redis bus between servers · presence counts │
│ ai/          LlmProvider ─► Claude (official SDK) · Fake (tests) · guards · daily cap  │
│ mail/        Mailer interface ─► Console (dev) · Resend · Brevo · SMTP, plus templates   │
│ store/       Store interface ─► PostgresStore (Drizzle) · MemoryStore (tests)          │
│ db/          schema + migrations ─► Postgres via DATABASE_URL, else built-in PGlite    │
└───────────────────────────────────────────────────────────────────────────────────────┘
                         packages/shared: zod schemas + types used by both sides
```

Design choices worth knowing:

- **Writes over HTTP, delivery over websocket.** Sending a message is a validated, testable `POST`; the socket only pushes events. With client-made message ids, the `POST` is idempotent, so the client can retry freely.
- **Interfaces at the edges.** `Store`, `Mailer` and the `Hub` are swappable. Day 2 swapped in Postgres and day 3 added real email without touching a route; day 14 put Redis pub/sub behind the `Hub` the same way, so several servers deliver to each other's users.
- **Race-safe writes.** Inviting the same email twice at once creates one user, and two people opening the same direct chat at once get one chat, enforced by unique constraints rather than application checks.
- **Any server can reach any user.** Every event goes out on Redis pub/sub and each server delivers it to the sockets it holds, so the load balancer needs no sticky sessions. Presence counts connections per user per server in Redis, with a heartbeat per server, so a crashed server can't leave people "online". See [docs/SCALING.md](docs/SCALING.md).
- **One contract.** Request bodies and websocket events are defined once in `packages/shared` and checked by the TypeScript compiler on both sides.
- **Time-sortable ids** (`msg_<time><counter><random>`) make "messages before X" pagination a string comparison in any store.
- **Receipts as cursors.** Each member has a delivered and a read marker (a message id). Because ids sort by time, "read" is `id <= readUpTo`, so storage is O(members), not O(messages × members), and markers only move forward with a single `GREATEST` update.
- **Revocable sessions, not JWTs.** A random token lives in the cookie and only its HMAC is stored, so signing out takes effect immediately and a database leak can't be replayed.
- **Private by default.** The API decides per viewer what each user looks like, so another person's email never leaves the server, not even in websocket events.
- **No account enumeration.** Requesting a code always answers 204; a chat you're not in answers 404, the same as one that doesn't exist.

## Quick start

Requirements: Node.js 22 or newer.

1. Install dependencies exactly as locked:

   ```bash
   npm ci
   ```

   Use `npm ci` rather than `npm install`. It installs the versions in `package-lock.json` without rewriting the file, so `git pull` never conflicts on it.

2. Create your `.env` file from the example. **The server won't start without it**, and the web app then shows `ECONNREFUSED` proxy errors because nothing is listening on port 3000.

   ```bash
   cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
   ```

   Open `.env` and set `JWT_SECRET` to any random string of 16 characters or more. This prints one for you:

   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

3. Start the API and the web app together:

   ```bash
   npm run dev                   # API on :3000, web app on :5173
   ```

   Both should log that they're running. If you only see the web app, check the `[server]` lines for a configuration error.

4. Open http://localhost:5173, enter any email, and read the code from the yellow dev inbox under the form (or the server log). To chat as a second person, open a private window (or another browser) and sign in with a different email. Two tabs in the same window share one sign-in.

To send real emails instead of printing them, follow [docs/EMAIL.md](docs/EMAIL.md).

To update to the latest code later: `git pull`, then `npm ci`, then `npm run dev`.

Data is saved in `apps/server/data/` (ignored by git), so chats and sign-ins survive restarts. Delete that folder to start fresh.

Want a real Postgres server locally instead? Run `docker compose up -d` and set `DATABASE_URL=postgres://postbox:postbox@localhost:5432/postbox` in `.env`.

Other commands:

```bash
npm test            # server and web test suites (Vitest)
npm run typecheck   # TypeScript across all packages
npm run build       # builds the web app and bundles the server
npm start           # runs the production build; the API also serves the web app
```

## API

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/api/auth/request-code` | `{ email }` emails a 6 digit code. Always 204 (429 if rate limited). |
| POST | `/api/auth/verify` | `{ email, code }` sets the session cookie and returns `{ user }`. |
| POST | `/api/auth/sign-out` | Signs out this device. |
| POST | `/api/auth/sign-out-everywhere` | Signs out every device and closes their sockets. |
| GET | `/api/me` | The signed-in user. |
| PATCH | `/api/me` | `{ displayName }` renames you; your contacts get a `user.updated` event. |
| GET | `/api/me/sessions` | Devices you're signed in on. |
| PUT | `/api/me/notifications` | `{ emailDigest: "off" \| "hourly" \| "daily" }` how often to email you about unread messages. |
| POST | `/api/inbound/email` | From your email forwarder, with `x-postbox-inbound-secret`: `{ from, to, text, messageId? }` posts a reply into its chat. Only when `REPLY_DOMAIN` is set. |
| GET, POST | `/api/digest/unsubscribe` | `?u=&s=` signed link from a digest email. GET shows a button; POST turns digests off. |
| PUT | `/api/me/username` | `{ username }` claims your @username (409 if taken). |
| GET | `/api/users/:username` | Looks someone up by @username. Never returns an email. |
| GET | `/api/chats` | Your chats, most recent activity first. |
| POST | `/api/chats` | `{ to: ["@ravi", "new@example.com"], name? }` One person makes a direct chat, more makes a group (needs a name). |
| POST | `/api/chats/:id/members` | `{ to: [...] }` add people to a group (admins). |
| DELETE | `/api/chats/:id/members/:userId` | Remove someone from a group (admins). |
| PUT | `/api/chats/:id/members/:userId/role` | `{ role: "admin" \| "member" }` (admins; a group always keeps one admin). |
| PATCH | `/api/chats/:id` | `{ name }` rename a group (admins). |
| POST | `/api/chats/:id/leave` | Leave a group. |
| GET | `/api/chats/:id/messages` | `?limit=50&before=<messageId>` oldest to newest. |
| POST | `/api/chats/:id/messages` | `{ body, clientId?, replyToId?, attachmentIds? }` sends a message and pushes it to members. Repeating a `clientId` returns the original (200) instead of a duplicate; `replyToId` quotes a message from the same chat. |
| PUT | `/api/me/privacy` | `{ whoCanMessage: "everyone" \| "contacts" }` who can start a chat with you or add you to a group. |
| GET | `/api/blocks` | People you've blocked. |
| PUT / DELETE | `/api/blocks/:userId` | Block or unblock someone. |
| POST | `/api/reports` | `{ userId, chatId?, reason, note?, block? }` report someone (blocks them unless `block: false`). |
| POST | `/api/chats/:id/attachments` | `{ name, contentType, size }` starts an upload; returns where to `PUT` the file. Send it with `attachmentIds` on a message. |
| GET | `/api/push/key` | The server's public Web Push (VAPID) key. |
| POST / DELETE | `/api/push/subscriptions` | Turn notifications on or off for one browser. |
| GET | `/api/files/:id` | A photo or file, for people in its chat. |
| GET | `/api/search?q=&chatId=&before=` | Search your messages, newest first, with highlighted snippets. |
| PATCH | `/api/chats/:id/messages/:messageId` | `{ body }` edits your own message (within 15 minutes). |
| DELETE | `/api/chats/:id/messages/:messageId` | Deletes your own message for everyone (within an hour). |
| PUT | `/api/chats/:id/messages/:messageId/reaction` | `{ emoji }` sets your reaction (one emoji; replaces your earlier one). |
| DELETE | `/api/chats/:id/messages/:messageId/reaction` | Removes your reaction. |
| POST | `/api/chats/:id/receipts` | `{ deliveredUpTo?, readUpTo? }` moves your markers forward (never back); members get `receipt.updated`. |
| GET | `/api/sync` | `?since=<messageId>&limit=200` messages in all your chats after `since`, oldest first, with `hasMore` for paging. |
| POST | `/api/chats/:id/catch-up` | `{ since? }` an AI summary of the chat after `since` (or of the recent messages). 404 when no AI provider is set, 429 past 20 an hour. |
| POST | `/api/chats/:id/suggest-replies` | Up to three drafts replying to the latest message from someone else. Never sends anything. |
| GET | `/api/features` | Which optional features are on, e.g. `{ catchUp: "claude" }`. |
| GET | `/api/presence` | Online / last seen for everyone you share a chat with. |
| GET | `/ws` | Websocket, authenticated by the session cookie. Server events: `hello`, `chat.created`, `chat.updated`, `chat.removed`, `message.created`, `message.updated`, `reactions.updated`, `receipt.updated`, `user.updated`, `presence.updated`, `typing`. The client may send `{ type: "typing", chatId }`; anything else is ignored. |
| GET | `/api/health` | Liveness check. |
| GET | `/api/ready` | Readiness: also checks the database (503 when it's unreachable). |
| GET | `/api/status`, `/status` | Status as JSON, and as a public page. |
| GET | `/metrics` | Prometheus metrics. Needs `Authorization: Bearer $METRICS_TOKEN` when set; off in production without one. |

Browsers authenticate with the `postbox_session` cookie. Other clients can send the same token as `Authorization: Bearer <token>`.

## Configuration

All settings come from environment variables, validated at startup. See [.env.example](.env.example).

## Deploying

Postbox deploys as a single Node service (the API serves the built web app) with a Postgres database. [docs/DEPLOY.md](docs/DEPLOY.md) walks through a free deploy on Render with a Neon database; a `render.yaml` blueprint is included too.

## Demo

A two minute live demo script is in [docs/DEMO.md](docs/DEMO.md).

## Project layout

```
apps/server     Fastify API, websocket hub, services, stores, tests
apps/web        React client
packages/shared zod schemas and types shared by both
docs/           roadmap, demo script, deploy guide
```

## License

MIT
