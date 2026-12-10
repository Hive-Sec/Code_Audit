import { useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { type Me, logout } from "./api/client";
import { useSessionUser } from "./auth/session";
import { en } from "./i18n/en";

// Layout das rotas autenticadas: cabeçalho, menu, banner de senha padrão e o
// conteúdo da rota. A leitura de window.HiveUI fica DENTRO do componente:
// main.tsx importa este módulo estaticamente, antes de o bundle.js carregar.

export function showsDefaultPasswordBanner(
  user: Pick<Me, "role" | "defaultPasswordInUse">,
): boolean {
  return user.role === "admin" && user.defaultPasswordInUse;
}

const NAV_ITEMS = [
  { to: "/projects", label: en.nav.projects },
  { to: "/jobs", label: en.nav.jobs },
] as const;

export default function App() {
  const { Alert, Button } = window.HiveUI;
  const user = useSessionUser();
  const navigate = useNavigate();
  const [theme, setTheme] = useState<"dark" | "light">(
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  const [loggingOut, setLoggingOut] = useState(false);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }

  async function onLogout() {
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      // Sessão já expirada ou CSRF ausente: o servidor não tem o que revogar;
      // o destino é o mesmo.
    }
    navigate("/login", { replace: true });
  }

  return (
    <div
      style={{
        background: "var(--bg)",
        color: "var(--ink)",
        minHeight: "100vh",
        padding: "var(--space-6)",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "var(--space-6)",
          flexWrap: "wrap",
          gap: "var(--space-3)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-5)",
            flexWrap: "wrap",
          }}
        >
          <h1 className="hv-text-h1" style={{ margin: 0 }}>
            <Link
              to="/projects"
              style={{ color: "inherit", textDecoration: "none" }}
            >
              {en.app.productName}
            </Link>
          </h1>
          <nav aria-label={en.nav.label}>
            <ul
              style={{
                display: "flex",
                gap: "var(--space-4)",
                listStyle: "none",
                margin: 0,
                padding: 0,
              }}
            >
              {NAV_ITEMS.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    style={({ isActive }) => ({
                      color: "var(--ink)",
                      fontWeight: isActive ? 700 : 400,
                      textDecoration: isActive ? "underline" : "none",
                    })}
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-3)",
            flexWrap: "wrap",
          }}
        >
          <span>
            {en.nav.signedInAs} <strong>{user.username}</strong>
          </span>
          <Button variant="secondary" onClick={toggleTheme}>
            {theme === "dark" ? en.nav.lightTheme : en.nav.darkTheme}
          </Button>
          <Button
            variant="ghost"
            onClick={onLogout}
            disabled={loggingOut}
            loading={loggingOut}
          >
            {en.nav.logout}
          </Button>
        </div>
      </header>

      {showsDefaultPasswordBanner(user) && (
        <div style={{ marginBottom: "var(--space-5)" }}>
          <Alert tone="warning" title={en.banner.defaultPassword}>
            <Link to="/change-password">{en.banner.changeIt}</Link>
          </Alert>
        </div>
      )}

      <main>
        <Outlet />
      </main>
    </div>
  );
}
