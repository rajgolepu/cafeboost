import { Link, NavLink, useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard, ShoppingBag, CalendarCheck, Users, Gift, UtensilsCrossed, QrCode, Settings, LogOut, Menu, X, UserRoundCog, Wallet, Moon, Sun, CreditCard, Search,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { Button } from "./ui/button";
import { signOut, useAuth } from "@/hooks/useAuth";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { useTheme } from "@/hooks/useTheme";
import { NotificationsBell } from "./NotificationsBell";
import { CommandPalette } from "./design-system/CommandPalette";

const nav = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, end: true, shortcut: "G+D" },
  { to: "/owner/orders", label: "Orders", icon: ShoppingBag, shortcut: "G+O" },
  { to: "/owner/bookings", label: "Bookings", icon: CalendarCheck, shortcut: "G+B" },
  { to: "/owner/customers", label: "Customers", icon: Users, shortcut: "G+C" },
  { to: "/owner/loyalty", label: "Loyalty", icon: Gift, shortcut: "G+L" },
  { to: "/owner/menu", label: "Menu", icon: UtensilsCrossed, shortcut: "G+M" },
  { to: "/owner/qr", label: "QR Codes", icon: QrCode, shortcut: "G+Q" },
  { to: "/owner/staff", label: "Staff", icon: UserRoundCog, shortcut: "G+S" },
  { to: "/owner/payments", label: "Payments", icon: Wallet, shortcut: "G+P" },
  { to: "/owner/billing", label: "Billing", icon: CreditCard, shortcut: "G+I" },
  { to: "/owner/settings", label: "Settings", icon: Settings },
];

export function OwnerLayout({
  children, title, subtitle, action,
}: { children: ReactNode; title: string; subtitle?: string; action?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [openPalette, setOpenPalette] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useAuth();
  const { cafe } = useOwnerCafe();
  const { toggle: toggleTheme, theme } = useTheme();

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
  const initials = (name.match(/\b(\w)/g) ?? ["C"]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="min-h-screen flex bg-background text-foreground transition-smooth">
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col transition-swift ${
          open ? "translate-x-0" : "-translate-x-full"
        } lg:translate-x-0`}
      >
        <div className="h-16 px-6 flex items-center justify-between border-b border-sidebar-border/40">
          <Link to="/dashboard" onClick={() => setOpen(false)} className="transition-transform active:scale-95 duration-100">
            <Logo variant="light" />
          </Link>
          <div className="px-2 py-0.5 rounded-full border border-sidebar-border bg-sidebar-accent/50 text-[10px] font-semibold text-sidebar-foreground/60 tracking-wider uppercase">
            SaaS
          </div>
        </div>
        
        {/* Navigation list */}
        <nav className="flex-1 p-3.5 space-y-1.5 overflow-y-auto">
          {nav.map(({ to, label, icon: Icon, end, shortcut }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold tracking-wide transition-swift group ${
                  isActive
                    ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-glow"
                    : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
                }`
              }
            >
              <div className="flex items-center gap-3">
                <Icon className="w-4 h-4 shrink-0 transition-transform group-hover:scale-110" />
                <span>{label}</span>
              </div>
              {shortcut && (
                <kbd className="hidden group-hover:inline-flex h-4 items-center rounded border border-sidebar-border bg-sidebar-accent px-1 text-[8px] font-mono text-sidebar-foreground/50 transition-opacity">
                  {shortcut}
                </kbd>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Profile section */}
        <div className="p-4 border-t border-sidebar-border/40 bg-sidebar-accent/10">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-accent flex items-center justify-center font-bold text-accent-foreground text-xs shadow-soft">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold truncate leading-tight">{name}</p>
              <p className="text-[10px] text-sidebar-foreground/50 truncate font-semibold leading-normal mt-0.5">{cafe?.name ?? "—"}</p>
            </div>
            <button onClick={onLogout} className="p-2 rounded-xl text-sidebar-foreground/60 hover:text-destructive hover:bg-destructive/10 transition-swift" aria-label="Sign out">
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {open && <div className="fixed inset-0 bg-black/50 z-30 lg:hidden backdrop-blur-sm transition-opacity duration-200" onClick={() => setOpen(false)} />}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-background/80 backdrop-blur-md border-b border-border/60">
          <div className="flex items-center gap-4 px-4 sm:px-8 py-3.5">
            <Button variant="ghost" size="icon" className="lg:hidden shrink-0" onClick={() => setOpen(!open)}>
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </Button>
            
            {/* Page title area */}
            <div className="flex-1 min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-foreground tracking-tight truncate">{title}</h1>
              {subtitle && <p className="text-xs text-muted-foreground mt-0.5 truncate">{subtitle}</p>}
            </div>

            {/* Quick search input mimicking Linear */}
            <button 
              onClick={() => setOpenPalette(true)}
              className="hidden md:flex items-center gap-2.5 px-3 py-1.5 rounded-lg border border-border/80 bg-muted/30 hover:bg-muted/60 transition-swift text-left text-xs text-muted-foreground w-40 lg:w-48 select-none"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="flex-1 text-[11px]">Search...</span>
              <kbd className="inline-flex h-4 items-center gap-0.5 rounded border border-border/80 bg-background px-1 font-mono text-[9px] font-medium text-muted-foreground shrink-0 shadow-soft">
                <span>⌘</span>
                <span>K</span>
              </kbd>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <NotificationsBell />
              <Button variant="ghost" size="icon" className="rounded-lg h-9 w-9 text-muted-foreground hover:text-foreground" onClick={toggleTheme} aria-label="Toggle dark mode">
                {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </Button>
              {action}
            </div>
          </div>
        </header>

        <main className="p-4 sm:p-8 max-w-7xl w-full mx-auto flex-1">
          <div key={location.pathname} className="animate-page-enter">
            {children}
          </div>
        </main>
      </div>

      <CommandPalette open={openPalette} onOpenChange={setOpenPalette} />
    </div>
  );
}
