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

    const blobs = ref.current.querySelectorAll<HTMLElement>(".mesh-blob");
    const tweens: gsap.core.Tween[] = [];
    blobs.forEach((b, i) => {
      const t = gsap.to(b, {
        x: "random(-200, 200)",
        y: "random(-200, 200)",
        scale: "random(0.8, 1.4)",
        rotation: "random(-90, 90)",
        duration: "random(8, 16)",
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
          className="mesh-blob absolute rounded-full blur-3xl"
          style={{
            background: c,
            opacity: 0.35,
            width: "55%",
            height: "55%",
            top: `${20 + i * 25}%`,
            left: `${(i * 30) % 80}%`,
            willChange: "transform",
          }}
        />
      ))}
    </div>
  );
}
