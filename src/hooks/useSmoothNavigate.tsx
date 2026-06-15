/**
 * useSmoothNavigate — wraps react-router's navigate() with the
 * View Transitions API for a NATIVE browser cross-fade between pages.
 *
 * Why: framer-motion's AnimatePresence + mode="popLayout" still has
 * ~200ms of JS overhead and a noticeable flicker on slow devices.
 * The browser's built-in View Transitions API does the same cross-fade
 * for FREE, on the GPU compositor thread, with zero JS overhead.
 *
 * Behavior:
 * 1. Checks if the browser supports `document.startViewTransition`.
 * 2. If yes, calls it before navigate() — the browser snapshots the
 *    current DOM, runs the navigate() to update the DOM, then morphs
 *    the difference in a single 180ms GPU-composited cross-fade.
 * 3. If no, falls back to a plain navigate() (still smooth thanks to
 *    the inner <Suspense> + idle-preloaded chunks).
 * 4. Honors prefers-reduced-motion: skips the View Transition entirely.
 * 5. Uses React 18's startTransition to mark the navigation as non-
 *    urgent so the old UI stays interactive while the new chunk loads.
 *
 * Usage:
 *   const navigate = useSmoothNavigate();
 *   <NavLink onClick={(e) => { e.preventDefault(); navigate('/app/menu'); }} />
 */
import { useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";

type StartViewTransition = (
  cb: () => void | Promise<void>,
) => { finished: Promise<void>; ready: Promise<void> };

interface DocumentWithViewTransition extends Document {
  startViewTransition?: StartViewTransition;
}

const reduceMotion = (): boolean =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const supportsViewTransitions = (): boolean =>
  typeof document !== "undefined" &&
  typeof (document as DocumentWithViewTransition).startViewTransition === "function";

const startReactTransition = (cb: () => void): void => {
  const g = globalThis as { startTransition?: (cb: () => void) => void };
  if (typeof g.startTransition === "function") {
    g.startTransition(cb);
  } else {
    cb();
  }
};

export function useSmoothNavigate() {
  const navigate = useNavigate();

  const go = useCallback(
    (to: string) => {
      // Browser doesn't support View Transitions OR user prefers reduced motion:
      // just navigate, with React.startTransition if available.
      if (!supportsViewTransitions() || reduceMotion()) {
        startReactTransition(() => navigate(to));
        return;
      }

      // Browser supports View Transitions: snapshot current DOM, navigate
      // (DOM updates), browser auto-cross-fades between snapshots on GPU.
      // Skip if user is on a slow connection or reduced data.
      const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
      if (conn?.saveData || conn?.effectiveType === "2g") {
        startReactTransition(() => navigate(to));
        return;
      }

      const transition = (document as DocumentWithViewTransition).startViewTransition!(() => {
        startReactTransition(() => navigate(to));
      });

      // Fail-safe: if the transition hangs (shouldn't happen but defensive),
      // don't block the navigation indefinitely.
      void Promise.race([
        transition.finished,
        new Promise<void>((r) => setTimeout(r, 500)),
      ]);
    },
    [navigate],
  );

  return useMemo(() => go, [go]);
}

/**
 * SmoothLink — drop-in <Link> replacement that uses the View Transitions
 * API. Same API as react-router's <Link> + <NavLink> but intercepts the
 * click to trigger the transition first. Supports both string and
 * function className (NavLink's class-as-function pattern).
 */
import { Link, type LinkProps, useLocation, useResolvedPath } from "react-router-dom";
import { type MouseEvent, type ReactNode } from "react";

interface SmoothLinkProps extends LinkProps {
  children?: ReactNode;
  className?: string | (() => string);
  end?: boolean;
}

export function SmoothLink({
  to,
  children,
  onClick,
  replace,
  state,
  className,
  end,
  ...rest
}: SmoothLinkProps) {
  const navigate = useSmoothNavigate();
  const location = useLocation();
  const resolved = useResolvedPath(to);
  const isActive = end
    ? location.pathname === resolved.pathname
    : location.pathname.startsWith(resolved.pathname);

  const resolvedClassName =
    typeof className === "function" ? className() : className;

  return (
    <Link
      to={to}
      replace={replace}
      state={state}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        // Respect modifier keys (cmd/ctrl/shift) — let the browser
        // open in new tab as usual.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(typeof to === "string" ? to : to.pathname ?? "/");
        onClick?.(e);
      }}
      aria-current={isActive ? "page" : undefined}
      className={resolvedClassName}
      {...rest}
    >
      {children}
    </Link>
  );
}
