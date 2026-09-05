import React from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, ArrowDownRight, Minus, type LucideIcon } from "lucide-react";
import { SurfaceCard } from "./SurfaceCard";
import { cn } from "@/lib/utils";

interface MetricTileProps {
  label: string;
  value: React.ReactNode;
  sub: string;
  icon?: LucideIcon;
  to?: string;
  growthPct?: number;
  loading?: boolean;
}

export function MetricTile({
  label,
  value,
  sub,
  icon: Icon,
  to,
  growthPct,
  loading = false,
}: MetricTileProps) {
  const isPositive = growthPct !== undefined && growthPct > 0;
  const isNegative = growthPct !== undefined && growthPct < 0;
  const isFlat = growthPct !== undefined && growthPct === 0;

  const content = (
    <SurfaceCard
      elevation={to ? "interactive" : "raised"}
      className={cn(
        "p-5 overflow-hidden relative group",
        to && "cursor-pointer"
      )}
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-muted-foreground">
          {label}
        </p>
        <div className="flex items-center gap-2">
          {growthPct !== undefined && (
            <div
              className={cn(
                "inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-semibold font-mono-numbers",
                isPositive && "bg-success/10 text-success",
                isNegative && "bg-destructive/10 text-destructive",
                isFlat && "bg-muted text-muted-foreground"
              )}
            >
              {isPositive && <ArrowUpRight className="w-3 h-3 shrink-0" />}
              {isNegative && <ArrowDownRight className="w-3 h-3 shrink-0" />}
              {isFlat && <Minus className="w-3 h-3 shrink-0" />}
              <span>
                {isPositive && "+"}
                {growthPct}%
              </span>
            </div>
          )}
          {Icon && (
            <div className="w-8 h-8 rounded-lg bg-secondary border border-border/60 grid place-items-center shrink-0">
              <Icon className="w-4 h-4 text-muted-foreground" />
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-baseline gap-1">
        {loading ? (
          <div className="h-8 w-24 bg-muted animate-pulse rounded" />
        ) : (
          <span className="font-mono-numbers text-3xl font-semibold tracking-tight text-foreground">
            {value}
          </span>
        )}
      </div>

      <p className="text-xs text-muted-foreground mt-1.5 flex items-center justify-between">
        <span>{sub}</span>
        {to && (
          <ArrowUpRight className="w-3.5 h-3.5 text-muted-foreground/50 opacity-0 group-hover:opacity-100 group-hover:text-accent group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all duration-150" />
        )}
      </p>
    </SurfaceCard>
  );

  if (to) {
    return <Link to={to} className="block">{content}</Link>;
  }

  return content;
}
