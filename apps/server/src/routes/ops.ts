import { openApiDocument } from "../openapi.js";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import type { Config } from "../config.js";
import type { Metrics } from "../observability/metrics.js";

const started = Date.now();
const build = process.env.APP_BUILD ?? process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? "dev";

async function timed(check: () => Promise<unknown>, timeoutMs = 2000) {
  const t0 = Date.now();
  try {
    await Promise.race([check(), new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs))]);
    return { ok: true, ms: Date.now() - t0 };
  } catch {
    return { ok: false, ms: Date.now() - t0 };
  }
}

/**
 * Operations endpoints:
 * - /api/health   liveness: the process answers.
 * - /api/ready    readiness: the database answers too (use as the host's health check).
 * - /api/status   what the public status page shows: up, build, uptime, components.
 * - /status       that, as a page.
 * - /metrics      Prometheus metrics, behind METRICS_TOKEN.
 */
export async function opsRoutes(app: FastifyInstance, ctx: AppContext, config: Config, metrics: Metrics) {
  app.get("/api/openapi.json", async () => openApiDocument(build));
  app.get("/api/ready", async (_req, reply) => {
    const db = await timed(() => ctx.store.ping());
    return reply.code(db.ok ? 200 : 503).send({ ok: db.ok, database: db });
  });

  async function status() {
    const db = await timed(() => ctx.store.ping());
    return {
      ok: db.ok,
      build,
      uptimeSeconds: Math.round((Date.now() - started) / 1000),
      components: {
        api: { ok: true },
        database: db,
        realtime: { ok: true, mode: config.REDIS_URL ? "several servers (Redis)" : "single server" },
        email: { mode: config.MAILER },
        ai: { mode: ctx.catchUp ? "on" : "off" },
      },
    };
  }

  app.get("/api/status", async (_req, reply) => {
    const s = await status();
    return reply.code(s.ok ? 200 : 503).send(s);
  });

  app.get("/status", async (_req, reply) => {
    const s = await status();
    const row = (name: string, ok: boolean | undefined, detail: string) =>
      `<tr><td>${name}</td><td style="color:${ok === false ? "#b91c1c" : "#15803d"}">${ok === false ? "● Down" : "● Up"}</td><td style="color:#71717a">${detail}</td></tr>`;
    const hours = Math.floor(s.uptimeSeconds / 3600);
    const minutes = Math.floor((s.uptimeSeconds % 3600) / 60);
    reply.type("text/html").code(s.ok ? 200 : 503);
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Postbox status</title><meta http-equiv="refresh" content="30"></head>
<body style="font-family:system-ui,sans-serif;max-width:560px;margin:10vh auto;padding:0 20px;color:#18181b">
<div style="font-weight:700;color:#0f766e;font-size:22px">Postbox status</div>
<p style="font-size:18px">${s.ok ? "All systems working" : "Something is wrong"}</p>
<table style="width:100%;border-collapse:collapse;line-height:2">
${row("Website and API", true, "")}
${row("Database", s.components.database.ok, `${s.components.database.ms} ms`)}
${row("Live delivery", true, s.components.realtime.mode)}
</table>
<p style="color:#71717a;font-size:13px">Build ${build} · up ${hours} h ${minutes} min · refreshes every 30 seconds</p>
</body></html>`;
  });

  const open = config.NODE_ENV !== "production";
  app.get("/metrics", async (req, reply) => {
    if (config.METRICS_TOKEN) {
      if (req.headers.authorization !== `Bearer ${config.METRICS_TOKEN}`) return reply.code(401).send({ error: "Metrics need a token." });
    } else if (!open) {
      return reply.code(404).send({ error: "Not found" });
    }
    reply.type(metrics.registry.contentType);
    return metrics.registry.metrics();
  });
}
