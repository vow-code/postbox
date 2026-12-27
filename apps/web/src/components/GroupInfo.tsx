import type { ChatDto, UserDto } from "@postbox/shared";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ReportDialog } from "./ReportDialog";
import { Avatar } from "./Avatar";
import { handleOf } from "../handle";

/** Members, admin actions (add, remove, rename, make admin) and Leave, for a group. */
export function GroupInfo({
  chat,
  me,
  onClose,
  onLeft,
}: {
  chat: ChatDto;
  me: UserDto;
  onClose: () => void;
  onLeft: () => void;
}) {
  const amAdmin = chat.admins.includes(me.id);
  const [name, setName] = useState(chat.title);
  const [people, setPeople] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState<UserDto | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await action(); // the chat.updated event refreshes what's shown
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  function add(e: FormEvent) {
    e.preventDefault();
    const to = people.split(/[\s,]+/).filter(Boolean);
    if (to.length)
      void run(async () => (await api.addMembers(chat.id, to), setPeople("")));
  }

  return (
    <section className="group-info" aria-label="Group info">
      <div className="row spread">
        <h3>Group info</h3>
        <button
          className="link"
          onClick={onClose}
          aria-label="Close group info"
        >
          ×
        </button>
      </div>
      {amAdmin && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && name.trim() !== chat.title)
              void run(() => api.renameChat(chat.id, name.trim()));
          }}
        >
          <input
            aria-label="Group name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
          />
          <button disabled={busy || !name.trim() || name.trim() === chat.title}>
            Rename
          </button>
        </form>
      )}
      {reporting && (
        <ReportDialog
          person={reporting}
          chatId={chat.id}
          onClose={() => setReporting(null)}
        />
      )}
      <ul className="members">
        {chat.members.map((m) => (
          <li key={m.id} className="row spread">
            <span className="row">
              <Avatar id={m.id} name={m.displayName} size="sm" />
              {m.displayName} <span className="muted small">{handleOf(m)}</span>
              {chat.admins.includes(m.id) && (
                <span className="badge">admin</span>
              )}
              {m.id === me.id && <span className="muted small"> (you)</span>}
            </span>
            {m.id !== me.id && (
              <span className="row">
                <button className="link small" onClick={() => setReporting(m)}>
                  Report
                </button>
                {amAdmin && (
                  <>
                    <button
                      className="link small"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          api.setRole(
                            chat.id,
                            m.id,
                            chat.admins.includes(m.id) ? "member" : "admin",
                          ),
                        )
                      }
                    >
                      {chat.admins.includes(m.id)
                        ? "Remove admin"
                        : "Make admin"}
                    </button>
                    <button
                      className="link small danger"
                      disabled={busy}
                      onClick={() =>
                        void run(() => api.removeMember(chat.id, m.id))
                      }
                    >
                      Remove
                    </button>
                  </>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {amAdmin && (
        <form className="row" onSubmit={add}>
          <input
            aria-label="Add people"
            placeholder="@username or email"
            value={people}
            onChange={(e) => setPeople(e.target.value)}
          />
          <button disabled={busy || !people.trim()}>Add</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      <button
        className="link danger"
        disabled={busy}
        onClick={() =>
          void run(async () => (await api.leaveChat(chat.id), onLeft()))
        }
      >
        Leave group
      </button>
    </section>
  );
}
