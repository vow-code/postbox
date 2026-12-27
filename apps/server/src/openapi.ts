import {
  AddMembersBody,
  CatchUpBody,
  CreateChatBody,
  CreateUploadBody,
  EditMessageBody,
  ListMessagesQuery,
  NotificationSettingsBody,
  PrivacySettingsBody,
  PushSubscriptionBody,
  ReactionBody,
  ReceiptBody,
  RenameChatBody,
  ReportBody,
  RequestCodeBody,
  SearchQuery,
  SendMessageBody,
  SetRoleBody,
  SetUsernameBody,
  SyncQuery,
  UpdateMeBody,
  VerifyCodeBody,
} from "@postbox/shared";
import { z } from "zod";

/**
 * The API reference, built from the same zod schemas the server validates
 * requests with, so the docs can't drift from what's enforced. A test checks
 * that every route the server registers is listed here.
 */
interface RouteDoc {
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  tag: string;
  summary: string;
  body?: z.ZodType;
  query?: z.ZodType;
  /** Default true: needs the session cookie (or a Bearer token). */
  auth?: boolean;
  /** Status code -> what it means. 2xx first. */
  responses: Record<number, string>;
}

const ok = { 200: "OK" };
const noContent = { 204: "Done" };
const member = { 404: "Not found, or you're not in this chat" };

export const ROUTES: RouteDoc[] = [
  // Sign in
  { method: "post", path: "/api/auth/request-code", tag: "Sign in", summary: "Email a 6 digit sign-in code (always 204, so it can't reveal who has an account)", body: RequestCodeBody, auth: false, responses: { 204: "Sent if the address is valid", 429: "Too many codes" } },
  { method: "post", path: "/api/auth/verify", tag: "Sign in", summary: "Exchange the code for a session cookie", body: VerifyCodeBody, auth: false, responses: { 200: "Signed in; returns the user", 400: "Wrong or expired code" } },
  { method: "post", path: "/api/auth/sign-out", tag: "Sign in", summary: "Sign this device out", responses: noContent },
  { method: "post", path: "/api/auth/sign-out-everywhere", tag: "Sign in", summary: "Sign out every device and close their sockets", responses: noContent },
  // You
  { method: "get", path: "/api/me", tag: "You", summary: "Your profile and settings", responses: ok },
  { method: "patch", path: "/api/me", tag: "You", summary: "Change your display name (contacts see it live)", body: UpdateMeBody, responses: ok },
  { method: "put", path: "/api/me/username", tag: "You", summary: "Pick or change your @username", body: SetUsernameBody, responses: { 200: "OK", 409: "Taken" } },
  { method: "put", path: "/api/me/notifications", tag: "You", summary: "How often to email you about unread messages", body: NotificationSettingsBody, responses: ok },
  { method: "put", path: "/api/me/privacy", tag: "You", summary: "Who can start a chat with you or add you to a group", body: PrivacySettingsBody, responses: ok },
  { method: "get", path: "/api/me/sessions", tag: "You", summary: "Devices you're signed in on", responses: ok },
  // People
  { method: "get", path: "/api/users/{username}", tag: "People", summary: "Look someone up by @username (never returns an email)", responses: { 200: "OK", 404: "No one by that name" } },
  { method: "get", path: "/api/presence", tag: "People", summary: "Online and last seen for people you share a chat with", responses: ok },
  { method: "get", path: "/api/blocks", tag: "People", summary: "People you've blocked", responses: ok },
  { method: "put", path: "/api/blocks/{userId}", tag: "People", summary: "Block someone", responses: noContent },
  { method: "delete", path: "/api/blocks/{userId}", tag: "People", summary: "Unblock someone", responses: noContent },
  { method: "post", path: "/api/reports", tag: "People", summary: "Report someone (and block them unless block is false)", body: ReportBody, responses: { 201: "Reported", 429: "Too many reports" } },
  // Chats
  { method: "get", path: "/api/chats", tag: "Chats", summary: "Your chats, most recent first, with unread counts and read markers", responses: ok },
  { method: "post", path: "/api/chats", tag: "Chats", summary: "Start a direct chat or a named group by @username or email", body: CreateChatBody, responses: { 201: "Created", 200: "The existing direct chat", 403: "That person only accepts chats from people they know" } },
  { method: "patch", path: "/api/chats/{id}", tag: "Chats", summary: "Rename a group (admins)", body: RenameChatBody, responses: { ...ok, 403: "Admins only" } },
  { method: "post", path: "/api/chats/{id}/members", tag: "Chats", summary: "Add people to a group (admins)", body: AddMembersBody, responses: { ...ok, 403: "Admins only" } },
  { method: "delete", path: "/api/chats/{id}/members/{userId}", tag: "Chats", summary: "Remove someone from a group (admins)", responses: { ...ok, 403: "Admins only" } },
  { method: "put", path: "/api/chats/{id}/members/{userId}/role", tag: "Chats", summary: "Make someone an admin or a member (a group always keeps one admin)", body: SetRoleBody, responses: ok },
  { method: "post", path: "/api/chats/{id}/leave", tag: "Chats", summary: "Leave a group", responses: noContent },
  { method: "post", path: "/api/chats/{id}/receipts", tag: "Chats", summary: "Move your delivered and read markers forward", body: ReceiptBody, responses: { ...ok, ...member } },
  { method: "get", path: "/api/sync", tag: "Chats", summary: "Every message in your chats after a message id (catching up after being offline)", query: SyncQuery, responses: ok },
  // Messages
  { method: "get", path: "/api/chats/{id}/messages", tag: "Messages", summary: "A page of messages, oldest first (before= to scroll back)", query: ListMessagesQuery, responses: { ...ok, ...member } },
  { method: "post", path: "/api/chats/{id}/messages", tag: "Messages", summary: "Send a message; repeating a clientId returns the original instead of a duplicate", body: SendMessageBody, responses: { 201: "Sent", 200: "Already sent with this clientId", 403: "Blocked", 429: "Sending too fast" } },
  { method: "patch", path: "/api/chats/{id}/messages/{messageId}", tag: "Messages", summary: "Edit your own message (within 15 minutes)", body: EditMessageBody, responses: { ...ok, 403: "Not yours, or too late" } },
  { method: "delete", path: "/api/chats/{id}/messages/{messageId}", tag: "Messages", summary: "Delete your own message for everyone (within an hour)", responses: { ...ok, 403: "Not yours, or too late" } },
  { method: "put", path: "/api/chats/{id}/messages/{messageId}/reaction", tag: "Messages", summary: "Set your reaction (one emoji per person)", body: ReactionBody, responses: ok },
  { method: "delete", path: "/api/chats/{id}/messages/{messageId}/reaction", tag: "Messages", summary: "Remove your reaction", responses: ok },
  { method: "get", path: "/api/search", tag: "Messages", summary: "Search your messages, newest first, with highlighted snippets", query: SearchQuery, responses: ok },
  // Files
  { method: "post", path: "/api/chats/{id}/attachments", tag: "Files", summary: "Start an upload; returns where to PUT the file", body: CreateUploadBody, responses: { 201: "Upload ticket", 413: "Too big" } },
  { method: "put", path: "/api/uploads/{id}", tag: "Files", summary: "Upload the file's bytes (built-in storage; with S3 the browser PUTs to S3 instead)", responses: { 204: "Stored", 400: "Size, type or image bytes don't match" } },
  { method: "get", path: "/api/files/{id}", tag: "Files", summary: "A photo or file, for people in its chat (or a redirect to S3)", responses: { 200: "The file", 302: "Redirect to a 5-minute S3 link", 404: "Not found" } },
  // AI
  { method: "post", path: "/api/chats/{id}/catch-up", tag: "AI", summary: "Summarise what you missed (Claude)", body: CatchUpBody, responses: { ...ok, 429: "Too many summaries", 503: "AI is unavailable" } },
  { method: "post", path: "/api/chats/{id}/suggest-replies", tag: "AI", summary: "Three short reply drafts for the latest message (never sent automatically)", responses: ok },
  { method: "get", path: "/api/features", tag: "AI", summary: "Which optional features this server has switched on", auth: false, responses: ok },
  // Notifications
  { method: "get", path: "/api/push/key", tag: "Notifications", summary: "The server's public Web Push (VAPID) key", auth: false, responses: ok },
  { method: "post", path: "/api/push/subscriptions", tag: "Notifications", summary: "Turn notifications on for this browser", body: PushSubscriptionBody, responses: noContent },
  { method: "delete", path: "/api/push/subscriptions", tag: "Notifications", summary: "Turn notifications off for this browser", body: PushSubscriptionBody.pick({ endpoint: true }), responses: noContent },
  { method: "get", path: "/api/digest/unsubscribe", tag: "Notifications", summary: "Page to stop email digests (signed link from the email)", auth: false, responses: { 200: "HTML page" } },
  { method: "post", path: "/api/digest/unsubscribe", tag: "Notifications", summary: "Stop email digests (RFC 8058 one-click)", auth: false, responses: { 200: "Unsubscribed" } },
  { method: "post", path: "/api/inbound/email", tag: "Notifications", summary: "Email forwarder posts replies here (needs the shared secret header)", auth: false, responses: { 202: "Posted or ignored", 401: "Wrong secret" } },
  // Operations
  { method: "get", path: "/api/health", tag: "Operations", summary: "The process is up", auth: false, responses: ok },
  { method: "get", path: "/api/ready", tag: "Operations", summary: "Ready for traffic (database reachable)", auth: false, responses: { 200: "Ready", 503: "Not ready" } },
  { method: "get", path: "/api/status", tag: "Operations", summary: "Uptime, version and health checks as JSON", auth: false, responses: ok },
  { method: "get", path: "/api/openapi.json", tag: "Operations", summary: "This document", auth: false, responses: ok },
];

/** Routes deliberately left out: development helpers, pages, and the websocket (described in the README). */
export const UNDOCUMENTED = ["GET /api/dev/outbox", "GET /status", "GET /metrics", "GET /ws"];

function schema(s: z.ZodType) {
  return z.toJSONSchema(s, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
}

export function openApiDocument(version: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) {
    const params = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    if (r.query) {
      const q = schema(r.query) as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, s] of Object.entries(q.properties ?? {})) {
        params.push({ name, in: "query", required: (q.required ?? []).includes(name), schema: s as { type: string } });
      }
    }
    const { $schema: _drop, ...body } = r.body ? schema(r.body) : {};
    paths[r.path] ??= {};
    paths[r.path]![r.method] = {
      tags: [r.tag],
      summary: r.summary,
      ...(params.length ? { parameters: params } : {}),
      ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: body } } } } : {}),
      ...(r.auth === false ? { security: [] } : {}),
      responses: Object.fromEntries(
        Object.entries(r.responses).map(([code, description]) => [
          code,
          Number(code) >= 400 ? { description, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } : { description },
        ]),
      ),
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Postbox API",
      version,
      description:
        "A WhatsApp-style messenger where an email and an @username replace the phone number. Sign in with POST /api/auth/request-code then /api/auth/verify; the session is an httpOnly cookie (or send it as a Bearer token). Live events arrive over the websocket at /ws.",
    },
    servers: [{ url: "/" }],
    security: [{ session: [] }, { bearer: [] }],
    tags: [...new Set(ROUTES.map((r) => r.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "postbox_session" },
        bearer: { type: "http", scheme: "bearer" },
      },
      schemas: {
        Error: { type: "object", properties: { error: { type: "string" }, requestId: { type: "string" } }, required: ["error"] },
      },
    },
  };
}
