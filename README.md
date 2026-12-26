# Postbox

**A WhatsApp-style messenger where your email address is your identity.** No phone number needed.

Phone numbers are personal. Sharing one to join a group chat with a club, a class or people you just met shouldn't be the price of talking. In Postbox you sign in with a code sent to your email, and you start a chat or a group by typing people's email addresses. If someone hasn't joined yet, the chat is waiting for them the first time they sign in.

> Status: **day 1 of a 30 day build**, pushed daily. See [the roadmap](docs/ROADMAP.md).

## What works today (day 1)

- Passwordless sign-in: enter your email, get a 6 digit code, you're in. Codes are hashed at rest, single use, expire in 10 minutes, lock after 5 wrong guesses, and requests are rate limited.
- Start a direct chat or a named group by email. Direct chats are de-duplicated, so asking twice opens the same chat.
- Invite by email: people without an account become "invited" members and see the chat as soon as they sign in.
- Real-time delivery over websockets to every open tab or device, with automatic reconnect.
- Message history with cursor pagination.
- A responsive React web app, and a dev inbox panel that shows "sent" emails so you can demo several users without real inboxes.
- 16 tests covering auth, chats, permissions and realtime fan-out.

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
│ realtime/    Hub: userId ─► open sockets, fans events out to chat members              │
│ mail/        Mailer interface ─► ConsoleMailer (day 1) · Resend/SMTP (day 3)           │
│ store/       Store interface ─► MemoryStore (day 1) · PostgresStore (day 2)            │
└───────────────────────────────────────────────────────────────────────────────────────┘
                         packages/shared: zod schemas + types used by both sides
```

Design choices worth knowing:

- **Writes over HTTP, delivery over websocket.** Sending a message is a validated, testable `POST`; the socket only pushes events. That keeps retries and idempotency simple later (day 13).
- **Interfaces at the edges.** `Store`, `Mailer` and the `Hub` are swappable, so day 2 (Postgres), day 3 (real email) and day 22 (Redis pub/sub across instances) don't touch the routes.
- **One contract.** Request bodies and websocket events are defined once in `packages/shared` and checked by the TypeScript compiler on both sides.
- **Time-sortable ids** (`msg_<time><counter><random>`) make "messages before X" pagination a string comparison in any store.
- **No account enumeration.** Requesting a code always answers 204; a chat you're not in answers 404, the same as one that doesn't exist.

## Quick start

Requirements: Node.js 22 or newer.

```bash
npm install
cp .env.example .env      # then set JWT_SECRET to a long random string
npm run dev               # API on :3000, web app on :5173
```

Open http://localhost:5173, enter any email, and read the code from the yellow dev inbox under the form (or the server log). Open a private window to sign in as a second person and chat between the two.

Other commands:

```bash
npm test            # server test suite (Vitest)
npm run typecheck   # TypeScript across all packages
npm run build       # builds the web app and bundles the server
npm start           # runs the production build; the API also serves the web app
```

## API

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/api/auth/request-code` | `{ email }` emails a 6 digit code. Always 204 (429 if rate limited). |
| POST | `/api/auth/verify` | `{ email, code }` returns `{ token, user }`. |
| GET | `/api/me` | The signed-in user. |
| GET | `/api/chats` | Your chats, most recent activity first. |
| POST | `/api/chats` | `{ emails, name? }` One email makes a direct chat, more makes a group (needs a name). |
| GET | `/api/chats/:id/messages` | `?limit=50&before=<messageId>` oldest to newest. |
| POST | `/api/chats/:id/messages` | `{ body }` sends a message and pushes it to members. |
| GET | `/ws?token=…` | Websocket. Events: `hello`, `chat.created`, `message.created`. |
| GET | `/api/health` | Liveness check. |

Authenticated routes take `Authorization: Bearer <token>`.

## Configuration

All settings come from environment variables, validated at startup. See [.env.example](.env.example).

## Deploying

Postbox deploys as a single Node service (the API serves the built web app). Step by step instructions for Render are in [docs/DEPLOY.md](docs/DEPLOY.md), and a `render.yaml` blueprint is included.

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
