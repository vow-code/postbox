# Load test

`chat.js` is a [k6](https://k6.io) script. Each virtual user is a person with
Postbox open: it holds a websocket, and every 5 seconds it sends a message
to its chat partner over HTTP. The partner's socket receives it, and the
time from send to receipt is recorded as `message_delivery_ms`, the delay a
person would actually notice.

## Results

All on one 4-core, 16 GB cloud machine: k6, nginx, two Postbox servers,
Postgres and Redis, started with `docker-compose.cluster.yml`. Each run ramps
up the connections, then holds them for two minutes.

| Run | Open sockets | Messages/s | Send p95 | Delivery p95 | Failed |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1. Two servers, nginx defaults | 2,000 | 313 | n/a | n/a | 70% |
| 2. Two servers, nginx connection limit raised | 2,000 | 324 | 7.9 ms | 8 ms | 0 |
| 3. Two servers | 5,000 | 688 | 2.04 s | 2.33 s | 0 |
| 4. Two servers, nginx keeps connections to Node open | 5,000 | 754 | 458 ms | 475 ms | 0 |
| 5. One server, no load balancer (for comparison) | 5,000 | 763 | 125 ms | 126 ms | 0 |
| 6. Two servers, after day 16's database fixes | 5,000 | 765 | 10 ms | 11 ms | 0 |
| 7. Same, sending twice as often | 5,000 | 1,288 | 1.47 s | 1.63 s | 0 |

Every message that was saved was delivered (`messages_received` matches
`messages_sent`), and every websocket connected in runs 2 to 5. The raw k6
summaries are in [results/](results/).

What the runs found:

1. **nginx ran out of connections.** nginx allows 1,024 connections per
   worker by default, and each websocket holds two (one to the browser, one
   to Node). At about 2,000 people, 70% of sends failed with nginx logging
   "1024 worker_connections are not enough". Fixed in `deploy/nginx.conf`.
2. **nginx opened a new connection to Node for every request.** At 5,000
   people that made sends slow (p95 2 s). Adding `keepalive` to the upstream
   cut the p95 to under half a second, with more messages per second.
3. **Postgres is now the limit.** In run 4 Postgres sat at about 95% CPU while
   each Node server used about 60%. Every send makes about five database
   round trips (look up the session, look up the user, check membership,
   save the message, list the members to notify). Day 16 cuts those down.
5. **Day 16: six round trips per send became three.** The session and its
   user now come back in one joined query; the member list that's needed to
   deliver the message doubles as the access check; and the "does this chat
   exist" lookup went, because a membership row only exists for a real chat.
   `test/queries.test.ts` keeps it that way. Same load as run 4: send p95
   went from 458 ms to 10 ms, delivery p95 from 475 ms to 11 ms, and Postgres
   from about 95% to 60% CPU (run 6).
6. **The new ceiling** on this machine is about 1,300 messages a second (run
   7, where Postgres is at 100% again). Past that, the next steps would be a
   bigger database machine, read replicas for history, or batching inserts.
4. **A second server doesn't add speed on one machine.** Both servers share
   the same 4 cores with the database and k6, so run 5 (one server, no load
   balancer hop) is still the fastest here. The two-server setup proves that
   delivery, presence and sign-out work across servers; the extra capacity
   comes when each server gets its own machine.

## Running it

1. Start the cluster: `docker compose -f docker-compose.cluster.yml up --build`.
2. Seed users and sessions directly in its database (the sign-in flow is rate
   limited per IP, so a load test can't use it thousands of times):

   ```
   cd apps/server
   DATABASE_URL=postgres://postbox:postbox@127.0.0.1:55432/postbox \
   JWT_SECRET=cluster-demo-secret-change-me \
     npx tsx scripts/seed-load.ts 2000 ../../load/users.json
   ```

   `users.json` holds session tokens, so it's git-ignored. Only seed a
   throwaway database.
3. Run k6 (it reads `users.json` from this folder):

   ```
   k6 run -e USERS=users.json -e VUS=2000 -e BASE_URL=http://localhost:8080 load/chat.js
   ```

   Options: `VUS` (people), `SEND_EVERY` (seconds between messages, default
   5), `RAMP` (default 30s), `HOLD` (default 60s). Raise `ulimit -n` for
   thousands of sockets. If Docker's published port gives "connection
   refused" under load, point `BASE_URL` at the load balancer container's IP
   instead.

The run fails if send p95 goes over 300 ms, delivery p95 over 500 ms, more
than 1% of requests fail, or fewer than 99% of sockets connect. Run 6
passes every target; run 7 is past the machine's limit on purpose.
