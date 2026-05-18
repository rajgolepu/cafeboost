import { Loader2 } from "lucide-react";
import { Logo } from "./Logo";

export function PageShell() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background p-6">
      <div className="animate-fade-in flex flex-col items-center gap-6">
        <Logo />
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span className="text-sm font-medium tracking-wide">Loading CafeBoost...</span>
        </div>
      </div>
    </div>
  );
}
