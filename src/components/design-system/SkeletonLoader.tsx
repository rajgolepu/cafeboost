import React from "react";
import { cn } from "@/lib/utils";

interface SkeletonLoaderProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "text" | "rectangular" | "circle" | "menuItem";
  count?: number;
}

export function SkeletonLoader({
  variant = "rectangular",
  count = 1,
  className,
  ...props
}: SkeletonLoaderProps) {
  const items = Array.from({ length: count });

  const renderSkeletonItem = (index: number) => {
    return (
      <div
        key={index}
        className={cn(
          "animate-steam-shimmer rounded-xl",
          variant === "text" && "h-4 w-3/4 mb-2 last:mb-0",
          variant === "circle" && "w-10 h-10 rounded-full",
          variant === "rectangular" && "h-24 w-full",
          variant === "menuItem" && "h-16 w-full flex items-center justify-between p-3 border border-border/40",
          className
        )}
        {...props}
      >
        {variant === "menuItem" && (
          <>
            <div className="flex items-center gap-3 w-2/3">
              <div className="w-10 h-10 rounded-lg bg-muted/20 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 bg-muted/20 rounded w-3/4" />
                <div className="h-2.5 bg-muted/20 rounded w-1/2" />
              </div>
            </div>
            <div className="h-8 bg-muted/20 rounded-lg w-16" />
          </>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3 w-full">
      {items.map((_, index) => renderSkeletonItem(index))}
    </div>
  );
}
