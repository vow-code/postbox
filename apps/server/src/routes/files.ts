import { CreateUploadBody, INLINE_IMAGE_TYPES } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { contentDisposition } from "../files/storage.js";
import { parse } from "../validate.js";

/** Photo and file sharing: start an upload, receive it (built-in storage), and serve it to chat members. */
export async function fileRoutes(app: FastifyInstance, ctx: AppContext) {
  const auth = { preHandler: ctx.requireUser };

  // Raw bytes for PUT /api/uploads/:id; this parser only applies inside this plugin.
  app.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: ctx.files.maxBytes + 1024 }, (_req, body, done) => done(null, body));

  app.post<{ Params: { id: string } }>("/api/chats/:id/attachments", auth, async (req, reply) => {
    const file = parse(CreateUploadBody, req.body);
    return reply.code(201).send(await ctx.chats.startUpload(req.user!, req.params.id, file));
  });

  app.put<{ Params: { id: string } }>(
    "/api/uploads/:id",
    { ...auth, bodyLimit: ctx.files.maxBytes + 1024 },
    async (req, reply) => {
      const bytes = Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : new Uint8Array();
      await ctx.chats.receiveUpload(req.user!, req.params.id, req.headers["content-type"], bytes);
      return reply.code(204).send();
    },
  );

  /**
   * Checks the viewer is in the chat, then sends the file (built-in storage)
   * or redirects to a five-minute S3 link. Files never change, so browsers
   * may keep them, privately, for a day.
   */
  app.get<{ Params: { id: string } }>("/api/files/:id", auth, async (req, reply) => {
    const { attachment: a, body } = await ctx.chats.fileFor(req.user!, req.params.id);
    if ("redirect" in body) {
      return reply.header("cache-control", "private, max-age=240").redirect(body.redirect, 302);
    }
    const inline = (INLINE_IMAGE_TYPES as readonly string[]).includes(a.contentType);
    return reply
      .header("content-type", inline ? a.contentType : "application/octet-stream")
      .header("content-disposition", contentDisposition(a, inline))
      .header("cache-control", "private, max-age=86400, immutable")
      // Even if a file were opened directly, it can't run scripts or reach the app.
      .header("content-security-policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox")
      .send(Buffer.from(body.bytes));
  });
}
