import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Em desenvolvimento o Vite repassa a API para o backend local, mantendo a
// mesma origem (cookie SameSite=Strict, sem CORS) — docs/console-spec.md §5.
const API_TARGET = "http://127.0.0.1:3000";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": { target: API_TARGET },
      "/auth": { target: API_TARGET },
    },
  },
});
