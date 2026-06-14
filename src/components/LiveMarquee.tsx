/**
 * LiveMarquee — Marquee of REAL cafe names fetched from the DB.
 * Used by BOTH customer and owner landing pages for visual consistency.
 *
 * Theme-aware: uses muted/foreground theme tokens so it adapts to light/dark.
 * In light mode → light background (muted/40) with dark text
 * In dark mode  → dark background (foreground) with light text
 * No placeholders, no random names. If no cafes, renders nothing.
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
      className="py-5 border-y border-foreground/15 bg-foreground/[0.97] dark:bg-zinc-900 dark:border-white/10 overflow-hidden"
    >
      <Marquee speed={speed} className="opacity-95">
        {cafes.map((c) => (
          <span
            key={c.id}
            className="text-sm font-bold tracking-wide uppercase flex items-center gap-3 px-6 text-background dark:text-white"
          >
            <Coffee className="w-3.5 h-3.5 text-accent" />
            {c.name}
            {c.city && (
              <span className="text-[10px] font-medium text-background/70 dark:text-white/60">
                · {c.city}
              </span>
            )}
          </span>
        ))}
      </Marquee>
    </section>
  );
}
