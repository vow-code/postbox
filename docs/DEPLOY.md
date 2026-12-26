# Deploying Postbox

Postbox runs as one Node web service: the API serves the built React app and the websocket on the same URL. Render's free web service supports websockets, so it's the default target.

> Production needs a Postgres database, because Render's free services have no lasting disk. Neon's free tier works well.

## 1. Create the database (Neon)

1. Sign up at neon.tech and create a project (any region close to your Render region).
2. Copy the connection string. It looks like `postgres://user:password@ep-xxx.region.aws.neon.tech/neondb?sslmode=require`.
3. Keep it for the `DATABASE_URL` setting below. Postbox creates its tables on first start.

For email, either set up real sending (see [EMAIL.md](EMAIL.md)) and set `MAILER`, `MAIL_FROM` and `RESEND_API_KEY` or `SMTP_URL` on Render, or keep `DEMO_OUTBOX=true` so sign-in codes show inside the app for a demo.

## 2. Render (recommended)

1. Push this repository to GitHub.
2. Sign in at render.com and choose **New → Blueprint**, then pick the repository. Render reads `render.yaml` and creates the `postbox` web service.
3. When asked, paste the Neon connection string as `DATABASE_URL` and your Render URL as `APP_URL`. Render generates `JWT_SECRET` for you.
4. Wait for the first deploy, then open `https://<your-service>.onrender.com`.

Without the blueprint, create a **Web Service** by hand:

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Environment | `NODE_ENV=production`, `DATABASE_URL=<Neon connection string>`, `JWT_SECRET=<long random string>`, `APP_URL=https://<your-service>.onrender.com`, `DEMO_OUTBOX=true` (until real email arrives on day 3) |

Free services sleep after about 15 minutes idle and take up to a minute to wake, so open the link shortly before a demo.

## Railway or Fly.io

Both run the same commands: build `npm ci && npm run build`, start `npm start`, with the same environment variables. Railway can also create the Postgres database for you and fill in `DATABASE_URL`. Set the port from the platform's `PORT` variable (Postbox reads it).

## Checking a deploy

```bash
curl https://<your-service>/api/health   # {"ok":true}
```
