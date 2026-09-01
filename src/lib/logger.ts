import * as Sentry from "@sentry/react";

/**
 * Structured client logging.
 *
 * - Dev: everything goes to the console (fast local feedback).
 * - Prod: errors/warnings still hit the console (browser devtools, some
 *   monitoring crawls) AND are forwarded to Sentry with a scope tag.
 * - `info` is dev-only noise and never sent to Sentry.
 *
 * Sentry itself is only initialised when VITE_SENTRY_DSN is set; when it
 * isn't, captureException/captureMessage are safe no-ops.
 */

type Level = "info" | "warn" | "error";

function forward(level: Exclude<Level, "info">, scope: string, message: string, error?: unknown) {
  const extra = { scope };
  if (error instanceof Error) {
    Sentry.captureException(error, { tags: { scope }, extra });
  } else {
    const description = error === undefined ? message : `${message}: ${String(error)}`;
    Sentry.captureMessage(description, { level, tags: { scope }, extra });
  }
}

function emit(level: Level, scope: string, message: string, error?: unknown) {
  const line = `[${scope}] ${message}`;
  if (level === "error") console.error(line, error ?? "");
  else if (level === "warn") console.warn(line, error ?? "");
  else if (import.meta.env.DEV) console.info(line, error ?? "");

  if (!import.meta.env.DEV && (level === "error" || level === "warn")) {
    forward(level, scope, message, error);
  }
}

export const logger = {
  info: (scope: string, message: string, error?: unknown) => emit("info", scope, message, error),
  warn: (scope: string, message: string, error?: unknown) => emit("warn", scope, message, error),
  error: (scope: string, message: string, error?: unknown) => emit("error", scope, message, error),
};
