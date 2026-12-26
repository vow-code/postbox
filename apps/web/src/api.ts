import type { AuthResponse, ChatDto, MessageDto, OutboxEntry, ServerEvent, UserDto } from "@postbox/shared";

const TOKEN_KEY = "postbox.token";

export const session = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = session.get();
  const res = await fetch(path, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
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
  me: () => call<UserDto>("GET", "/api/me"),
  chats: () => call<ChatDto[]>("GET", "/api/chats"),
  createChat: (emails: string[], name?: string) => call<ChatDto>("POST", "/api/chats", { emails, name }),
  messages: (chatId: string, before?: string) =>
    call<MessageDto[]>("GET", `/api/chats/${chatId}/messages${before ? `?before=${before}` : ""}`),
  send: (chatId: string, body: string) => call<MessageDto>("POST", `/api/chats/${chatId}/messages`, { body }),
  outbox: () => call<OutboxEntry[]>("GET", "/api/dev/outbox"),
};

/** Keeps one websocket open, reconnecting with backoff, and hands events to `onEvent`. */
export function connectRealtime(onEvent: (e: ServerEvent) => void, onStatus: (online: boolean) => void) {
  let ws: WebSocket | null = null;
  let stopped = false;
  let delay = 500;

  const open = () => {
    const token = session.get();
    if (!token || stopped) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
    ws.onopen = () => {
      delay = 500;
      onStatus(true);
    };
    ws.onmessage = (msg) => onEvent(JSON.parse(msg.data));
    ws.onclose = (e) => {
      onStatus(false);
      if (stopped || e.code === 4401) return;
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 10_000);
    };
  };
  open();
  return () => {
    stopped = true;
    ws?.close();
  };
}
