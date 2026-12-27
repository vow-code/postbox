import type { MessageDto, ReactionDto } from "@postbox/shared";
import { ApiError } from "./api";

/** A message as the app shows it: saved on the server, or still on its way. */
export type LocalMessage = MessageDto & { status?: "pending" | "failed" };

/** crypto.randomUUID needs a secure context; fall back for plain-http LAN testing. */
export function newClientId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16),
  );
}

/** A placeholder shown the moment you press Send. */
export function pendingMessage(
  chatId: string,
  senderId: string,
  body: string,
  clientId: string,
  replyTo: MessageDto["replyTo"] = null,
  attachments: MessageDto["attachments"] = [],
): LocalMessage {
  return {
    replyTo,
    attachments,
    reactions: [],
    editedAt: null,
    deleted: false,
    id: `local:${clientId}`,
    chatId,
    senderId,
    body,
    clientId,
    kind: "user",
    createdAt: new Date().toISOString(),
    status: "pending",
  };
}

/**
 * Puts a saved message into a chat's list: it replaces the pending copy with the
 * same clientId, and is ignored if it's already there (the HTTP reply and the
 * websocket event can arrive in either order).
 */
export function reconcile(list: LocalMessage[], saved: MessageDto): LocalMessage[] {
  if (list.some((m) => m.id === saved.id)) {
    return saved.clientId ? list.filter((m) => !(m.status && m.clientId === saved.clientId)) : list;
  }
  const i = saved.clientId ? list.findIndex((m) => m.status && m.clientId === saved.clientId) : -1;
  if (i === -1) return [...list, saved];
  const next = [...list];
  next[i] = saved;
  return next;
}

/** Loaded history plus anything sent while it loaded, without duplicates. */
export function mergeHistory(history: LocalMessage[], current: LocalMessage[]): LocalMessage[] {
  let list = history;
  for (const m of current) {
    if (m.status) {
      if (!history.some((h) => h.clientId && h.clientId === m.clientId)) list = [...list, m];
    } else {
      list = reconcile(list, m);
    }
  }
  return list;
}

export function setStatus(list: LocalMessage[], clientId: string, status: LocalMessage["status"]): LocalMessage[] {
  return list.map((m) => (m.clientId === clientId && m.status ? { ...m, status } : m));
}

/**
 * Retries network failures and server errors with backoff. A 4xx means the
 * request itself is wrong, so it isn't retried. Safe because the clientId
 * makes the send idempotent.
 */
export async function withRetry<T>(fn: () => Promise<T>, delays = [500, 1500, 4000]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const retryable = !(err instanceof ApiError) || err.status >= 500;
      if (!retryable || attempt >= delays.length) throw err;
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
}

/** A message's reactions with one person's reaction set to `emoji` (or removed with null). */
export function withReaction(reactions: ReactionDto[], userId: string, emoji: string | null): ReactionDto[] {
  const out = reactions
    .map((r) => ({ ...r, userIds: r.userIds.filter((id) => id !== userId) }))
    .filter((r) => r.userIds.length);
  if (!emoji) return out;
  const existing = out.find((r) => r.emoji === emoji);
  if (existing) existing.userIds = [...existing.userIds, userId];
  else out.push({ emoji, userIds: [userId] });
  return out;
}

/**
 * An edit or a delete-for-everyone: replaces that message, and refreshes any
 * quote of it in the replies below.
 */
export function applyUpdate(list: LocalMessage[], updated: MessageDto): LocalMessage[] {
  return list.map((m) => {
    if (m.id === updated.id) return { ...updated };
    if (m.replyTo?.id === updated.id) {
      return { ...m, replyTo: { ...m.replyTo, body: updated.body.slice(0, 160), deleted: updated.deleted } };
    }
    return m;
  });
}
