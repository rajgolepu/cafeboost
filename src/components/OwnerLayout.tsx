/**
 * OwnerLayout — thin wrapper around the shared SidebarShell with the
 * owner console's slots: grouped nav + G+ shortcuts, cafe switcher,
 * command palette, notifications bell, time-of-day greeting.
 *
 * The sidebar/header chrome itself lives in shells/SidebarShell.tsx.
 */
import {
  LayoutDashboard, ShoppingBag, CalendarCheck, Users, Gift, UtensilsCrossed, QrCode, Settings, UserRoundCog, Wallet, CreditCard, Search, TableProperties,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { SidebarShell, type SidebarNavGroup } from "./shells/SidebarShell";
import { useAuth } from "@/hooks/useAuth";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { ThemeToggle } from "./ThemeToggle";
import { NotificationsBell } from "./NotificationsBell";
import { CommandPalette } from "./design-system/CommandPalette";

// Grouped IA — mirrors how owners actually think about the product:
// running the floor today, growing the business, account administration.
const navGroups: SidebarNavGroup[] = [
  {
    label: "Overview",
    items: [
      { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, end: true, shortcut: "G+D" },
    ],
  },
  {
    label: "Operations",
    items: [
      { to: "/owner/orders", label: "Orders", icon: ShoppingBag, shortcut: "G+O" },
      { to: "/owner/bookings", label: "Bookings", icon: CalendarCheck, shortcut: "G+B" },
      { to: "/owner/tables", label: "Tables", icon: TableProperties, shortcut: "G+T" },
      { to: "/owner/staff", label: "Staff", icon: UserRoundCog, shortcut: "G+S" },
    ],
  },
  {
    label: "Growth",
    items: [
      { to: "/owner/menu", label: "Menu", icon: UtensilsCrossed, shortcut: "G+M" },
      { to: "/owner/customers", label: "Customers", icon: Users, shortcut: "G+C" },
      { to: "/owner/loyalty", label: "Loyalty", icon: Gift, shortcut: "G+L" },
      { to: "/owner/qr", label: "QR Codes", icon: QrCode, shortcut: "G+Q" },
    ],
  },
  {
    label: "Account",
    items: [
      { to: "/owner/payments", label: "Payments", icon: Wallet, shortcut: "G+P" },
      { to: "/owner/billing", label: "Billing", icon: CreditCard, shortcut: "G+I" },
      { to: "/owner/settings", label: "Settings", icon: Settings },
    ],
  },
];

export function OwnerLayout({
  children, title, subtitle, action,
}: { children: ReactNode; title: string; subtitle?: string; action?: ReactNode }) {
  const [openPalette, setOpenPalette] = useState(false);
  const { profile } = useAuth();
  const { cafe, cafes, switchCafe } = useOwnerCafe();

  // Unlock the AudioContext on the first user interaction so notification
  // beeps can play. Browsers block audio until a real user gesture occurs.
  useEffect(() => {
    const unlock = () => {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        if (ctx.state === "suspended") void ctx.resume();
        // Stash on window so OwnerOrders' playBeep can reuse it.
        window.__cafeboost_audio_ctx = ctx;
      } catch { /* ignore */ }
      window.removeEventListener("click", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("touchstart", unlock);
    };
    window.addEventListener("click", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    window.addEventListener("touchstart", unlock, { once: true });
    return () => {
      window.removeEventListener("click", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("touchstart", unlock);
    };
  }, []);

  const firstName = (profile?.full_name ?? profile?.email ?? "Owner").split(" ")[0];

  // Multiple cafes (the "add location" upsell) get an inline switcher — a
  // second cafe must never brick the dashboard it now shares.
  const breadcrumb =
    cafes.length > 1 ? (
      <select
        value={cafe?.id ?? ""}
        onChange={(e) => switchCafe(e.target.value)}
        aria-label="Switch cafe"
        className="max-w-[140px] truncate rounded-md border border-input bg-background px-1.5 py-0.5 text-[11px] font-medium text-foreground"
      >
        {cafes.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
    ) : (
      <span className="truncate max-w-[120px]">{cafe?.name ?? "CafeBoost"}</span>
    );

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 5) return `Working late, ${firstName}?`;
    if (h < 12) return `Good morning, ${firstName}`;
    if (h < 17) return `Good afternoon, ${firstName}`;
    return `Good evening, ${firstName}`;
  })();

  return (
    <>
      <SidebarShell
        navGroups={navGroups}
        homePath="/dashboard"
        signOutTo="/for-cafes/auth"
        badge={
          <div className="px-2 py-0.5 rounded-full border border-sidebar-border bg-sidebar-accent/60 text-[11px] font-medium text-sidebar-foreground/60 tracking-wide uppercase">
            Workspace
          </div>
        }
        breadcrumb={breadcrumb}
        brandTitle={cafe?.name}
        footerNote={cafe?.name ?? "No cafe"}
        defaultSubtitle={greeting}
        action={action}
        title={title}
        subtitle={subtitle}
        headerActions={
          <>
            <button
              onClick={() => setOpenPalette(true)}
              className="hidden md:flex items-center gap-2.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-secondary/60 transition-swift text-left text-xs text-muted-foreground w-44 select-none"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="flex-1 text-[11px]">Search…</span>
              <kbd className="inline-flex h-5 items-center gap-0.5 rounded border border-border bg-muted px-1.5 font-mono text-[11px] font-medium text-muted-foreground shrink-0">
                <span>⌘</span>
                <span>K</span>
              </kbd>
            </button>
            <NotificationsBell />
            <ThemeToggle />
          </>
        }
      >
        {children}
      </SidebarShell>

      <CommandPalette open={openPalette} onOpenChange={setOpenPalette} />
    </>
  );
}
