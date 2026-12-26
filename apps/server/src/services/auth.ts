import type { UserDto } from "@postbox/shared";
import { CODE_TTL_MS, MAX_ATTEMPTS, codeMatches, generateCode, hashCode } from "../auth/codes.js";
import { RateLimiter } from "../auth/rate-limit.js";
import type { TokenService } from "../auth/tokens.js";
import { HttpError } from "../errors.js";
import type { Mailer } from "../mail/mailer.js";
import type { Store, User } from "../store/types.js";

export function toUserDto(user: User): UserDto {
  return { id: user.id, email: user.email, displayName: user.displayName, joined: user.joinedAt !== null };
}

export class AuthService {
  // At most 5 codes per email per 15 minutes.
  private codeLimiter = new RateLimiter(5, 15 * 60 * 1000);

  constructor(
    private store: Store,
    private mailer: Mailer,
    private tokens: TokenService,
    private appUrl: string,
  ) {}

  /**
   * Emails a 6 digit code. Always succeeds from the caller's view (unless rate
   * limited), so the endpoint can't be used to find out who has an account.
   */
  async requestCode(email: string): Promise<void> {
    if (!this.codeLimiter.take(email)) {
      throw new HttpError(429, "Too many codes requested. Try again in a few minutes.");
    }
    const code = generateCode();
    await this.store.saveLoginCode({
      email,
      codeHash: hashCode(email, code),
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
      attempts: 0,
    });
    await this.mailer.send({
      to: email,
      subject: `${code} is your Postbox code`,
      text: `Your Postbox sign-in code is ${code}.\nIt expires in 10 minutes.\n\nOpen ${this.appUrl} to continue.\nIf you didn't ask for this, you can ignore this email.`,
    });
  }

  async verifyCode(email: string, code: string): Promise<{ token: string; user: UserDto }> {
    const saved = await this.store.getLoginCode(email);
    const invalid = new HttpError(401, "That code is wrong or has expired.");
    if (!saved) throw invalid;
    if (saved.expiresAt.getTime() < Date.now() || saved.attempts >= MAX_ATTEMPTS) {
      await this.store.deleteLoginCode(email);
      throw invalid;
    }
    if (!codeMatches(saved.codeHash, email, code)) {
      await this.store.bumpLoginCodeAttempts(email);
      throw invalid;
    }
    await this.store.deleteLoginCode(email); // one use only
    const user = await this.store.upsertUserByEmail(email);
    const joined = await this.store.markJoined(user.id, new Date());
    return { token: await this.tokens.issue(joined.id), user: toUserDto(joined) };
  }
}
