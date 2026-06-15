/**
 * Marquee — infinite scrolling strip.
 * Used for feature/brand showcases. Apple-style subtle motion.
 */
import { useEffect, useRef } from "react";
import { gsap, registerGsapPlugins } from "@/lib/gsap-setup";

interface MarqueeProps {
  children: React.ReactNode;
  speed?: number; // pixels per second
  direction?: "left" | "right";
  className?: string;
  pauseOnHover?: boolean;
}

export function Marquee({
  children,
  speed = 50,
  direction = "left",
  className = "",
  pauseOnHover = true,
}: MarqueeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const tweenRef = useRef<gsap.core.Tween | null>(null);

  useEffect(() => {
    registerGsapPlugins();
    if (!ref.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const track = ref.current.querySelector<HTMLElement>(".marquee-track");
    if (!track) return;
    // Duplicate content for seamless loop
    track.innerHTML += track.innerHTML;
    const distance = track.scrollWidth / 2;
    const duration = distance / speed;

    tweenRef.current = gsap.to(track, {
      x: direction === "left" ? -distance : distance,
      duration,
      ease: "none",
      repeat: -1,
      modifiers: {
        x: gsap.utils.unitize((x) => (parseFloat(x) % distance)),
      },
    });

    if (pauseOnHover) {
      const onEnter = () => tweenRef.current?.pause();
      const onLeave = () => tweenRef.current?.resume();
      ref.current.addEventListener("mouseenter", onEnter);
      ref.current.addEventListener("mouseleave", onLeave);
      return () => {
        ref.current?.removeEventListener("mouseenter", onEnter);
        ref.current?.removeEventListener("mouseleave", onLeave);
        tweenRef.current?.kill();
      };
    }

    return () => tweenRef.current?.kill();
  }, [speed, direction, pauseOnHover]);

  return (
    <div
      ref={ref}
      className={`overflow-hidden marquee-fade ${className}`}
      style={{
        // LAG FIX (mobile): the mask-image + WebkitMaskImage combo is
        // very expensive on mobile GPUs and was a major scroll-jank
        // contributor on the customer landing. Use a pseudo-element
        // gradient overlay instead — GPU-friendly and only ~2px heavier
        // on the composite. See .marquee-fade in index.css.
        // maskImage: "linear-gradient(to right, transparent 0, black 8%, black 92%, transparent 100%)",
        // WebkitMaskImage: "linear-gradient(to right, transparent 0, black 8%, black 92%, transparent 100%)",
      }}
    >
      <div className="marquee-track inline-flex whitespace-nowrap will-change-transform">{children}</div>
    </div>
  );
}
