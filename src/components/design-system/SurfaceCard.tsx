import React, { type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface SurfaceCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  elevation?: "flat" | "raised" | "overlay" | "interactive";
  featured?: boolean;
  glowColor?: string;
  glow?: boolean;
}

export function SurfaceCard({
  children,
  elevation = "raised",
  featured = false,
  glow = false,
  glowColor = "rgba(249, 115, 22, 0.15)",
  className,
  ...props
}: SurfaceCardProps) {
  return (
    <div
      className={cn(
        "rounded-2xl border transition-all duration-200 ease-out",
        // Elevations
        elevation === "flat" && "bg-layer border-border/40 shadow-none",
        elevation === "raised" && "bg-card border-border/80 shadow-soft content-layer hover:border-border",
        elevation === "overlay" && "bg-card border-border shadow-elegant content-layer",
        elevation === "interactive" && "bg-card border-border/80 shadow-soft content-layer hover:shadow-elegant hover:border-accent/40 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99]",
        
        // Featured glowing borders
        featured && "border-accent shadow-glow bg-gradient-to-b from-card to-accent/5",
        className
      )}
      style={
        glow && !featured
          ? {
              boxShadow: `0 12px 30px -10px hsl(30 8% 5% / 0.08), 0 4px 12px -2px hsl(30 8% 5% / 0.04), 0 0 20px 0 ${glowColor}`,
            }
          : undefined
      }
      {...props}
    >
      {children}
    </div>
  );
}
