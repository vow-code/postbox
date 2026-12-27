import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

/**
 * Prometheus metrics for one server. A fresh registry per app (rather than
 * prom-client's global one) keeps tests and several apps in one process apart.
 */
export function createMetrics() {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: "postbox_" });
  return {
    registry,
    httpRequests: new Counter({
      name: "postbox_http_requests_total",
      help: "HTTP requests by route and status",
      labelNames: ["method", "route", "status"] as const,
      registers: [registry],
    }),
    httpDuration: new Histogram({
      name: "postbox_http_request_duration_seconds",
      help: "HTTP request duration by route",
      labelNames: ["method", "route"] as const,
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
      registers: [registry],
    }),
    sockets: new Gauge({ name: "postbox_websockets_open", help: "Websockets open on this server", registers: [registry] }),
    messages: new Counter({ name: "postbox_messages_sent_total", help: "Messages saved (not counting retries)", registers: [registry] }),
    aiRequests: new Counter({
      name: "postbox_ai_requests_total",
      help: "Requests to the AI provider by outcome",
      labelNames: ["outcome"] as const,
      registers: [registry],
    }),
    digests: new Counter({ name: "postbox_digest_emails_total", help: "Digest emails sent", registers: [registry] }),
  };
}

export type Metrics = ReturnType<typeof createMetrics>;
