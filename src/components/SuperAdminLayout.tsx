import { Link, NavLink, useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard, Building2, CreditCard, Package, Settings, LogOut, Menu, X, Receipt, Shield, Users, ShieldCheck,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { Button } from "./ui/button";
import { signOut, useAuth } from "@/hooks/useAuth";
import { ThemeToggle } from "./ThemeToggle";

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
const navGroups: { label: string; items: { to: string; label: string; icon: typeof LayoutDashboard; end?: boolean }[] }[] = [
  {
    label: "Platform",
    items: [
      { to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true },
      { to: "/admin/cafes", label: "Cafes", icon: Building2 },
      { to: "/admin/users", label: "Users", icon: Users },
    ],
  },
  {
    label: "Revenue",
    items: [
      { to: "/admin/subscriptions", label: "Subscriptions", icon: CreditCard },
      { to: "/admin/plans", label: "Plans", icon: Package },
      { to: "/admin/billing", label: "Billing events", icon: Receipt },
    ],
  },
  {
    label: "System",
    items: [
      { to: "/admin/privacy", label: "Privacy", icon: ShieldCheck },
      { to: "/admin/settings", label: "Platform", icon: Settings },
    ],
  },
];

export function SuperAdminLayout({
  children, title, subtitle, action,
}: { children: ReactNode; title: string; subtitle?: string; action?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useAuth();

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
        <div className="h-16 px-6 flex items-center justify-between border-b border-sidebar-border/60">
          <Link to="/admin" onClick={() => setOpen(false)}><Logo variant="light" /></Link>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded-full">
            <Shield className="w-3 h-3" /> Admin
          </span>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.label}>
              <div className="px-3 pb-2 text-[11px] font-semibold text-sidebar-foreground/40 uppercase tracking-wider">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map(({ to, label, icon: Icon, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    onClick={() => setOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-smooth ${
                        isActive
                          ? "bg-sidebar-primary text-sidebar-primary-foreground"
                          : "text-sidebar-foreground/80 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 opacity-90" />
                    {label}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="p-3 border-t border-sidebar-border/60">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="w-9 h-9 rounded-lg bg-sidebar-accent flex items-center justify-center font-semibold text-sidebar-primary text-xs shrink-0">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[13px] font-medium text-sidebar-foreground truncate leading-tight">{name}</p>
              <p className="text-[11px] text-sidebar-foreground/50 truncate leading-tight mt-0.5">Platform admin</p>
            </div>
            <button onClick={onLogout} className="p-1.5 rounded-md text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 transition-smooth" aria-label="Sign out">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {open && <div className="fixed inset-0 bg-black/40 z-30 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-background/85 backdrop-blur-md border-b border-border/70">
          <div className="flex items-center gap-4 px-4 sm:px-8 py-3.5">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(!open)}>
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </Button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <Shield className="w-3 h-3" /> CafeBoost Platform
                <span className="text-muted-foreground/40">/</span>
                <span className="truncate">{title}</span>
              </div>
              {subtitle ? (
                <p className="text-sm text-muted-foreground mt-0.5 truncate">{subtitle}</p>
              ) : (
                <p className="text-sm text-muted-foreground mt-0.5 truncate hidden sm:block">Platform operations console</p>
              )}
            </div>
            <ThemeToggle />
            {action}
          </div>
        </header>
        <main className="p-4 sm:p-8 max-w-7xl w-full mx-auto flex-1">
          <div key={location.pathname} className="animate-page-enter">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
