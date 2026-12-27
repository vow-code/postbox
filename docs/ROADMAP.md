# 30 day roadmap

One milestone a day, each ending in a commit that builds and passes tests. The plan was reshaped on day 6 to put the work that stands out to backend hiring managers first.

## Phase 1: Foundation (days 1 to 6) ✅

- [x] **Day 1** Monorepo (server, web, shared). Email code sign-in, chats by email with invites, live messages over websocket, React UI.
- [x] **Day 2** Postgres with Drizzle: schema, migrations, `PostgresStore` behind the `Store` interface, built-in PGlite for zero-setup local dev. The same tests run against every store, and CI runs them against real Postgres.
- [x] **Day 3** Real email through Resend, Brevo or SMTP, with HTML templates. Invite emails, rate limited per sender and recipient. Per IP rate limits on sign-in.
- [x] **Day 4** Revocable sessions in httpOnly cookies, signed-in devices, sign out everywhere (closes live sockets), CSRF protection, editable display names with live updates.
- [x] **Day 5** CI (typecheck, tests, build, real Postgres) and the first public deploy on Render with Neon.
- [x] **Day 6** @usernames: people find each other by @username, emails stay private (masked when someone hasn't picked a username), email still used for sign-in and invites.

## Phase 2: Reliable delivery (days 7 to 10)

The hard problem every messenger has to solve, and a strong interview story.

- [x] **Day 7** Client message ids and idempotent sends (a unique index on sender and client id), so a retry never creates a duplicate or a second delivery. Optimistic UI with sending, sent and failed states, automatic retries with backoff, and tap to retry.
- [x] **Day 8** Delivery and read receipts (✓ sent, ✓✓ delivered, blue ✓✓ read), stored as two cursors per member rather than a row per message per reader, so marking a backlog read is one update.
- [x] **Day 9** Offline catch-up: on reconnect the client refreshes its chats and pages through `GET /api/sync?since=` for everything after the newest message it saw, so nothing is lost while offline. Unread counts per chat, badges, and the count in the tab title.
- [x] **Day 10** Typing indicators and presence (online, last seen), plus tests that simulate flaky connections.

## Phase 3: AI catch-up assistant (days 11 to 13)

- [x] **Day 11** LLM layer behind a small interface (Claude through the official SDK, plus a fake provider for tests and offline work). "Catch me up" summarises what you missed in a chat.
- [x] **Day 12** Suggested replies, drafted in the user's voice from recent messages; never sent without a click.
- [x] **Day 13** Guardrails and evals: prompt-injection tests (messages that try to instruct the assistant), cost and rate limits, and a small evaluation set in CI.

## Phase 4: Proof it scales (days 14 to 16)

- [x] **Day 14** Redis pub/sub behind the `Hub`, so several server instances deliver to each other's sockets. Docker Compose runs two instances behind a load balancer.
- [x] **Day 15** k6 load test: thousands of concurrent sockets and messages per second, with p95 latency. Results in load/README.md: 2,000 sockets at p95 8 ms, 5,000 at p95 under 0.5 s, two load balancer fixes.
- [x] **Day 16** Fix what the load test finds: six database round trips per message became three, a configurable pool size; at 5,000 people send p95 went from 458 ms to 10 ms.

## Phase 5: Email superpowers (days 17 to 18)

- [x] **Day 17** Email notifications for unread messages while you're offline, batched into a digest, with per-user settings.
- [x] **Day 18** Reply by email: answering a notification posts into the chat, through an inbound email webhook with signed reply addresses.

## Phase 6: Production polish (days 19 to 20)

- [ ] **Day 19** Structured logs with request ids, Prometheus metrics, a public status page, graceful handling of database disconnects.
- [ ] **Day 20** Security headers, audit of rate limits, dependency audit, a short threat model, and keeping the free deploy warm for demos.

## Phase 7: Messenger features (days 21 to 25)

- [ ] **Day 21** Group admin: add or remove members, rename, leave, system messages.
- [ ] **Day 22** Replies that quote a message, and emoji reactions.
- [ ] **Day 23** Edit and delete for everyone, within a time window.
- [ ] **Day 24** Full text search across your messages (Postgres `tsvector`).
- [ ] **Day 25** Block and report, and choose who can start a chat with you.

## Phase 8: Later (days 26 to 30)

- [ ] **Day 26** Photo and file sharing with presigned uploads.
- [ ] **Day 27** Installable PWA with web push notifications.
- [ ] **Day 28** Dark mode, mobile polish, accessibility pass.
- [ ] **Day 29** End to end tests with Playwright, and OpenAPI docs generated from the zod schemas.
- [ ] **Day 30** Demo video, a write-up of what was learned, and resume bullets.
