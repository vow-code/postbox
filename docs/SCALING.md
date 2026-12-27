# Running several servers

One Postbox server holds every websocket in memory. That's simple, and fine
for one instance, but a second instance wouldn't know about the first one's
sockets: a message sent through server A would never reach someone connected
to server B. Day 14 fixes that without changing any route or service.

## How it works

```
 browser ──┐                 ┌── server A ──┐
 browser ──┼── load balancer ┤              ├── Postgres (data)
 browser ──┘  (round robin)  └── server B ──┘
                                   │   │
                                   └─Redis─┘  pub/sub: events, sign-outs
                                              hashes: who is connected where
```

- **Events.** `Hub.sendTo(users, event)` delivers to the sockets this server
  holds, then publishes the event on the `postbox:bus` Redis channel. Every
  other server delivers it to its own sockets and ignores its own messages.
  Services just call `hub.sendTo`, so chat messages, receipts, typing and
  profile changes all work across servers unchanged.
- **Sign out everywhere** goes over the same channel, so it closes a device's
  socket on whichever server holds it.
- **Presence.** Each user has a Redis hash, `pb:conn:<user>`, with one field
  per server holding that server's connection count. A user is online when
  the counts of live servers add up to more than zero. Each server refreshes
  `pb:inst:<id>` every 10 seconds with a 30 second expiry; counts from a
  server whose key has expired (it crashed) are ignored and deleted, so nobody
  stays "online" because of a dead server.
- **Missed events.** Redis pub/sub is fire-and-forget. If a server misses an
  event, its clients still get the message through the catch-up that runs on
  every reconnect (`/api/sync`), the same path as a phone that lost signal.
- **No sticky sessions.** Any server can serve any request or socket, so the
  load balancer can be plain round robin.
- **Startup.** Migrations run while holding a Postgres advisory lock, so
  servers that start together don't race each other.
- **Demo mode.** With no mail provider, "sent" emails are shared over Redis
  too, so the sign-in page shows the code whichever server it asks.

## Try it

```
docker compose -f docker-compose.cluster.yml up --build
```

Open http://localhost:8080 in two browsers. Each response carries an
`X-Served-By` header, so you can see requests landing on both servers while
messages, typing and online status still flow between them.

## Tests

`apps/server/test/cluster.test.ts` starts two server instances against one
Redis and checks that a message sent through one reaches a socket on the
other, that presence is counted across servers, that sign-out closes a socket
on the other server, that the demo outbox is shared, and that a crashed
server's counts are ignored. CI runs them with a Redis service, and also
builds the Docker image.
