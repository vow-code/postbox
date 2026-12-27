# Deploying Postbox

Postbox runs as one Node web service: the API serves the built React app and the websocket on the same URL. It needs a Postgres database, because free hosting has no lasting disk. This guide uses two free services: **Neon** for the database and **Render** for hosting.

## 1. Database: Neon

1. Sign up at https://neon.tech (signing in with GitHub is fine).
2. Create a project. Name it `postbox`, keep Postgres 16 or newer, and pick the region closest to your Render region (for India, Singapore).
3. On the project dashboard, open **Connect**. Turn **Connection pooling** off, and copy the connection string. It looks like:

   ```
   postgresql://neondb_owner:AbC123xyz@ep-cool-name-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```

   This is your `DATABASE_URL`. Treat it like a password. Postbox creates its tables on first start.

## 2. Hosting: Render

1. Sign up at https://render.com with your GitHub account.
2. Choose **New → Web Service**, connect GitHub if asked, and pick the `postbox` repository.
3. Fill in:

   | Field | Value |
   | --- | --- |
   | Name | `postbox` (your URL becomes `https://postbox.onrender.com`, or with a suffix if taken) |
   | Region | Singapore (or the one closest to your Neon database) |
   | Branch | `main` |
   | Runtime / Language | Node |
   | Build Command | `npm ci --include=dev && npm run build` |
   | Start Command | `npm start` |
   | Instance Type | Free |

4. Under **Environment Variables**, add:

   | Key | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `NODE_VERSION` | `22` |
   | `DATABASE_URL` | the Neon connection string from step 1 |
   | `JWT_SECRET` | a long random string (click **Generate** if offered, or run `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`) |
   | `DEMO_OUTBOX` | `true` for a demo that shows sign-in codes on screen (see Email below) |

   You don't need `APP_URL` or `PORT`; Render provides them.

5. Under **Advanced**, set **Health Check Path** to `/api/ready` (it also checks the database; `/api/health` only checks the process).
6. Click **Create Web Service** and wait for the log to say `Your service is live`. The build takes 2 to 4 minutes.

Every push to `main` now redeploys automatically.

## Email on Render

Render's free plan blocks outgoing SMTP, so Gmail SMTP works on your computer but **not** on Render's free plan. Choose one:

- **Demo mode (no setup):** `DEMO_OUTBOX=true` and no `MAILER`. The sign-in page shows the code for whatever email you type. Good for showing the app on a call. Anyone can sign in as any email, so don't use it for real users.
- **Real email with Brevo (free, 300 emails a day):** follow "Option C" in [EMAIL.md](EMAIL.md), then add `MAILER=brevo`, `BREVO_API_KEY` and `MAIL_FROM` on Render, and remove `DEMO_OUTBOX` (or set it to `false`).

## AI summaries on Render

"Catch me up" stays hidden until you add `ANTHROPIC_API_KEY` under Environment. See [AI.md](AI.md) for costs and options.

## Photos and files on Render

Nothing to set up: by default photos and files are stored in Postgres, up to
5 MB each. That's fine for a demo, but Neon's free plan has 0.5 GB in total,
so for real use point Postbox at object storage. Cloudflare R2 has a free tier:

1. In Cloudflare, create an R2 bucket (for example `postbox`) and an API token
   with Object Read & Write on it.
2. On the bucket, add a CORS rule allowing `PUT` and `GET` from your Render
   link, with the `content-type` header.
3. On Render, add `S3_BUCKET`, `S3_ENDPOINT`
   (`https://<account id>.r2.cloudflarestorage.com`), `S3_ACCESS_KEY_ID` and
   `S3_SECRET_ACCESS_KEY`. Leave `S3_REGION` as `auto`.

Browsers then upload straight to R2 with a 10-minute signed link that fixes
the file's type and exact size, and photos load through `/api/files/:id`,
which checks you're in the chat and redirects to a 5-minute signed link.
Files already stored in Postgres stay there and keep working only while
`S3_BUCKET` is unset, so switch before people start sharing.

## Installing the app and notifications

Nothing to set up. On Android and desktop Chrome or Edge, open the site and use
"Install app" (or Profile > Install Postbox as an app). On iPhone, use Share >
Add to Home Screen; iOS only allows notifications for sites added this way.
Then turn on notifications in Profile on each device.

Push keys are derived from `JWT_SECRET`, so changing that secret means everyone
turns notifications on again. Set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` to
keep them independent.

## Free plan behaviour

The free service sleeps after about 15 minutes without visitors and takes up to a minute to wake. Open the link a minute before a demo.

To keep it awake during the day, set a repository variable on GitHub: Settings > Secrets and variables > Actions > Variables > New repository variable, name `KEEP_WARM_URL`, value your Render link (no trailing slash). The "Keep demo warm" workflow then checks `/api/ready` every 10 minutes from 08:30 to 22:30 India time, which fits within Render's 750 free hours a month. You can also run it by hand from the Actions tab right before a demo.

## Checking a deploy

```bash
curl https://<your-service>.onrender.com/api/health   # {"ok":true}
curl https://<your-service>.onrender.com/api/ready    # database too
open https://<your-service>.onrender.com/status       # public status page
```

The small "build" line under your email in the app shows which commit is live.

## Railway or Fly.io

Same build and start commands and the same variables. They also block SMTP on free plans, so use Brevo or Resend there too.
