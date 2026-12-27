import type { MailMessage } from "./mailer.js";

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function layout(body: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b">
<div style="max-width:480px;margin:32px auto;background:#fff;border-radius:12px;padding:28px">
<div style="font-weight:700;color:#0f766e;font-size:20px;margin-bottom:16px">Postbox</div>
${body}
<p style="color:#71717a;font-size:12px;margin-top:28px">Postbox is a chat app where your email is your identity. No phone number needed.</p>
</div></body></html>`;
}

export function signInCodeEmail(to: string, code: string, appUrl: string): MailMessage {
  return {
    to,
    subject: `${code} is your Postbox code`,
    text: `Your Postbox sign-in code is ${code}.\nIt expires in 10 minutes.\n\nOpen ${appUrl} to continue.\nIf you didn't ask for this, you can ignore this email.`,
    html: layout(`<p>Your sign-in code is</p>
<p style="font-size:32px;letter-spacing:6px;font-weight:700;margin:8px 0 16px">${escape(code)}</p>
<p>It expires in 10 minutes. If you didn't ask for it, you can ignore this email.</p>`),
  };
}

/**
 * Sent when someone adds an email that has never signed in. Says who invited
 * them (by email, which they can verify) and where to go; it never contains a code.
 */
export function inviteEmail(
  to: string,
  inviter: { email: string; displayName: string; username?: string | null },
  chatTitle: string | null,
  appUrl: string,
): MailMessage {
  // Who invited you: their @username when they have one, so their email stays private.
  const who = inviter.username ? `@${inviter.username}` : inviter.email;
  const what = chatTitle ? `the group "${chatTitle}"` : "a chat";
  const whatHtml = chatTitle ? `the group <strong>${escape(chatTitle)}</strong>` : "a chat";
  return {
    to,
    subject: `${inviter.displayName} added you to ${chatTitle ? `"${chatTitle}"` : "a chat"} on Postbox`,
    text: `${inviter.displayName} (${who}) started ${what} with you on Postbox.\n\nOpen ${appUrl} and sign in with this email address (${to}) to read and reply. No phone number or password needed.\n\nIf you don't know ${who}, you can ignore this email.`,
    html: layout(`<p><strong>${escape(inviter.displayName)}</strong> (${escape(who)}) started ${whatHtml} with you.</p>
<p><a href="${escape(appUrl)}" style="display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">Open Postbox</a></p>
<p>Sign in with this email address (${escape(to)}) to read and reply. No phone number or password needed.</p>
<p style="color:#71717a">If you don't know ${escape(who)}, you can ignore this email.</p>`),
  };
}

export interface DigestChat {
  title: string;
  /** "Name: text" lines, newest last. */
  lines: string[];
  more: number;
  /** A reply-by-email address for this chat, when replies are switched on. */
  replyTo?: string;
}

/**
 * The "while you were away" email: a few lines per chat, a link back, and a
 * one-click way to stop these emails.
 */
export function digestEmail(
  to: string,
  name: string,
  total: number,
  chats: DigestChat[],
  links: { app: string; unsubscribe: string },
  frequency: "hourly" | "daily",
): MailMessage {
  const count = `${total}${total >= 200 ? "+" : ""} unread message${total === 1 ? "" : "s"}`;
  const from = chats.map((c) => c.title);
  const subject = `${count} from ${from.length > 2 ? `${from.slice(0, 2).join(", ")} and others` : from.join(" and ")}`;
  const often = frequency === "daily" ? "once a day" : "at most once an hour";
  const replyHint = (c: DigestChat) => (c.replyTo ? `Reply to ${c.title}: ${c.replyTo}` : "");
  const text = [
    `Hi ${name},`,
    "",
    "While you were away:",
    "",
    ...chats.flatMap((c) => [
      `${c.title}`,
      ...c.lines.map((l) => `  ${l}`),
      ...(c.more ? [`  …and ${c.more} more`] : []),
      ...(chats.length > 1 && c.replyTo ? [`  ${replyHint(c)}`] : []),
      "",
    ]),
    `Open Postbox: ${links.app}`,
    ...(chats.length === 1 && chats[0]!.replyTo ? ["Or reply to this email to answer in the chat."] : []),
    "",
    `You get this ${often} while you're away. Change it under Profile in Postbox, or stop these emails: ${links.unsubscribe}`,
  ].join("\n");
  const html = layout(`<p>Hi ${escape(name)}, while you were away:</p>
${chats
  .map(
    (c) => `<div style="margin:14px 0;padding:10px 12px;border-left:3px solid #0f766e;background:#f4f4f5;border-radius:6px">
<div style="font-weight:600;margin-bottom:4px">${escape(c.title)}</div>
${c.lines.map((l) => `<div style="font-size:14px;margin:2px 0">${escape(l)}</div>`).join("")}
${c.more ? `<div style="color:#71717a;font-size:13px">…and ${c.more} more</div>` : ""}
${chats.length > 1 && c.replyTo ? `<div style="font-size:12px;margin-top:4px"><a href="mailto:${escape(c.replyTo)}">Reply to ${escape(c.title)} by email</a></div>` : ""}
</div>`,
  )
  .join("")}
<p><a href="${escape(links.app)}" style="display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">Open Postbox</a></p>
${chats.length === 1 && chats[0]!.replyTo ? "<p>Or reply to this email to answer in the chat.</p>" : ""}
<p style="color:#71717a;font-size:12px">You get this ${often} while you're away. Change it under Profile in Postbox, or <a href="${escape(links.unsubscribe)}">stop these emails</a>.</p>`);
  return {
    to,
    subject,
    text,
    html,
    replyTo: chats.length === 1 ? chats[0]!.replyTo : undefined,
    // One-click unsubscribe (RFC 8058): mail apps POST to the link.
    headers: { "List-Unsubscribe": `<${links.unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}
