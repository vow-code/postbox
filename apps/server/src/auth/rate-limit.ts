/**
 * Fixed-window counter keyed by any string (an email, an IP).
 * In memory for day 1; moves to Redis when the server runs on several instances.
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  private calls = 0;

  constructor(
    private limit: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  /** Returns true if the action is allowed, and counts it. */
  take(key: string): boolean {
    const t = this.now();
    // Drop finished windows now and then, so the map can't grow without bound.
    if (++this.calls % 1000 === 0) {
      for (const [k, entry] of this.hits) if (entry.resetAt <= t) this.hits.delete(k);
    }
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      return true;
    }
    if (entry.count >= this.limit) return false;
    entry.count += 1;
    return true;
  }

  /** How many keys are being tracked (for tests). */
  get size() {
    return this.hits.size;
  }
}
