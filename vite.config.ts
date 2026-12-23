import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
