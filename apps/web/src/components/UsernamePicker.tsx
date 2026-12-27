import type { UserDto } from "@postbox/shared";
import { type FormEvent, useState } from "react";
import { api } from "../api";

/** Shown once, right after someone's first sign-in (and to existing users who don't have one yet). */
export function UsernamePicker({ me, onDone }: { me: UserDto; onDone: (user: UserDto) => void }) {
  const suggestion = (me.email ?? "").split("@")[0]!.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 20);
  const [username, setUsername] = useState(suggestion.length >= 3 ? suggestion : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await api.setUsername(username));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <div className="card">
        <h1>Pick your username</h1>
        <p className="muted">
          People will find you by your @username. Your email stays private: nobody else ever sees it.
        </p>
        <form onSubmit={submit}>
          <label htmlFor="username">Username</label>
          <div className="at-input">
            <span>@</span>
            <input
              id="username"
              autoFocus
              required
              maxLength={20}
              placeholder="asha_rao"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/^@/, ""))}
            />
          </div>
          <p className="muted small">3 to 20 letters, numbers or underscores.</p>
          <button disabled={busy || username.length < 3}>{busy ? "Saving…" : "Continue"}</button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
