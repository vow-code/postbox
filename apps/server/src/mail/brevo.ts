import type { MailMessage, Mailer } from "./mailer.js";

/**
 * Sends through Brevo's HTTP API (https://developers.brevo.com/docs/send-a-transactional-email).
 * Useful where outgoing SMTP ports are blocked (e.g. Render's free plan), and Brevo
 * lets you send from a single verified address, such as your Gmail, without owning a domain.
 */
export class BrevoMailer implements Mailer {
  private sender: { name?: string; email: string };

  constructor(
    private apiKey: string,
    from: string,
    private fetchFn: typeof fetch = fetch,
    private endpoint = "https://api.brevo.com/v3/smtp/email",
  ) {
    this.sender = parseFrom(from);
  }

  async send(message: MailMessage) {
    const res = await this.fetchFn(this.endpoint, {
      method: "POST",
      headers: { "api-key": this.apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: this.sender,
        to: [{ email: message.to }],
        subject: message.subject,
        // Brevo takes one body per request: HTML when we have it, plain text otherwise.
        ...(message.html ? { htmlContent: message.html } : { textContent: message.text }),
        ...(message.replyTo ? { replyTo: { email: message.replyTo } } : {}),
        ...(message.headers ? { headers: message.headers } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`Brevo rejected the email (${res.status}): ${detail.slice(0, 300)}`);
    }
  }
}

/** "Postbox <me@gmail.com>" -> { name: "Postbox", email: "me@gmail.com" }; a bare address works too. */
export function parseFrom(from: string): { name?: string; email: string } {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (match) return match[1] ? { name: match[1], email: match[2]!.trim() } : { email: match[2]!.trim() };
  return { email: from.trim() };
}
