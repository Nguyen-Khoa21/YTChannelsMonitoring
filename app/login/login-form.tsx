"use client";

import { type FormEvent, useState } from "react";

export function LoginForm() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (response.ok) {
        window.location.assign("/");
        return;
      }
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? "Couldn't sign in. Try again.");
    } catch {
      setError("Couldn't reach the dashboard. Check your connection.");
    }
    setPending(false);
  }

  return (
    <form onSubmit={submit} method="post">
      <label htmlFor="password">Password</label>
      <input
        id="password"
        name="password"
        type="password"
        className="field"
        autoComplete="current-password"
        aria-describedby={error ? "login-error" : undefined}
        aria-invalid={error ? true : undefined}
        autoFocus
        required
      />
      {error && (
        <p id="login-error" className="error-text" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="button button-primary" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
