// Cloudflare Email Worker: forwards replies sent to your REPLY_DOMAIN to Postbox.
// Setup steps are in docs/EMAIL.md ("Reply by email").
//
// Environment variables on the worker:
//   POSTBOX_URL      e.g. https://postbox-dhqf.onrender.com
//   INBOUND_SECRET   the same value as on the Postbox server
import PostalMime from "postal-mime";

export default {
  async email(message, env) {
    const email = await PostalMime.parse(message.raw);
    const res = await fetch(`${env.POSTBOX_URL}/api/inbound/email`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-postbox-inbound-secret": env.INBOUND_SECRET },
      body: JSON.stringify({
        // The From header, not the envelope sender (which can be a bounce address).
        from: email.from?.address ?? message.from,
        to: message.to,
        text: email.text ?? "",
        messageId: email.messageId,
      }),
    });
    // 4xx: Postbox refused it (not a member, wrong sender, empty): bounce it back with a reason.
    if (res.status >= 400 && res.status < 500) {
      message.setReject(`Postbox couldn't post this reply: ${(await res.json().catch(() => ({}))).error ?? res.status}`);
      return;
    }
    // 5xx or network trouble: throw, so the sending server tries again later.
    if (!res.ok) throw new Error(`Postbox answered ${res.status}`);
  },
};
