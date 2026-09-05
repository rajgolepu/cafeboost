import { Link, NavLink, useNavigate, useLocation } from "react-router-dom";
import { BarChart3, ClipboardList, History, LogOut, Menu, Store, Timer, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Logo } from "./Logo";
import { Button } from "./ui/button";
import { signOut, useAuth } from "@/hooks/useAuth";
import { useStaffCafe } from "@/hooks/useStaffCafe";
import { ErrorBoundary } from "./ErrorBoundary";

const baseNav = [
  { to: "/staff", label: "My queue", icon: ClipboardList, end: true },
  { to: "/staff/history", label: "My history", icon: History, end: true },
  { to: "/staff/me", label: "My stats", icon: BarChart3, end: true },
  { to: "/staff/shift", label: "Shift", icon: Timer, end: true },
];

export function StaffLayout({ children, title, subtitle, action }: { children: ReactNode; title: string; subtitle?: string; action?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { profile, roles } = useAuth();
  const { cafe, assignment } = useStaffCafe();
  const role = assignment?.role ?? roles.find((r) => ["chef", "runner"].includes(r));
  const nav = baseNav;
  const name = profile?.full_name ?? profile?.email ?? "Staff";
  const initials = (name.match(/\b(\w)/g) ?? ["S"]).slice(0, 2).join("").toUpperCase();
  const onLogout = async () => { await signOut(); navigate("/staff/join"); };

  return (
    <div className="min-h-screen flex bg-background">
      <aside className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col transition-transform ${open ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0`}>
        <div className="h-16 px-6 flex items-center justify-between border-b border-sidebar-border/60">
          <Link to="/staff" onClick={() => setOpen(false)}><Logo variant="light" /></Link>
          <div className="px-2 py-0.5 rounded-full border border-sidebar-border bg-sidebar-accent/60 text-[11px] font-medium text-sidebar-foreground/60 tracking-wide uppercase">
            Staff
          </div>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)} className={({ isActive }) => `flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-smooth ${isActive ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"}`}>
              <Icon className="w-4 h-4 opacity-90" /> {label}
            </NavLink>
          ))}
        </nav>
        <div className="p-3 border-t border-sidebar-border/60">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="w-9 h-9 rounded-lg bg-sidebar-accent flex items-center justify-center font-semibold text-sidebar-primary text-xs shrink-0">{initials}</div>
            <div className="flex-1 min-w-0">
              <p className="text-[13px] font-medium text-sidebar-foreground truncate leading-tight">{name}</p>
              <p className="text-[11px] text-sidebar-foreground/50 truncate leading-tight mt-0.5 capitalize">{role ?? "staff"} · {cafe?.name ?? "—"}</p>
            </div>
            <button onClick={onLogout} className="p-1.5 rounded-md text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 transition-smooth" aria-label="Sign out"><LogOut className="w-4 h-4" /></button>
          </div>
        </div>
      </aside>

      {open && <div className="fixed inset-0 bg-black/40 z-30 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-background/85 backdrop-blur-md border-b border-border/70">
          <div className="flex items-center gap-4 px-4 sm:px-8 py-3.5">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(!open)}>{open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}</Button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <Store className="w-3 h-3" /> {cafe?.name ?? "Staff Portal"}
                <span className="text-muted-foreground/40">/</span>
                <span className="truncate">{title}</span>
              </div>
              {subtitle ? (
                <p className="text-sm text-muted-foreground mt-0.5 truncate">{subtitle}</p>
              ) : (
                <p className="text-sm text-muted-foreground mt-0.5 truncate hidden sm:block capitalize">{role ?? "staff"} workspace</p>
              )}
            </div>
            {action}
          </div>
        </header>
        <main className="p-4 sm:p-8 max-w-7xl w-full mx-auto flex-1">
          <div key={location.pathname} className="animate-page-enter">
            {/* Layout-level boundary: a crash in a page's content degrades
                only this area — the staff sidebar shell stays usable. */}
            <ErrorBoundary variant="inline">{children}</ErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  );
}
