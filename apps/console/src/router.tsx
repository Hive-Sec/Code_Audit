import {
  type RouteObject,
  createBrowserRouter,
  redirect,
  useRouteError,
} from "react-router";
import App from "./App";
import { SESSION_ROUTE_ID, requireSession } from "./auth/session";
import { en } from "./i18n/en";
import ChangePasswordScreen from "./screens/ChangePasswordScreen";
import FindingsScreen from "./screens/FindingsScreen";
import JobExecutionScreen from "./screens/JobExecutionScreen";
import JobHistoryScreen from "./screens/JobHistoryScreen";
import JobLayout from "./screens/JobLayout";
import LoginScreen from "./screens/LoginScreen";
import NotFoundScreen from "./screens/NotFoundScreen";
import ProjectsScreen from "./screens/ProjectsScreen";
import ReportScreen from "./screens/ReportScreen";
import ScanSetupScreen from "./screens/ScanSetupScreen";

// Rotas por URL (docs/console-spec.md §5). Projetos, Review e histórico leem
// a API (fase C); /jobs/:id lê o job sem SSE (fase D); findings e relatório
// ainda usam dados demonstrativos (fase E).

/** URL antiga `/repos` → `/projects`, mantendo a busca (links salvos). */
export function legacyReposRedirect({ request }: { request: Request }) {
  const url = new URL(request.url);
  return redirect(`/projects${url.search}`);
}

function RouteError() {
  const error = useRouteError();
  // Detalhe só no console do navegador; a tela mostra mensagem genérica.
  console.error(error);
  const { Alert } = window.HiveUI;
  return (
    <div style={{ padding: "var(--space-6)" }}>
      <Alert tone="danger" title={en.app.unexpectedError}>
        <a href="/projects">{en.notFound.back}</a>
      </Alert>
    </div>
  );
}

// Vitrine do design system só existe em desenvolvimento; o import dinâmico
// some do bundle de produção porque import.meta.env.DEV vira `false`.
const devRoutes: RouteObject[] = import.meta.env.DEV
  ? [
      {
        path: "dev/design",
        lazy: async () => ({
          Component: (await import("./screens/DesignSystemScreen")).default,
        }),
      },
    ]
  : [];

export const routes: RouteObject[] = [
  { path: "/login", element: <LoginScreen />, errorElement: <RouteError /> },
  {
    id: SESSION_ROUTE_ID,
    path: "/",
    element: <App />,
    loader: requireSession,
    errorElement: <RouteError />,
    children: [
      { index: true, loader: () => redirect("/projects") },
      { path: "change-password", element: <ChangePasswordScreen /> },
      { path: "projects", element: <ProjectsScreen /> },
      { path: "projects/:name/review", element: <ScanSetupScreen /> },
      { path: "repos", loader: legacyReposRedirect },
      { path: "repos/*", loader: legacyReposRedirect },
      { path: "jobs", element: <JobHistoryScreen /> },
      {
        path: "jobs/:id",
        element: <JobLayout />,
        children: [
          { index: true, element: <JobExecutionScreen /> },
          { path: "findings", element: <FindingsScreen /> },
          { path: "report", element: <ReportScreen /> },
        ],
      },
      ...devRoutes,
      { path: "*", element: <NotFoundScreen /> },
    ],
  },
];

export function createRouter() {
  return createBrowserRouter(routes);
}
