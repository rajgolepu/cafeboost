import { Coffee } from "lucide-react";

export function Logo({ variant = "default", compact = false }: { variant?: "default" | "light"; compact?: boolean }) {
  const textClass = variant === "light" ? "text-primary-foreground" : "text-foreground";
  return (
    <div className={`flex items-center gap-2 ${textClass}`}>
      <div className={`${compact ? "w-7 h-7" : "w-8 h-8"} rounded-xl bg-accent flex items-center justify-center`}>
        <Coffee className={`${compact ? "w-3.5 h-3.5" : "w-4 h-4"} text-accent-foreground`} />
      </div>
      {!compact && <span className="font-display text-xl font-bold tracking-tight">CafeBoost</span>}
    </div>
  );
}
