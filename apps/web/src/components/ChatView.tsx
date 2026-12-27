import type { ChatDto, MessageDto, UserDto } from "@postbox/shared";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { handleOf } from "../handle";

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function ChatView({ chat, me, messages }: { chat: ChatDto; me: UserDto; messages: MessageDto[] }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const names = new Map(chat.members.map((m) => [m.id, m.displayName]));
  const invited = chat.members.filter((m) => !m.joined);

  // Braces matter: newer browsers return a Promise from scrollIntoView, and an
  // effect that returns anything but a cleanup function crashes React.
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, chat.id]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    setError(null);
    try {
      await api.send(chat.id, body); // the message arrives back over the websocket
    } catch (err) {
      setDraft(body);
      setError((err as Error).message);
    }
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
            <div key={m.id} className={`bubble ${mine ? "mine" : ""}`}>
              {!mine && chat.kind === "group" && <div className="sender">{names.get(m.senderId)}</div>}
              <div>{m.body}</div>
              <div className="meta">{time(m.createdAt)}</div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <form className="composer" onSubmit={send}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a message" maxLength={4000} />
        <button disabled={!draft.trim()}>Send</button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
