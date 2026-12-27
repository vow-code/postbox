import type { AuthResponse, CatchUpResponse, ChatDto, ClientEvent, FeaturesDto, MessageDto, OutboxEntry, PresenceDto, ReactionDto, ReceiptDto, SearchResponse, ServerEvent, SessionDto, SuggestRepliesResponse, SyncResponse, UploadTicketDto, UserDto } from "@postbox/shared";

/**
 * The session lives in an httpOnly cookie that the browser sends by itself,
 * so this file never sees or stores a token.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  requestCode: (email: string) => call<void>("POST", "/api/auth/request-code", { email }),
  verify: (email: string, code: string) => call<AuthResponse>("POST", "/api/auth/verify", { email, code }),
  signOut: () => call<void>("POST", "/api/auth/sign-out"),
  signOutEverywhere: () => call<void>("POST", "/api/auth/sign-out-everywhere"),
  me: () => call<UserDto>("GET", "/api/me"),
  updateMe: (displayName: string) => call<UserDto>("PATCH", "/api/me", { displayName }),
  setUsername: (username: string) => call<UserDto>("PUT", "/api/me/username", { username }),
  setNotifications: (emailDigest: "off" | "hourly" | "daily") =>
    call<UserDto>("PUT", "/api/me/notifications", { emailDigest }),
  sessions: () => call<SessionDto[]>("GET", "/api/me/sessions"),
  pushKey: () => call<{ publicKey: string }>("GET", "/api/push/key"),
  subscribePush: (sub: PushSubscriptionJSON) => call<void>("POST", "/api/push/subscriptions", { endpoint: sub.endpoint, keys: sub.keys }),
  unsubscribePush: (endpoint: string) => call<void>("DELETE", "/api/push/subscriptions", { endpoint }),
  setPrivacy: (whoCanMessage: "everyone" | "contacts") => call<UserDto>("PUT", "/api/me/privacy", { whoCanMessage }),
  blocked: () => call<UserDto[]>("GET", "/api/blocks"),
  block: (userId: string) => call<void>("PUT", `/api/blocks/${userId}`),
  unblock: (userId: string) => call<void>("DELETE", `/api/blocks/${userId}`),
  report: (body: { userId: string; chatId?: string; reason: string; note?: string; block: boolean }) =>
    call<{ id: string; blocked: boolean }>("POST", "/api/reports", body),
  chats: () => call<ChatDto[]>("GET", "/api/chats"),
  /** `to` holds @usernames and/or emails. */
  createChat: (to: string[], name?: string) => call<ChatDto>("POST", "/api/chats", { to, name }),
  messages: (chatId: string, before?: string) =>
    call<MessageDto[]>("GET", `/api/chats/${chatId}/messages${before ? `?before=${before}` : ""}`),
  send: (chatId: string, body: string, clientId: string, replyToId?: string, attachmentIds?: string[]) =>
    call<MessageDto>("POST", `/api/chats/${chatId}/messages`, {
      body,
      clientId,
      replyToId,
      attachmentIds: attachmentIds?.length ? attachmentIds : undefined,
    }),
  /**
   * Uploads one file for a chat: asks where to put it, then PUTs the bytes
   * there (to this server, or straight to S3). Returns the attachment id.
   */
  async upload(chatId: string, file: File): Promise<string> {
    const ticket = await call<UploadTicketDto>("POST", `/api/chats/${chatId}/attachments`, {
      name: file.name || "file",
      contentType: file.type,
      size: file.size,
    });
    const res = await fetch(ticket.uploadUrl, {
      method: "PUT",
      headers: ticket.headers,
      body: file,
      credentials: ticket.uploadUrl.startsWith("/") ? "same-origin" : "omit",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError(res.status, data.error ?? "Upload failed.");
    }
    return ticket.attachmentId;
  },
  search: (q: string, before?: string) =>
    call<SearchResponse>("GET", `/api/search?q=${encodeURIComponent(q)}${before ? `&before=${encodeURIComponent(before)}` : ""}`),
  editMessage: (chatId: string, messageId: string, body: string) =>
    call<MessageDto>("PATCH", `/api/chats/${chatId}/messages/${messageId}`, { body }),
  deleteMessage: (chatId: string, messageId: string) =>
    call<MessageDto>("DELETE", `/api/chats/${chatId}/messages/${messageId}`),
  react: (chatId: string, messageId: string, emoji: string | null) =>
    emoji
      ? call<ReactionDto[]>("PUT", `/api/chats/${chatId}/messages/${messageId}/reaction`, { emoji })
      : call<ReactionDto[]>("DELETE", `/api/chats/${chatId}/messages/${messageId}/reaction`),
  addMembers: (chatId: string, to: string[]) => call<ChatDto>("POST", `/api/chats/${chatId}/members`, { to }),
  removeMember: (chatId: string, userId: string) => call<ChatDto>("DELETE", `/api/chats/${chatId}/members/${userId}`),
  setRole: (chatId: string, userId: string, role: "admin" | "member") =>
    call<ChatDto>("PUT", `/api/chats/${chatId}/members/${userId}/role`, { role }),
  renameChat: (chatId: string, name: string) => call<ChatDto>("PATCH", `/api/chats/${chatId}`, { name }),
  leaveChat: (chatId: string) => call<void>("POST", `/api/chats/${chatId}/leave`),
  sync: (since?: string) => call<SyncResponse>("GET", `/api/sync${since ? `?since=${encodeURIComponent(since)}` : ""}`),
  receipts: (chatId: string, upTo: { deliveredUpTo?: string; readUpTo?: string }) =>
    call<ReceiptDto>("POST", `/api/chats/${chatId}/receipts`, upTo),
  presence: () => call<PresenceDto[]>("GET", "/api/presence"),
  features: () => call<FeaturesDto>("GET", "/api/features"),
  suggestReplies: (chatId: string) => call<SuggestRepliesResponse>("POST", `/api/chats/${chatId}/suggest-replies`),
  catchUp: (chatId: string, since?: string) =>
    call<CatchUpResponse>("POST", `/api/chats/${chatId}/catch-up`, since ? { since } : {}),
  outbox: () => call<OutboxEntry[]>("GET", "/api/dev/outbox"),
};

/**
 * Keeps one websocket open, reconnecting with backoff, and hands events to `onEvent`.
 * The browser sends the session cookie with the connection. Close code 4401 means
 * this device was signed out (here or from another device), so `onSignedOut` runs.
 */
export function connectRealtime(
  onEvent: (e: ServerEvent) => void,
  onStatus: (online: boolean) => void,
  onSignedOut: () => void,
) {
  let ws: WebSocket | null = null;
  let stopped = false;
  let delay = 500;

  const open = () => {
    if (stopped) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      delay = 500;
      onStatus(true);
    };
    ws.onmessage = (msg) => onEvent(JSON.parse(msg.data));
    ws.onclose = (e) => {
      onStatus(false);
      if (stopped) return;
      if (e.code === 4401) {
        onSignedOut();
        return;
      }
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 10_000);
    };
  };
  open();
  return {
    /** Best effort: dropped silently while disconnected (typing is only a hint). */
    send(event: ClientEvent) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
    },
    close() {
      stopped = true;
      ws?.close();
    },
  };
}

export type Realtime = ReturnType<typeof connectRealtime>;
