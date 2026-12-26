"use client";

import { useState, type FormEvent } from "react";
import { AppShell } from "../_components/AppShell";
import { ApiError, api } from "../_components/api";

export default function WorkspacesPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ workspaceId: string; name: string; ownerEmail: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError(null);
    setCreated(null);
    try {
      const workspace = await api.createWorkspace({ name, email, password });
      setCreated(workspace);
      setName("");
      setEmail("");
      setPassword("");
      form.reset();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create the workspace.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <header className="hero-header">
        <div className="hero-title-group">
          <span className="hero-badge-icon"><span aria-hidden="true">⌂</span></span>
          <div>
            <h1>Set up a customer workspace</h1>
            <p className="hero-subtitle">Create a private space and owner account for a new customer.</p>
          </div>
        </div>
      </header>

      <section className="workspace-setup panel" aria-labelledby="workspace-form-heading">
        <div className="workspace-setup-copy">
          <h2 id="workspace-form-heading">New workspace</h2>
          <p className="muted">Documents and reviews stay scoped to this customer’s workspace.</p>
        </div>
        <form className="workspace-form" onSubmit={submit}>
          <label className="field" htmlFor="workspace-name">Customer or team name
            <input id="workspace-name" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={120} required />
          </label>
          <label className="field" htmlFor="workspace-email">Owner email
            <input id="workspace-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label className="field" htmlFor="workspace-password">Temporary password
            <input id="workspace-password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} required />
          </label>
          <p className="muted workspace-hint">Use at least 12 characters, then share the credentials with the customer through a secure channel.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" className="primary" disabled={busy}>{busy ? "Creating…" : "Create workspace"}</button>
        </form>
        {created && <div className="banner banner-info workspace-created" role="status">
          <strong>{created.name} is ready.</strong>
          <span>Owner: {created.ownerEmail}</span>
          <span className="muted">Workspace ID: {created.workspaceId}</span>
        </div>}
      </section>
    </AppShell>
  );
}
