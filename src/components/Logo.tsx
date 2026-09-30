import { Coffee } from "lucide-react";

export function Logo({ variant = "default", compact = false }: { variant?: "default" | "light"; compact?: boolean }) {
  const textClass = variant === "light" ? "text-primary-foreground" : "text-foreground";
  const boxClass = variant === "light" ? "bg-accent text-accent-foreground" : "bg-accent text-accent-foreground";
  return (
    <div className={`flex items-center gap-2.5 ${textClass}`}>
      <div className={`${compact ? "w-7 h-7" : "w-8 h-8"} rounded-lg ${boxClass} grid place-items-center`}>
        <Coffee className={`${compact ? "w-3.5 h-3.5" : "w-4 h-4"}`} strokeWidth={2.25} />
      </div>
      {!compact && (
        <span className="text-lg font-bold tracking-tight">
          Cafe<span className={variant === "light" ? "text-sidebar-primary" : "text-accent"}>Boost</span>
        </span>
      )}
    </div>
  );
}
