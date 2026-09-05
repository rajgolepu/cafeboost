/**
 * LiveMarquee — Marquee of REAL cafe names fetched from the DB.
 * Used by BOTH customer and owner landing pages for visual consistency.
 *
 * Theme-aware: muted background in both modes. The text colour flips
 * automatically via the `text-foreground` / `text-muted-foreground` tokens
 * (which are dark in light mode and light in dark mode). No inverting
 * tokens — the strip is part of the page, not a separate "dark island".
 */
import { Coffee } from "lucide-react";
import { Marquee } from "@/components/Marquee";
import { useLiveCafes } from "@/hooks/useLiveData";

interface LiveMarqueeProps {
  speed?: number;
}

export function LiveMarquee({ speed = 30 }: LiveMarqueeProps) {
  const { cafes } = useLiveCafes(12);

  if (cafes.length === 0) return null;

  return (
    <section
      className="py-5 border-y border-border bg-muted/60 overflow-hidden"
    >
      <Marquee speed={speed} className="opacity-100">
        {cafes.map((c) => (
          <span
            key={c.id}
            className="text-sm font-bold tracking-wide uppercase flex items-center gap-3 px-6 text-foreground"
          >
            <Coffee className="w-3.5 h-3.5 text-accent" />
            {c.name}
            {c.city && (
              <span className="text-[11px] font-medium text-muted-foreground">
                · {c.city}
              </span>
            )}
          </span>
        ))}
      </Marquee>
    </section>
  );
}
