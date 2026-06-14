/**
 * PageHeader — sticky title row for customer pages.
 * Renders the same look CustomerLayout used to wrap around its children.
 */
import type { ReactNode } from "react";

interface PageHeaderProps {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
}

export function PageHeader({ title, subtitle, action }: PageHeaderProps) {
  if (!title && !action) return null;
  return (
    <div className="flex items-end justify-between gap-3 mb-6">
      <div className="min-w-0">
        {title && (
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {title}
          </h1>
        )}
        {subtitle && (
          <p className="text-xs text-muted-foreground font-medium mt-1">{subtitle}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
