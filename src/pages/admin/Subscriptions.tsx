import { Link } from "react-router-dom";
import { CreditCard, ArrowRight } from "lucide-react";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * Subscriptions overview lives on the Cafes page (with status filter).
 * This page exists as a navigational landing pad and quick filter shortcuts.
 */
export default function AdminSubscriptions() {
  const links = [
    { to: "/admin/cafes?status=trialing",  label: "Currently trialing", desc: "Cafes inside their free trial" },
    { to: "/admin/cafes?status=active",    label: "Active",             desc: "Paying subscribers" },
    { to: "/admin/cafes?status=past_due",  label: "Past due",           desc: "Failed payments, in grace period" },
    { to: "/admin/cafes?status=cancelled", label: "Cancelled",          desc: "No longer subscribed" },
    { to: "/admin/cafes?status=paused",    label: "Paused",             desc: "Manually paused by admin" },
  ];

  return (
    <SuperAdminLayout title="Subscriptions" subtitle="Filter cafes by subscription status">
      <Card className="p-5 mb-4">
        <h2 className="font-display text-lg font-bold mb-3 flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-accent" /> Manage subscriptions
        </h2>
        <p className="text-sm text-muted-foreground">
          Subscriptions are managed per-cafe. Click into any status below or jump straight to <Link to="/admin/cafes" className="text-accent hover:underline">all cafes</Link>.
        </p>
      </Card>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {links.map((l) => (
          <Link key={l.to} to={l.to}>
            <Card className="p-5 hover:shadow-soft transition-smooth h-full">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-display text-base font-bold">{l.label}</p>
                  <p className="text-xs text-muted-foreground mt-1">{l.desc}</p>
                </div>
                <ArrowRight className="w-4 h-4 text-muted-foreground" />
              </div>
            </Card>
          </Link>
        ))}
      </div>
      <div className="mt-6">
        <Link to="/admin/billing"><Button variant="outline" size="sm">View billing event log →</Button></Link>
      </div>
    </SuperAdminLayout>
  );
}
