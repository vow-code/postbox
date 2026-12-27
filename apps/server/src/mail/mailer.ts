import type { OutboxEntry } from "@postbox/shared";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Optional HTML version; providers fall back to text when absent. */
  html?: string;
  /** Where replies go, when not to the sender. */
  replyTo?: string;
  /** Extra headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
}

/** Anything that can deliver an email. Throws if the email could not be handed off. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/**
 * Development mailer: logs the email and keeps the latest ones in memory,
 * so the web app's dev outbox can show sign-in codes without a real inbox.
 */
export class ConsoleMailer implements Mailer {
  private outbox: OutboxEntry[] = [];
  /** Called after each send; the cluster setup uses it to share the demo outbox between servers. */
  onSent?: (entry: OutboxEntry) => void;

  constructor(
    private log: (line: string) => void = console.log,
    private keep = 50,
  ) {}

  async send(message: MailMessage) {
    const entry: OutboxEntry = { to: message.to, subject: message.subject, text: message.text, sentAt: new Date().toISOString() };
    this.remember(entry);
    this.log(`[mail] to=${message.to} subject="${message.subject}"\n${message.text}`);
    this.onSent?.(entry);
  }

  /** Adds an entry sent elsewhere (another server) to this outbox. */
  remember(entry: OutboxEntry) {
    this.outbox.unshift(entry);
    this.outbox.length = Math.min(this.outbox.length, this.keep);
  }

  list(): OutboxEntry[] {
    return [...this.outbox];
  }
}
