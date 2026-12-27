# Security

What Postbox protects, from whom, and how. Written as a short threat model:
for each risk, what an attacker would try and what stops them.

## What's worth protecting

- **People's email addresses.** Postbox exists so people can chat without
  handing out contact details.
- **Messages**, and who talks to whom.
- **Accounts**: being able to sign in as someone, or act as them.
- **The bill**: email sending and AI calls cost money per use.

## Threats and defences

| Threat | Defence |
| --- | --- |
| Signing in as someone else by guessing codes | 6-digit codes, stored hashed, single use, expire in 10 minutes, locked after 5 wrong tries; 50 verify attempts per IP per 15 minutes. |
| Flooding someone's inbox with codes or invites | 5 codes per email and 20 per IP per 15 minutes; invites capped at 20 an hour per sender and 3 an hour per recipient. |
| Finding out who has an account | Requesting a code always answers 204; another person's chat answers 404, the same as one that doesn't exist. |
| Learning someone's email | The API shapes every user per viewer: others see an @username (or a masked email for people who haven't picked one), never the address, in REST and websocket events alike. |
| Stealing a session | Random 256-bit token in an httpOnly, SameSite=Lax, Secure cookie; only its HMAC is stored, so a database leak can't be replayed. Sign out and sign out everywhere delete sessions and close their sockets on every server. |
| Cross-site requests riding the cookie (CSRF) | SameSite=Lax, plus an Origin check on cookie-authenticated requests. |
| Script injection (XSS) | React escapes all text; server-rendered emails and pages escape it too. A Content-Security-Policy allows scripts only from Postbox's own origin and blocks framing, so an injected script or a clickjacking frame has nowhere to load from. |
| Reading or posting in a chat you're not in | Every chat route checks membership in the same query that loads the members; websocket events go only to members. |
| Abusing the realtime socket | Only typing signals are accepted from clients, validated, size-capped and throttled; a bad frame is ignored. At most 20 sockets per account per server. |
| Spamming messages or profile changes | 120 messages a minute, 30 new chats an hour, 30 profile changes an hour, 600 receipt updates a minute per person. |
| Shared files as an attack (fake images, HTML, huge uploads) | Only a fixed list of file types; images are shown inline only for JPEG, PNG, GIF and WebP, and their first bytes must match the type; everything else downloads as `application/octet-stream`. File responses carry `nosniff` and a `sandbox` CSP, so even an opened file can't run script. Size is checked against the declared size (5 MB in Postgres, 20 MB in S3) and S3 upload links are signed for that exact type and size. Files are served only through `/api/files/:id`, which checks chat membership; before sending, only the uploader can see an upload. 60 uploads an hour per person. |
| Message text in notifications | Web Push payloads are end-to-end encrypted to the browser (aes128gcm), so the push service (Google, Apple, Mozilla) can't read them; they carry the sender, chat and the first 140 characters. Only https push endpoints are accepted, and subscriptions the browser drops (404/410) are deleted. Notifications go only to people with no open connection, and never across a block, since blocked people can't send. |
| Unwanted contact and harassment | Anyone can block anyone: in their direct chat neither side can send or react, typing and online status stop, and the blocked person can't start a new chat with them or add them to a group. People can also allow new chats only from those they already talk to. The refusal reads the same for a block and for that setting, so it doesn't reveal a block. Reports copy the reported person's last 10 messages in that chat (which the reporter could already see) into a `reports` table, 10 reports an hour per person; an optional `REPORTS_EMAIL` gets a notice without the message text. |
| Turning off someone else's email digests | Unsubscribe links are HMAC-signed per user; the link only shows a button, the change needs a POST. |
| Posting by email as someone else | Reply addresses are HMAC-signed per person and chat; the sender must match the account and still be in the chat; the forwarder must know a shared secret. Email "From" can be forged, so the forwarder should reject mail failing SPF/DKIM/DMARC (docs/EMAIL.md). |
| Prompt injection through chat messages | Messages go to the model as quoted data inside a fixed prompt; output with links not in the chat or echoing the instructions is blocked; suggestions are never sent automatically; an eval set of attack chats runs in CI (docs/AI.md). |
| Running up the AI or email bill | Per-person limits on summaries and suggestions, a server-wide daily cap on AI requests, digests at most hourly. |
| Vulnerable dependencies | CI runs `npm audit --omit=dev --audit-level=high` on every push and fails on high or critical issues in production dependencies. |
| Leaking internals in errors | 500s say only "something went wrong" plus a request id that matches the server log line. |

## Headers

Every response carries `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`,
`Cross-Origin-Opener-Policy: same-origin` and a `Permissions-Policy` turning
off camera, microphone, location and payment. In production,
`Strict-Transport-Security` too. HTML pages get the Content-Security-Policy
above (inline styles are allowed for the small server-rendered pages).

## Known gaps

- Rate limits are counted per server. With several servers behind a load
  balancer, each allows the full amount; moving them to Redis is the fix.
- Dependency audit, Dec 27, 2026: no known vulnerabilities in production
  dependencies. Four moderate ones are in `esbuild` pulled in by `drizzle-kit`,
  a development tool that generates migrations and never runs in production.
- Uploads that are never sent stay in storage; a cleanup job for them is not
  written yet.
- Reports have no review screen yet: whoever runs the server reads the
  `reports` table directly. Blocks don't hide a person's messages in groups
  you share, which is how most messengers behave too.
- Demo mode (`DEMO_OUTBOX=true`) shows sign-in codes on the sign-in page, so
  anyone can sign in as any email. It's for demos only; the server logs a
  warning at startup when it's on in production.

## Reporting

Please report security issues privately through GitHub's "Report a
vulnerability" on the repository rather than in a public issue.
