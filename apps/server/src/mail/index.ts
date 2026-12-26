import type { Config } from "../config.js";
import { BrevoMailer } from "./brevo.js";
import { ConsoleMailer, type Mailer } from "./mailer.js";
import { ResendMailer } from "./resend.js";
import { SmtpMailer } from "./smtp.js";

/** Picks the mailer from MAILER. Config validation guarantees the needed keys exist. */
export function createMailer(config: Config, log: (line: string) => void): Mailer {
  switch (config.MAILER) {
    case "resend":
      return new ResendMailer(config.RESEND_API_KEY!, config.MAIL_FROM);
    case "brevo":
      return new BrevoMailer(config.BREVO_API_KEY!, config.MAIL_FROM);
    case "smtp":
      return new SmtpMailer(config.SMTP_URL!, config.MAIL_FROM);
    default:
      return new ConsoleMailer(log);
  }
}
