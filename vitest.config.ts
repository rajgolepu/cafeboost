import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["src/test/e2e/**", "node_modules/**"],
    // Integration suites run against one local Postgres; hook cleanup under
    // full-suite parallelism can exceed the 10s default on a busy DB.
    hookTimeout: 60_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "https://esm.sh/@supabase/supabase-js@2.45.0": path.resolve(__dirname, "./node_modules/@supabase/supabase-js"),
    },
  },
});
