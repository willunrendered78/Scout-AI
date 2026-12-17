import { useState } from "react";
import { api } from "../api";
import { LogoMark } from "../components/icons";
import { Button, Card, ErrorState, Field, Spinner, inputClass } from "../components/ui";

export default function SignIn() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.signIn(username.trim(), password);
      // On success the auth store flips and App renders the workspace.
    } catch (err) {
      setError(err);
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center gap-3.5">
          <LogoMark size={46} />
          <span className="text-[28px] font-extrabold tracking-tight">ScoutAI</span>
        </div>
        <Card className="p-6">
          <h1 className="text-3xl font-extrabold tracking-tight">Sign in</h1>
          <p className="mt-2 text-[15px] text-soft">Use your ScoutAI account to see your saved prospects.</p>
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <Field label="Username" htmlFor="username">
              <input
                id="username"
                className={inputClass}
                autoComplete="username"
                autoCapitalize="none"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </Field>
            <Field label="Password" htmlFor="password">
              <input
                id="password"
                type="password"
                className={inputClass}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {error ? <ErrorState title="Couldn't sign in" error={error} /> : null}
            <Button type="submit" variant="primary" className="w-full" disabled={busy}>
              {busy ? <Spinner /> : null} {busy ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
