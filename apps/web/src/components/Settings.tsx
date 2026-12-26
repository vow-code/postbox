import type { SessionDto, UserDto } from "@postbox/shared";
import { type FormEvent, useEffect, useState } from "react";
import { api } from "../api";

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export function Settings({
  me,
  onUpdated,
  onSignedOut,
  onClose,
}: {
  me: UserDto;
  onUpdated: (user: UserDto) => void;
  onSignedOut: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(me.displayName);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<SessionDto[] | null>(null);

  useEffect(() => {
    void api.sessions().then(setDevices).catch(() => setDevices([]));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    try {
      onUpdated(await api.updateMe(name));
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function signOutEverywhere() {
    if (!confirm("Sign out on every device, including this one?")) return;
    await api.signOutEverywhere().catch(() => {});
    onSignedOut();
  }

  return (
    <section className="settings">
      <header className="row spread">
        <h2>Your profile</h2>
        <button className="link" onClick={onClose}>
          Close
        </button>
      </header>

      <form onSubmit={save}>
        <label htmlFor="display-name">Your name, as others see it</label>
        <div className="row">
          <input id="display-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button disabled={!name.trim() || name.trim() === me.displayName}>Save</button>
        </div>
        {saved && <p className="muted small">Saved. People you chat with see the new name right away.</p>}
        {error && <p className="error">{error}</p>}
      </form>

      <h3>Signed in on</h3>
      {devices === null ? (
        <p className="muted small">Loading…</p>
      ) : (
        <ul className="devices">
          {devices.map((d) => (
            <li key={d.id}>
              <strong>{d.device}</strong>
              {d.current && <span className="badge">this device</span>}
              <div className="muted small">Last active {when(d.lastSeenAt)}</div>
            </li>
          ))}
        </ul>
      )}
      <button className="danger" onClick={signOutEverywhere}>
        Sign out everywhere
      </button>
      <p className="muted small">Use this if you lost a device or signed in on a shared computer.</p>
    </section>
  );
}
