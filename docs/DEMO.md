# Two minute live demo

A 40 second captioned recording of the same flow is in [demo/postbox-demo.mp4](demo/postbox-demo.mp4)
(and as a GIF in the README). Keep it open in a tab as a backup in case the live site or the
network misbehaves.

**Before the call.** Open the live link a minute early (the free plan sleeps when idle), or run
the "Keep demo warm" workflow from the GitHub Actions tab. Have two windows side by side: a
normal one and a private one. Sign the right one in as a second person beforehand, so the demo
starts with one sign-in, not two.

**0:00 to 0:15 · The problem.**
"To join a WhatsApp group you hand your phone number to everyone in it. Postbox works like
WhatsApp, but an email and an @username are your identity, so you can chat with a club, a class
or people you just met without sharing your number."

**0:15 to 0:35 · Sign in with just an email.**
Left window: type your email, *Email me a code*, read the code from the demo inbox under the
form, sign in, pick an @username.
"No passwords. Codes are hashed, single use, expire in 10 minutes and lock after five wrong tries.
Nobody ever sees your email, only your @username."

**0:35 to 1:05 · A real messenger, in real time.**
*+ New chat*, type the other person's @username, send "Dinner on Friday?". In the right window
start typing: the left shows "typing…". Send: it appears instantly, and the ticks turn blue when
it's read. Hover a message: *Reply* quotes it, *React* adds an emoji. Drag a photo into the
composer and send it.
"Sends go over HTTP with an idempotency key, so a retry never duplicates; delivery is over
websockets; after a dropped connection the app fetches what it missed."

**1:05 to 1:25 · AI that helps, safely.**
Click *✨ Catch me up*: Claude summarises what you missed. Then *Suggest replies* offers drafts
that only fill the box.
"Messages go to the model as quoted data, so a message saying 'ignore your instructions' gets
summarised, not obeyed. There's an eval set of attack chats in CI, and a daily cost cap."
(Without an API key on the server this shows a labelled sample summary.)

**1:25 to 1:40 · Polish.**
Search for a word and jump to the message. Open *Profile*, switch to *Dark*. Mention that it
installs as an app with push notifications, and works on phones.

**1:40 to 2:00 · How it's built and how I know it works.**
"TypeScript end to end: Fastify, React, Postgres, Redis, one shared zod contract. It runs as
several servers behind a load balancer: I load tested 5,000 people at 765 messages a second with
11 ms delivery. 337 tests in CI against real Postgres and Redis, plus browser tests in real
Chromium, and I pushed a milestone every day for 30 days."

## Questions to be ready for

- **Why websockets plus HTTP?** Writes need a response and retries (HTTP); pushes need a live
  channel (websockets). Mixing them keeps each simple.
- **How do read receipts stay cheap?** Two cursors per member, not a row per message.
- **How does it scale?** Several stateless servers, a Redis bus for events, presence counts
  in Redis, Postgres as the limit; see [SCALING.md](SCALING.md) and the load test numbers.
- **What was the hardest bug?** The load balancer: nginx's default connection limit failed 70%
  of sends, then missing upstream keepalive made p95 2 seconds. See [WRITEUP.md](WRITEUP.md).
- **How do you keep AI safe and cheap?** Quoted input, output guards, never auto-send, evals in
  CI, per-person limits and a daily cap ([AI.md](AI.md)).
- **What happens when someone is offline?** Catch-up on reconnect, push notifications, and an
  email digest they can reply to.
- **Security?** Hashed codes, httpOnly cookies with only an HMAC stored, CSP, rate limits,
  membership checks on every chat and file route ([SECURITY.md](SECURITY.md)).
