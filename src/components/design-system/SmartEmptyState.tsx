import React from "react";
import { Sparkles, type LucideIcon } from "lucide-react";
import { SurfaceCard } from "./SurfaceCard";
import { Button } from "@/components/ui/button";

interface SmartEmptyStateProps {
  title: string;
  description: string;
  icon: LucideIcon;
  actionText?: string;
  onAction?: () => void;
  suggestions?: string[];
  onSuggestionClick?: (suggestion: string) => void;
}

export function SmartEmptyState({
  title,
  description,
  icon: Icon,
  actionText,
  onAction,
  suggestions = [],
  onSuggestionClick,
}: SmartEmptyStateProps) {
  return (
    <SurfaceCard elevation="flat" className="p-8 text-center max-w-lg mx-auto border border-dashed border-border/80">
      <div className="w-12 h-12 rounded-full bg-accent/10 flex items-center justify-center mx-auto mb-4 text-accent">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="font-display text-xl font-bold mb-2">{title}</h3>
      <p className="text-sm text-muted-foreground mb-6 leading-relaxed max-w-sm mx-auto">
        {description}
      </p>

      {actionText && onAction && (
        <Button variant="default" size="sm" onClick={onAction} className="shadow-soft hover:shadow-elegant">
          {actionText}
        </Button>
      )}

      {suggestions.length > 0 && (
        <div className="mt-8 pt-6 border-t border-border/50 text-left">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-accent uppercase tracking-wider mb-3">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Smart Recommendations</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((suggestion, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onSuggestionClick?.(suggestion)}
                className="text-xs bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground px-3 py-1.5 rounded-lg border border-border/60 transition-all duration-150 text-left"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      )}
    </SurfaceCard>
  );
}
