/**
 * TextReveal — character-by-character text reveal.
 * Apple-style headline animation. Word by word or letter by letter.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { gsap, registerGsapPlugins } from "@/lib/gsap-setup";

type SplitBy = "chars" | "words" | "lines";

interface TextRevealProps {
  children: ReactNode;
  splitBy?: SplitBy;
  delay?: number;
  stagger?: number;
  y?: number;
  className?: string;
  triggerOnView?: boolean;
  as?: "span" | "div" | "p" | "h1" | "h2" | "h3";
}

export function TextReveal({
  children,
  splitBy = "words",
  delay = 0,
  stagger = 0.04,
  y = 30,
  className = "",
  triggerOnView = true,
  as: Tag = "span",
}: TextRevealProps) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    registerGsapPlugins();
    if (!ref.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const target = ref.current;
    const items = target.querySelectorAll<HTMLElement>(".reveal-item");
    if (items.length === 0) return;

    const animation = {
      y: 0,
      opacity: 1,
      duration: 0.9,
      stagger,
      delay,
      ease: "expo.out",
    };

    if (triggerOnView) {
      gsap.from(items, {
        ...animation,
        y,
        opacity: 0,
        scrollTrigger: { trigger: target, start: "top 85%", once: true },
      });
    } else {
      gsap.from(items, { ...animation, y, opacity: 0 });
    }
  }, [children, splitBy, delay, stagger, y, triggerOnView]);

  // If children is JSX (not a string), just wrap in a fade-in container.
  // The `reveal-item` starts visible (opacity 1) so the page works even before
  // GSAP initialises; gsap.from() then briefly hides and re-reveals it.
  if (typeof children !== "string") {
    return (
      <Tag ref={ref as React.Ref<unknown>} className={className}>
        <span className="reveal-item inline-block" style={{ opacity: 1, transform: "translateY(0)" }}>
          {children}
        </span>
      </Tag>
    );
  }

  // Split string into spans
  let content: ReactNode;
  if (splitBy === "chars") {
    content = children.split("").map((char, i) => (
      <span key={i} className="reveal-item inline-block" style={{ whiteSpace: char === " " ? "pre" : "normal" }}>
        {char}
      </span>
    ));
  } else {
    // words or lines (approximate with words)
    content = children.split(" ").map((word, i) => (
      <span key={i} className="inline-block overflow-hidden align-bottom">
        <span className="reveal-item inline-block">{word}&nbsp;</span>
      </span>
    ));
  }

  return (
    <Tag ref={ref as React.Ref<unknown>} className={className}>
      {content}
    </Tag>
  );
}
