# Postbox API

Generated from the zod schemas the server validates with (`npm run openapi -w @postbox/server`).
The same document is served at `/api/openapi.json`; [docs/openapi.json](openapi.json) can be opened in
any OpenAPI viewer, such as Swagger Editor (File > Import file).

Sign in with `POST /api/auth/request-code` and `POST /api/auth/verify`. The session is an httpOnly
cookie; scripts can send it as `Authorization: Bearer <token>` instead. Live events arrive over the
websocket at `/ws` (see the README). Errors are `{ "error": "...", "requestId": "..." }`.

## Sign in

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| POST | `/api/auth/request-code` | Email a 6 digit sign-in code (always 204, so it can't reveal who has an account) (no sign-in needed) | body: `email` |
| POST | `/api/auth/verify` | Exchange the code for a session cookie (no sign-in needed) | body: `email`, `code` |
| POST | `/api/auth/sign-out` | Sign this device out |  |
| POST | `/api/auth/sign-out-everywhere` | Sign out every device and close their sockets |  |

## You

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| GET | `/api/me` | Your profile and settings |  |
| PATCH | `/api/me` | Change your display name (contacts see it live) | body: `displayName` |
| PUT | `/api/me/username` | Pick or change your @username | body: `username` |
| PUT | `/api/me/notifications` | How often to email you about unread messages | body: `emailDigest` (off \| hourly \| daily) |
| PUT | `/api/me/privacy` | Who can start a chat with you or add you to a group | body: `whoCanMessage` (everyone \| contacts) |
| GET | `/api/me/sessions` | Devices you're signed in on |  |

## People

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| GET | `/api/users/{username}` | Look someone up by @username (never returns an email) |  |
| GET | `/api/presence` | Online and last seen for people you share a chat with |  |
| GET | `/api/blocks` | People you've blocked |  |
| PUT | `/api/blocks/{userId}` | Block someone |  |
| DELETE | `/api/blocks/{userId}` | Unblock someone |  |
| POST | `/api/reports` | Report someone (and block them unless block is false) | body: `userId`, `chatId?`, `reason` (spam \| harassment \| impersonation \| other), `note?`, `block?` |

## Chats

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| GET | `/api/chats` | Your chats, most recent first, with unread counts and read markers |  |
| POST | `/api/chats` | Start a direct chat or a named group by @username or email | body: `to?`, `emails?`, `name?` |
| PATCH | `/api/chats/{id}` | Rename a group (admins) | body: `name` |
| POST | `/api/chats/{id}/members` | Add people to a group (admins) | body: `to` |
| DELETE | `/api/chats/{id}/members/{userId}` | Remove someone from a group (admins) |  |
| PUT | `/api/chats/{id}/members/{userId}/role` | Make someone an admin or a member (a group always keeps one admin) | body: `role` (admin \| member) |
| POST | `/api/chats/{id}/leave` | Leave a group |  |
| POST | `/api/chats/{id}/receipts` | Move your delivered and read markers forward | body: `deliveredUpTo?`, `readUpTo?` |
| GET | `/api/sync` | Every message in your chats after a message id (catching up after being offline) | query: `since`, `limit` |

## Messages

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| GET | `/api/chats/{id}/messages` | A page of messages, oldest first (before= to scroll back) | query: `before`, `limit` |
| POST | `/api/chats/{id}/messages` | Send a message; repeating a clientId returns the original instead of a duplicate | body: `body?`, `clientId?`, `replyToId?`, `attachmentIds?` |
| PATCH | `/api/chats/{id}/messages/{messageId}` | Edit your own message (within 15 minutes) | body: `body` |
| DELETE | `/api/chats/{id}/messages/{messageId}` | Delete your own message for everyone (within an hour) |  |
| PUT | `/api/chats/{id}/messages/{messageId}/reaction` | Set your reaction (one emoji per person) | body: `emoji` |
| DELETE | `/api/chats/{id}/messages/{messageId}/reaction` | Remove your reaction |  |
| GET | `/api/search` | Search your messages, newest first, with highlighted snippets | query: `q`, `chatId`, `before`, `limit` |

## Files

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| POST | `/api/chats/{id}/attachments` | Start an upload; returns where to PUT the file | body: `name`, `contentType` (image/jpeg \| image/png \| image/gif \| image/webp \| application/pdf \| text/plain \| text/csv \| application/zip \| audio/mpeg \| video/mp4 \| application/vnd.openxmlformats-officedocument.wordprocessingml.document \| application/vnd.openxmlformats-officedocument.spreadsheetml.sheet \| application/vnd.openxmlformats-officedocument.presentationml.presentation), `size` |
| PUT | `/api/uploads/{id}` | Upload the file's bytes (built-in storage; with S3 the browser PUTs to S3 instead) |  |
| GET | `/api/files/{id}` | A photo or file, for people in its chat (or a redirect to S3) |  |

## AI

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| POST | `/api/chats/{id}/catch-up` | Summarise what you missed (Claude) | body: `since?` |
| POST | `/api/chats/{id}/suggest-replies` | Three short reply drafts for the latest message (never sent automatically) |  |
| GET | `/api/features` | Which optional features this server has switched on (no sign-in needed) |  |

## Notifications

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| GET | `/api/push/key` | The server's public Web Push (VAPID) key (no sign-in needed) |  |
| POST | `/api/push/subscriptions` | Turn notifications on for this browser | body: `endpoint`, `keys` |
| DELETE | `/api/push/subscriptions` | Turn notifications off for this browser | body: `endpoint` |
| GET | `/api/digest/unsubscribe` | Page to stop email digests (signed link from the email) (no sign-in needed) |  |
| POST | `/api/digest/unsubscribe` | Stop email digests (RFC 8058 one-click) (no sign-in needed) |  |
| POST | `/api/inbound/email` | Email forwarder posts replies here (needs the shared secret header) (no sign-in needed) |  |

## Operations

| Method | Path | What it does | Request |
| --- | --- | --- | --- |
| GET | `/api/health` | The process is up (no sign-in needed) |  |
| GET | `/api/ready` | Ready for traffic (database reachable) (no sign-in needed) |  |
| GET | `/api/status` | Uptime, version and health checks as JSON (no sign-in needed) |  |
| GET | `/api/openapi.json` | This document (no sign-in needed) |  |
