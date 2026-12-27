/**
 * True for errors that mean "the database can't be reached right now"
 * (connection refused or reset, server shutting down, too many clients),
 * as opposed to a bug in a query. Those get a 503 that tells the client to
 * try again, instead of a 500.
 */
export function isDatabaseUnavailable(err: unknown): boolean {
  const e = err as { code?: string; cause?: unknown } | undefined;
  if (!e) return false;
  const code = e.code ?? "";
  if (["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EPIPE"].includes(code)) return true;
  // Postgres classes 08 (connection exception) and 57P0x (admin shutdown, crash), 53300 (too many connections).
  if (/^08/.test(code) || /^57P0/.test(code) || code === "53300") return true;
  const message = err instanceof Error ? err.message : "";
  if (/Connection terminated|connection timeout|Client has encountered a connection error/i.test(message)) return true;
  return e.cause ? isDatabaseUnavailable(e.cause) : false;
}
