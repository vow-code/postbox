/**
 * Writes docs/openapi.json and docs/API.md from src/openapi.ts.
 * Run: npm run openapi -w @postbox/server
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROUTES, openApiDocument } from "../src/openapi.js";

const root = resolve(import.meta.dirname, "../../..");
const doc = openApiDocument("main");
writeFileSync(resolve(root, "docs/openapi.json"), `${JSON.stringify(doc, null, 2)}\n`);

type Json = { properties?: Record<string, { type?: string; enum?: string[]; maxLength?: number; maxItems?: number }>; required?: string[] };
const fields = (schema: Json | undefined) =>
  Object.entries(schema?.properties ?? {})
    .map(([name, s]) => `\`${name}${schema?.required?.includes(name) ? "" : "?"}\`${s.enum ? ` (${s.enum.join(" \\| ")})` : ""}`)
    .join(", ");

let md = `# Postbox API

Generated from the zod schemas the server validates with (\`npm run openapi -w @postbox/server\`).
The same document is served at \`/api/openapi.json\`; [docs/openapi.json](openapi.json) can be opened in
any OpenAPI viewer, such as Swagger Editor (File > Import file).

Sign in with \`POST /api/auth/request-code\` and \`POST /api/auth/verify\`. The session is an httpOnly
cookie; scripts can send it as \`Authorization: Bearer <token>\` instead. Live events arrive over the
websocket at \`/ws\` (see the README). Errors are \`{ "error": "...", "requestId": "..." }\`.
`;
for (const tag of [...new Set(ROUTES.map((r) => r.tag))]) {
  md += `\n## ${tag}\n\n| Method | Path | What it does | Request |\n| --- | --- | --- | --- |\n`;
  for (const r of ROUTES.filter((x) => x.tag === tag)) {
    const op = (doc.paths[r.path] as Record<string, { requestBody?: { content: Record<string, { schema: Json }> }; parameters?: { name: string; in: string }[] }>)[r.method]!;
    const body = fields(op.requestBody?.content["application/json"]?.schema);
    const query = (op.parameters ?? []).filter((p) => p.in === "query").map((p) => `\`${p.name}\``).join(", ");
    const req = [body && `body: ${body}`, query && `query: ${query}`].filter(Boolean).join("; ");
    md += `| ${r.method.toUpperCase()} | \`${r.path}\` | ${r.summary}${r.auth === false ? " (no sign-in needed)" : ""} | ${req || ""} |\n`;
  }
}
writeFileSync(resolve(root, "docs/API.md"), md);
console.log(`Wrote docs/openapi.json and docs/API.md (${ROUTES.length} routes)`);
