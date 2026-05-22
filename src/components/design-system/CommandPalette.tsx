import React, { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  Search, ShoppingBag, LayoutDashboard, UtensilsCrossed, CalendarCheck,
  Settings, Sparkles, UserRoundCog, Wallet, CreditCard, QrCode, Users,
  Gift, Plus, ArrowRight, Clock,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

interface CommandItem {
  label: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  category: string;
  keywords?: string[];
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const NAV_ITEMS: CommandItem[] = [
  { label: "Dashboard", path: "/dashboard", icon: LayoutDashboard, category: "Navigation", keywords: ["home", "overview"] },
  { label: "Orders", path: "/owner/orders", icon: ShoppingBag, category: "Navigation", keywords: ["live", "kitchen", "kds"] },
  { label: "Bookings", path: "/owner/bookings", icon: CalendarCheck, category: "Navigation", keywords: ["table", "reservation"] },
  { label: "Menu", path: "/owner/menu", icon: UtensilsCrossed, category: "Navigation", keywords: ["food", "items", "categories"] },
  { label: "Customers", path: "/owner/customers", icon: Users, category: "Navigation", keywords: ["crm", "guests"] },
  { label: "Loyalty", path: "/owner/loyalty", icon: Gift, category: "Navigation", keywords: ["points", "rewards", "stamps"] },
  { label: "Staff", path: "/owner/staff", icon: UserRoundCog, category: "Navigation", keywords: ["team", "runners", "roles"] },
  { label: "QR Codes", path: "/owner/qr", icon: QrCode, category: "Navigation", keywords: ["scan", "table"] },
  { label: "Payments", path: "/owner/payments", icon: Wallet, category: "Billing", keywords: ["audit", "transactions", "refund"] },
  { label: "Billing", path: "/owner/billing", icon: CreditCard, category: "Billing", keywords: ["subscription", "invoice", "plan"] },
  { label: "Settings", path: "/owner/settings", icon: Settings, category: "System", keywords: ["config", "preferences"] },
];

const QUICK_ACTIONS: CommandItem[] = [
  { label: "New Order", path: "/owner/orders?action=new", icon: Plus, category: "Quick Actions", keywords: ["create", "add"] },
  { label: "Walk-in Booking", path: "/owner/bookings?action=new", icon: Plus, category: "Quick Actions", keywords: ["walkin", "reserve"] },
];

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const allItems = useMemo(() => [...QUICK_ACTIONS, ...NAV_ITEMS], []);

  const filtered = useMemo(() => {
    if (!search.trim()) return allItems;
    const q = search.toLowerCase();
    return allItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keywords?.some((kw) => kw.includes(q))
    );
  }, [search, allItems]);

  // Reset selection when filter changes
  useEffect(() => { setSelectedIndex(0); }, [filtered.length]);

  // Reset search when dialog opens
  useEffect(() => {
    if (open) setSearch("");
  }, [open]);

  // Keyboard navigation
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (i + 1) % filtered.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => (i - 1 + filtered.length) % filtered.length);
      } else if (e.key === "Enter" && filtered[selectedIndex]) {
        e.preventDefault();
        handleSelect(filtered[selectedIndex].path);
      } else if (e.key === "Escape") {
        onOpenChange(false);
      }
    },
    [filtered, selectedIndex, onOpenChange]
  );

  // Scroll selected item into view
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-index="${selectedIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  // Global Cmd+K handler
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [open, onOpenChange]);

  const handleSelect = (path: string) => {
    navigate(path);
    onOpenChange(false);
    setSearch("");
  };

  // Group items by category
  const grouped = useMemo(() => {
    const groups: { category: string; items: (CommandItem & { globalIndex: number })[] }[] = [];
    const seen = new Set<string>();
    let idx = 0;
    for (const item of filtered) {
      if (!seen.has(item.category)) {
        seen.add(item.category);
        groups.push({ category: item.category, items: [] });
      }
      groups[groups.length - 1].items.push({ ...item, globalIndex: idx });
      idx++;
    }
    return groups;
  }, [filtered]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl p-0 overflow-hidden border border-border/80 shadow-elegant bg-card/95 backdrop-blur-md rounded-2xl">
        <div className="flex items-center gap-3 px-4 border-b border-border/60 py-3.5">
          <Search className="w-5 h-5 text-muted-foreground shrink-0" />
          <Input
            placeholder="Search pages, actions, or type a command..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={handleKeyDown}
            className="border-0 focus-visible:ring-0 focus-visible:ring-offset-0 px-0 h-auto text-sm placeholder:text-muted-foreground bg-transparent"
            autoFocus
          />
          <kbd className="hidden sm:inline-flex h-5 select-none items-center gap-1 rounded border border-border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground shrink-0">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[360px] overflow-y-auto p-2 space-y-3">
          {filtered.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-muted-foreground">No results found</p>
              <p className="text-xs text-muted-foreground/60 mt-1">Try a different search term</p>
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.category} className="space-y-1">
                <div className="px-3 py-1.5 text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                  {group.category}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isSelected = item.globalIndex === selectedIndex;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      data-index={item.globalIndex}
                      onClick={() => handleSelect(item.path)}
                      onMouseEnter={() => setSelectedIndex(item.globalIndex)}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left text-xs font-medium transition-swift group ${
                        isSelected
                          ? "bg-accent/10 text-accent"
                          : "hover:bg-accent/5 text-foreground"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${isSelected ? "text-accent" : "text-muted-foreground"}`} />
                        <span className="truncate">{item.label}</span>
                      </div>
                      {isSelected && (
                        <ArrowRight className="w-3.5 h-3.5 text-accent shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-border/40 bg-muted/20 text-[10px] text-muted-foreground flex items-center gap-4">
          <span className="flex items-center gap-1"><kbd className="px-1 py-0.5 rounded bg-muted border border-border/60">↑↓</kbd> navigate</span>
          <span className="flex items-center gap-1"><kbd className="px-1 py-0.5 rounded bg-muted border border-border/60">↵</kbd> select</span>
          <span className="flex items-center gap-1"><kbd className="px-1 py-0.5 rounded bg-muted border border-border/60">esc</kbd> close</span>
          <span className="ml-auto">⌘K / ⌃K</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
