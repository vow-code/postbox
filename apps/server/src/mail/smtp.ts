import nodemailer, { type Transporter } from "nodemailer";
import type { MailMessage, Mailer } from "./mailer.js";

/** Sends through any SMTP server, e.g. smtps://user:app-password@smtp.gmail.com:465 */
export class SmtpMailer implements Mailer {
  private transport: Transporter;

  constructor(
    urlOrTransport: string | Transporter,
    private from: string,
  ) {
    this.transport = typeof urlOrTransport === "string" ? nodemailer.createTransport(urlOrTransport) : urlOrTransport;
  }

  async send(message: MailMessage) {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}
