/**
 * LiveMarquee — Marquee of REAL cafe names fetched from the DB.
 * Used by BOTH customer and owner landing pages for visual consistency.
 * No placeholders, no random names. If no cafes, renders nothing.
 */
import { Coffee } from "lucide-react";
import { Marquee } from "@/components/Marquee";
import { useLiveCafes } from "@/hooks/useLiveData";

interface LiveMarqueeProps {
  variant?: "dark" | "light";
  speed?: number;
}

export function LiveMarquee({ variant = "light", speed = 30 }: LiveMarqueeProps) {
  const { cafes } = useLiveCafes(12);
  const isDark = variant === "dark";

  if (cafes.length === 0) return null;

  return (
    <section
      className={`${isDark ? "bg-foreground text-background" : "bg-secondary/30 text-foreground"} py-4 border-y ${isDark ? "border-background/10" : "border-border/40"} overflow-hidden`}
    >
      <Marquee speed={speed} className="opacity-90">
        {cafes.map((c) => (
          <span
            key={c.id}
            className={`text-sm font-bold tracking-wide uppercase flex items-center gap-3 px-6 ${isDark ? "text-background/80" : "text-foreground/80"}`}
          >
            <Coffee className={`w-3.5 h-3.5 ${isDark ? "text-accent" : "text-accent"}`} />
            {c.name}
            {c.city && (
              <span className={`text-[10px] font-medium ${isDark ? "text-background/40" : "text-muted-foreground/60"}`}>
                · {c.city}
              </span>
            )}
          </span>
        ))}
      </Marquee>
    </section>
  );
}
