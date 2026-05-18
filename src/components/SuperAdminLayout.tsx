import { Link, NavLink, useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard, Building2, CreditCard, Package, Settings, LogOut, Menu, X, Receipt, Shield, Moon, Sun,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { Button } from "./ui/button";
import { signOut, useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";

/**
 * Super admin portal layout. Mounted under /admin/*.
 * Only reachable by users with the `super_admin` role in `user_roles`.
 *
 * To create the first super admin (one-time bootstrap):
 *   INSERT INTO public.user_roles (user_id, role)
 *   VALUES ('<your-auth-user-uuid>', 'super_admin'::public.app_role);
 *
 * No public signup flow. Intentional.
 */
const nav = [
  { to: "/admin",                label: "Dashboard",     icon: LayoutDashboard, end: true },
  { to: "/admin/cafes",          label: "Cafes",         icon: Building2 },
  { to: "/admin/subscriptions",  label: "Subscriptions", icon: CreditCard },
  { to: "/admin/plans",          label: "Plans",         icon: Package },
  { to: "/admin/billing",        label: "Billing events", icon: Receipt },
  { to: "/admin/settings",       label: "Platform",      icon: Settings },
];

export function SuperAdminLayout({
  children, title, subtitle, action,
}: { children: ReactNode; title: string; subtitle?: string; action?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useAuth();
  const { toggle: toggleTheme, theme } = useTheme();

  const onLogout = async () => { await signOut(); navigate("/"); };

  const name = profile?.full_name ?? profile?.email ?? "Admin";
  const initials = (name.match(/\b(\w)/g) ?? ["A"]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="min-h-screen flex bg-background">
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col transition-transform ${
          open ? "translate-x-0" : "-translate-x-full"
        } lg:translate-x-0`}
      >
        <div className="h-16 px-6 flex items-center justify-between border-b border-sidebar-border">
          <Link to="/admin" onClick={() => setOpen(false)}><Logo variant="light" /></Link>
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded-full">
            <Shield className="w-3 h-3" /> Admin
          </span>
        </div>
        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-smooth ${
                  isActive
                    ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-soft"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                }`
              }
            >
              <Icon className="w-5 h-5" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="p-4 border-t border-sidebar-border">
          <div className="flex items-center gap-3 px-2 py-3">
            <div className="w-10 h-10 rounded-full bg-gradient-accent flex items-center justify-center font-semibold text-accent-foreground">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold truncate">{name}</p>
              <p className="text-xs text-sidebar-foreground/60 truncate">Super admin</p>
            </div>
            <button onClick={onLogout} className="p-2 rounded-lg hover:bg-sidebar-accent transition-smooth" aria-label="Sign out">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {open && <div className="fixed inset-0 bg-black/40 z-30 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex-1 min-w-0">
        <header className="sticky top-0 z-20 bg-background/80 backdrop-blur-md border-b border-border">
          <div className="flex items-center gap-4 px-4 sm:px-8 py-4">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(!open)}>
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </Button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                <Shield className="w-3.5 h-3.5" /> CafeBoost Platform
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-foreground truncate">{title}</h1>
              {subtitle && <p className="text-sm text-muted-foreground mt-0.5 truncate">{subtitle}</p>}
            </div>
            <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="Toggle dark mode">
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </Button>
            {action}
          </div>
        </header>
        <main className="p-4 sm:p-8 max-w-7xl">
          <div key={location.pathname} className="animate-page-enter">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
