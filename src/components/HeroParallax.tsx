/**
 * HeroParallax — scroll-driven Y-translate for the hero section.
 * Layers shift at different rates as user scrolls.
 *
 * LAG FIX (measured, 2026-10-01): these were `blur-3xl` circles — a scroll
 * linked transform on a blur-filtered layer re-rasterizes the blur every
 * frame. Pre-baked radial gradients (no filter) read the same and move as
 * plain composited quads.
 */
import { useRef } from "react";
import { motion, useScroll, useTransform } from "framer-motion";

export function HeroParallax() {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start start", "end start"],
  });
  const y1 = useTransform(scrollYProgress, [0, 1], [0, -120]);
  const y2 = useTransform(scrollYProgress, [0, 1], [0, -200]);
  const opacity = useTransform(scrollYProgress, [0, 0.6], [1, 0]);

  return (
    <div ref={ref} className="absolute inset-0 pointer-events-none">
      <motion.div
        style={{ y: y1, opacity, background: "radial-gradient(closest-side, hsl(var(--accent) / 0.12), transparent 75%)" }}
        className="absolute top-20 left-10 w-72 h-72"
      />
      <motion.div
        style={{ y: y2, opacity, background: "radial-gradient(closest-side, hsl(var(--warning) / 0.12), transparent 75%)" }}
        className="absolute top-40 right-20 w-96 h-96"
      />
    </div>
  );
}
