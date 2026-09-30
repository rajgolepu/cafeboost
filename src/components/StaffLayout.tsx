/**
 * StaffLayout — thin wrapper around the shared SidebarShell with the
 * staff portal's slots. The chrome itself lives in shells/SidebarShell.tsx.
 */
import { Store } from "lucide-react";
import { BarChart3, ClipboardList, History, Timer } from "lucide-react";
import type { ReactNode } from "react";
import { SidebarShell, type SidebarNavGroup } from "./shells/SidebarShell";
import { useAuth } from "@/hooks/useAuth";
import { useStaffCafe } from "@/hooks/useStaffCafe";
import { ThemeToggle } from "./ThemeToggle";

const navGroups: SidebarNavGroup[] = [
  {
    items: [
      { to: "/staff", label: "My queue", icon: ClipboardList, end: true },
      { to: "/staff/history", label: "My history", icon: History, end: true },
      { to: "/staff/me", label: "My stats", icon: BarChart3, end: true },
      { to: "/staff/shift", label: "Shift", icon: Timer, end: true },
    ],
  },
];

export function StaffLayout({
  children, title, subtitle, action,
}: { children: ReactNode; title: string; subtitle?: string; action?: ReactNode }) {
  const { roles } = useAuth();
  const { cafe, assignment } = useStaffCafe();
  const role = assignment?.role ?? roles.find((r) => ["chef", "runner"].includes(r));

  return (
    <SidebarShell
      navGroups={navGroups}
      homePath="/staff"
      signOutTo="/staff/join"
      badge={
        <div className="px-2 py-0.5 rounded-full border border-sidebar-border bg-sidebar-accent/60 text-[11px] font-medium text-sidebar-foreground/60 tracking-wide uppercase">
          Staff
        </div>
      }
      breadcrumb={
        <>
          <Store className="w-3 h-3" /> {cafe?.name ?? "Staff Portal"}
        </>
      }
      footerNote={<span className="capitalize">{role ?? "staff"} · {cafe?.name ?? "—"}</span>}
      defaultSubtitle={<span className="capitalize">{role ?? "staff"} workspace</span>}
      action={action}
      title={title}
      subtitle={subtitle}
      headerActions={<ThemeToggle />}
    >
      {children}
    </SidebarShell>
  );
}
