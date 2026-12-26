# Sending real email

By default (`MAILER=console`) Postbox prints emails in the server log and shows them in the yellow dev inbox, so you can develop and demo without an email account. To really send sign-in codes and invites, pick one of these.

## Option A: Gmail (quickest, reaches anyone)

Good for development and small demos (Gmail allows about 500 emails a day).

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

## Checking it works

Sign in with your own email. If sending fails, the app says "We couldn't send the email just now", and the server log shows the provider's reason (for example a wrong key or an unverified domain).

Never commit `.env`. On Render, set the same values as environment variables instead.
