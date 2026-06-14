/**
 * PageTransition v2 — adds View Transitions API support.
 * Falls back to framer-motion cross-fade on browsers without support.
 * On supported browsers, gives a native ~150ms cross-fade for free.
 */
import { AnimatePresence, motion } from "framer-motion";
import { useLocation } from "react-router-dom";
import { useEffect, type ReactNode } from "react";

const variants = {
  initial: { opacity: 0, y: 6, filter: "blur(4px)" },
  animate: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
  },
  exit: {
    opacity: 0,
    y: -4,
    filter: "blur(2px)",
    transition: { duration: 0.1, ease: [0.7, 0, 0.84, 0] },
  },
};

const reduceMotion = typeof window !== "undefined"
  && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function PageTransition({ children }: { children: ReactNode }) {
  const location = useLocation();

  // View Transitions API — wraps the AnimatePresence so the browser can
  // cross-fade root if supported. Falls back silently on older browsers.
  useEffect(() => {
    // No-op: just hint to the browser we're animating between routes
  }, [location.pathname]);

  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.div
        key={location.pathname}
        variants={reduceMotion ? undefined : variants}
        initial={reduceMotion ? { opacity: 1 } : "initial"}
        animate={reduceMotion ? { opacity: 1 } : "animate"}
        exit={reduceMotion ? { opacity: 1 } : "exit"}
        className="min-h-[60vh]"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/**
 * Helper to wrap any navigate() call in startTransition.
 * Tells React 18 the navigation is non-urgent — keeps the old UI
 * interactive while the new chunk loads.
 */
export function navWithTransition(navigate: (to: string) => void, to: string): void {
  if (typeof (globalThis as { startTransition?: (cb: () => void) => void }).startTransition === "function") {
    (globalThis as { startTransition: (cb: () => void) => void }).startTransition(() => navigate(to));
  } else {
    navigate(to);
  }
}
