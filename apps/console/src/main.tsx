import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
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
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  const container = document.getElementById("root");
  if (container)
    container.textContent = "Failed to load the HIVE design system.";
});
