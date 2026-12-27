# Building Postbox in 30 days: what I built and what I learned

Postbox is a WhatsApp-style messenger where an email and an @username replace the phone
number. I built it one milestone a day for 30 days, pushing every day with CI green, and
deployed it on Render with a Neon Postgres database.

This page is the short version of the story: the decisions that mattered, the numbers behind
them, and the mistakes worth remembering. The day-by-day plan is in [ROADMAP.md](ROADMAP.md).

## What it does

- Sign in with a 6 digit code sent to your email; pick an @username; nobody sees your email.
- Direct chats and groups with admins, real-time delivery, typing, online and last seen,
  read ticks, quoted replies, reactions, edit and delete for everyone, photos and files,
  search across every chat, block, report and "contacts only".
- "Catch me up": Claude summarises what you missed, and suggests replies you can edit.
- Email digests while you're away, and replying to that email posts in the chat.
- Installs as an app (PWA) with push notifications; light and dark themes; works on phones.
- Runs as several servers behind a load balancer, sharing state over Redis.

## Architecture in one paragraph

TypeScript end to end in one repository: a Fastify API and websocket hub, a React client, and
a shared package of zod schemas that both sides use, so a request the client builds is checked
by the same schema the server validates with (and the [API reference](API.md) is generated from
it). Writes go over HTTP, live events go out over websockets. Storage sits behind a `Store`
interface with two implementations, in-memory and Postgres (Drizzle), and every behaviour test
runs against both, plus a real Postgres server in CI, so they can't drift. Email, AI, file
storage and push are interfaces too, each with a free local default (console email, a fake
model, files in Postgres, push keys derived from the server secret), which is why the free
deploy needs no paid accounts.

## Decisions that mattered

**Idempotent sends.** Every message carries a client-made id. Retrying after a dropped
connection returns the original message instead of a duplicate, enforced by a unique index on
(sender, client id). This one decision made "sending…", retry buttons and offline catch-up
simple.

**Receipts as two cursors per member.** Instead of a row per message per reader, each member
has a "delivered up to" and "read up to" message id. Ids sort by time, so ticks are a
comparison, and reading a chat is one update no matter how many messages it has.

**Count database trips on the hot path.** A test counts the store calls made while sending a
message and fails if it grows past three (session, members, insert). It caught two later
features (blocking and push notifications) that would have added a query to every send; both
were reworked to keep the count.

**AI that can't be talked into things.** Chat text goes to Claude as quoted data inside a
fixed prompt, answers containing links not in the chat or echoing the instructions are thrown
away, suggestions are never sent automatically, and a set of attack chats runs as an eval in
CI. A daily cap and per-person limits keep the bill bounded.

**Free by default, real when configured.** Each external service has a default that costs
nothing, so a reviewer can run the whole app with `npm install && npm run dev` and the demo
deploy needs no credit card.

## Numbers

Load test with k6 against two servers behind nginx, with Redis and Postgres in Docker
([details](../load/README.md)):

| Setup | Open sockets | Messages/s | Delivery p95 |
| --- | ---: | ---: | ---: |
| nginx defaults | 2,000 | 313 | 70% of sends failed |
| nginx connection limit raised | 2,000 | 324 | 8 ms |
| 5,000 users, before database fixes | 5,000 | 754 | 475 ms |
| 5,000 users, after database fixes | 5,000 | 765 | 11 ms |
| 5,000 users, twice the send rate | 5,000 | 1,288 | 1.63 s (Postgres at 100% CPU) |

Search: on 200,000 messages, a rare word comes back in 0.27 ms and a common one in 0.06 ms
(Postgres `tsvector` with a GIN index, [query plans](SCALING.md#search)).

Tests: 245 unit and API tests locally, 337 in CI (adding real Postgres and Redis), 10 browser
tests in real Chromium with up to three people at once, and axe accessibility checks in light
and dark.

## What went wrong, and what I learned

- **The load balancer was the first bottleneck, not my code.** nginx's default of 1,024
  connections per worker failed 70% of sends at 2,000 users. Then, without keepalive to the
  upstream, every request opened a new connection to Node and p95 sat at 2 seconds. Measure
  the whole path before optimising the app.
- **Then the database was.** At 5,000 users Postgres ran at 95% CPU. Cutting a send from six
  queries to three (a join for the session and user, and the member list doubling as the
  access check) took delivery p95 from 475 ms to 11 ms.
- **Two servers break things one server hides.** Both instances ran migrations at once
  (fixed with a Postgres advisory lock), and the demo inbox and "sign out everywhere" only
  worked on the server that handled the request (fixed by sending them over the Redis bus).
- **Planners believe your data.** With test data full of unique random words, Postgres
  misjudged how rare a search prefix was and scanned the whole table (30 ms instead of
  0.3 ms). With realistic word frequencies it chose correctly. Test performance on data that
  looks like production.
- **Trust nothing a browser uploads.** An upload is checked against its declared type and
  exact size, images must start with the right magic bytes, only four image types are ever
  shown inline, and files are served with `nosniff` and a sandboxing policy. Upload links to
  S3 are signed for the exact type and size, and downloads go through a membership check.
- **Accessibility is mostly contrast.** The first axe run found 8 contrast failures, mostly
  grey text on tinted backgrounds. Every color is now a token, so fixing it once fixed it
  everywhere, in both themes.

## What I'd do next

- Move the rate limits into Redis so they hold across servers, and a review screen for reports.
- End-to-end encryption for direct chats (keys per device, the server only relays).
- Read replicas or partitioning for messages once Postgres is the limit again.
- Native wrappers for iOS and Android around the PWA, for app store presence.
