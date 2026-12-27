import type { UserDto } from "@postbox/shared";
import { CODE_TTL_MS, MAX_ATTEMPTS, codeMatches, generateCode, hashCode } from "../auth/codes.js";
import { RateLimiter } from "../auth/rate-limit.js";
import type { SessionService } from "../auth/sessions.js";
import { HttpError } from "../errors.js";
import type { Mailer } from "../mail/mailer.js";
import { signInCodeEmail } from "../mail/templates.js";
import type { Store, User } from "../store/types.js";

/** "ravi.kumar@gmail.com" -> "ra•••@gmail.com" */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 2)}•••@${domain}`;
}

/**
 * A user as `viewerId` may see them. Emails are private: you see your own,
 * others see your @username, or a masked email if you haven't picked one yet.
 */
export function toUserDto(user: User, viewerId: string): UserDto {
  const dto: UserDto = {
    id: user.id,
    displayName: user.displayName,
    username: user.username,
    joined: user.joinedAt !== null,
  };
  if (user.id === viewerId) {
    dto.email = user.email;
    dto.emailDigest = user.emailDigest;
    dto.whoCanMessage = user.whoCanMessage;
  }
  else if (!user.username) dto.emailHint = maskEmail(user.email);
  return dto;
}

export class AuthService {
  // Per email: at most 5 codes per 15 minutes, so nobody's inbox gets flooded.
  private codeLimiter = new RateLimiter(5, 15 * 60 * 1000);
  // Per IP: caps how many addresses one client can send codes to, and how many guesses it can make.
  private ipCodeLimiter: RateLimiter;
  private ipVerifyLimiter = new RateLimiter(50, 15 * 60 * 1000);

  constructor(
    private store: Store,
    private mailer: Mailer,
    private sessions: SessionService,
    private appUrl: string,
    private log: (msg: string, err?: unknown) => void = () => {},
    codesPerIp = 20,
  ) {
    this.ipCodeLimiter = new RateLimiter(codesPerIp, 15 * 60 * 1000);
  }

  /**
   * Emails a 6 digit code. Always succeeds from the caller's view (unless rate
   * limited), so the endpoint can't be used to find out who has an account.
   */
  async requestCode(email: string, ip = "unknown"): Promise<void> {
    if (!this.ipCodeLimiter.take(ip) || !this.codeLimiter.take(email)) {
      throw new HttpError(429, "Too many codes requested. Try again in a few minutes.");
    }
    const code = generateCode();
    await this.store.saveLoginCode({
      email,
      codeHash: hashCode(email, code),
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
      attempts: 0,
    });
    try {
      await this.mailer.send(signInCodeEmail(email, code, this.appUrl));
    } catch (err) {
      this.log("sign-in email failed", err);
      await this.store.deleteLoginCode(email);
      throw new HttpError(502, "We couldn't send the email just now. Please try again in a minute.");
    }
  }

  /** Checks the code and opens a session for this device. The caller puts the token in a cookie. */
  async verifyCode(
    email: string,
    code: string,
    ip = "unknown",
    userAgent?: string,
  ): Promise<{ token: string; user: UserDto }> {
    if (!this.ipVerifyLimiter.take(ip)) {
      throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
    }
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
    const { token } = await this.sessions.create(joined.id, userAgent);
    return { token, user: toUserDto(joined, joined.id) };
  }
}
