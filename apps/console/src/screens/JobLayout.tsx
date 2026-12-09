import { NavLink, Outlet, useParams } from "react-router";
import { en } from "../i18n/en";

// Abas de um job (/jobs/:id, /findings, /report). Cada aba é uma URL própria,
// então recarregar a página e o botão voltar mantêm a seção aberta.
export default function JobLayout() {
  const { id = "" } = useParams();
  const base = `/jobs/${encodeURIComponent(id)}`;
  const tabs = [
    { to: base, label: en.jobTabs.stages, end: true },
    { to: `${base}/findings`, label: en.jobTabs.findings, end: false },
    { to: `${base}/report`, label: en.jobTabs.report, end: false },
  ];

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <nav aria-label={en.jobTabs.label}>
        <ul
          style={{
            display: "flex",
            gap: "var(--space-4)",
            listStyle: "none",
            margin: 0,
            padding: 0,
          }}
        >
          {tabs.map((tab) => (
            <li key={tab.to}>
              <NavLink
                to={tab.to}
                end={tab.end}
                style={({ isActive }) => ({
                  fontWeight: isActive ? 700 : 400,
                  textDecoration: isActive ? "underline" : "none",
                  color: "var(--ink)",
                })}
              >
                {tab.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Outlet />
    </div>
  );
}
