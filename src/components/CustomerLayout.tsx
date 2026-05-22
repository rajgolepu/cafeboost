import { Link, NavLink, useNavigate, useLocation } from "react-router-dom";
import { Home, UtensilsCrossed, CalendarCheck, Gift, ClipboardList, User, LogOut, Coffee, ChevronDown, Moon, Sun } from "lucide-react";
import { type ReactNode } from "react";
import { Logo } from "./Logo";
import { Button } from "./ui/button";
import { PageTransition } from "./PageTransition";
import { signOut, useAuth } from "@/hooks/useAuth";
import { useActiveCafe, setActiveCafe } from "@/lib/cafeContext";
import { useTheme } from "@/hooks/useTheme";

const nav = [
  { to: "/app", label: "Home", icon: Home, end: true },
  { to: "/app/menu", label: "Menu", icon: UtensilsCrossed },
  { to: "/app/bookings", label: "Bookings", icon: CalendarCheck },
  { to: "/app/rewards", label: "Rewards", icon: Gift },
  { to: "/app/orders", label: "Orders", icon: ClipboardList },
  { to: "/app/profile", label: "Profile", icon: User },
];

export function CustomerLayout({
  children, title, subtitle, action,
}: { children: ReactNode; title?: string; subtitle?: string; action?: ReactNode }) {
  const { user, profile } = useAuth();
  const cafe = useActiveCafe();
  const navigate = useNavigate();
  const location = useLocation();
  const { toggle: toggleTheme, theme } = useTheme();

  const onLogout = async () => { await signOut(); navigate("/discover"); };
  const switchCafe = () => { setActiveCafe(null); navigate("/discover"); };

  return (
    <div className="min-h-screen bg-background text-foreground transition-smooth pb-36 lg:pb-12">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-background/80 backdrop-blur-md border-b border-border/40">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link to="/app" className="transition-transform active:scale-95 duration-100">
              <Logo />
            </Link>
            {!user ? (
              <button
                type="button"
                onClick={switchCafe}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-accent bg-accent-soft px-3 py-1.5 rounded-full hover:bg-accent/10 transition-swift active:scale-95 max-w-[160px] sm:max-w-[200px]"
                title="Switch cafe"
              >
                <Coffee className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{cafe?.name ?? "Pick a cafe"}</span>
                <ChevronDown className="w-3 h-3 opacity-60 shrink-0" />
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-accent bg-accent-soft px-3 py-1.5 rounded-full max-w-[160px] sm:max-w-[200px]" title="Current cafe">
                <Coffee className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{cafe?.name ?? "Pick a cafe"}</span>
              </div>
            )}
            {cafe?.table && (
              <span className="text-[10px] font-bold bg-foreground text-background px-2.5 py-1 rounded-full shadow-soft" title="Ordering for table">
                Table {cafe.table}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="icon" className="h-9 w-9 rounded-xl text-muted-foreground hover:text-foreground" onClick={toggleTheme} aria-label="Toggle dark mode">
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </Button>
            {user ? (
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-muted-foreground hidden sm:inline px-1">
                  {profile?.full_name?.split(" ")[0] ?? "Hello"}
                </span>
                <Button variant="ghost" size="icon" className="h-9 w-9 rounded-xl text-muted-foreground hover:text-destructive hover:bg-destructive/10" onClick={onLogout} aria-label="Sign out">
                  <LogOut className="w-4 h-4" />
                </Button>
              </div>
            ) : (
              <Button variant="outline" size="sm" className="rounded-xl h-8 text-xs font-bold px-3" onClick={() => navigate("/auth?mode=signin")}>
                Sign in
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-6">
        {(title || action) && (
          <div className="flex items-end justify-between gap-3 mb-6">
            <div className="min-w-0">
              {title && <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">{title}</h1>}
              {subtitle && <p className="text-xs text-muted-foreground font-medium mt-1">{subtitle}</p>}
            </div>
            {action && <div className="shrink-0">{action}</div>}
          </div>
        )}
        <PageTransition key={location.pathname}>
          {children}
        </PageTransition>
      </div>

      {/* Modern B2C Floating Navigation Bar */}
      <nav className="fixed bottom-4 left-4 right-4 z-40 max-w-md mx-auto bg-card/90 backdrop-blur-md border border-border/80 shadow-elegant rounded-2xl safe-bottom">
        <div className="grid grid-cols-6 px-1.5 py-1">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-bold tracking-wide transition-swift rounded-xl ${
                  isActive 
                    ? "text-accent bg-accent-soft/40" 
                    : "text-muted-foreground/80 hover:text-foreground hover:bg-muted/30"
                }`
              }
            >
              <Icon className="w-4.5 h-4.5" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
