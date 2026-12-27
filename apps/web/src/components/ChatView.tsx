import type { ChatDto, UserDto } from "@postbox/shared";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { handleOf } from "../handle";
import type { LocalMessage } from "../outbox";

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function ChatView({
  chat,
  me,
  messages,
  onSend,
  onRetry,
}: {
  chat: ChatDto;
  me: UserDto;
  messages: LocalMessage[];
  onSend: (body: string) => void;
  onRetry: (message: LocalMessage) => void;
}) {
  const [draft, setDraft] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const names = new Map(chat.members.map((m) => [m.id, m.displayName]));
  const others = chat.receipts.filter((r) => r.userId !== me.id);

  /** ✓ saved, ✓✓ on everyone's device, blue ✓✓ read by everyone. Ids sort by time. */
  function ticks(id: string) {
    const readBy = others.filter((r) => r.readUpTo && r.readUpTo >= id);
    const deliveredTo = others.filter((r) => r.deliveredUpTo && r.deliveredUpTo >= id);
    const label = readBy.length ? `Read by ${readBy.map((r) => names.get(r.userId)).join(", ")}` : undefined;
    if (others.length && readBy.length === others.length) return { mark: "✓✓", cls: "read", label };
    if (others.length && deliveredTo.length === others.length) return { mark: "✓✓", cls: "", label: label ?? "Delivered" };
    return { mark: "✓", cls: "", label: label ?? "Sent" };
  }
  const invited = chat.members.filter((m) => !m.joined);

  // Braces matter: newer browsers return a Promise from scrollIntoView, and an
  // effect that returns anything but a cleanup function crashes React.
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, chat.id]);

  function send(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    onSend(body); // shows at once; delivery state appears on the bubble
  }

  return (
    <section className="chat">
      <header>
        <h2>{chat.title}</h2>
        <div className="muted small">{chat.members.map(handleOf).join(", ")}</div>
        {invited.length > 0 && (
          <div className="muted small">Not joined yet: {invited.map(handleOf).join(", ")}</div>
        )}
      </header>
      <div className="messages">
        {messages.length === 0 && <p className="muted center">Say hello 👋</p>}
        {messages.map((m) => {
          const mine = m.senderId === me.id;
          return (
            <div key={m.id} className={`bubble ${mine ? "mine" : ""} ${m.status ?? ""}`}>
              {!mine && chat.kind === "group" && <div className="sender">{names.get(m.senderId)}</div>}
              <div>{m.body}</div>
              <div className="meta">
                {time(m.createdAt)}
                {mine && m.status === "pending" && <span title="Sending"> · sending…</span>}
                {mine &&
                  !m.status &&
                  (() => {
                    const t = ticks(m.id);
                    return (
                      <span className={`ticks ${t.cls}`} title={t.label} aria-label={t.label}>
                        {" "}
                        {t.mark}
                      </span>
                    );
                  })()}
              </div>
              {m.status === "failed" && (
                <button className="retry" onClick={() => onRetry(m)}>
                  Not sent. Tap to retry
                </button>
              )}
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <form className="composer" onSubmit={send}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a message" maxLength={4000} />
        <button disabled={!draft.trim()}>Send</button>
      </form>
    </section>
  );
}
