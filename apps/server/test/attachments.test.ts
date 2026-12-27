import { afterEach, describe, expect, it } from "vitest";
import { S3Storage, contentDisposition } from "../src/files/storage.js";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  await t?.app.close();
});

// The smallest valid PNG: 1x1 transparent.
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6300010000050001" + "0d0a2db40000000049454e44ae426082",
  "hex",
);

async function setUp(kind: (typeof storeKinds)[number], env: Record<string, string> = {}) {
  t = await makeApp(kind, { env });
  const asha = await signIn(t, "asha@x.io");
  const ravi = await signIn(t, "ravi@x.io");
  const zoe = await signIn(t, "zoe@x.io");
  const req = (token: string, method: string, url: string, payload?: object) =>
    t.app.inject({ method: method as "GET", url, headers: bearer(token), payload });
  const chat = (await req(asha.token, "POST", "/api/chats", { emails: ["ravi@x.io"] })).json();
  const start = (token: string, file: { name: string; contentType: string; size: number }, chatId = chat.id) =>
    req(token, "POST", `/api/chats/${chatId}/attachments`, file);
  const put = (token: string, url: string, bytes: Buffer, contentType: string) =>
    t.app.inject({ method: "PUT", url, headers: { ...bearer(token), "content-type": contentType }, payload: bytes });
  const upload = async (token: string, bytes = PNG, name = "dot.png", contentType = "image/png") => {
    const ticket = (await start(token, { name, contentType, size: bytes.length })).json();
    expect((await put(token, ticket.uploadUrl, bytes, contentType)).statusCode).toBe(204);
    return ticket.attachmentId as string;
  };
  return { asha, ravi, zoe, req, chat, start, put, upload };
}

describe.each(storeKinds)("photos and files (%s store)", (kind) => {
  it("uploads, sends with a message, and serves only to people in the chat", async () => {
    const { asha, ravi, zoe, req, chat, upload } = await setUp(kind);
    const id = await upload(asha.token);
    const sent = await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "", attachmentIds: [id] });
    expect(sent.statusCode).toBe(201);
    expect(sent.json().attachments).toEqual([{ id, name: "dot.png", contentType: "image/png", size: PNG.length, url: `/api/files/${id}` }]);
    const history = (await req(ravi.token, "GET", `/api/chats/${chat.id}/messages`)).json();
    expect(history.at(-1).attachments[0].id).toBe(id);

    const file = await req(ravi.token, "GET", `/api/files/${id}`);
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.headers["content-disposition"]).toMatch(/^inline/);
    expect(Buffer.from(file.rawPayload).equals(PNG)).toBe(true);
    expect((await req(zoe.token, "GET", `/api/files/${id}`)).statusCode).toBe(404);
    // Can't send it again.
    expect((await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "again", attachmentIds: [id] })).statusCode).toBe(400);
  });

  it("downloads other files instead of showing them, and checks what's uploaded", async () => {
    const { asha, start, put, req, chat, upload } = await setUp(kind);
    const pdf = Buffer.from("%PDF-1.4 tiny");
    const id = await upload(asha.token, pdf, "notes <1>.pdf", "application/pdf");
    await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "notes", attachmentIds: [id] });
    const file = await req(asha.token, "GET", `/api/files/${id}`);
    expect(file.headers["content-type"]).toBe("application/octet-stream");
    expect(file.headers["content-disposition"]).toMatch(/^attachment; filename="notes <1>.pdf"/);
    expect(file.headers["content-security-policy"]).toContain("sandbox");

    // Size, type and image bytes must match what was declared.
    const ticket = (await start(asha.token, { name: "x.png", contentType: "image/png", size: PNG.length })).json();
    expect((await put(asha.token, ticket.uploadUrl, Buffer.concat([PNG, PNG]), "image/png")).statusCode).toBe(400);
    expect((await put(asha.token, ticket.uploadUrl, PNG, "image/gif")).statusCode).toBe(400);
    const html = Buffer.from("<script>alert(1)</script>".padEnd(PNG.length, " "));
    expect((await put(asha.token, ticket.uploadUrl, html, "image/png")).statusCode).toBe(400);
    expect((await start(asha.token, { name: "x.svg", contentType: "image/svg+xml", size: 10 })).statusCode).toBe(400);
    expect((await start(asha.token, { name: "big.zip", contentType: "application/zip", size: 50 * 1024 * 1024 })).statusCode).toBe(413);
  });

  it("refuses files that aren't finished, aren't yours or are from another chat", async () => {
    const { asha, ravi, zoe, req, chat, start, upload } = await setUp(kind);
    const pending = (await start(asha.token, { name: "a.png", contentType: "image/png", size: PNG.length })).json();
    expect((await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "", attachmentIds: [pending.attachmentId] })).json().error).toMatch(
      /hasn't finished uploading/,
    );
    const ravis = await upload(ravi.token);
    expect((await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "x", attachmentIds: [ravis] })).statusCode).toBe(400);
    expect((await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "" })).statusCode).toBe(400);
    // Before sending, only the uploader can see an upload.
    expect((await req(ravi.token, "GET", `/api/files/${pending.attachmentId}`)).statusCode).toBe(404);
    expect((await start(zoe.token, { name: "a.png", contentType: "image/png", size: 10 })).statusCode).toBe(404);
  });

  it("deleting a message for everyone deletes its files", async () => {
    const { asha, ravi, req, chat, upload } = await setUp(kind);
    const id = await upload(asha.token);
    const m = (await req(asha.token, "POST", `/api/chats/${chat.id}/messages`, { body: "pic", attachmentIds: [id] })).json();
    await req(asha.token, "DELETE", `/api/chats/${chat.id}/messages/${m.id}`);
    expect((await req(ravi.token, "GET", `/api/files/${id}`)).statusCode).toBe(404);
    expect((await req(ravi.token, "GET", `/api/chats/${chat.id}/messages`)).json().at(-1).attachments).toEqual([]);
  });
});

describe("S3 storage", () => {
  it("presigns uploads that fix the type and exact size, on the configured endpoint", async () => {
    const s3 = new S3Storage({ bucket: "postbox", region: "auto", endpoint: "https://acct.r2.cloudflarestorage.com", accessKeyId: "AKID", secretAccessKey: "secret" });
    const a = { id: "att_1", chatId: "cht_1", uploaderId: "u", messageId: null, name: "a.png", contentType: "image/png", size: 68, uploadedAt: null, createdAt: new Date() };
    const { url, headers } = await s3.uploadTarget(a);
    const u = new URL(url);
    expect(u.origin).toBe("https://acct.r2.cloudflarestorage.com");
    expect(u.pathname).toBe("/postbox/chats/cht_1/att_1");
    expect(u.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(headers).toEqual({ "content-type": "image/png" });
    expect(s3.origins).toEqual(["https://acct.r2.cloudflarestorage.com"]);
    const down = await s3.download(a);
    expect("redirect" in down && new URL(down.redirect).searchParams.get("X-Amz-Expires")).toBe("300");
  });

  it("names files safely in downloads", () => {
    expect(contentDisposition({ name: 'résumé "v2".pdf' }, false)).toBe(
      `attachment; filename="r_sum_ _v2_.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22v2%22.pdf`,
    );
  });

  it("allows the bucket in the page's Content-Security-Policy", async () => {
    t = await makeApp("memory", {
      env: { S3_BUCKET: "postbox", S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com", S3_ACCESS_KEY_ID: "AKID", S3_SECRET_ACCESS_KEY: "secret" },
    });
    t.app.get("/test-page", async (_req, reply) => reply.type("text/html").send("<p>hi</p>"));
    const csp = (await t.app.inject({ url: "/test-page" })).headers["content-security-policy"] as string;
    expect(csp).toContain("connect-src 'self' https://acct.r2.cloudflarestorage.com");
    expect(csp).toContain("img-src 'self' data: blob: https://acct.r2.cloudflarestorage.com");
  });
});
