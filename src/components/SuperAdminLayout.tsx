/**
 * SuperAdminLayout — thin wrapper around the shared SidebarShell with the
 * platform admin portal's slots. The chrome itself lives in
 * shells/SidebarShell.tsx.
 *
 * Only reachable by users with the `super_admin` role in `user_roles`.
 *
 * To create the first super admin (one-time bootstrap):
 *   INSERT INTO public.user_roles (user_id, role)
 *   VALUES ('<your-auth-user-uuid>', 'super_admin'::public.app_role);
 *
 * No public signup flow. Intentional.
 */
import {
  LayoutDashboard, Building2, CreditCard, Package, Settings, Receipt, Shield, ShieldCheck, Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { SidebarShell, type SidebarNavGroup } from "./shells/SidebarShell";
import { ThemeToggle } from "./ThemeToggle";

const navGroups: SidebarNavGroup[] = [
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
  return (
    <SidebarShell
      navGroups={navGroups}
      homePath="/admin"
      signOutTo="/for-cafes/auth"
      badge={
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded-full">
          <Shield className="w-3 h-3" /> Admin
        </span>
      }
      breadcrumb={
        <>
          <Shield className="w-3 h-3" /> CafeBoost Platform
        </>
      }
      footerNote="Platform admin"
      defaultSubtitle="Platform operations console"
      action={action}
      title={title}
      subtitle={subtitle}
      headerActions={<ThemeToggle />}
    >
      {children}
    </SidebarShell>
  );
}
