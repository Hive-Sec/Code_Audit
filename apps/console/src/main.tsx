import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router";
import { loginPath, setUnauthorizedHandler } from "./api/client";
import { en } from "./i18n/en";
import { createRouter } from "./router";
import "./vendor/hive-ui/bundle.css";
import "./vendor/hive-ui/types";

// HiveUI é um script clássico que espera window.React já definido (contrato do
// design system: "ONE classic script assigning window.HiveUI; no import").
// Carregamos via <script> em vez de import estático para garantir essa ordem.
function loadClassicScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error(`failed to load ${src}`));
    document.head.appendChild(el);
  });
}

async function bootstrap() {
  window.React = React;
  await loadClassicScript("/vendor/hive-ui/bundle.js");

  const container = document.getElementById("root");
  if (!container) throw new Error("#root not found");
  // O roteador só é criado depois do bundle: os loaders/telas usam window.HiveUI.
  const router = createRouter();
  // 401 em chamada da API: navegação do próprio roteador (sem recarregar).
  setUnauthorizedHandler((next) => {
    void router.navigate(loginPath(next), { replace: true });
  });
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <RouterProvider router={router} />
    </React.StrictMode>,
  );
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  const container = document.getElementById("root");
  if (container) container.textContent = en.app.loadFailed;
});
