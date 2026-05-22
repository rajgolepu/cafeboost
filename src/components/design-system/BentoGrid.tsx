import React, { type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface BentoGridProps extends React.HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  cols?: number;
}

export function BentoGrid({
  children,
  cols = 3,
  className,
  ...props
}: BentoGridProps) {
  return (
    <div
      className={cn(
        "grid gap-4 w-full",
        cols === 1 && "grid-cols-1",
        cols === 2 && "grid-cols-1 md:grid-cols-2",
        cols === 3 && "grid-cols-1 md:grid-cols-3",
        cols === 4 && "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

interface BentoItemProps extends React.HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  colSpan?: 1 | 2 | 3 | 4;
  rowSpan?: number;
}

export function BentoItem({
  children,
  colSpan = 1,
  rowSpan = 1,
  className,
  ...props
}: BentoItemProps) {
  return (
    <div
      className={cn(
        "flex flex-col h-full",
        colSpan === 1 && "col-span-1",
        colSpan === 2 && "md:col-span-2",
        colSpan === 3 && "md:col-span-3",
        colSpan === 4 && "sm:col-span-2 lg:col-span-4",
        className
      )}
      style={{
        gridRow: rowSpan > 1 ? `span ${rowSpan} / span ${rowSpan}` : undefined,
      }}
      {...props}
    >
      {children}
    </div>
  );
}
