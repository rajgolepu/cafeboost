import { Link, NavLink, useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard, ShoppingBag, CalendarCheck, Users, Gift, UtensilsCrossed, QrCode, Settings, LogOut, Menu, X, UserRoundCog, Wallet, CreditCard, Search, TableProperties,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { Button } from "./ui/button";
import { signOut, useAuth } from "@/hooks/useAuth";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { ThemeToggle } from "./ThemeToggle";
import { NotificationsBell } from "./NotificationsBell";
import { CommandPalette } from "./design-system/CommandPalette";
import { ErrorBoundary } from "./ErrorBoundary";

// Grouped IA — mirrors how owners actually think about the product:
// running the floor today, growing the business, account administration.
const navGroups: { label: string; items: { to: string; label: string; icon: typeof LayoutDashboard; end?: boolean; shortcut?: string }[] }[] = [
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
  const [open, setOpen] = useState(false);
  const [openPalette, setOpenPalette] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useAuth();
  const { cafe, cafes, switchCafe } = useOwnerCafe();

  // Sequential key shortcuts (e.g. G then D)
  useEffect(() => {
    let gPressed = false;
    let timer: number;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.hasAttribute("contenteditable"))
      ) {
        return;
      }

      if (e.key.toLowerCase() === "g") {
        gPressed = true;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          gPressed = false;
        }, 1000);
        return;
      }

      if (gPressed) {
        let targetPath = "";
        switch (e.key.toLowerCase()) {
          case "d":
            targetPath = "/dashboard";
            break;
          case "o":
            targetPath = "/owner/orders";
            break;
          case "b":
            targetPath = "/owner/bookings";
            break;
          case "m":
            targetPath = "/owner/menu";
            break;
          case "s":
            targetPath = "/owner/settings";
            break;
          case "l":
            targetPath = "/owner/loyalty";
            break;
          case "c":
            targetPath = "/owner/customers";
            break;
          case "q":
            targetPath = "/owner/qr";
            break;
          case "t":
            targetPath = "/owner/tables";
            break;
          case "p":
            targetPath = "/owner/payments";
            break;
          case "i":
            targetPath = "/owner/billing";
            break;
        }
        if (targetPath) {
          e.preventDefault();
          navigate(targetPath);
          gPressed = false;
          window.clearTimeout(timer);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(timer);
    };
  }, [navigate]);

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

  const onLogout = async () => { await signOut(); navigate("/auth"); };

  const name = profile?.full_name ?? profile?.email ?? "Owner";
  const firstName = (profile?.full_name ?? profile?.email ?? "Owner").split(" ")[0];
  const initials = (name.match(/\b(\w)/g) ?? ["C"]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="min-h-screen flex bg-background text-foreground transition-smooth">
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col transition-swift ${
          open ? "translate-x-0" : "-translate-x-full"
        } lg:translate-x-0`}
      >
        <div className="h-16 px-6 flex items-center justify-between border-b border-sidebar-border/60">
          <Link to="/dashboard" onClick={() => setOpen(false)} className="transition-transform active:scale-95 duration-100">
            <Logo variant="light" />
          </Link>
          <div className="px-2 py-0.5 rounded-full border border-sidebar-border bg-sidebar-accent/60 text-[11px] font-medium text-sidebar-foreground/60 tracking-wide uppercase">
            Workspace
          </div>
        </div>

        {/* Grouped navigation */}
        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="px-3 pb-2 text-[11px] font-semibold text-sidebar-foreground/40 uppercase tracking-wider">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map(({ to, label, icon: Icon, end, shortcut }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    onClick={() => setOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-swift group ${
                        isActive
                          ? "bg-sidebar-primary text-sidebar-primary-foreground"
                          : "text-sidebar-foreground/80 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"
                      }`
                    }
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0 opacity-90" />
                      <span>{label}</span>
                    </div>
                    {shortcut && (
                      <kbd className="hidden group-hover:inline-flex h-4 items-center rounded border border-sidebar-border bg-sidebar-accent/60 px-1 font-mono text-[11px] text-sidebar-foreground/50 transition-opacity">
                        {shortcut}
                      </kbd>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        {/* Tenant identity + sign-out */}
        <div className="p-3 border-t border-sidebar-border/60">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="w-9 h-9 rounded-lg bg-sidebar-accent flex items-center justify-center font-semibold text-sidebar-primary text-xs shrink-0">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[13px] font-medium text-sidebar-foreground truncate leading-tight">{name}</p>
              <p className="text-[11px] text-sidebar-foreground/50 truncate leading-tight mt-0.5">{cafe?.name ?? "No cafe"}</p>
            </div>
            <button onClick={onLogout} className="p-1.5 rounded-md text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 transition-swift" aria-label="Sign out">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {open && <div className="fixed inset-0 bg-black/50 z-30 lg:hidden backdrop-blur-sm transition-opacity duration-200" onClick={() => setOpen(false)} />}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-background/85 backdrop-blur-md border-b border-border/70">
          <div className="flex items-center gap-4 px-4 sm:px-8 py-3.5">
            <Button variant="ghost" size="icon" className="lg:hidden shrink-0" onClick={() => setOpen(!open)}>
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </Button>

            {/* Breadcrumb + page title. Multiple cafes (the "add location"
                upsell) get an inline switcher — a second cafe must never
                brick the dashboard it now shares. */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                {cafes.length > 1 ? (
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
                )}
                <span className="text-muted-foreground/40">/</span>
                <span className="truncate">{title}</span>
              </div>
              {subtitle ? (
                <p className="text-sm text-muted-foreground mt-0.5 truncate">{subtitle}</p>
              ) : (
                <p className="text-sm text-muted-foreground mt-0.5 truncate hidden sm:block">
                  {(() => {
                    const h = new Date().getHours();
                    if (h < 5) return `Working late, ${firstName}?`;
                    if (h < 12) return `Good morning, ${firstName}`;
                    if (h < 17) return `Good afternoon, ${firstName}`;
                    return `Good evening, ${firstName}`;
                  })()}
                </p>
              )}
            </div>

            {/* Command palette trigger */}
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

            <div className="flex items-center gap-2 shrink-0">
              <NotificationsBell />
              <ThemeToggle />
              {action}
            </div>
          </div>
        </header>

        <main className="p-4 sm:p-8 max-w-7xl w-full mx-auto flex-1">
          <div key={location.pathname} className="animate-page-enter">
            {/* Layout-level boundary: a crash in a page's content degrades
                only this area — the sidebar/header shell stays usable. */}
            <ErrorBoundary variant="inline">{children}</ErrorBoundary>
          </div>
        </main>
      </div>

      <CommandPalette open={openPalette} onOpenChange={setOpenPalette} />
    </div>
  );
}
