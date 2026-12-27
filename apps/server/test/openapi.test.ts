import { describe, expect, it } from "vitest";
import { UNDOCUMENTED } from "../src/openapi.js";
import { makeApp } from "./helpers.js";

describe("OpenAPI document", () => {
  it("lists every route the server registers, with schemas from the validators", async () => {
    const t = await makeApp("memory", { env: { REPLY_DOMAIN: "reply.example.com", INBOUND_SECRET: "a-long-random-secret-123" } });
    const registered = new Set<string>();
    // Fastify knows its routes; read them back from printRoutes' output-independent API.
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"] as const) {
      for (const url of routeUrls(t.app.printRoutes({ commonPrefix: false, method }))) registered.add(`${method} ${url}`);
    }
    const doc = (await t.app.inject({ url: "/api/openapi.json" })).json();
    const documented = new Set<string>();
    for (const [path, ops] of Object.entries(doc.paths as Record<string, Record<string, unknown>>)) {
      for (const method of Object.keys(ops)) documented.add(`${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ":$1")}`);
    }
    expect(registered.size).toBeGreaterThan(45);
    const missing = [...registered].filter((r) => (r.includes("/api/") || r.includes("/ws") || r.includes("/status") || r.includes("/metrics")) && !documented.has(r) && !UNDOCUMENTED.includes(r));
    expect(missing).toEqual([]);
    const stale = [...documented].filter((r) => !registered.has(r));
    expect(stale).toEqual([]);

    // Bodies come from the zod schemas: limits and enums included.
    const send = doc.paths["/api/chats/{id}/messages"].post;
    expect(send.requestBody.content["application/json"].schema.properties.body.maxLength).toBe(4000);
    expect(doc.paths["/api/me/privacy"].put.requestBody.content["application/json"].schema.properties.whoCanMessage.enum).toEqual(["everyone", "contacts"]);
    expect(doc.paths["/api/search"].get.parameters.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(["q", "chatId", "before", "limit"]));
    expect(doc.paths["/api/auth/verify"].post.security).toEqual([]);
    await t.app.close();
  });
});

/** Turns printRoutes' tree into full URLs. */
function routeUrls(tree: string): string[] {
  const urls: string[] = [];
  const stack: string[] = [];
  for (const line of tree.split("\n")) {
    const m = line.match(/^([│ ]*)(?:[└├]── )(.+?)(?: \(([^)]*)\))?$/);
    if (!m) continue;
    const depth = m[1]!.length / 4;
    stack.length = depth;
    stack.push(m[2]!);
    if (m[3]) urls.push(stack.join(""));
  }
  return urls;
}
