import { NavLink, useNavigate, useLocation, Outlet } from "react-router-dom";
import { Home, UtensilsCrossed, CalendarCheck, Gift, ClipboardList, User, LogOut, Coffee, ChevronDown, Moon, Sun } from "lucide-react";
import { signOut, useAuth } from "@/hooks/useAuth";
import { useActiveCafe, setActiveCafe } from "@/lib/cafeContext";
import { useTheme } from "@/hooks/useTheme";
import { Logo } from "./Logo";
import { prefetchers, type PrefetchKey } from "@/lib/prefetchers";
import type { MouseEvent, TouchEvent } from "react";

const nav = [
  { to: "/app", label: "Home", icon: Home, end: true, prefetchKey: "home" as PrefetchKey },
  { to: "/app/menu", label: "Menu", icon: UtensilsCrossed, prefetchKey: "menu" as PrefetchKey },
  { to: "/app/bookings", label: "Bookings", icon: CalendarCheck, prefetchKey: "bookings" as PrefetchKey },
  { to: "/app/rewards", label: "Rewards", icon: Gift, prefetchKey: "rewards" as PrefetchKey },
  { to: "/app/orders", label: "Orders", icon: ClipboardList, prefetchKey: "orders" as PrefetchKey },
  { to: "/app/profile", label: "Profile", icon: User, prefetchKey: "profile" as PrefetchKey },
];

function prefetchHandlers(key: PrefetchKey) {
  const fn = prefetchers[key];
  return {
    onMouseEnter: fn,
    onFocus: fn,
    onTouchStart: fn as unknown as (e: TouchEvent<HTMLElement>) => void,
  } as {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => void;
    onFocus: (e: MouseEvent<HTMLElement>) => void;
    onTouchStart: (e: TouchEvent<HTMLElement>) => void;
  };
}

export function CustomerLayout() {
  const { user, profile } = useAuth();
  const cafe = useActiveCafe();
  const navigate = useNavigate();
  const location = useLocation();
  const { toggle: toggleTheme, theme } = useTheme();

  const onLogout = async () => { await signOut(); navigate("/discover"); };
  const switchCafe = () => { setActiveCafe(null); navigate("/discover"); };

  return (
    <div className="h-[100dvh] bg-background text-foreground flex flex-col">
      {/* Top Header — fully opaque, sized to header height (shrink-0) so it
          always stays at the top of the viewport. Never scrolls. */}
      <header className="shrink-0 z-30 bg-background border-b border-border/40">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <NavLink to="/app" className="transition-transform active:scale-95 duration-100 shrink-0">
              <Logo />
            </NavLink>
            {!user ? (
              <button
                type="button"
                onClick={switchCafe}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-accent bg-accent-soft px-3 py-1.5 rounded-full hover:bg-accent/10 transition-swift active:scale-95 min-w-0 max-w-[120px] sm:max-w-[200px]"
                title="Switch cafe"
              >
                <Coffee className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate min-w-0">{cafe?.name ?? "Pick a cafe"}</span>
                <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-accent bg-accent-soft px-3 py-1.5 rounded-full min-w-0 max-w-[120px] sm:max-w-[200px]" title="Current cafe">
                <Coffee className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate min-w-0">{cafe?.name ?? "Pick a cafe"}</span>
              </div>
            )}
            {cafe?.table && (
              <span className="text-[10px] font-bold bg-foreground text-background px-2.5 py-1 rounded-full shadow-soft shrink-0 hidden xs:inline-block sm:inline-block" title="Ordering for table">
                Table {cafe.table}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              onClick={toggleTheme}
              aria-label="Toggle dark mode"
              data-cursor="Theme"
              className="h-9 w-9 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/60 active:scale-95 transition-transform"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {user ? (
              <div className="flex items-center gap-1 sm:gap-1.5">
                <span className="text-xs font-bold text-muted-foreground hidden sm:inline px-1">
                  {profile?.full_name?.split(" ")[0] ?? "Hello"}
                </span>
                <button
                  onClick={onLogout}
                  aria-label="Sign out"
                  data-cursor="Sign out"
                  className="h-9 w-9 rounded-xl text-muted-foreground hover:text-destructive hover:bg-destructive/10 active:scale-95 transition-transform inline-flex items-center justify-center"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => navigate("/auth?mode=signin")}
                data-cursor="Sign in"
                className="h-8 px-3 text-xs font-bold rounded-xl border border-border/80 hover:bg-muted/40 active:scale-95 transition-transform"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content — scrollable middle, sized to remaining viewport height
          (subtracting fixed top header). Bottom nav is floating-fixed, so we
          add pb-32 here so content is never hidden under the floating pill. */}
      <main className="flex-1 min-h-0 overflow-y-auto bg-background pb-32">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6">
          <Outlet />
        </div>
      </main>

      {/* Bottom Navigation — FLOATING PILL (restored previous design).
          Fixed at bottom-4, max-w-md centered, rounded-2xl with shadow-elegant.
          Fully opaque (bg-card, not /90) so content never bleeds through. */}
      <nav className="fixed bottom-4 left-4 right-4 z-40 max-w-md mx-auto bg-card border border-border/80 shadow-elegant rounded-2xl safe-bottom">
        <div className="grid grid-cols-6 px-1.5 py-1">
          {nav.map(({ to, label, icon: Icon, end, prefetchKey }) => {
            const isActive = end
              ? location.pathname === to
              : location.pathname.startsWith(to);
            return (
              <NavLink
                key={to}
                to={to}
                end={end}
                {...prefetchHandlers(prefetchKey)}
                data-cursor={label}
                className={() =>
                  `flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-bold tracking-wide transition-swift rounded-xl ${
                    isActive
                      ? "text-accent bg-accent-soft/40"
                      : "text-muted-foreground/80 hover:text-foreground hover:bg-muted/30"
                  }`
                }
              >
                <Icon className="w-[18px] h-[18px]" />
                <span>{label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
