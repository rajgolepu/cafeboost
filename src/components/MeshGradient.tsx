/**
 * MeshGradient — animated mesh-gradient background.
 * Slow, organic, GPU-friendly. Apple/Stripe-level ambient depth.
 */
import { useEffect, useRef } from "react";
import { gsap, registerGsapPlugins } from "@/lib/gsap-setup";

interface MeshGradientProps {
  colors?: string[];
  className?: string;
}

export function MeshGradient({
  colors = ["#FF7849", "#FFB199", "#FFD9B8", "#FFE9D9"],
  className = "",
}: MeshGradientProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    registerGsapPlugins();
    if (!ref.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // LAG FIX (measured, 2026-10-01): the blobs used to be `blur-3xl` divs —
    // any per-frame transform on a blur-filtered layer invalidates its cached
    // raster, and the profiler showed ~5 fps scrolling the hero (freezing the
    // transforms alone recovered ~52 fps; hiding the blobs 44→60 fps). The
    // blobs are now pre-baked radial-gradient washes with NO filter — the
    // same ambient look, but moving one is a plain composited quad, so the
    // drift animation is free even on software compositors and low-end GPUs.
    const blobs = ref.current.querySelectorAll<HTMLElement>(".mesh-blob");
    const tweens: gsap.core.Tween[] = [];
    blobs.forEach((b, i) => {
      gsap.set(b, { scale: gsap.utils.random(0.9, 1.25) });
      const t = gsap.to(b, {
        x: "random(-200, 200)",
        y: "random(-200, 200)",
        duration: "random(9, 16)",
        ease: "sine.inOut",
        yoyo: true,
        repeat: -1,
        delay: i * 0.7,
      });
      tweens.push(t);
    });

    return () => tweens.forEach((t) => t.kill());
  }, []);

  return (
    <div ref={ref} className={`absolute inset-0 overflow-hidden pointer-events-none ${className}`}>
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(ellipse at top, ${colors[0]}10, transparent 60%), radial-gradient(ellipse at bottom, ${colors[1]}08, transparent 60%)`,
        }}
      />
      {colors.slice(0, 3).map((c, i) => (
        <div
          key={i}
          className="mesh-blob absolute"
          style={{
            // Perfect circles (aspect-locked), not ovals — owner note: the
            // squashed ellipses read as a template. closest-side on a square
            // box = a true round wash.
            width: "46%",
            aspectRatio: "1 / 1",
            top: `${18 + i * 26}%`,
            left: `${(i * 32) % 72}%`,
            background: `radial-gradient(closest-side, ${c}5C 0%, ${c}2E 45%, transparent 72%)`,
            willChange: "transform",
          }}
        />
      ))}
    </div>
  );
}
