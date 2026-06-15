import { useEffect, useState } from "react";

export type Theme = "light" | "dark" | "system";
const STORAGE_KEY = "cafeboost:theme";

function getSystemTheme(): "light" | "dark" {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme: Theme) {
  const resolved = theme === "system" ? getSystemTheme() : theme;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  // Keep the <meta name="theme-color"> in sync for the address bar / status bar
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", resolved === "dark" ? "#191511" : "#fcfcfb");
  }
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(() => {
    try {
      // "system" is the implicit default — we DON'T persist it. The absence
      // of the storage key means "follow device". Only light/dark are persisted,
      // because those are explicit user overrides.
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
      return "system";
    } catch {
      return "system";
    }
  });

  useEffect(() => {
    applyTheme(theme);
    try {
      if (theme === "system") {
        // Clear any previous explicit choice so device preference wins.
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, theme);
      }
    } catch { /* storage unavailable */ }
  }, [theme]);

  // Listen for OS-level theme changes when in "system" mode
  useEffect(() => {
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => applyTheme("system");
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [theme]);

  const setTheme = (t: Theme) => setThemeState(t);
  const toggle = () => setThemeState((prev) => {
    // toggle between explicit light and dark (skipping system) — that's what
    // most users expect from a "click to swap" button.
    const resolved = prev === "system" ? getSystemTheme() : prev;
    return resolved === "dark" ? "light" : "dark";
  });

  return { theme, setTheme, toggle };
}

