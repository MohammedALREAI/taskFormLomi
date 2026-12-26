"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "../_components/Icon";
import { ApiError, api } from "../_components/api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(email, password);
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? "That password did not match." : err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-panel" aria-labelledby="login-heading">
        <div className="login-brand"><span className="brand-mark"><Icon name="logo" size={20} /></span><span>LomiLabs</span></div>
        <div className="login-heading-icon"><Icon name="documents" size={23} /></div>
        <h1 id="login-heading">Sign in to document review</h1>
        <p className="muted">Enter your team password to access documents and reviews.</p>
        <form className="login-form" onSubmit={submit}>
          <label className="field" htmlFor="team-email">Work email</label>
          <input
            id="team-email"
            name="email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoFocus
          />
          <label className="field" htmlFor="team-password">Team password</label>
          <input
            id="team-password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={busy || email.length === 0 || password.length === 0}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}
