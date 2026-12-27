import { Redis } from "ioredis";

/**
 * Counts each user's open connections across every server, for presence.
 * `add` and `remove` return the cluster-wide total after the change.
 */
export interface ConnectionRegistry {
  add(userId: string): Promise<number>;
  remove(userId: string): Promise<number>;
  count(userId: string): Promise<number>;
  countMany(userIds: string[]): Promise<Map<string, number>>;
  close(): Promise<void>;
}

/** One server: a map in memory. */
export class LocalRegistry implements ConnectionRegistry {
  private counts = new Map<string, number>();

  async add(userId: string) {
    const n = (this.counts.get(userId) ?? 0) + 1;
    this.counts.set(userId, n);
    return n;
  }

  async remove(userId: string) {
    const n = Math.max(0, (this.counts.get(userId) ?? 0) - 1);
    if (n === 0) this.counts.delete(userId);
    else this.counts.set(userId, n);
    return n;
  }

  async count(userId: string) {
    return this.counts.get(userId) ?? 0;
  }

  async countMany(userIds: string[]) {
    return new Map(userIds.map((id) => [id, this.counts.get(id) ?? 0]));
  }

  async close() {}
}

const HEARTBEAT_MS = 10_000;
const INSTANCE_TTL_S = 30;

/**
 * Several servers: a Redis hash per user, one field per server holding that
 * server's connection count. Each server keeps a heartbeat key alive; counts
 * from a server whose heartbeat has expired (it crashed) are ignored and
 * cleaned up, so a dead server can't leave people "online" forever.
 */
export class RedisRegistry implements ConnectionRegistry {
  private redis: Redis;
  private timer?: NodeJS.Timeout;

  constructor(
    url: string,
    private instanceId: string,
    log: (msg: string, err?: unknown) => void = () => {},
  ) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 3 });
    this.redis.on("error", (err) => log("redis connection error", err));
  }

  async start() {
    await this.beat();
    this.timer = setInterval(() => void this.beat().catch(() => {}), HEARTBEAT_MS);
    this.timer.unref?.();
  }

  private beat() {
    return this.redis.set(`pb:inst:${this.instanceId}`, "1", "EX", INSTANCE_TTL_S);
  }

  async add(userId: string) {
    await this.redis.hincrby(`pb:conn:${userId}`, this.instanceId, 1);
    return this.count(userId);
  }

  async remove(userId: string) {
    const left = await this.redis.hincrby(`pb:conn:${userId}`, this.instanceId, -1);
    if (left <= 0) await this.redis.hdel(`pb:conn:${userId}`, this.instanceId);
    return this.count(userId);
  }

  async count(userId: string) {
    return (await this.countMany([userId])).get(userId) ?? 0;
  }

  async countMany(userIds: string[]) {
    const result = new Map<string, number>();
    if (!userIds.length) return result;
    const pipeline = this.redis.pipeline();
    for (const id of userIds) pipeline.hgetall(`pb:conn:${id}`);
    const rows = ((await pipeline.exec()) ?? []).map(([, value]) => (value ?? {}) as Record<string, string>);
    const instances = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const alive = new Set<string>();
    if (instances.length) {
      const beats = await this.redis.mget(instances.map((i) => `pb:inst:${i}`));
      instances.forEach((inst, i) => beats[i] && alive.add(inst));
    }
    userIds.forEach((id, i) => {
      let total = 0;
      for (const [inst, n] of Object.entries(rows[i]!)) {
        if (alive.has(inst)) total += Math.max(0, Number(n));
        else void this.redis.hdel(`pb:conn:${id}`, inst).catch(() => {});
      }
      result.set(id, total);
    });
    return result;
  }

  async close() {
    clearInterval(this.timer);
    // Leaving cleanly: drop the heartbeat so other servers stop counting us at once.
    await this.redis.del(`pb:inst:${this.instanceId}`).catch(() => {});
    await this.redis.quit().catch(() => {});
  }
}
