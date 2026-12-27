import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";
import { identity, identityPath } from "./scripts/tauri-dev-identity.mjs";

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: "lumina-dev-identity",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url !== identityPath) return next();
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Cache-Control", "no-store");
        response.end(JSON.stringify({ identity }));
      });
    },
  }],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Cache React independently across application updates.
  build: {
    rollupOptions: {
      output: { manualChunks: { react: ["react", "react-dom/client"] } },
    },
  },
  clearScreen: false,
  server: {
    strictPort: true,
    host: "127.0.0.1",
  },
});
