import { beforeAll, afterAll } from "vitest";
import "@testing-library/jest-dom";

// Mock window.matchMedia
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// Mock crypto.randomUUID for browsers without it
if (!globalThis.crypto) {
  globalThis.crypto = {} as Crypto;
}
if (!globalThis.crypto.randomUUID) {
  // 5 dash-separated segments — matches the UUID template type while
  // staying recognizably synthetic in logs.
  globalThis.crypto.randomUUID = () =>
    `test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${Math.random()
      .toString(36)
      .slice(2, 6)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Mock import.meta.env for tests
if (!(import.meta as unknown as { env: Record<string, string> }).env) {
  (import.meta as unknown as { env: Record<string, string> }).env = {
    VITE_SUPABASE_URL: "http://127.0.0.1:54321",
    VITE_SUPABASE_PUBLISHABLE_KEY: "test-key",
    VITE_ENVIRONMENT: "test",
  };
}

// Suppress console errors in tests (optional - can remove to see actual errors)
const originalError = console.error;
beforeAll(() => {
  console.error = (...args: unknown[]) => {
    if (
      typeof args[0] === "string" &&
      args[0].includes("Warning: ReactDOM.render is no longer supported")
    ) {
      return;
    }
    originalError.call(console, ...args);
  };
});

afterAll(() => {
  console.error = originalError;
});
