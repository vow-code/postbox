import { type FormEvent, useState } from "react";
import { api } from "../api";
import type { ChatDto } from "@postbox/shared";

export function NewChat({ onCreated, onCancel }: { onCreated: (chat: ChatDto) => void; onCancel: () => void }) {
  const [people, setPeople] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const list = people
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
      <h2>New chat</h2>
      <p className="muted small">One person makes a direct chat. Two or more make a group, and you'll be asked for its name.</p>
      <label htmlFor="people">Who? Type @usernames, or emails to invite people who aren't on Postbox yet</label>
      <textarea
        id="people"
        autoFocus
        rows={2}
        placeholder="@ravi, @meera, friend@example.com"
        value={people}
        onChange={(e) => setPeople(e.target.value)}
      />
      {isGroup && (
        <>
          <label htmlFor="group-name">Group name</label>
          <input id="group-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Weekend trip" />
        </>
      )}
      <p className="muted small">Emails are only used to send an invite. Nobody in the chat sees them.</p>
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
