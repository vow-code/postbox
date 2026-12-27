# Postbox

A WhatsApp-style messenger with no phone numbers. Sign in with an email code, chat by @username, and nobody ever sees your email.

**[Open Postbox](https://postbox-dhqf.onrender.com/)** · **[v1.0 release](https://github.com/vow-code/postbox/releases/tag/v1.0.0)** · [Demo video](docs/demo/postbox-demo.mp4) · [How it was built](docs/WRITEUP.md) · [API reference](docs/API.md)

<p align="center">
  <img src="docs/demo/postbox-demo.gif" alt="Postbox demo: sign in with an email code, start a group, live messages with replies, reactions and a photo, Catch me up, search, and dark mode" width="720" />
</p>

> The live app runs on free hosting, so the first visit can take a minute to wake up. It's in demo mode: sign-in codes show on the page instead of being emailed.

## Features

- Passwordless sign-in with a 6 digit email code, and private emails behind @usernames
- Direct chats and groups with admins, invites by email
- Real-time delivery, typing, online status and read ticks, with no duplicates after a reconnect
- Replies, reactions, edit and delete for everyone, photos and files, search across every chat
- "Catch me up" summaries and suggested replies from Claude, with prompt-injection guards
- Email digests while you're away, and replying to the email posts in the chat
- Block, report and "contacts only" privacy
- Installable app with push notifications, light and dark themes, works on phones

## How it works

TypeScript end to end: a Fastify API and websocket hub, a React client, and shared zod schemas used by both. Postgres stores everything, and Redis lets several servers share live events. Load tested at 5,000 people and 765 messages a second with 11 ms p95 delivery ([details](load/README.md)).

## Quick start

Requires Node.js 22 or newer.

```bash
npm ci
cp .env.example .env   # set JWT_SECRET to any random string of 16+ characters
npm run dev            # API on :3000, web app on http://localhost:5173
```

Sign in with any email; the code appears in the dev inbox under the form. Use a private window to chat as a second person. No database or accounts are needed locally: Postgres runs built in.

```bash
npm test               # unit and API tests
npm run test:e2e       # browser tests (after npm run build)
```

## Docs

[Deploy](docs/DEPLOY.md) · [Email](docs/EMAIL.md) · [AI](docs/AI.md) · [Scaling](docs/SCALING.md) · [Security](docs/SECURITY.md) · [Demo script](docs/DEMO.md) · [Configuration](.env.example)

## License

MIT
