import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short HMAC signatures for links and addresses in emails (unsubscribe links,
 * reply-to addresses). `purpose` keeps a signature for one use from being
 * replayed as another.
 */
export class Signer {
  constructor(private secret: string) {}

  sign(purpose: string, value: string): string {
    return createHmac("sha256", this.secret).update(`${purpose}:${value}`).digest("base64url").slice(0, 22);
  }

  verify(purpose: string, value: string, signature: string): boolean {
    const expected = Buffer.from(this.sign(purpose, value));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}
