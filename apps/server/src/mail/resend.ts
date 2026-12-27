import type { MailMessage, Mailer } from "./mailer.js";

/**
 * Sends through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email).
 * Plain fetch, no SDK, so it's easy to test and to swap for another provider.
 */
export class ResendMailer implements Mailer {
  constructor(
    private apiKey: string,
    private from: string,
    private fetchFn: typeof fetch = fetch,
    private endpoint = "https://api.resend.com/emails",
  ) {}

  async send(message: MailMessage) {
    const res = await this.fetchFn(this.endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.headers ? { headers: message.headers } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // Resend explains the problem in the body (bad key, unverified domain, ...).
      const detail = await res.text().catch(() => "");
      throw new Error(`Resend rejected the email (${res.status}): ${detail.slice(0, 300)}`);
    }
  }
}
