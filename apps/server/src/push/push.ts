import { createECDH, createHmac } from "node:crypto";
import type { MessageDto } from "@postbox/shared";
import { sendNotification } from "web-push";
import type { ConnectionRegistry } from "../realtime/registry.js";
import type { PushSubscription, Store } from "../store/types.js";

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

const b64url = (b: Buffer) => b.toString("base64url");

/**
 * VAPID keys identify this server to browsers' push services. Unless set
 * explicitly, they're derived from JWT_SECRET, so every instance agrees and
 * nothing new has to be configured (rotating the secret means people turn
 * notifications on again).
 */
export function vapidKeys(secret: string, subject: string, explicit?: { publicKey?: string; privateKey?: string }): VapidKeys {
  if (explicit?.publicKey && explicit.privateKey) return { publicKey: explicit.publicKey, privateKey: explicit.privateKey, subject };
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(createHmac("sha256", secret).update("postbox-vapid-v1").digest());
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(ecdh.getPrivateKey()), subject };
}

export interface PushPayload {
  title: string;
  body: string;
  chatId: string;
  /** Lets the device replace an older notification for the same chat. */
  tag: string;
}

export type Sender = (sub: PushSubscription, payload: string, vapid: VapidKeys) => Promise<{ statusCode: number }>;

const webPushSender: Sender = (sub, payload, vapid) =>
  sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, {
    vapidDetails: vapid,
    TTL: 60 * 60, // a notification older than an hour isn't worth showing
    urgency: "high",
  });

/**
 * Sends a notification to the devices of people who aren't connected right
 * now (anyone with an open app sees the message live instead).
 */
export class PushService {
  constructor(
    private store: Store,
    private registry: ConnectionRegistry,
    readonly vapid: VapidKeys,
    private send: Sender = webPushSender,
    private log: (msg: string, err?: unknown) => void = () => {},
  ) {}

  async notify(recipients: string[], payload: PushPayload) {
    return this.notifyLazily(recipients, async () => payload);
  }

  /** Like notify, but builds the payload only if there's a device to send it to. */
  async notifyLazily(recipients: string[], payload: () => Promise<PushPayload>) {
    if (!recipients.length) return 0;
    const online = await this.registry.countMany(recipients);
    const offline = recipients.filter((id) => !(online.get(id) ?? 0));
    if (!offline.length) return 0;
    const subs = await this.store.listPushSubscriptions(offline);
    if (!subs.length) return 0;
    const body = JSON.stringify(await payload());
    let sent = 0;
    await Promise.all(
      subs.map(async (sub) => {
        try {
          await this.send(sub, body, this.vapid);
          sent++;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          // Gone or unknown: the browser dropped the subscription.
          if (status === 404 || status === 410) await this.store.deletePushSubscription(sub.endpoint);
          else this.log("push failed", err);
        }
      }),
    );
    return sent;
  }
}

/** What a notification says about a new message: who, and the text (or that it's a photo). */
export function messagePayload(message: MessageDto, senderName: string, chat: { kind: "direct" | "group"; name: string | null }): PushPayload {
  const what =
    message.body.slice(0, 140) ||
    (message.attachments.some((a) => a.contentType.startsWith("image/")) ? "📷 Photo" : "📎 File");
  return chat.kind === "group"
    ? { title: chat.name ?? "Group", body: `${senderName}: ${what}`, chatId: message.chatId, tag: message.chatId }
    : { title: senderName, body: what, chatId: message.chatId, tag: message.chatId };
}
