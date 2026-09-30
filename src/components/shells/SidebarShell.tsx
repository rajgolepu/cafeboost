/**
 * SidebarShell — the single sidebar+topbar chrome for operator surfaces
 * (owner console, staff portal, super-admin). OwnerLayout/StaffLayout/
 * SuperAdminLayout were three near-identical copies; workspace-specific
 * bits (nav config, badge, breadcrumb, footer note, header controls)
 * arrive as slots so the visual language lives in exactly one place.
 *
 * Redesign v2: refined dark sidebar, soft accent-tinted active pill,
 * condensed sticky header, sequential G+ shortcuts derived FROM the nav
 * config — the previous hardcoded owner switch sent G+S to Settings while
 * the kbd badge next to "Staff" claimed G+S (the hint lied).
 */
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { LogOut, Menu, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "../Logo";
import { Button } from "../ui/button";
import { signOut, useAuth } from "@/hooks/useAuth";
import { ErrorBoundary } from "../ErrorBoundary";
import { useScrolled } from "../design-system/ScrollFX";
import { preloadOperatorChunks } from "@/lib/prefetchers";

export interface SidebarNavItem {
  to: string;
  label: string;
  icon: typeof LogOut;
  end?: boolean;
  /** Sequential shortcut shown on hover, e.g. "G+O". Wired by the shell. */
  shortcut?: string;
}

export interface SidebarNavGroup {
  label?: string;
  items: SidebarNavItem[];
}

interface SidebarShellProps {
  navGroups: SidebarNavGroup[];
  children: ReactNode;
  title: string;
  /** Page-provided subtitle; when absent, `defaultSubtitle` shows (hidden on xs). */
  subtitle?: string;
  defaultSubtitle?: ReactNode;
  /** Page-provided header control (far right). */
  action?: ReactNode;
  /** Layout-level header controls (palette trigger, bell, theme…). */
  headerActions?: ReactNode;
  /** Pill/badge on the brand row (workspace label, admin shield…). */
  badge?: ReactNode;
  /** Left breadcrumb segment before "/ {title}" (cafe switcher, portal name…). */
  breadcrumb?: ReactNode;
  /** Owner-facing brand: the cafe's own name, shown as the sidebar's brand
   *  text under a small CafeBoost kicker (owners want THEIR name, not ours). */
  brandTitle?: string;
  /** Second line in the account footer (cafe name, role · cafe, "Platform admin"). */
  footerNote?: ReactNode;
  homePath: string;
  signOutTo: string;
}

export function SidebarShell({
  navGroups, children, title, subtitle, defaultSubtitle, action, headerActions,
  badge, breadcrumb, brandTitle, footerNote, homePath, signOutTo,
}: SidebarShellProps) {
  const [open, setOpen] = useState(false);
  const scrolled = useScrolled();
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useAuth();

  // Warm the other operator route chunks on idle: the shell must NEVER be
  // swapped for a skeleton on first navigation — only data may take time.
  useEffect(() => {
    preloadOperatorChunks();
  }, []);

  // Sequential shortcuts (G, then the suffix from the nav config). Derived
  // from navGroups so a kbd hint can never disagree with the actual mapping.
  useEffect(() => {
    const shortcutMap = new Map<string, string>();
    for (const group of navGroups) {
      for (const item of group.items) {
        if (!item.shortcut) continue;
        const key = item.shortcut.split("+")[1]?.toLowerCase();
        if (key && !shortcutMap.has(key)) shortcutMap.set(key, item.to);
      }
    }
    if (shortcutMap.size === 0) return;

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
        const targetPath = shortcutMap.get(e.key.toLowerCase());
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
  }, [navGroups, navigate]);

  const onLogout = async () => {
    await signOut();
    navigate(signOutTo);
  };

  const name = profile?.full_name ?? profile?.email ?? "Account";
  const initials = (name.match(/\b(\w)/g) ?? ["C"]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col transition-swift ${
          open ? "translate-x-0" : "-translate-x-full"
        } lg:translate-x-0`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-sidebar-border/60">
          <Link to={homePath} onClick={() => setOpen(false)} className="min-w-0 transition-transform active:scale-95 duration-100">
            {brandTitle ? (
              <span className="block min-w-0" title={brandTitle}>
                <span className="block text-sm font-bold leading-tight text-sidebar-foreground truncate">
                  {brandTitle}
                </span>
                <span className="block text-[9px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/45">
                  Powered by CafeBoost
                </span>
              </span>
            ) : (
              <Logo variant="light" />
            )}
          </Link>
          {badge}
        </div>

        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {navGroups.map((group, gi) => (
            <div key={group.label ?? gi}>
              {group.label && (
                <div className="px-3 pb-2 text-[11px] font-semibold text-sidebar-foreground/40 uppercase tracking-wider">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map(({ to, label, icon: Icon, end, shortcut }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    onClick={() => setOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-[13px] font-medium transition-swift group ${
                        isActive
                          ? "bg-sidebar-primary/15 text-sidebar-foreground"
                          : "text-sidebar-foreground/75 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-sidebar-primary" : "opacity-80"}`} />
                          <span className="truncate">{label}</span>
                        </span>
                        {shortcut && (
                          <kbd className="hidden group-hover:inline-flex h-4 items-center rounded border border-sidebar-border bg-sidebar-accent/60 px-1 font-mono text-[11px] text-sidebar-foreground/50 transition-opacity">
                            {shortcut}
                          </kbd>
                        )}
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>

        {/* Account identity + sign-out */}
        <div className="p-3 border-t border-sidebar-border/60">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="w-9 h-9 rounded-lg bg-sidebar-accent flex items-center justify-center font-semibold text-sidebar-primary text-xs shrink-0">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[13px] font-medium text-sidebar-foreground truncate leading-tight">{name}</p>
              <div className="text-[11px] text-sidebar-foreground/50 truncate leading-tight mt-0.5">{footerNote}</div>
            </div>
            <button
              onClick={onLogout}
              className="p-1.5 rounded-md text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 transition-swift"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-30 lg:hidden backdrop-blur-sm transition-opacity duration-200"
          onClick={() => setOpen(false)}
        />
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header
          className={`sticky top-0 z-20 bg-background/85 backdrop-blur-md border-b border-border/60 transition-all duration-300 ${
            scrolled ? "shadow-soft" : ""
          }`}
        >
          <div className="flex items-center gap-4 px-4 sm:px-8 py-3.5">
            <Button variant="ghost" size="icon" className="lg:hidden shrink-0" onClick={() => setOpen(!open)}>
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </Button>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                {breadcrumb}
                <span className="text-muted-foreground/40">/</span>
                <span className="truncate">{title}</span>
              </div>
              {subtitle ? (
                <p className="text-sm text-muted-foreground mt-0.5 truncate">{subtitle}</p>
              ) : (
                <p className="text-sm text-muted-foreground mt-0.5 truncate hidden sm:block">{defaultSubtitle}</p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {headerActions}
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
    </div>
  );
}
