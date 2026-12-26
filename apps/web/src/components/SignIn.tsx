import type { AuthResponse } from "@postbox/shared";
import { type FormEvent, useState } from "react";
import { api } from "../api";
import { DevOutbox } from "./DevOutbox";

export function SignIn({ onSignedIn }: { onSignedIn: (auth: AuthResponse) => void }) {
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
    <div className="signin">
      <div className="card">
        <h1>Postbox</h1>
        <p className="muted">Chat with anyone using just their email. No phone number needed.</p>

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
            <button disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>
          </form>
        ) : (
          <form onSubmit={submitCode}>
            <label htmlFor="code">Enter the 6 digit code sent to {email}</label>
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
            <button disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Sign in"}</button>
            <button type="button" className="link" onClick={() => setStep("email")}>
              Use a different email
            </button>
          </form>
        )}
        {error && <p className="error">{error}</p>}
      </div>
      <DevOutbox email={step === "code" ? email.trim().toLowerCase() : undefined} />
    </div>
  );
}
