import { type FormEvent, useState } from "react";
import { api } from "../api";
import type { ChatDto } from "@postbox/shared";

export function NewChat({ onCreated, onCancel }: { onCreated: (chat: ChatDto) => void; onCancel: () => void }) {
  const [emails, setEmails] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const list = emails
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean);
  const isGroup = list.length > 1;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      onCreated(await api.createChat(list, isGroup ? name : undefined));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form className="new-chat" onSubmit={submit}>
      <label htmlFor="emails">Who? Type one or more emails</label>
      <textarea
        id="emails"
        autoFocus
        rows={2}
        placeholder="ravi@example.com, meera@example.com"
        value={emails}
        onChange={(e) => setEmails(e.target.value)}
      />
      {isGroup && (
        <>
          <label htmlFor="group-name">Group name</label>
          <input id="group-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Weekend trip" />
        </>
      )}
      <p className="muted small">People who haven't joined yet get an email invite, and the chat is waiting when they sign in.</p>
      <div className="row">
        <button disabled={list.length === 0}>{isGroup ? "Create group" : "Start chat"}</button>
        <button type="button" className="link" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
