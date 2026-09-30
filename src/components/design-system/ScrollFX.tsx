/**
 * ScrollFX — scroll-driven choreography for the landing pages.
 * "Modern fluid" layer: page progress hairline, hero recede-on-scroll,
 * gentle parallax drift, scroll-drawn connectors. Every effect is
 * transform/opacity only (compositor-friendly — see the blur/lag lessons
 * in index.css) and all of it goes static under prefers-reduced-motion.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useMotionValue, useScroll, useSpring, useTransform } from "framer-motion";
import { prefersReducedMotion } from "@/lib/motion";

/** Top-of-page scroll progress hairline. Fixed above the sticky header
 *  (z-60 > header z-50), pointer-transparent, accent gradient. */
export function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 140, damping: 30, mass: 0.4 });

  if (prefersReducedMotion()) return null;

  return (
    <motion.div
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 h-[3px] z-[60] origin-left pointer-events-none"
      style={{
        scaleX,
        background: "linear-gradient(90deg, hsl(var(--accent)) 0%, hsl(28 80% 50%) 100%)",
      }}
    />
  );
}

/** Hero exit choreography: the hero visual recedes subtly as the visitor
 *  scrolls into the page (scale down, drift up, fade a little). Mapped to
 *  absolute page scroll [0 → 700px] so the identity state at load is
 *  deterministic regardless of where the element sits in the hero. */
export function HeroScrub({ children, className }: { children: ReactNode; className?: string }) {
  const { scrollY } = useScroll();
  const progress = useTransform(scrollY, [0, 700], [0, 1], { clamp: true });
  const scale = useTransform(progress, [0, 1], [1, 0.96]);
  const y = useTransform(progress, [0, 1], [0, -48]);
  const opacity = useTransform(progress, [0, 1], [1, 0.65]);

  if (prefersReducedMotion()) return <div className={className}>{children}</div>;

  return (
    <motion.div className={className} style={{ scale, y, opacity, willChange: "transform" }}>
      {children}
    </motion.div>
  );
}

/** Gentle parallax drift. The element travels `±distance × speed` pixels
 *  between entering and leaving the viewport. Symmetric range ⇒ an element
 *  centered in the viewport at load sits at identity (y = 0), so wrapping
 *  already-visible content never jumps. */
export function Parallax({
  children,
  className,
  speed = 0.15,
  distance = 56,
}: {
  children: ReactNode;
  className?: string;
  speed?: number;
  distance?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start end", "end start"],
  });
  const px = distance * speed;
  const y = useTransform(scrollYProgress, [0, 1], [px, -px]);

  if (prefersReducedMotion()) return <div className={className}>{children}</div>;

  return (
    <motion.div ref={ref} className={className} style={{ y }}>
      {children}
    </motion.div>
  );
}

/** Connector line that draws itself as the section scrolls into view.
 *  Render behind step badges (place BEFORE the grid in the DOM; the grid
 *  paints above it). Desktop-only by default — the vertical mobile layout
 *  has no meaningful line between centered badges. */
export function DrawLine({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start 0.92", "start 0.45"],
  });
  const pathLength = useSpring(scrollYProgress, { stiffness: 90, damping: 24, mass: 0.5 });

  if (prefersReducedMotion()) return <div ref={ref} className={className} aria-hidden="true" />;

  return (
    <div ref={ref} className={className} aria-hidden="true">
      <svg className="w-full h-full overflow-visible" fill="none">
        <motion.line
          x1="16.5%"
          y1="40"
          x2="83.5%"
          y2="40"
          stroke="hsl(var(--accent))"
          strokeOpacity="0.4"
          strokeWidth="2"
          strokeLinecap="round"
          style={{ pathLength }}
        />
      </svg>
    </div>
  );
}

/** Cursor-follow parallax (modern-landing behaviour). Tracks the pointer
 *  against the viewport center and spring-drifts the children toward it.
 *  Transform-only motion values — no React re-renders, compositor-friendly.
 *  `reverse` counter-moves the layer for depth (foreground vs background).
 *  Springs settle back to center on pointer leave. */
export function CursorParallax({
  children,
  className,
  strength = 18,
  reverse = false,
}: {
  children: ReactNode;
  className?: string;
  strength?: number;
  reverse?: boolean;
}) {
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(mx, { stiffness: 60, damping: 18, mass: 0.6 });
  const y = useSpring(my, { stiffness: 60, damping: 18, mass: 0.6 });
  const dir = reverse ? -1 : 1;

  useEffect(() => {
    if (prefersReducedMotion()) return;
    // Fine pointers only — on touch, pointermove fires during scroll-drag
    // and would shove the hero around mid-scroll.
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const onMove = (e: PointerEvent) => {
      mx.set(((e.clientX / window.innerWidth) - 0.5) * 2 * strength * dir);
      my.set(((e.clientY / window.innerHeight) - 0.5) * 2 * strength * dir);
    };
    const onLeave = () => {
      mx.set(0);
      my.set(0);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [mx, my, strength, dir]);

  if (prefersReducedMotion()) return <div className={className}>{children}</div>;

  return (
    <motion.div className={className} style={{ x, y }}>
      {children}
    </motion.div>
  );
}

/** True once the page has scrolled past `threshold` px. Lets sticky headers
 *  condense (border + shadow appear) without layout-shifting height changes. */
export function useScrolled(threshold = 8): boolean {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > threshold);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);

  return scrolled;
}
