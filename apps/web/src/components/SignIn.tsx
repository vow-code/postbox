import type { AuthResponse } from "@postbox/shared";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { DevOutbox } from "./DevOutbox";

export function SignIn({
  onSignedIn,
}: {
  onSignedIn: (auth: AuthResponse) => void;
}) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.requestCode(email);
      setStep("code");
    });
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => onSignedIn(await api.verify(email, code)));
  };

  return (
    <main className="signin">
      <section className="signin-hero">
        <div className="logo">
          <img src="/icons/icon-192.png" alt="" />
          Postbox
        </div>
        <h1>Chat with just an email.</h1>
        <p>
          Start a chat or a group with anyone's email or @username. Your phone
          number stays yours.
        </p>
        <ul className="features">
          <li>
            <span>⚡</span>
            <span>
              Real-time messages, read ticks, typing and online status
            </span>
          </li>
          <li>
            <span>✨</span>
            <span>“Catch me up”: Claude summarises what you missed</span>
          </li>
          <li>
            <span>📎</span>
            <span>Photos and files, replies, reactions and search</span>
          </li>
          <li>
            <span>📬</span>
            <span>
              Away? Get an email digest and reply straight from your inbox
            </span>
          </li>
        </ul>
      </section>
      <div className="signin-side">
        <div className="card">
          <h2>
            {step === "email" ? "Sign in or sign up" : "Check your email"}
          </h2>
          <p className="muted small">
            {step === "email"
              ? "We'll email you a 6 digit code. No password needed."
              : `We sent a code to ${email}.`}
          </p>

          {step === "email" ? (
            <form onSubmit={submitEmail}>
              <label htmlFor="email">Your email</label>
              <input
                id="email"
                type="email"
                autoFocus
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <button disabled={busy}>
                {busy ? "Sending…" : "Email me a code"}
              </button>
            </form>
          ) : (
            <form onSubmit={submitCode}>
              <label htmlFor="code">6 digit code</label>
              <input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
              <button disabled={busy || code.length !== 6}>
                {busy ? "Checking…" : "Sign in"}
              </button>
              <button
                type="button"
                className="link"
                onClick={() => setStep("email")}
              >
                Use a different email
              </button>
            </form>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        <DevOutbox
          email={step === "code" ? email.trim().toLowerCase() : undefined}
        />
      </div>
    </main>
  );
}
