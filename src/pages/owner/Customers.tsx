import { useEffect, useMemo, useState } from "react";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Loader2, Search, Users } from "lucide-react";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { fetchCafeCustomers, type CustomerRow } from "@/services/customerService";
import { fmtDate, fmtDateTime } from "@/lib/datetime";
import { displayEmail, ticketName } from "@/lib/profileDisplay";

/**
 * Section 1.5 ROOT CAUSE + FIX (Customers not visible)
 * ----------------------------------------------------
 * Bug: legacy page selected only loyalty_memberships and rendered raw UUIDs;
 *      customers without loyalty enrolment were invisible; profile fields
 *      were never joined; owner had no SELECT policy on profiles.
 * Fix: customerService.fetchCafeCustomers builds a UNION of loyalty members
 *      and order-bearing customers, joins profiles, and falls back to the
 *      order's `customer_name` for unnamed users. Owner profile read is
 *      enabled by the `Owners read customer profiles` RLS policy.
 */
export default function OwnerCustomers() {
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!cafe) return;
    let cancelled = false;
    setLoading(true);
    void fetchCafeCustomers(cafe.id)
      .then((r) => { if (!cancelled) { setRows(r); setLoading(false); } })
      .catch(() => { if (!cancelled) { setLoading(false); import("sonner").then(m => m.toast.error("Couldn't load customers")); } });
    return () => { cancelled = true; };
  }, [cafe]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(r => (r.full_name ?? "").toLowerCase().includes(needle)
      || (r.email ?? "").toLowerCase().includes(needle)
      || (r.phone ?? "").toLowerCase().includes(needle));
  }, [rows, q]);

  if (cafeLoading || loading) return <OwnerLayout title="Customers"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div></OwnerLayout>;

  return (
    <OwnerLayout title="Customers" subtitle={`${rows.length} total`}>
      <div className="relative mb-4 max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input className="pl-10" placeholder="Search name, email, phone…" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {rows.length === 0 ? (
        <Card className="p-10 text-center">
          <Users className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">No customers yet</p>
          <p className="text-sm text-muted-foreground mt-2">Share your QR codes to start growing your customer base.</p>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground uppercase border-b border-border">
              <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Birthday</th><th className="px-4 py-3 text-right">Visits</th><th className="px-4 py-3 text-right">Points</th><th className="px-4 py-3">Last visit</th><th className="px-4 py-3">Joined</th></tr>
            </thead>
            <tbody>
              {filtered.map(r => (
                <tr key={r.customer_user_id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-3"><p className="font-medium">{ticketName(r.full_name, r.phone)}</p>{displayEmail(r.email) && <p className="text-xs text-muted-foreground">{displayEmail(r.email)}</p>}</td>
                  <td className="px-4 py-3 text-muted-foreground">{r.phone ?? "—"}</td>
                  <td className="px-4 py-3 text-muted-foreground">{r.birthday ?? "—"}</td>
                  <td className="px-4 py-3 text-right">{r.total_visits}</td>
                  <td className="px-4 py-3 text-right font-semibold">{r.loyalty_points}</td>
                  <td className="px-4 py-3 text-muted-foreground">{r.last_visit_at ? fmtDate(r.last_visit_at) : "—"}</td>
                  <td className="px-4 py-3 text-muted-foreground">{fmtDate(r.joined_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </OwnerLayout>
  );
}
