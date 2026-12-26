# 30 day roadmap

One milestone a day, each ending in a commit that builds and passes tests.

## Phase 1: Foundation (days 1 to 6)

- [x] **Day 1** Monorepo (server, web, shared). Email code sign-in, chats by email with invites, live messages over websocket, React UI, 16 tests.
- [x] **Day 2** Postgres with Drizzle: schema, migrations, `PostgresStore` behind the `Store` interface, built-in PGlite for zero-setup local dev, Docker Compose for a local Postgres. The same tests run against every store, and CI runs them against real Postgres.
- [x] **Day 3** Real email through Resend or SMTP, with HTML templates. Invite email when you add someone who hasn't joined, rate limited per sender and recipient. Per IP rate limits on sign-in.
- [x] **Day 4** Revocable sessions in httpOnly cookies, list of signed-in devices, sign out and sign out everywhere (closes live sockets), websocket auth by cookie, CSRF protection, edit your display name with live updates.
- [x] **Day 5** GitHub Actions CI (typecheck, test, build, real Postgres) and deploy readiness for Render with Neon: production build settings, Brevo email over HTTPS (Render's free plan blocks SMTP), demo mode, step by step deploy guide.
- [ ] **Day 6** Structured logging with request ids, readiness checks, graceful shutdown, consistent error codes.

## Phase 2: Messaging like WhatsApp (days 7 to 13)

- [ ] **Day 7** Delivery and read receipts (sent, delivered, read).
- [ ] **Day 8** Typing indicators and presence (online, last seen).
- [ ] **Day 9** Unread counts per chat and infinite scroll for history.
- [ ] **Day 10** Group admin: add or remove members by email, rename, leave, system messages.
- [ ] **Day 11** Replies that quote a message, and emoji reactions.
- [ ] **Day 12** Edit and delete for everyone, within a time window.
- [ ] **Day 13** Reliable sending: client message ids, retries, idempotent writes, optimistic UI.

## Phase 3: Media and search (days 14 to 18)

- [ ] **Day 14** Photo and file sharing with presigned uploads to Cloudflare R2 or S3.
- [ ] **Day 15** Thumbnails, previews, and size and type limits.
- [ ] **Day 16** Link previews, fetched server side with SSRF protection.
- [ ] **Day 17** Full text search across your messages (Postgres `tsvector`).
- [ ] **Day 18** Privacy: block and report, and choose who can start a chat with you.

## Phase 4: Email superpowers and scale (days 19 to 24)

- [ ] **Day 19** Email notifications for unread messages while you're offline, batched into a digest.
- [ ] **Day 20** Reply by email: answering a notification posts into the chat (inbound email webhook).
- [ ] **Day 21** Background jobs (BullMQ and Redis) for email and link previews.
- [ ] **Day 22** Multi-instance realtime: Redis pub/sub behind the `Hub`.
- [ ] **Day 23** Load test with k6 (1,000 concurrent sockets), fix bottlenecks, Prometheus metrics.
- [ ] **Day 24** Security pass: rate limits everywhere, security headers, dependency audit, threat model notes.

## Phase 5: Polish and ship (days 25 to 30)

- [ ] **Day 25** Installable PWA with web push notifications.
- [ ] **Day 26** Mobile polish, dark mode, accessibility pass.
- [ ] **Day 27** End to end tests with Playwright (two users chatting in two browsers).
- [ ] **Day 28** Seed demo data, custom domain, production hardening.
- [ ] **Day 29** OpenAPI docs generated from the zod schemas, architecture write-up.
- [ ] **Day 30** Demo video, a short write-up of what was learned, and resume bullets.
