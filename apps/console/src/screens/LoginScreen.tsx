import { type FormEvent, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { loginErrorMessage, submitLogin } from "../auth/flow";
import { en } from "../i18n/en";

// Login local (KAN-16 fase B, contrato do KAN-75). Sem login pelo GitHub.
export default function LoginScreen() {
  const { Alert, Button, Card, Input } = window.HiveUI;
  const t = en.login;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!username || !password) {
      setError(t.missingFields);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      navigate(await submitLogin(username, password, next), { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err));
      setPassword("");
      setSubmitting(false);
    }
  }

  return (
    <main
      style={{
        display: "flex",
        justifyContent: "center",
        alignItems: "flex-start",
        paddingTop: "10vh",
      }}
    >
      <div style={{ width: "100%", maxWidth: "400px" }}>
        <h1 className="hv-text-h1" style={{ marginBottom: "var(--space-5)" }}>
          {en.app.productName}
        </h1>
        <Card title={t.title}>
          <form
            onSubmit={onSubmit}
            noValidate
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-4)",
            }}
          >
            <p>{next ? t.sessionExpired : t.intro}</p>
            {error && (
              <div role="alert">
                <Alert tone="danger">{error}</Alert>
              </div>
            )}
            <Input
              label={t.username}
              name="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.currentTarget.value)}
              required
            />
            <Input
              label={t.password}
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              required
            />
            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              disabled={submitting}
            >
              {submitting ? t.submitting : t.submit}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
