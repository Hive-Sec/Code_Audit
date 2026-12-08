import { type FormEvent, useState } from "react";
import { useNavigate, useRevalidator, useSearchParams } from "react-router";
import { changePassword } from "../api/client";
import {
  changePasswordErrorMessage,
  destinationAfterPasswordStep,
} from "../auth/flow";
import { en } from "../i18n/en";

// Troca de senha sugerida (modelo Grafana): "Skip" mantém a senha e segue em
// frente; o aviso volta no próximo login enquanto mustChangePassword for true.
export default function ChangePasswordScreen() {
  const { Alert, Button, Card, Input } = window.HiveUI;
  const t = en.changePassword;
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const [params] = useSearchParams();
  const destination = destinationAfterPasswordStep(params.get("next"));
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !next || !confirm) {
      setError(t.missingFields);
      return;
    }
    if (next !== confirm) {
      setError(t.mismatch);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await changePassword(current, next);
      // Recarrega /api/v1/me para o banner de senha padrão sumir.
      await revalidator.revalidate();
      navigate(destination, { replace: true });
    } catch (err) {
      setError(changePasswordErrorMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <div style={{ maxWidth: "480px" }}>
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
          <p>{t.intro}</p>
          {error && (
            <div role="alert">
              <Alert tone="danger">{error}</Alert>
            </div>
          )}
          <Input
            label={t.current}
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.currentTarget.value)}
            required
          />
          <Input
            label={t.next}
            name="newPassword"
            type="password"
            autoComplete="new-password"
            hint={t.hint}
            value={next}
            onChange={(e) => setNext(e.currentTarget.value)}
            required
          />
          <Input
            label={t.confirm}
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.currentTarget.value)}
            required
          />
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              disabled={submitting}
            >
              {submitting ? t.submitting : t.submit}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={submitting}
              onClick={() => navigate(destination, { replace: true })}
            >
              {t.skip}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
