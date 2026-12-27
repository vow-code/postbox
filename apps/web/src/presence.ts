import type { PresenceDto } from "@postbox/shared";

/** How long "typing…" shows after the last signal. Senders repeat every ~2s while typing. */
export const TYPING_TTL_MS = 4000;
/** How often the composer re-sends "typing" while you keep typing. */
export const TYPING_EVERY_MS = 2000;

/** "online", "last seen 5 min ago", "last seen today at 3:04 PM", … */
export function describePresence(p: PresenceDto | undefined, now = new Date()): string | null {
  if (!p) return null;
  if (p.online) return "online";
  if (!p.lastSeenAt) return null;
  const seen = new Date(p.lastSeenAt);
  const mins = Math.floor((now.getTime() - seen.getTime()) / 60_000);
  if (mins < 1) return "last seen just now";
  if (mins < 60) return `last seen ${mins} min ago`;
  const clock = seen.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(seen)) / 86_400_000);
  if (days === 0) return `last seen today at ${clock}`;
  if (days === 1) return `last seen yesterday at ${clock}`;
  return `last seen ${seen.toLocaleDateString([], { day: "numeric", month: "short" })}`;
}

/** Who is typing in a chat right now (expiry times keyed by user id). */
export function typingNow(byUser: Record<string, number> | undefined, now = Date.now()): string[] {
  return Object.entries(byUser ?? {})
    .filter(([, until]) => until > now)
    .map(([id]) => id);
}

/** "Ravi is typing…", "Ravi and Asha are typing…", "3 people are typing…" */
export function typingLabel(names: string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return `${names.length} people are typing…`;
}
