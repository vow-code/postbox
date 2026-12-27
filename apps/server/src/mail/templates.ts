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
