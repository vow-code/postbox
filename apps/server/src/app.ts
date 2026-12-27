import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import fastifyCookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import type { FeaturesDto } from "@postbox/shared";
import Fastify, { type FastifyRequest, type FastifyServerOptions } from "fastify";
import { SESSION_COOKIE, SessionService } from "./auth/sessions.js";
import type { Config } from "./config.js";
import type { AppContext } from "./context.js";
import { createLlm } from "./ai/index.js";
import { MeteredProvider } from "./ai/metered.js";
import type { LlmProvider } from "./ai/provider.js";
import { HttpError } from "./errors.js";
import { isDatabaseUnavailable } from "./observability/errors.js";
import { createMetrics } from "./observability/metrics.js";
import { opsRoutes } from "./routes/ops.js";
import { createMailer } from "./mail/index.js";
import { ConsoleMailer, type Mailer } from "./mail/mailer.js";
import { RedisBus } from "./realtime/bus.js";
import { Hub } from "./realtime/hub.js";
import { type ConnectionRegistry, LocalRegistry, RedisRegistry } from "./realtime/registry.js";
import { PresenceService } from "./realtime/presence.js";
import { TypingRelay } from "./realtime/typing.js";
import { authRoutes } from "./routes/auth.js";
import { chatRoutes } from "./routes/chats.js";
import { meRoutes } from "./routes/me.js";
import { realtimeRoutes } from "./routes/realtime.js";
import { digestRoutes } from "./routes/digest.js";
import { inboundRoutes } from "./routes/inbound.js";
import { ReplyAddresses } from "./mail/inbound.js";
import { userRoutes } from "./routes/users.js";
import { AuthService } from "./services/auth.js";
import { CatchUpService } from "./services/catchup.js";
import { DatabaseStorage, type FileStorage, S3Storage } from "./files/storage.js";
import { ChatService } from "./services/chats.js";
import { fileRoutes } from "./routes/files.js";
import { PushService, type Sender, vapidKeys } from "./push/push.js";
import { pushRoutes } from "./routes/push.js";
import { SuggestService } from "./services/suggest.js";
import { DigestService } from "./services/digest.js";
import { Signer } from "./auth/signed.js";
import { MemoryStore } from "./store/memory.js";
import type { Store } from "./store/types.js";

export interface BuildOptions {
  /** Tests replace the Web Push sender to see what would be sent. */
  pushSender?: Sender;
  config: Config;
  store?: Store;
  mailer?: Mailer;
  logger?: FastifyServerOptions["logger"];
  /** How long someone stays "online" after their last connection drops (tests use 0). */
  presenceGraceMs?: number;
  /** Overrides REDIS_URL (tests point several apps at one Redis). */
  redisUrl?: string | null;
  /** Overrides the AI provider from config (tests pass a fake). Null turns it off. */
  llm?: LlmProvider | null;
}

export async function buildApp({
  config,
  store = new MemoryStore(),
  mailer,
  logger = true,
  presenceGraceMs = 5000,
  llm,
  redisUrl: redisOverride,
  pushSender,
}: BuildOptions) {
  // Behind a host's proxy (Render, Railway) the client IP arrives in X-Forwarded-For.
  const app = Fastify({
    logger,
    trustProxy: config.NODE_ENV === "production",
    // Every log line for a request carries its id; a caller's X-Request-Id is reused
    // (when it looks like an id), so one id follows a request through a load balancer.
    requestIdLogLabel: "reqId",
    genReqId: (req) => {
      const given = req.headers["x-request-id"];
      return typeof given === "string" && /^[\w.-]{8,64}$/.test(given) ? given : randomUUID();
    },
  });
  const metrics = createMetrics();
  const production = config.NODE_ENV === "production";
  const maxUpload = config.MAX_UPLOAD_MB ? config.MAX_UPLOAD_MB * 1024 * 1024 : undefined;
  const files: FileStorage =
    config.S3_BUCKET && config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY
      ? new S3Storage({
          bucket: config.S3_BUCKET,
          region: config.S3_REGION,
          endpoint: config.S3_ENDPOINT,
          accessKeyId: config.S3_ACCESS_KEY_ID,
          secretAccessKey: config.S3_SECRET_ACCESS_KEY,
          maxBytes: maxUpload,
        })
      : new DatabaseStorage(store, maxUpload);
  // Direct-to-S3 uploads and downloads need the bucket's origin allowed by the page.
  const fileOrigins = files.origins.join(" ");
  const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${fileOrigins}; media-src 'self' blob: ${fileOrigins}; connect-src 'self' ${fileOrigins}; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`.replace(/ +;/g, ";");
  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("x-request-id", req.id);
    // Security headers (see docs/SECURITY.md).
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "strict-origin-when-cross-origin");
    reply.header("x-frame-options", "DENY");
    reply.header("cross-origin-opener-policy", "same-origin");
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()");
    if (production) reply.header("strict-transport-security", "max-age=15552000; includeSubDomains");
    if (String(reply.getHeader("content-type") ?? "").startsWith("text/html")) {
      // Scripts only from our own origin, no plugins, no framing. Inline styles are
      // allowed for the server-rendered pages (status, unsubscribe).
      reply.header("content-security-policy", csp);
    }
    return payload;
  });
  app.addHook("onResponse", async (req, reply) => {
    const route = req.routeOptions.url ?? "unmatched";
    if (route === "/metrics") return;
    metrics.httpRequests.inc({ method: req.method, route, status: reply.statusCode });
    metrics.httpDuration.observe({ method: req.method, route }, reply.elapsedTime / 1000);
  });
  const outbox = mailer ?? createMailer(config, (line) => app.log.info(line));
  const logError = (msg: string, err?: unknown) => app.log.error({ err }, msg);
  const sessions = new SessionService(store, config.JWT_SECRET, config.SESSION_TTL);
  // Several instances share events and presence through Redis; one needs neither.
  const redisUrl = redisOverride === undefined ? config.REDIS_URL : redisOverride;
  let bus: RedisBus | undefined;
  let registry: ConnectionRegistry = new LocalRegistry();
  if (redisUrl) {
    bus = new RedisBus(redisUrl, logError);
    await bus.ready();
  }
  const hub = new Hub(bus);
  // Demo mode across several servers: share the dev outbox, or a code
  // requested through one server would be missing from another's.
  if (bus && outbox instanceof ConsoleMailer) {
    outbox.onSent = (entry) => bus!.publish({ origin: hub.instanceId, kind: "outbox", entry });
    bus.subscribe((msg) => {
      if (msg.kind === "outbox" && msg.origin !== hub.instanceId) outbox.remember(msg.entry);
    });
  }
  if (redisUrl) {
    const shared = new RedisRegistry(redisUrl, hub.instanceId, logError);
    await shared.start();
    registry = shared;
  }
  const presence = new PresenceService(store, hub, registry, presenceGraceMs, logError);
  const vapid = vapidKeys(
    config.JWT_SECRET,
    config.VAPID_SUBJECT ?? (config.APP_URL.startsWith("https://") ? config.APP_URL : "mailto:postbox@example.com"),
    { publicKey: config.VAPID_PUBLIC_KEY, privateKey: config.VAPID_PRIVATE_KEY },
  );
  const push = new PushService(store, registry, vapid, pushSender, logError);
  const signer = new Signer(config.JWT_SECRET);
  const replies = config.REPLY_DOMAIN ? new ReplyAddresses(signer, config.REPLY_DOMAIN) : null;
  app.addHook("onClose", async () => {
    ctx.digest.stop();
    presence.close();
    await registry.close();
    await bus?.close();
  });
  const chosen = llm === undefined ? createLlm(config) : llm;
  const ai = chosen
    ? new MeteredProvider(chosen, config.AI_DAILY_LIMIT, (line) => app.log.info(line), undefined, (outcome) =>
        metrics.aiRequests.inc({ outcome }),
      )
    : null;
  const secureCookies = config.NODE_ENV === "production";
  const appOrigin = new URL(config.APP_URL).host;

  /**
   * Cookies ride along on cross-site requests, so a state-changing request
   * must come from our own pages: SameSite=Lax blocks most of it, and this
   * Origin check covers the rest (CSRF protection).
   */
  const fromOurOrigin = (req: FastifyRequest) => {
    const origin = req.headers.origin;
    if (!origin) return true; // same-origin navigations and non-browser clients
    try {
      const host = new URL(origin).host;
      return host === req.headers.host || host === appOrigin;
    } catch {
      return false;
    }
  };

  const authenticate = async (req: FastifyRequest) => {
    const header = req.headers.authorization;
    const bearer = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    const cookie = req.cookies[SESSION_COOKIE];
    if (cookie && !bearer && !fromOurOrigin(req)) return null;
    return sessions.resolve(bearer ?? cookie);
  };

  const ctx: AppContext = {
    store,
    mailer: outbox,
    sessions,
    hub,
    presence,
    typing: new TypingRelay(store, hub),
    auth: new AuthService(store, outbox, sessions, config.APP_URL, logError, config.CODE_REQUESTS_PER_IP),
    chats: new ChatService(store, hub, { mailer: outbox, appUrl: config.APP_URL, log: logError, reportsTo: config.REPORTS_EMAIL }, files, push),
    push,
    files,
    catchUp: ai ? new CatchUpService(store, ai, logError) : null,
    suggest: ai ? new SuggestService(store, ai, logError) : null,
    digest: new DigestService(store, registry, outbox, signer, {
      appUrl: config.APP_URL,
      awayMs: config.DIGEST_AWAY_MINUTES * 60_000,
      replyAddress: replies ? (userId, chatId) => replies.for(userId, chatId) : undefined,
      onSent: () => metrics.digests.inc(),
      log: logError,
    }),
    signer,
    replies,
    metrics,
    authenticate,
    async requireUser(req) {
      const auth = await authenticate(req);
      if (!auth) throw new HttpError(401, "Sign in to continue.");
      req.user = auth.user;
      req.session = auth.session;
    },
    setSessionCookie(reply, token) {
      reply.setCookie(SESSION_COOKIE, token, {
        httpOnly: true, // page scripts can't read it, so an XSS bug can't steal it
        sameSite: "lax",
        secure: secureCookies,
        path: "/",
        maxAge: sessions.maxAgeSeconds,
      });
    },
    clearSessionCookie(reply) {
      reply.clearCookie(SESSION_COOKIE, { path: "/", httpOnly: true, sameSite: "lax", secure: secureCookies });
    },
  };

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.message, details: err.details });
    }
    // Fastify's own errors (bad JSON, body too large) carry a 4xx statusCode.
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: (err as Error).message });
    }
    if (isDatabaseUnavailable(err)) {
      req.log.warn({ err }, "database unavailable");
      return reply.code(503).header("retry-after", "5").send({ error: "Postbox can't reach its database right now. Try again in a moment.", requestId: req.id });
    }
    req.log.error(err);
    // The request id lets a user's bug report be matched to the log line.
    return reply.code(500).send({ error: "Something went wrong on our side.", requestId: req.id });
  });

  await app.register(fastifyCookie);
  await app.register(fastifyWebsocket);
  app.get("/api/health", async () => ({ ok: true }));
  await app.register(async (scope) => opsRoutes(scope, ctx, config, metrics));
  app.get("/api/features", async (): Promise<FeaturesDto> => ({ catchUp: ai?.name ?? null }));
  await app.register(async (scope) => authRoutes(scope, ctx));
  await app.register(async (scope) => meRoutes(scope, ctx));
  await app.register(async (scope) => userRoutes(scope, ctx));
  await app.register(async (scope) => chatRoutes(scope, ctx));
  await app.register(async (scope) => fileRoutes(scope, ctx));
  await app.register(async (scope) => pushRoutes(scope, ctx));
  await app.register(async (scope) => realtimeRoutes(scope, ctx));
  await app.register(async (scope) => digestRoutes(scope, ctx));
  if (replies && config.INBOUND_SECRET) {
    const secret = config.INBOUND_SECRET;
    await app.register(async (scope) => inboundRoutes(scope, ctx, replies, secret));
  }

  // Dev/demo only: show "sent" emails in the app so a demo needs no real inbox.
  const showOutbox = config.DEMO_OUTBOX ?? config.NODE_ENV !== "production";
  if (showOutbox && outbox instanceof ConsoleMailer) {
    app.get("/api/dev/outbox", async () => outbox.list());
  }

  // In production the API also serves the built web app (one service to deploy).
  // Default: apps/web/dist next to this server's dist folder.
  const webDist = resolve(config.WEB_DIST ?? resolve(import.meta.dirname, "../../web/dist"));
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, {
      root: webDist,
      wildcard: false,
      setHeaders(res, path) {
        // Built assets have content hashes in their names, so they never change.
        if (path.includes("/assets/")) res.header("cache-control", "public, max-age=31536000, immutable");
        // The page and the service worker must be checked every time, or updates never arrive.
        else if (path.endsWith("index.html") || path.endsWith("sw.js")) res.header("cache-control", "no-cache");
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api") || req.url.startsWith("/ws")) {
        return reply.code(404).send({ error: "Not found" });
      }
      return reply.sendFile("index.html"); // client-side routing
    });
  }

  return { app, ctx };
}
