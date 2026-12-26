import type { FastifyReply, FastifyRequest } from "fastify";
import type { TokenService } from "./auth/tokens.js";
import type { Mailer } from "./mail/mailer.js";
import type { Hub } from "./realtime/hub.js";
import type { AuthService } from "./services/auth.js";
import type { ChatService } from "./services/chats.js";
import type { Store, User } from "./store/types.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: User;
  }
}

/** Everything the routes depend on, built once and passed in (easy to swap in tests). */
export interface AppContext {
  store: Store;
  mailer: Mailer;
  tokens: TokenService;
  hub: Hub;
  auth: AuthService;
  chats: ChatService;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
}
