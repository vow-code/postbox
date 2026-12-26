# Deploying Postbox

Postbox runs as one Node web service: the API serves the built React app and the websocket on the same URL. Render's free web service supports websockets, so it's the default target.

> Day 1 keeps data in memory, so it resets when the service restarts or sleeps. Day 2 adds Postgres (Neon's free tier), and day 3 adds real email.

## Render (recommended)

1. Push this repository to GitHub.
2. Sign in at render.com and choose **New → Blueprint**, then pick the repository. Render reads `render.yaml` and creates the `postbox` web service.
3. When asked, Render generates `JWT_SECRET` for you. Keep the other values from the blueprint.
4. Wait for the first deploy, then open `https://<your-service>.onrender.com`.

Without the blueprint, create a **Web Service** by hand:

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Environment | `NODE_ENV=production`, `JWT_SECRET=<long random string>`, `APP_URL=https://<your-service>.onrender.com`, `DEMO_OUTBOX=true` (until real email arrives on day 3) |

Free services sleep after about 15 minutes idle and take up to a minute to wake, so open the link shortly before a demo.

## Railway or Fly.io

Both run the same commands: build `npm ci && npm run build`, start `npm start`, with the same environment variables. Set the port from the platform's `PORT` variable (Postbox reads it).

## Checking a deploy

```bash
curl https://<your-service>/api/health   # {"ok":true}
```
