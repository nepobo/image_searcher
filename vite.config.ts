/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // Browser calls /api and /photos on the vite origin; forward them to
    // the local downloader server (node server/index.mjs 8790 — port 8787
    // is taken by hermes-webui on this machine).
    proxy: {
      "/api": "http://127.0.0.1:8790",
      "/photos": "http://127.0.0.1:8790",
    },
  },
  test: {
    // Storage tests run against fake-indexeddb; no DOM needed.
    environment: "node",
    // Required for @testing-library/react auto-cleanup between tests.
    globals: true,
    // jsdom 31 + vitest ships a broken localStorage; polyfill repairs it.
    setupFiles: ["./src/polyfill-localstorage.ts"],
  },
});
