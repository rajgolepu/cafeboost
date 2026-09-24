import { useCallback, useEffect, useState } from "react";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fmtDateTime } from "@/lib/datetime";

/**
 * Admin → Privacy. DPDP queue: data-subject requests (export / erasure /
 * correction / grievance) plus the deletion tombstones that block free-trial
 * re-abuse. Erasure is self-service in the product today; here an admin can
 * close requests that were actioned manually.
 */
interface PrivacyRequest {
  id: string;
  user_id: string | null;
  request_type: string;
  status: string;
  details: string | null;
  created_at: string;
  handled_at: string | null;
}
interface Tombstone {
  email: string | null;
  phone: string | null;
  was_role: string;
  deleted_at: string;
}

export default function AdminPrivacy() {
  const [reqs, setReqs] = useState<PrivacyRequest[]>([]);
  const [stones, setStones] = useState<Tombstone[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [r, t] = await Promise.all([
      supabase.rpc("admin_list_privacy_requests"),
      supabase.rpc("admin_list_tombstones"),
    ]);
    setReqs((r.data as unknown as PrivacyRequest[]) ?? []);
    setStones((t.data as unknown as Tombstone[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const markHandled = async (id: string) => {
    setBusyId(id);
    const { data } = await supabase.rpc("admin_handle_privacy_request", { p_request_id: id });
    setBusyId(null);
    const r = data as { error?: string } | null;
    if (!r?.error) void load();
  };

  return (
    <SuperAdminLayout title="Privacy">
      <h2 className="text-lg font-bold mb-3">Data-subject requests</h2>
      {loading ? (
        <div className="grid place-items-center py-16"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : (
        <Card className="overflow-x-auto mb-8">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground uppercase border-b border-border">
              <tr>
                <th className="px-4 py-3">Type</th><th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Details</th><th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {reqs.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-3 font-medium capitalize">{r.request_type}</td>
                  <td className="px-4 py-3">
                    <span className={`text-[11px] rounded px-2 py-0.5 font-semibold ${
                      r.status === "completed" ? "bg-success/15 text-success"
                      : r.status === "rejected" ? "bg-destructive/15 text-destructive"
                      : "bg-amber-500/15 text-amber-600"}`}>
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground max-w-64 truncate">{r.details ?? "—"}</td>
                  <td className="px-4 py-3 text-muted-foreground">{fmtDateTime(r.created_at)}</td>
                  <td className="px-4 py-3 text-right">
                    {r.status !== "completed" && r.status !== "rejected" ? (
                      <Button
                        size="sm" variant="outline"
                        disabled={busyId === r.id}
                        onClick={() => void markHandled(r.id)}
                      >
                        {busyId === r.id ? <Loader2 className="w-3 h-3 animate-spin" /> : "Mark handled"}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">{fmtDateTime(r.handled_at)}</span>
                    )}
                  </td>
                </tr>
              ))}
              {reqs.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">No requests.</td></tr>
              )}
            </tbody>
          </table>
        </Card>
      )}

      <h2 className="text-lg font-bold mb-1">Deletion tombstones</h2>
      <p className="text-sm text-muted-foreground mb-3">
        Deleted accounts keep only their login identity here — the email/phone
        can sign up again but never receives another free trial.
      </p>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground uppercase border-b border-border">
            <tr>
              <th className="px-4 py-3">Email</th><th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">Was role</th><th className="px-4 py-3">Deleted</th>
            </tr>
          </thead>
          <tbody>
            {stones.map((t, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                <td className="px-4 py-3 font-medium">{t.email ?? "—"}</td>
                <td className="px-4 py-3 text-muted-foreground">{t.phone ?? "—"}</td>
                <td className="px-4 py-3">{t.was_role}</td>
                <td className="px-4 py-3 text-muted-foreground">{fmtDateTime(t.deleted_at)}</td>
              </tr>
            ))}
            {stones.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-10 text-center text-muted-foreground">No tombstones yet.</td></tr>
            )}
          </tbody>
        </table>
      </Card>
    </SuperAdminLayout>
  );
}
