import type { FastifyReply, FastifyRequest } from "fastify";
import type { SessionService } from "./auth/sessions.js";
import type { Mailer } from "./mail/mailer.js";
import type { Hub } from "./realtime/hub.js";
import type { PresenceService } from "./realtime/presence.js";
import type { TypingRelay } from "./realtime/typing.js";
import type { AuthService } from "./services/auth.js";
import type { CatchUpService } from "./services/catchup.js";
import type { ChatService } from "./services/chats.js";
import type { SuggestService } from "./services/suggest.js";
import type { DigestService } from "./services/digest.js";
import type { Signer } from "./auth/signed.js";
import type { ReplyAddresses } from "./mail/inbound.js";
import type { Metrics } from "./observability/metrics.js";
import type { FileStorage } from "./files/storage.js";
import type { PushService } from "./push/push.js";
import type { Session, Store, User } from "./store/types.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: User;
    session?: Session;
  }
}

/** Everything the routes depend on, built once and passed in (easy to swap in tests). */
export interface AppContext {
  store: Store;
  mailer: Mailer;
  sessions: SessionService;
  hub: Hub;
  presence: PresenceService;
  typing: TypingRelay;
  auth: AuthService;
  chats: ChatService;
  /** Where photos and files are kept. */
  files: FileStorage;
  push: PushService;
  /** Null when no AI provider is configured. */
  catchUp: CatchUpService | null;
  suggest: SuggestService | null;
  digest: DigestService;
  signer: Signer;
  /** Reply-by-email addresses, when REPLY_DOMAIN is set. */
  replies: ReplyAddresses | null;
  metrics: Metrics;
  /** Resolves the session from the cookie (or a Bearer header for API clients). */
  authenticate: (req: FastifyRequest) => Promise<{ user: User; session: Session } | null>;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  setSessionCookie: (reply: FastifyReply, token: string) => void;
  clearSessionCookie: (reply: FastifyReply) => void;
}
