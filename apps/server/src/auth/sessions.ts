import { createHmac, randomBytes } from "node:crypto";
import { newId } from "../ids.js";
import type { Session, Store, User } from "../store/types.js";

export const SESSION_COOKIE = "postbox_session";

/** "7d", "12h", "30m", "45s" -> milliseconds. */
export function parseDuration(value: string): number {
  const match = /^(\d+)\s*([smhd])$/.exec(value.trim());
  if (!match) throw new Error(`Invalid duration "${value}" (use e.g. 7d, 12h, 30m)`);
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as "s" | "m" | "h" | "d"];
  return Number(match[1]) * unit;
}

/** Turns a browser user agent into something a person recognises, like "Chrome on macOS". */
export function describeDevice(userAgent: string | null | undefined): string {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "Browser";
  const os = /iPhone|iPad/.test(userAgent)
    ? "iOS"
    : /Android/.test(userAgent)
      ? "Android"
      : /Mac OS X|Macintosh/.test(userAgent)
        ? "macOS"
        : /Windows/.test(userAgent)
          ? "Windows"
          : /Linux/.test(userAgent)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}

/**
 * Server-side sessions with opaque random tokens. Unlike a self-contained JWT,
 * a session can be revoked at once (sign out, sign out everywhere).
 */
export class SessionService {
  private ttlMs: number;

  constructor(
    private store: Store,
    private secret: string,
    ttl: string,
    private now: () => Date = () => new Date(),
  ) {
    this.ttlMs = parseDuration(ttl);
  }

  get maxAgeSeconds() {
    return Math.floor(this.ttlMs / 1000);
  }

  private hash(token: string) {
    return createHmac("sha256", this.secret).update(token).digest("hex");
  }

  async create(userId: string, userAgent?: string | null): Promise<{ token: string; session: Session }> {
    const token = randomBytes(32).toString("base64url");
    const at = this.now();
    const session = await this.store.createSession({
      id: newId("ses"),
      userId,
      tokenHash: this.hash(token),
      userAgent: userAgent?.slice(0, 300) ?? null,
      createdAt: at,
      lastSeenAt: at,
      expiresAt: new Date(at.getTime() + this.ttlMs),
    });
    return { token, session };
  }

  /** The session and user behind a token, or null if it's unknown, revoked or expired. */
  async resolve(token: string | undefined | null): Promise<{ session: Session; user: User } | null> {
    if (!token) return null;
    const session = await this.store.findSessionByTokenHash(this.hash(token));
    if (!session) return null;
    const at = this.now();
    if (session.expiresAt <= at) {
      await this.store.deleteSession(session.id);
      return null;
    }
    const user = await this.store.findUserById(session.userId);
    if (!user) return null;
    // Record activity at most every few minutes, not on every request.
    if (at.getTime() - session.lastSeenAt.getTime() > 5 * 60_000) await this.store.touchSession(session.id, at);
    return { session, user };
  }

  revoke(sessionId: string) {
    return this.store.deleteSession(sessionId);
  }

  revokeAll(userId: string) {
    return this.store.deleteSessionsForUser(userId);
  }
}
