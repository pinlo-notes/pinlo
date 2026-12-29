import { resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Tauri controls the dev server, so the port is fixed and failures are loud
// rather than silently landing on a port the Rust side is not watching.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // The Rust side has its own watcher; double-watching target/ is a
      // measurable drag on rebuild time.
      ignored: ["**/src-tauri/**", "**/target/**"],
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // One entry point. The overlay and the drawer are native Win32 windows
    // drawn from Rust and have no HTML at all; focus
    // mode, the quick paper and the New note window are this same document
    // with a query on it (main.tsx).
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    // Half the cores, not one worker per core (two tests timed out under
    // load). These are jsdom renders timed in wall-clock seconds; with a
    // worker on every core, anything else running (a cargo build, a second
    // suite) left each worker a fraction of a core and the slowest tests
    // passed 5 s. Measured: three suites at once, 8 timeouts before, 0 after.
    maxWorkers: "50%",
  },
});
