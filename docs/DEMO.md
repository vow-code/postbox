# Two minute live demo

Setup before the call: open the deployed link once a minute early (free hosting sleeps when idle). Have two browser windows side by side: a normal one and a private one.

**0:00 to 0:20 · The problem.**
"To join a WhatsApp group you have to hand your phone number to everyone in it. Postbox works like WhatsApp, but your email is your identity, so you can chat with a club or a class without sharing your number."

**0:20 to 0:50 · Sign in with just an email.**
In the left window, type your email and press *Email me a code*. Read the code from the dev inbox (or your real inbox once email is live), and sign in.
"No passwords. Codes are hashed, single use, expire in 10 minutes, and lock after five wrong tries."

**0:50 to 1:20 · Start a chat with someone who hasn't joined.**
Pick an @username when asked. Press *New chat*, type a second email (someone not on Postbox yet), start the chat and send "Hi!". Point out "Not joined yet" with a masked email in the header.
In the right window, sign in as that second email and pick an @username. The chat and the message are already there. Point out that neither side can see the other's email.

**1:20 to 1:45 · Real time, like a real messenger.**
Start typing in the right window: the left shows "typing…". Send: it appears instantly, and the ticks on the right go ✓, ✓✓, then blue when the left window opens the chat. The header says "online", and "last seen just now" a few seconds after you close the other window.
"Messages are written over HTTP with an idempotency key, so a retry never duplicates, and pushed over websockets. If the connection drops, the app fetches what it missed."

**Catch me up (if AI is on).** Send four or five messages from one window, then open the chat in the other: it offers "Catch me up", and Claude summarises what was missed, leading with anything aimed at you.
"Chat messages go to the model as quoted data, so a message saying 'ignore your instructions' gets summarised, not obeyed."

Optional if there's time: rename yourself under *Profile* and the other window updates live; *Sign out everywhere* logs out the other tab instantly.

**1:45 to 2:00 · How it's built.**
Show the README diagram: "TypeScript end to end. Fastify, React, one shared zod contract, the store and mailer behind interfaces so Postgres and real email drop in without touching routes. Tests run in CI and I push a milestone every day."

Questions to be ready for: why websockets plus HTTP, how read receipts stay cheap (two cursors per member, not a row per message), how you'd scale the hub (Redis pub/sub, days 14 to 16), how you stop code guessing, how you keep AI costs and prompt injection in check (docs/AI.md), what happens when a user is offline (catch-up on reconnect now, email digest on days 17 to 18).
