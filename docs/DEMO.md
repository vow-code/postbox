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

**1:20 to 1:45 · Real time.**
Reply from the right window. It appears instantly on the left. Make a group with two emails to show groups.
"Messages are written over HTTP and pushed over websockets to every device the person has open."

Optional if there's time: rename yourself under *Profile* and the other window updates live; *Sign out everywhere* logs out the other tab instantly.

**1:45 to 2:00 · How it's built.**
Show the README diagram: "TypeScript end to end. Fastify, React, one shared zod contract, the store and mailer behind interfaces so Postgres and real email drop in without touching routes. Tests run in CI and I push a milestone every day."

Questions to be ready for: why websockets plus HTTP, how you'd scale the hub (Redis pub/sub, day 22), how you stop code guessing, what happens when a user is offline (email digest, day 19).
