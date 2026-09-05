import { useState, useRef, useEffect } from "react";
import { Sun, Moon, Monitor, Check } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useTheme, type Theme } from "@/hooks/useTheme";
import { cn } from "@/lib/utils";

const options: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
  { value: "dark", label: "Dark", icon: Moon },
];

/**
 * ThemeToggle — 3-option picker (Light / System / Dark).
 * Default is "system" so the app follows the device's prefers-color-scheme.
 * A small dot on the trigger indicates when "System" is the active choice.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // The icon shown on the trigger reflects the EFFECTIVE theme, not the literal
  // stored value — so "system" shows whatever the device is currently set to.
  const effective = theme === "system"
    ? (typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : theme;
  const TriggerIcon = effective === "dark" ? Moon : Sun;

  return (
    <div className={cn("relative", className)} ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Theme"
        aria-expanded={open}
        aria-haspopup="menu"
        data-cursor="Theme"
        className="relative h-9 w-9 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/60 active:scale-95 transition-transform grid place-items-center"
      >
        <TriggerIcon className="w-4 h-4" />
        {theme === "system" && (
          <span
            className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-accent ring-1 ring-background"
            aria-hidden
          />
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="absolute right-0 top-full mt-2 w-44 bg-popover border border-border rounded-xl shadow-elegant p-1 z-50"
          >
            {options.map((opt) => {
              const isActive = theme === opt.value;
              return (
                <button
                  key={opt.value}
                  role="menuitemradio"
                  aria-checked={isActive}
                  onClick={() => {
                    setTheme(opt.value);
                    setOpen(false);
                  }}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-swift",
                    isActive
                      ? "bg-accent/10 text-accent font-semibold"
                      : "text-foreground/80 hover:bg-muted/60"
                  )}
                >
                  <opt.icon className="w-4 h-4" strokeWidth={1.75} />
                  <span className="flex-1 text-left">{opt.label}</span>
                  {isActive && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
                </button>
              );
            })}
            <p className="px-3 pt-1.5 pb-1 text-[11px] uppercase tracking-wider text-muted-foreground/70">
              {theme === "system" ? "Follows device" : "Manual override"}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
