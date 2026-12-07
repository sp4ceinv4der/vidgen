import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // `npm run ui:dev` serves the interface with reloading; the API stays on its own server.
  server: { proxy: { "/api": "http://127.0.0.1:4310" } },
});
