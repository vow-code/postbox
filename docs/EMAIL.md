# Sending real email

By default (`MAILER=console`) Postbox prints emails in the server log and shows them in the yellow dev inbox, so you can develop and demo without an email account. To really send sign-in codes and invites, pick one of these.

> **Hosting note:** Render's free plan (and most free hosts) block outgoing SMTP. Gmail SMTP (option A) works on your computer, but on Render use Brevo (option C) or Resend (option B), which send over HTTPS.

## Option A: Gmail (quickest locally, reaches anyone)

Good for development on your computer (Gmail allows about 500 emails a day).

1. Your Google account needs 2-Step Verification turned on.
2. In your Google Account, search for **App passwords**, create one named "Postbox", and copy the 16 letter password (without spaces).
3. In `.env`:

   ```bash
   MAILER=smtp
   SMTP_URL=smtps://YOUR_ADDRESS%40gmail.com:YOUR_APP_PASSWORD@smtp.gmail.com:465
   MAIL_FROM="Postbox <YOUR_ADDRESS@gmail.com>"
   ```

   Write the `@` in your address as `%40` inside `SMTP_URL`. `MAIL_FROM` must be your Gmail address.
4. Restart `npm run dev`. The server log says `email: smtp`, and the dev inbox no longer appears.

## Option B: Resend (best for production)

1. Sign up at resend.com and create an API key (it starts with `re_`).
2. In `.env`:

   ```bash
   MAILER=resend
   RESEND_API_KEY=re_your_key
   MAIL_FROM="Postbox <onboarding@resend.dev>"
   ```
3. Restart `npm run dev`.

With the `onboarding@resend.dev` sender, Resend only delivers to the email address you signed up with. To email anyone, add and verify a domain you own in Resend (it gives you DNS records to add), then set `MAIL_FROM` to an address on that domain, such as `Postbox <hello@yourdomain.com>`.

## Option C: Brevo (free, works on Render, no domain needed)

Brevo's free plan sends 300 emails a day over HTTPS, and you can send from your own Gmail address after verifying it.

1. Sign up at https://www.brevo.com.
2. Go to **Senders, Domains & Dedicated IPs → Senders → Add a sender**. Enter your name and your Gmail address, then click the confirmation link Brevo emails you.
3. Go to **SMTP & API → API Keys → Generate a new API key**, name it `postbox`, and copy it (it starts with `xkeysib-`).
4. Set:

   ```bash
   MAILER=brevo
   BREVO_API_KEY=xkeysib-your-key
   MAIL_FROM="Postbox <YOUR_ADDRESS@gmail.com>"
   ```

   `MAIL_FROM` must be the sender you verified in step 2. Some providers may put the first emails in spam, because the message comes through Brevo rather than Gmail's own servers.

## Checking it works

Sign in with your own email. If sending fails, the app says "We couldn't send the email just now", and the server log shows the provider's reason (for example a wrong key or an unverified domain).

Never commit `.env`. On Render, set the same values as environment variables instead.

## Digest emails

When someone has been away for 30 minutes (`DIGEST_AWAY_MINUTES`) and has
unread messages, Postbox emails them one summary, at most once an hour or once
a day (their choice under Profile). Each server checks every 5 minutes
(`DIGEST_EVERY_MINUTES`; set it to 0 to turn digests off).

Digests go through the same mailer as sign-in codes. With `MAILER=console`
they only appear in the server log and the demo inbox. Each one carries a
`List-Unsubscribe` header with one-click support, so Gmail and other mail apps
show their own unsubscribe button.

## Reply by email

With this on, a digest about one chat can be answered by replying to the
email, and digests about several chats include a reply link per chat. The
reply appears in the chat as a normal message, live for everyone.

How it works: each digest carries a personal address like
`r-<chat>.<you>.<signature>@reply.example.com`. The signature (an HMAC) ties it
to one person in one chat, so editing it to post elsewhere or as someone else
fails. Mail to that domain is forwarded to `POST /api/inbound/email` with a
shared secret. Postbox checks the secret, the signature, that the sender's
email matches the account, and that they're still in the chat, then posts
only the new text (the quoted email and signature are cut off). The email's
Message-ID makes forwarder retries safe.

It needs a domain you control. One free way, with Cloudflare:

1. Add your domain to Cloudflare and turn on **Email Routing** for it.
2. Create a Worker from `deploy/cloudflare-email-worker.js` (it uses the
   `postal-mime` package to read the email). Give it two variables:
   `POSTBOX_URL` (your app's address) and `INBOUND_SECRET` (a long random
   string).
3. In Email Routing, add a catch-all rule for the reply subdomain (for
   example `*@reply.example.com`) that sends mail to that Worker.
4. On the Postbox server set `REPLY_DOMAIN=reply.example.com` and the same
   `INBOUND_SECRET`.

Email "From" headers can be forged, so the sender check stops casual misuse
rather than a determined attacker. Have the forwarder reject mail that fails
SPF, DKIM or DMARC to close most of that gap.
