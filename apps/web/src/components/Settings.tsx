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
  const [username, setUsername] = useState(me.username ?? "");
  const [usernameMsg, setUsernameMsg] = useState<{ ok: boolean; text: string } | null>(null);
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

  async function saveUsername(e: FormEvent) {
    e.preventDefault();
    setUsernameMsg(null);
    try {
      const user = await api.setUsername(username);
      onUpdated(user);
      setUsernameMsg({ ok: true, text: `You're now @${user.username}.` });
    } catch (err) {
      setUsernameMsg({ ok: false, text: (err as Error).message });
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

      <form onSubmit={saveUsername}>
        <label htmlFor="settings-username">Username</label>
        <div className="row">
          <div className="at-input">
            <span>@</span>
            <input
              id="settings-username"
              maxLength={20}
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/^@/, ""))}
            />
          </div>
          <button disabled={username.length < 3 || username === me.username}>Save</button>
        </div>
        {usernameMsg && <p className={usernameMsg.ok ? "muted small" : "error"}>{usernameMsg.text}</p>}
        <p className="muted small">Your email ({me.email}) is private and only used to sign in.</p>
      </form>

      <h3>Email</h3>
      <label htmlFor="settings-digest">Email me about unread messages while I'm away</label>
      <select
        id="settings-digest"
        value={me.emailDigest ?? "hourly"}
        onChange={(e) => {
          const emailDigest = e.target.value as "off" | "hourly" | "daily";
          void api.setNotifications(emailDigest).then(onUpdated);
        }}
      >
        <option value="hourly">At most once an hour</option>
        <option value="daily">Once a day</option>
        <option value="off">Never</option>
      </select>
      <p className="muted small">Only when you've been away for 30 minutes, and never about messages you've read.</p>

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
