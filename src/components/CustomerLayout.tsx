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
    <div className="min-h-[100dvh] bg-background text-foreground">
      {/* EDGE-TO-EDGE SCROLL: header and nav are fixed on top of the body.
          Body itself is the scroll container — content can extend full
          viewport and scroll behind the (opaque) bars for the immersive
          iOS feel. Padding-top/bottom on main keeps content readable
          when at rest, but bars stay fixed during scroll. */}

      {/* Top Header — FIXED at top, fully opaque. Content can scroll behind
          but the opaque bg-card hides it. */}
      <header className="fixed top-0 left-0 right-0 z-30 bg-background border-b border-border/40">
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

      {/* Main Content — edge-to-edge scroll. pt-16 keeps content below the
          fixed header when at rest, pb-32 keeps it above the floating
          pill. Content can scroll FULL HEIGHT — the opaque bars hide
          anything that goes behind them. */}
      <main className="pt-16 pb-32 min-h-[100dvh]">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6">
          <Outlet />
        </div>
      </main>

      {/* Bottom fade gradient — creates the GRADUAL DISAPPEAR effect.
          Content approaching the dock smoothly fades from clear to the
          background color over ~80px, so items "disappear gradually by
          going blurry" rather than hitting a hard wall. The dock's
          backdrop-blur then takes over for the final frosted effect. */}
      <div
        className="fixed left-0 right-0 bottom-0 h-[100px] z-30 pointer-events-none"
        style={{
          background:
            "linear-gradient(to bottom, transparent 0%, transparent 40%, hsl(var(--background) / 0.6) 70%, hsl(var(--background) / 0.92) 100%)",
        }}
        aria-hidden="true"
      />

      {/* Bottom Navigation — FLOATING PILL with FROSTED GLASS.
          bg-card/80 + backdrop-blur-2xl creates the iOS premium feel:
          content scrolling behind is visible but smoothly blurred (not
          directly disappearing). Combined with the fade gradient above,
          items "disappear gradually by going blurry" — first they fade
          into the background, then the frosted glass blurs whatever
          remains visible behind the dock. */}
      <nav className="fixed bottom-4 left-4 right-4 z-40 max-w-md mx-auto bg-card/80 backdrop-blur-2xl border border-border/60 shadow-elegant rounded-2xl safe-bottom transition-shadow duration-300">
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
