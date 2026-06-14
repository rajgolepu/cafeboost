/**
 * PageSkeleton — shape-matched loading placeholder.
 * Replaces spinners for less CLS and a snappier perceived load.
 * Use as <Suspense fallback={<PageSkeleton variant="menu" />}>
 */
import { type ReactNode } from "react";

interface PageSkeletonProps {
  variant?: "default" | "menu" | "list" | "detail";
  rows?: number;
  children?: ReactNode;
}

export function PageSkeleton({ variant = "default", rows = 5, children }: PageSkeletonProps) {
  if (children) return <div className="space-y-4">{children}</div>;

  if (variant === "menu") {
    return (
      <div className="space-y-4">
        <div className="h-12 w-full rounded-2xl bg-muted/60 animate-pulse" />
        <div className="flex gap-2 overflow-hidden">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-8 w-20 rounded-xl bg-muted/60 animate-pulse shrink-0" />
          ))}
        </div>
        <div className="space-y-3 mt-4">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 p-3.5 rounded-2xl border border-border/40">
              <div className="w-16 h-16 rounded-xl bg-muted/60 animate-pulse shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-2/3 rounded bg-muted/60 animate-pulse" />
                <div className="h-2.5 w-1/2 rounded bg-muted/40 animate-pulse" />
              </div>
              <div className="h-7 w-12 rounded-lg bg-muted/60 animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === "list") {
    return (
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="p-4 rounded-2xl border border-border/40 space-y-2">
            <div className="h-3.5 w-1/3 rounded bg-muted/60 animate-pulse" />
            <div className="h-2.5 w-1/2 rounded bg-muted/40 animate-pulse" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === "detail") {
    return (
      <div className="space-y-4">
        <div className="h-10 w-2/3 rounded bg-muted/60 animate-pulse" />
        <div className="h-44 w-full rounded-2xl bg-muted/60 animate-pulse" />
        <div className="space-y-2 mt-4">
          <div className="h-3 w-full rounded bg-muted/40 animate-pulse" />
          <div className="h-3 w-5/6 rounded bg-muted/40 animate-pulse" />
          <div className="h-3 w-4/6 rounded bg-muted/40 animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="h-8 w-1/3 rounded bg-muted/60 animate-pulse" />
      <div className="space-y-2">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-3 w-full rounded bg-muted/40 animate-pulse" />
        ))}
      </div>
    </div>
  );
}
