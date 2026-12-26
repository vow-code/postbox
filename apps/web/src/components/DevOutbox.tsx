import type { OutboxEntry } from "@postbox/shared";
import { useEffect, useState } from "react";
import { api } from "../api";

/**
 * Development helper: shows the emails the server's console mailer "sent",
 * so you can sign in as several people in a live demo without real inboxes.
 * The endpoint doesn't exist in production, and then this renders nothing.
 */
export function DevOutbox({ email }: { email?: string }) {
  const [mail, setMail] = useState<OutboxEntry[] | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .outbox()
        .then((m) => alive && setMail(m))
        .catch(() => alive && setMail(null));
    load();
    const timer = setInterval(load, 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!mail) return null;
  const shown = (email ? mail.filter((m) => m.to === email) : mail).slice(0, 3);
  return (
    <aside className="outbox">
      <strong>{import.meta.env.DEV ? "Dev inbox" : "Demo mode"}</strong>
      <span className="muted">
        {import.meta.env.DEV
          ? " · emails aren't really sent in development"
          : " · this demo shows sign-in codes here instead of emailing them. Use any email address."}
      </span>
      {shown.length === 0 && <p className="muted">Nothing yet.</p>}
      {shown.map((m) => (
        <div key={m.sentAt + m.to} className="outbox-mail">
          <div className="muted">to {m.to}</div>
          <div>{m.subject}</div>
        </div>
      ))}
    </aside>
  );
}
