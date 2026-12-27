import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";

const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;color:#18181b">
<div style="font-weight:700;color:#0f766e;font-size:20px;margin-bottom:12px">Postbox</div>${body}</body></html>`;

/**
 * Unsubscribe links in digest emails. The link carries a signature instead of
 * a session, so it works from any device without signing in, and nobody can
 * turn off someone else's emails by guessing ids.
 *
 * GET only shows a button, because mail apps and link scanners open links on
 * their own. The change happens on POST, which is also what one-click
 * unsubscribe (the List-Unsubscribe-Post header) sends.
 */
export async function digestRoutes(app: FastifyInstance, ctx: AppContext) {
  // Browsers and mail apps post a form here; the body carries nothing we need.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, _body, done) => done(null, {}));
  type Q = { Querystring: { u?: string; s?: string } };
  const valid = (q: { u?: string; s?: string }) => !!q.u && !!q.s && ctx.signer.verify("unsubscribe", q.u, q.s);

  app.get<Q>("/api/digest/unsubscribe", async (req, reply) => {
    reply.type("text/html");
    if (!valid(req.query)) return reply.code(400).send(page("Link not valid", "<p>This link isn't valid. You can turn emails off under Profile in Postbox.</p>"));
    const action = `/api/digest/unsubscribe?u=${encodeURIComponent(req.query.u!)}&s=${encodeURIComponent(req.query.s!)}`;
    return page(
      "Stop digest emails",
      `<p>Stop emails about unread messages?</p><form method="post" action="${action}"><button style="background:#0f766e;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:15px">Stop these emails</button></form>`,
    );
  });

  app.post<Q>("/api/digest/unsubscribe", async (req, reply) => {
    reply.type("text/html");
    if (!valid(req.query)) return reply.code(400).send(page("Link not valid", "<p>This link isn't valid.</p>"));
    const user = await ctx.store.findUserById(req.query.u!);
    if (user) await ctx.store.setEmailDigest(user.id, "off");
    return page("Emails stopped", "<p>Done. You won't get emails about unread messages. You can turn them back on under Profile in Postbox.</p>");
  });
}
