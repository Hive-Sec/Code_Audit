import {
  type RouteObject,
  createBrowserRouter,
  redirect,
  useParams,
  useRouteError,
} from "react-router";
import App from "./App";
import { SESSION_ROUTE_ID, requireSession } from "./auth/session";
import { en } from "./i18n/en";
import { sampleCompletedJob, sampleRunningJob } from "./mock/job-sample";
import ChangePasswordScreen from "./screens/ChangePasswordScreen";
import FindingsScreen from "./screens/FindingsScreen";
import JobExecutionScreen from "./screens/JobExecutionScreen";
import JobHistoryScreen from "./screens/JobHistoryScreen";
import JobLayout from "./screens/JobLayout";
import LoginScreen from "./screens/LoginScreen";
import NotFoundScreen from "./screens/NotFoundScreen";
import ReportScreen from "./screens/ReportScreen";
import RepositoriesScreen from "./screens/RepositoriesScreen";
import ScanSetupScreen from "./screens/ScanSetupScreen";

// Rotas por URL (docs/console-spec.md §5). Repositórios, jobs, findings e
// relatório ainda usam dados demonstrativos (fases C–E ligam à API).

// Escolhe o exemplo pelo id da URL: o job concluído do histórico abre sem
// "ao vivo"; qualquer outro id mostra o exemplo em execução.
function JobExecutionRoute() {
  const { id } = useParams();
  return (
    <JobExecutionScreen
      data={
        id === sampleCompletedJob.job.id ? sampleCompletedJob : sampleRunningJob
      }
    />
  );
}

function RouteError() {
  const error = useRouteError();
  // Detalhe só no console do navegador; a tela mostra mensagem genérica.
  console.error(error);
  const { Alert } = window.HiveUI;
  return (
    <div style={{ padding: "var(--space-6)" }}>
      <Alert tone="danger" title={en.app.unexpectedError}>
        <a href="/repos">{en.notFound.back}</a>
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
      { index: true, loader: () => redirect("/repos") },
      { path: "change-password", element: <ChangePasswordScreen /> },
      { path: "repos", element: <RepositoriesScreen /> },
      { path: "repos/:id/review", element: <ScanSetupScreen /> },
      { path: "jobs", element: <JobHistoryScreen /> },
      {
        path: "jobs/:id",
        element: <JobLayout />,
        children: [
          { index: true, element: <JobExecutionRoute /> },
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
