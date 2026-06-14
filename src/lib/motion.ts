/**
 * CafeBoost Motion System
 * Shared spring configs, easing curves, and variants for Framer Motion.
 * Inspired by Linear, Vercel, Stripe — spring physics over ease curves.
 */
import type { Transition, Variants } from "framer-motion";

// ─── Easing curves ───────────────────────────────────────────────────────────
export const EASE = {
  // Standard ease-out cubic, smooth deceleration
  out: [0.16, 1, 0.3, 1] as [number, number, number, number],
  // Ease-in-out, symmetric
  inOut: [0.65, 0, 0.35, 1] as [number, number, number, number],
  // Strong ease-out (snappy entrance)
  outQuart: [0.25, 1, 0.5, 1] as [number, number, number, number],
  // Linear, for continuous animations
  linear: [0, 0, 1, 1] as [number, number, number, number],
} as const;

// ─── Spring presets ──────────────────────────────────────────────────────────
export const SPRING = {
  // Subtle, premium feel — most UI elements
  gentle: { type: "spring", stiffness: 120, damping: 20, mass: 0.8 } as Transition,
  // Default for cards, panels
  default: { type: "spring", stiffness: 260, damping: 26, mass: 1 } as Transition,
  // Snappy — buttons, toggles
  snappy: { type: "spring", stiffness: 400, damping: 30, mass: 0.6 } as Transition,
  // Bouncy — playful entries
  bouncy: { type: "spring", stiffness: 320, damping: 18, mass: 0.8 } as Transition,
  // Soft — large surfaces, modals
  soft: { type: "spring", stiffness: 80, damping: 24, mass: 1.2 } as Transition,
} as const;

// ─── Duration presets (for tween) ────────────────────────────────────────────
export const DURATION = {
  instant: 0.08,
  fast: 0.15,
  base: 0.25,
  slow: 0.4,
  slower: 0.6,
} as const;

// ─── Variant library ─────────────────────────────────────────────────────────
// Fade in from below — most common entrance
export const fadeUp: Variants = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0, transition: { ...SPRING.gentle } },
  exit: { opacity: 0, y: 8, transition: { duration: DURATION.fast, ease: EASE.out } },
};

// Fade in with slight scale — for cards, modals
export const fadeScale: Variants = {
  initial: { opacity: 0, scale: 0.96 },
  animate: { opacity: 1, scale: 1, transition: { ...SPRING.default } },
  exit: { opacity: 0, scale: 0.97, transition: { duration: DURATION.fast, ease: EASE.out } },
};

// Pure fade — for backgrounds, overlays
export const fade: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: DURATION.base, ease: EASE.out } },
  exit: { opacity: 0, transition: { duration: DURATION.fast, ease: EASE.out } },
};

// Slide in from left — for side panels, drawers
export const slideRight: Variants = {
  initial: { opacity: 0, x: -24 },
  animate: { opacity: 1, x: 0, transition: { ...SPRING.soft } },
  exit: { opacity: 0, x: -16, transition: { duration: DURATION.fast, ease: EASE.out } },
};

// Slide in from right — for toasts, side panels
export const slideLeft: Variants = {
  initial: { opacity: 0, x: 24 },
  animate: { opacity: 1, x: 0, transition: { ...SPRING.soft } },
  exit: { opacity: 0, x: 16, transition: { duration: DURATION.fast, ease: EASE.out } },
};

// Slide from top — for toasts, banners
export const slideDown: Variants = {
  initial: { opacity: 0, y: -16 },
  animate: { opacity: 1, y: 0, transition: { ...SPRING.snappy } },
  exit: { opacity: 0, y: -8, transition: { duration: DURATION.fast, ease: EASE.out } },
};

// Slide from bottom — for bottom sheets, mobile menus
export const slideUp: Variants = {
  initial: { opacity: 0, y: 24 },
  animate: { opacity: 1, y: 0, transition: { ...SPRING.soft } },
  exit: { opacity: 0, y: 16, transition: { duration: DURATION.fast, ease: EASE.out } },
};

// ─── Stagger containers ──────────────────────────────────────────────────────
export const staggerContainer = (stagger = 0.06, delayChildren = 0.05): Variants => ({
  initial: {},
  animate: {
    transition: { staggerChildren: stagger, delayChildren },
  },
  exit: {
    transition: { staggerChildren: stagger / 2, staggerDirection: -1 },
  },
});

// Faster stagger for many items
export const staggerFast: Variants = staggerContainer(0.04, 0.02);
// Default stagger
export const staggerDefault: Variants = staggerContainer(0.07, 0.08);
// Slow, dramatic stagger for hero sections
export const staggerHero: Variants = staggerContainer(0.1, 0.15);

// ─── Press / hover presets (for `whileHover`, `whileTap`) ─────────────────────
export const HOVER_LIFT = {
  y: -2,
  transition: { ...SPRING.snappy },
} as const;

export const TAP_SCALE = {
  scale: 0.97,
  transition: { ...SPRING.snappy },
} as const;

export const HOVER_SCALE = {
  scale: 1.02,
  transition: { ...SPRING.snappy },
} as const;

// ─── Page transition variants ────────────────────────────────────────────────
export const pageVariants: Variants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: DURATION.base, ease: EASE.out } },
  exit: { opacity: 0, y: -4, transition: { duration: DURATION.fast, ease: EASE.out } },
};

// ─── Reveal on scroll (viewport-based) ───────────────────────────────────────
export const revealVariants: Variants = {
  hidden: { opacity: 0, y: 24 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { ...SPRING.gentle, duration: 0.6 },
  },
};

// ─── Counter animation helper (for animated number transitions) ──────────────
export const counterTransition: Transition = {
  type: "tween",
  ease: EASE.outQuart,
  duration: 1.2,
};

// ─── Reduced motion check ────────────────────────────────────────────────────
export const prefersReducedMotion = (): boolean => {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};
