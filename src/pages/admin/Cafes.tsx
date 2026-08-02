import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, Loader2, Building2, ExternalLink, MoreVertical, Pause, Play, Calendar, X } from "lucide-react";
import { toast } from "sonner";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

type CafeRow = {
  cafe_id: string;
  cafe_name: string;
  cafe_slug: string;
  city: string | null;
  owner_email: string | null;
  owner_name: string | null;
  subscription_status: "trialing" | "active" | "past_due" | "cancelled" | "paused" | null;
  plan_code: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  cafe_created_at: string;
  total_orders: number;
  total_revenue_inr: number;
};

const fmtINR = (n: number | string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(n) || 0);

const statusVariant: Record<string, string> = {
  trialing: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  active: "bg-success/15 text-success",
  past_due: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  cancelled: "bg-destructive/15 text-destructive",
  paused: "bg-muted text-muted-foreground",
};

export default function AdminCafes() {
  const [searchParams] = useSearchParams();
  const [rows, setRows] = useState<CafeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  // BUG-ADM-3 FIX: read ?status= from URL on first mount so links from
  // /admin/subscriptions land pre-filtered. Re-sync if the user navigates
  // to a different status link while already on this page.
  const [statusFilter, setStatusFilter] = useState<string>(
    () => searchParams.get("status") ?? ""
  );
  const [extendOpen, setExtendOpen] = useState<{ cafe: CafeRow; days: number } | null>(null);
  const [pauseOpen, setPauseOpen] = useState<{ cafe: CafeRow; reason: string } | null>(null);
  const [statusDialog, setStatusDialog] = useState<{ cafe: CafeRow; newStatus: "active" | "cancelled" | "trialing" } | null>(null);

  useEffect(() => { document.title = "Cafes — CafeBoost Admin"; }, []);

  // BUG-ADM-3 FIX: keep the filter in sync with ?status= in the URL even
  // if the user navigates to a new status link while already on this page.
  useEffect(() => {
    const fromUrl = searchParams.get("status") ?? "";
    setStatusFilter((prev) => (prev === fromUrl ? prev : fromUrl));
    // Intentionally keyed on the URL only: statusFilter is the output of this
    // effect, so depending on it would loop.
  }, [searchParams]);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc("list_cafes_for_admin", {
      _search: search.trim() || null,
      _status_filter: statusFilter || null,
      _limit: 200,
      _offset: 0,
    });
    if (error) toast.error(error.message);
    else setRows(((data as CafeRow[]) ?? []));
    setLoading(false);
  };

  // Reload whenever the active status filter changes (search is submit-driven).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [statusFilter]);

  const onSearchSubmit = (e: React.FormEvent) => { e.preventDefault(); void load(); };

  const handleExtendTrial = async () => {
    if (!extendOpen) return;
    const { cafe, days } = extendOpen;
    const { error } = await supabase.rpc("admin_extend_trial", { _cafe_id: cafe.cafe_id, _days: days });
    if (error) toast.error(error.message);
    else {
      toast.success(`Extended ${cafe.cafe_name}'s trial by ${days} days`);
      void load();
    }
    setExtendOpen(null);
  };

  const handlePause = async () => {
    if (!pauseOpen) return;
    const { cafe, reason } = pauseOpen;
    const { error } = await supabase.rpc("admin_set_subscription_status", {
      _cafe_id: cafe.cafe_id, _new_status: "paused", _reason: reason || null,
    });
    if (error) toast.error(error.message);
    else {
      toast.success(`${cafe.cafe_name} paused`);
      void load();
    }
    setPauseOpen(null);
  };

  const handleStatusChange = async () => {
    if (!statusDialog) return;
    const { cafe, newStatus } = statusDialog;
    const { error } = await supabase.rpc("admin_set_subscription_status", {
      _cafe_id: cafe.cafe_id, _new_status: newStatus, _reason: null,
    });
    if (error) toast.error(error.message);
    else {
      toast.success(`${cafe.cafe_name} → ${newStatus}`);
      void load();
    }
    setStatusDialog(null);
  };

  const filteredCount = useMemo(() => rows.length, [rows]);

  return (
    <SuperAdminLayout title="Cafes" subtitle={`${filteredCount} ${filteredCount === 1 ? "cafe" : "cafes"}`}>
      <Card className="p-4 mb-4">
        <form onSubmit={onSearchSubmit} className="flex gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input className="pl-10" placeholder="Search by name, slug, or owner email…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">All statuses</option>
            <option value="trialing">Trialing</option>
            <option value="active">Active</option>
            <option value="past_due">Past due</option>
            <option value="cancelled">Cancelled</option>
            <option value="paused">Paused</option>
          </select>
          <Button type="submit" variant="hero">Search</Button>
        </form>
      </Card>

      {loading ? (
        <Card className="p-10 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></Card>
      ) : rows.length === 0 ? (
        <Card className="p-10 text-center">
          <Building2 className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="font-display text-xl font-bold">No cafes found</p>
          <p className="text-sm text-muted-foreground mt-2">Try a different search or filter.</p>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground uppercase border-b border-border">
              <tr>
                <th className="px-4 py-3">Cafe</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3">Subscription</th>
                <th className="px-4 py-3 text-right">Orders</th>
                <th className="px-4 py-3 text-right">Revenue</th>
                <th className="px-4 py-3">Joined</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.cafe_id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <a href={`/#/cafe/${r.cafe_slug}`} target="_blank" rel="noreferrer" className="hover:underline">
                        <p className="font-medium">{r.cafe_name}</p>
                      </a>
                      <ExternalLink className="w-3 h-3 text-muted-foreground" />
                    </div>
                    <p className="text-xs text-muted-foreground">/{r.cafe_slug}{r.city ? ` · ${r.city}` : ""}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-xs">{r.owner_name ?? "—"}</p>
                    <p className="text-xs text-muted-foreground">{r.owner_email ?? "—"}</p>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className={statusVariant[r.subscription_status ?? ""] ?? ""}>
                        {r.subscription_status ?? "none"}
                      </Badge>
                      {r.plan_code && <span className="text-xs text-muted-foreground capitalize">{r.plan_code}</span>}
                    </div>
                    {r.subscription_status === "trialing" && r.trial_ends_at && (
                      <p className="text-[10px] text-muted-foreground mt-1">trial ends {new Date(r.trial_ends_at).toLocaleDateString()}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">{r.total_orders}</td>
                  <td className="px-4 py-3 text-right font-semibold">{fmtINR(r.total_revenue_inr)}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{new Date(r.cafe_created_at).toLocaleDateString()}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setExtendOpen({ cafe: r, days: 7 })}>
                        <Calendar className="w-3 h-3 mr-1" /> Extend
                      </Button>
                      {r.subscription_status === "paused" ? (
                        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setStatusDialog({ cafe: r, newStatus: "active" })}>
                          <Play className="w-3 h-3 mr-1" /> Resume
                        </Button>
                      ) : (
                        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setPauseOpen({ cafe: r, reason: "" })}>
                          <Pause className="w-3 h-3 mr-1" /> Pause
                        </Button>
                      )}
                      {r.subscription_status !== "cancelled" && (
                        <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive" onClick={() => setStatusDialog({ cafe: r, newStatus: "cancelled" })}>
                          <X className="w-3 h-3 mr-1" /> Cancel
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* Extend trial dialog */}
      <Dialog open={!!extendOpen} onOpenChange={(o) => { if (!o) setExtendOpen(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Extend trial for {extendOpen?.cafe.cafe_name}</DialogTitle>
            <DialogDescription>Adds extra days to the current trial period.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Days</Label>
            <Input
              type="number"
              min={1}
              max={365}
              value={extendOpen?.days ?? 7}
              onChange={(e) => extendOpen && setExtendOpen({ ...extendOpen, days: parseInt(e.target.value) || 0 })}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setExtendOpen(null)}>Cancel</Button>
            <Button variant="hero" onClick={handleExtendTrial} disabled={!extendOpen?.days || extendOpen.days <= 0}>Extend</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pause dialog */}
      <Dialog open={!!pauseOpen} onOpenChange={(o) => { if (!o) setPauseOpen(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pause {pauseOpen?.cafe.cafe_name}</DialogTitle>
            <DialogDescription>Paused cafes cannot accept new orders. The owner sees a banner explaining why.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Reason (optional, internal)</Label>
            <textarea
              className="w-full min-h-[80px] p-3 border border-input rounded-md text-sm"
              placeholder="e.g. Policy violation reported on 2026-05-18"
              value={pauseOpen?.reason ?? ""}
              onChange={(e) => pauseOpen && setPauseOpen({ ...pauseOpen, reason: e.target.value })}
              maxLength={500}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPauseOpen(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handlePause}>Pause cafe</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Status change confirm */}
      <AlertDialog open={!!statusDialog} onOpenChange={(o) => { if (!o) setStatusDialog(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Change {statusDialog?.cafe.cafe_name} → {statusDialog?.newStatus}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {statusDialog?.newStatus === "cancelled"
                ? "Cancelled cafes immediately stop accepting new orders. Existing orders are preserved."
                : statusDialog?.newStatus === "active"
                ? "Resumes the cafe back to active. They can accept orders again."
                : "Resets the cafe to trialing state."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <AlertDialogAction onClick={handleStatusChange}>Confirm</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SuperAdminLayout>
  );
}
