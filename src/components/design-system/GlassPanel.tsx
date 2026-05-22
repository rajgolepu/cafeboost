import React, { type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface GlassPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  intensity?: "low" | "medium" | "high";
  borderPosition?: "top" | "bottom" | "all" | "none";
}

export function GlassPanel({
  children,
  intensity = "low",
  borderPosition = "all",
  className,
  ...props
}: GlassPanelProps) {
  return (
    <div
      className={cn(
        "glass overlay-layer",
        // Blur Intensity
        intensity === "low" && "bg-background/70 backdrop-blur-sm -webkit-backdrop-blur-sm",
        intensity === "medium" && "bg-background/80 backdrop-blur-md -webkit-backdrop-blur-md",
        intensity === "high" && "bg-background/90 backdrop-blur-lg -webkit-backdrop-blur-lg",
        
        // Border options
        borderPosition === "all" && "border border-border/80",
        borderPosition === "top" && "border-t border-border/80",
        borderPosition === "bottom" && "border-b border-border/80",
        borderPosition === "none" && "border-none",
        
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
