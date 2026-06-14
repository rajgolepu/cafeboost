/**
 * HeroParallax — scroll-driven Y-translate for the hero section.
 * Layers shift at different rates as user scrolls.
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
        style={{ y: y1, opacity }}
        className="absolute top-20 left-10 w-72 h-72 bg-accent/10 rounded-full blur-3xl"
      />
      <motion.div
        style={{ y: y2, opacity }}
        className="absolute top-40 right-20 w-96 h-96 bg-warning/10 rounded-full blur-3xl"
      />
    </div>
  );
}
