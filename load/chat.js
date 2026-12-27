// k6 load test: many people with Postbox open, chatting in pairs.
//
// Each virtual user holds a websocket (like an open tab) and sends a message
// to its chat partner every SEND_EVERY seconds over HTTP. The partner's socket
// receives it, and the time from send to receipt is recorded as
// message_delivery_ms: the latency a person would feel.
//
//   k6 run -e USERS=load/users.json -e VUS=1000 -e BASE_URL=http://localhost:8080 load/chat.js
//
// See load/README.md for seeding users and reading the results.
import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import exec from "k6/execution";
import { Counter, Rate, Trend } from "k6/metrics";
import { WebSocket } from "k6/experimental/websockets";

const users = new SharedArray("users", () => JSON.parse(open(__ENV.USERS || "./users.json")));
const BASE = __ENV.BASE_URL || "http://localhost:8080";
const VUS = Number(__ENV.VUS || 500);
const SEND_EVERY = Number(__ENV.SEND_EVERY || 5);
const RAMP = __ENV.RAMP || "30s";
const HOLD = __ENV.HOLD || "60s";

const delivery = new Trend("message_delivery_ms", true);
const sent = new Counter("messages_sent");
const received = new Counter("messages_received");
const connected = new Rate("ws_connected");

export const options = {
  scenarios: {
    chat: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: RAMP, target: VUS },
        { duration: HOLD, target: VUS },
        { duration: "5s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    message_delivery_ms: ["p(95)<500"],
    "http_req_duration{name:send}": ["p(95)<300"],
    http_req_failed: ["rate<0.01"],
    ws_connected: ["rate>0.99"],
  },
};

const uuid = () =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });

export default function () {
  // Past the hold period: stay idle instead of reconnecting during ramp-down.
  const end = exec.scenario.startTime + parseDuration(RAMP) + parseDuration(HOLD);
  if (Date.now() >= end - 1000) {
    sleep(1);
    return;
  }
  const me = users[(exec.vu.idInTest - 1) % users.length];
  const headers = { Authorization: `Bearer ${me.token}` };
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/ws`, null, { headers });
  let timer;

  ws.addEventListener("open", () => connected.add(true));
  ws.addEventListener("error", () => connected.add(false));
  ws.addEventListener("message", (e) => {
    const event = JSON.parse(e.data);
    if (event.type === "hello") {
      // Start sending once the socket is ready; a random offset spreads the load.
      timer = setTimeout(function tick() {
        const res = http.post(
          `${BASE}/api/chats/${me.chatId}/messages`,
          JSON.stringify({ body: `t=${Date.now()}`, clientId: uuid() }),
          { headers: { ...headers, "content-type": "application/json" }, tags: { name: "send" } },
        );
        check(res, { "message saved": (r) => r.status === 201 });
        sent.add(1);
        timer = setTimeout(tick, SEND_EVERY * 1000);
      }, Math.random() * SEND_EVERY * 1000);
    }
    if (event.type === "message.created" && event.message.senderId !== me.userId) {
      const t = Number(/t=(\d+)/.exec(event.message.body)?.[1]);
      if (t) delivery.add(Date.now() - t);
      received.add(1);
    }
  });

  // Hold the tab open until the ramp-down, then close it.
  const remaining = end - Date.now();
  setTimeout(() => {
    clearTimeout(timer);
    ws.close();
  }, remaining);
}

function parseDuration(d) {
  const m = /^(\d+)(ms|s|m)$/.exec(d);
  if (!m) return 60_000;
  return Number(m[1]) * { ms: 1, s: 1000, m: 60_000 }[m[2]];
}
