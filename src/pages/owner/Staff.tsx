import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Award, Clock, Copy, Loader2, Plus, QrCode as QrCodeIcon, Timer, TrendingUp, Users, X } from "lucide-react";
import { toast } from "sonner";
import QRCode from "qrcode";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import { fmtMoney } from "@/lib/currency";
import { logger } from "@/lib/logger";

// Chef is a paired KDS device, not an account (v2 decision) — the invitable
// roles are the real staff accounts. Manager carries refund/void authority in
// the DB (claim_refund_amount); waiter/cashier are scoped by can_user_act_on.
const STAFF_ROLES = ["runner", "waiter", "cashier", "manager"] as const;
type StaffRole = (typeof STAFF_ROLES)[number];
type StaffCode = { id: string; code: string; token: string | null; role: StaffRole; active: boolean; used_count: number; max_uses: number | null; created_at: string };
type Performance = {
  user_id: string; role: string; name: string; email: string | null; status: string; joined_at: string;
  orders_accepted: number; orders_prepared: number; orders_served: number; orders_completed: number;
  revenue_touched: number; avg_prep_seconds: number; avg_serve_seconds: number; hours_worked: number; on_shift: boolean;
};
type ShiftEntry = { id: string; user_id: string; name: string; role: string; clock_in_at: string; clock_out_at: string | null; total_break_seconds: number };
type PerformancePayload = { staff?: Performance[] };

// 2026-09 audit fix: invite codes are generated server-side by
// generate_staff_invite (10 chars of DB CSPRNG entropy). The old client-side
// Math.random() codes were ~31 bits and brute-forceable.
const fmtMin = (s: number) => s ? `${Math.round(s / 60)}m` : "—";
const fmtDur = (sec: number) => { const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return h > 0 ? `${h}h ${m}m` : `${m}m`; };

// Group shifts by date string
function groupByDate(entries: ShiftEntry[]) {
  const groups: Record<string, ShiftEntry[]> = {};
  for (const e of entries) {
    const dateKey = new Date(e.clock_in_at).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
    if (!groups[dateKey]) groups[dateKey] = [];
    groups[dateKey].push(e);
  }
  return groups;
}

export default function OwnerStaff() {
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const [codes, setCodes] = useState<StaffCode[]>([]);
  const [perf, setPerf] = useState<Performance[]>([]);
  const [shifts, setShifts] = useState<ShiftEntry[]>([]);
  const [days, setDays] = useState(7);
  const [maxUses, setMaxUses] = useState("1");
  const [inviteRole, setInviteRole] = useState<StaffRole>("runner");
  const [loading, setLoading] = useState(true);
  const [qrFor, setQrFor] = useState<StaffCode | null>(null);
  const [qrCanvas, setQrCanvas] = useState<HTMLCanvasElement | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ open: boolean; title: string; desc: string; onConfirm: () => Promise<void> }>({ open: false, title: "", desc: "", onConfirm: async () => {} });
  const joinUrl = useMemo(() => `${window.location.origin}/#/staff/join`, []);
  const inviteUrl = useCallback((token: string | null, code: string) => `${joinUrl}?invite=${encodeURIComponent(token || code)}`, [joinUrl]);

  const load = useCallback(async () => {
    if (!cafe) return;
    const [codeRes, perfRes, shiftRes] = await Promise.all([
      supabase.from("cafe_staff_codes").select("id, code, token, role, active, used_count, max_uses, created_at").eq("cafe_id", cafe.id).order("created_at", { ascending: false }),
      supabase.rpc("get_staff_performance", { _cafe_id: cafe.id, _days: days }),
      supabase.rpc("get_staff_shifts", { _cafe_id: cafe.id, _days: 30 }),
    ]);
    setCodes((codeRes.data as StaffCode[]) ?? []);
    setPerf(((perfRes.data as PerformancePayload | null)?.staff) ?? []);
    setShifts((shiftRes.data as ShiftEntry[]) ?? []);
    setLoading(false);
  }, [cafe, days]);

  useEffect(() => { if (cafe) void load(); }, [cafe, load]);

  useEffect(() => {
    if (!qrFor || !qrCanvas) return;
    void QRCode.toCanvas(qrCanvas, inviteUrl(qrFor.token, qrFor.code), {
      width: 280, margin: 2, color: { dark: "#1a1a1a", light: "#ffffff" },
    }).catch((e) => logger.error("owner-staff", "[QR]", e));
  }, [qrFor, qrCanvas, inviteUrl]);

  const createCode = async () => {
    if (!cafe) return;
    const { data, error } = await supabase.rpc("generate_staff_invite", {
      _cafe_id: cafe.id,
      _role: inviteRole,
      _max_uses: Number(maxUses) || null,
      _label: null,
    });
    if (error || !data) toast.error(error?.message ?? "Could not create invite");
    else { toast.success("Invite link created"); await load(); }
  };
  const copyInvite = async (row: StaffCode) => { await navigator.clipboard.writeText(inviteUrl(row.token, row.code)); toast.success("Link copied"); };
  const toggleCode = async (row: StaffCode) => { const { error } = await supabase.from("cafe_staff_codes").update({ active: !row.active }).eq("id", row.id); if (error) toast.error(error.message); else await load(); };
  const deleteCode = async (row: StaffCode) => {
    if (!cafe) return;
    setConfirmAction({ open: true, title: "Delete invite?", desc: "Staff who already joined will keep their access.", onConfirm: async () => {
      const { error } = await supabase.from("cafe_staff_codes").delete().eq("id", row.id);
      if (error) toast.error(error.message); else { toast.success("Invite deleted"); await load(); }
    }});
  };
  const removeStaff = async (userId: string) => {
    if (!cafe) return;
    setConfirmAction({ open: true, title: "Remove staff member?", desc: "They will lose access to the staff portal for this cafe.", onConfirm: async () => {
      const { error } = await supabase.from("cafe_staff").update({ status: "inactive" }).eq("cafe_id", cafe.id).eq("user_id", userId);
      if (error) toast.error(error.message); else { toast.success("Staff removed"); await load(); }
    }});
  };
  const deleteStaffPermanently = async (userId: string, name: string) => {
    if (!cafe) return;
    setConfirmAction({ open: true, title: `Permanently delete ${name}?`, desc: "This removes all their records, shifts, and data from your cafe. Cannot be undone.", onConfirm: async () => {
      const { error } = await supabase.from("cafe_staff").delete().eq("cafe_id", cafe.id).eq("user_id", userId);
      if (error) toast.error(error.message);
      else { toast.success("Staff permanently deleted"); await load(); }
    }});
  };

  if (cafeLoading || loading) return <OwnerLayout title="Staff"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div></OwnerLayout>;

  const totals = perf.reduce((acc, p) => ({
    orders: acc.orders + p.orders_accepted + p.orders_prepared + p.orders_served + p.orders_completed,
    revenue: acc.revenue + Number(p.revenue_touched || 0),
    hours: acc.hours + Number(p.hours_worked || 0),
  }), { orders: 0, revenue: 0, hours: 0 });

  const shiftGroups = groupByDate(shifts);

  return (
    <OwnerLayout title="Staff" subtitle="Invite staff, track performance & shifts" action={
      <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-9 rounded-md border border-input bg-background px-3 text-sm">
        <option value={1}>Today</option><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
      </select>
    }>
      {/* KPI strip */}
      <div className="grid sm:grid-cols-4 gap-3 mb-6">
        <Card className="p-4"><Users className="w-4 h-4 text-muted-foreground mb-1" /><p className="text-2xl font-bold">{perf.length}</p><p className="text-xs text-muted-foreground">Active staff</p></Card>
        <Card className="p-4"><TrendingUp className="w-4 h-4 text-muted-foreground mb-1" /><p className="text-2xl font-bold">{totals.orders}</p><p className="text-xs text-muted-foreground">Order actions</p></Card>
        <Card className="p-4"><Award className="w-4 h-4 text-muted-foreground mb-1" /><p className="text-2xl font-bold">{fmtMoney(totals.revenue, cafe?.currency)}</p><p className="text-xs text-muted-foreground">Revenue handled</p></Card>
        <Card className="p-4"><Clock className="w-4 h-4 text-muted-foreground mb-1" /><p className="text-2xl font-bold">{totals.hours.toFixed(1)}h</p><p className="text-xs text-muted-foreground">Total hours worked</p></Card>
      </div>

      <div className="grid lg:grid-cols-[360px_1fr] gap-6">
        {/* Invite */}
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-xl font-bold">Invite staff</h2>
              <p className="text-sm text-muted-foreground mt-1">Staff take orders, advance them through the kitchen, and collect payments. Managers can also approve refunds. Kitchen staff use a paired KDS device instead — set that up in Settings.</p>
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as StaffRole)}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {STAFF_ROLES.map((r) => (
                  <option key={r} value={r} className="capitalize">{r.charAt(0).toUpperCase() + r.slice(1)}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2"><Label>Max uses</Label><Input value={maxUses} onChange={(e) => setMaxUses(e.target.value)} inputMode="numeric" /></div>
            <Button onClick={createCode} variant="hero" className="w-full gap-2"><Plus className="w-4 h-4" /> Generate invite link</Button>
          </Card>

          <Card className="p-5">
            <h3 className="text-lg font-bold mb-3">Active invites</h3>
            {codes.length === 0 ? <p className="text-sm text-muted-foreground">No invites yet.</p> : (
              <div className="space-y-2">
                {codes.map((c) => (
                  <div key={c.id} className="rounded-lg border border-border p-3 space-y-2">
                    <p className="font-mono text-[11px] break-all">{inviteUrl(c.token, c.code)}</p>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="capitalize text-muted-foreground">{c.role} · {c.used_count}/{c.max_uses ?? "∞"} · {c.active ? "active" : "off"}</span>
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => setQrFor(c)} title="Show QR"><QrCodeIcon className="w-3 h-3" /></Button>
                        <Button size="sm" variant="outline" onClick={() => copyInvite(c)}><Copy className="w-3 h-3" /></Button>
                        <Button size="sm" variant="outline" onClick={() => toggleCode(c)}>{c.active ? "Disable" : "Enable"}</Button>
                        <Button size="sm" variant="ghost" onClick={() => deleteCode(c)} title="Delete invite"><X className="w-3 h-3" /></Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Performance + shifts */}
        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="text-xl font-bold mb-4 flex items-center gap-2"><TrendingUp className="w-5 h-5" /> Team performance · last {days}d</h2>
            {perf.length === 0 ? <p className="text-sm text-muted-foreground">No team members yet. Share an invite link to get started.</p> : (
              <div className="space-y-3">
                {perf.map((p, idx) => {
                  const total = p.orders_accepted + p.orders_prepared + p.orders_served + p.orders_completed;
                  return (
                    <div key={p.user_id} className="rounded-lg border border-border p-4">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            {idx === 0 && total > 0 && <Award className="w-4 h-4 text-warning" />}
                            <p className="font-semibold">{p.name}</p>
                            <span className="text-[11px] uppercase tracking-wider text-muted-foreground capitalize">{p.role}</span>
                            {p.on_shift && <span className="text-[11px] bg-success/15 text-success px-2 py-0.5 rounded-full font-semibold">ON SHIFT</span>}
                          </div>
                          {p.email && <p className="text-xs text-muted-foreground mt-0.5">{p.email}</p>}
                        </div>
                        <Button variant="ghost" size="sm" onClick={() => removeStaff(p.user_id)}>Remove</Button>
                        <Button variant="ghost" size="sm" className="text-destructive" onClick={() => deleteStaffPermanently(p.user_id, p.name)}>Delete</Button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-center">
                        <div><p className="text-xl font-bold">{total}</p><p className="text-[11px] uppercase text-muted-foreground">actions</p></div>
                        <div><p className="text-xl font-bold">{fmtMoney(p.revenue_touched || 0, cafe?.currency)}</p><p className="text-[11px] uppercase text-muted-foreground">revenue</p></div>
                        <div><p className="text-xl font-bold">{Number(p.hours_worked || 0).toFixed(1)}h</p><p className="text-[11px] uppercase text-muted-foreground">worked</p></div>
                        <div><p className="text-xl font-bold">{fmtMin(p.avg_prep_seconds || p.avg_serve_seconds)}</p><p className="text-[11px] uppercase text-muted-foreground">avg time</p></div>
                      </div>
                      <div className="grid grid-cols-4 gap-2 mt-3 text-[11px] text-muted-foreground">
                        <span>✓ Accepted: <b className="text-foreground">{p.orders_accepted}</b></span>
                        <span>👨‍🍳 Cooked: <b className="text-foreground">{p.orders_prepared}</b></span>
                        <span>🍽 Served: <b className="text-foreground">{p.orders_served}</b></span>
                        <span>✅ Done: <b className="text-foreground">{p.orders_completed}</b></span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Shift history grouped by date */}
          <Card className="p-5">
            <h2 className="text-xl font-bold mb-4 flex items-center gap-2"><Timer className="w-5 h-5" /> Recent shifts</h2>
            {shifts.length === 0 ? <p className="text-sm text-muted-foreground">No shift activity yet.</p> : (
              <div className="space-y-5 max-h-96 overflow-y-auto pr-1">
                {Object.entries(shiftGroups).map(([dateStr, dayShifts]) => (
                  <div key={dateStr}>
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 sticky top-0 bg-card py-1">{dateStr}</p>
                    <div className="space-y-1.5">
                      {dayShifts.map((s) => {
                        const start = new Date(s.clock_in_at);
                        const end = s.clock_out_at ? new Date(s.clock_out_at) : null;
                        const total = end ? Math.floor((end.getTime() - start.getTime()) / 1000) - s.total_break_seconds : 0;
                        return (
                          <div key={s.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-semibold truncate">{s.name}</p>
                                {end === null && <span className="text-[11px] bg-success/15 text-success px-2 py-0.5 rounded-full font-semibold shrink-0">ON SHIFT</span>}
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {start.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                                {end
                                  ? ` → ${end.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`
                                  : " → ..."}
                              </p>
                            </div>
                            <p className="text-sm font-bold shrink-0">{end ? fmtDur(total) : "—"}</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Invite QR dialog */}
      <Dialog open={!!qrFor} onOpenChange={(v) => { if (!v) setQrFor(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><QrCodeIcon className="w-4 h-4" /> Invite QR</DialogTitle>
            <DialogDescription>Have your staff member scan this on their phone. It opens the join page with the invite pre-filled.</DialogDescription>
          </DialogHeader>
          {qrFor && (
            <div className="flex flex-col items-center gap-3">
              <div className="bg-white p-3 rounded-lg"><canvas ref={setQrCanvas} /></div>
              <p className="font-mono text-xs text-muted-foreground break-all text-center">{inviteUrl(qrFor.token, qrFor.code)}</p>
              <div className="flex gap-2 w-full">
                <Button variant="outline" size="sm" className="flex-1 gap-1" onClick={() => copyInvite(qrFor)}><Copy className="w-3.5 h-3.5" /> Copy link</Button>
                <Button variant="ghost" size="sm" onClick={() => setQrFor(null)} className="gap-1"><X className="w-3.5 h-3.5" /> Close</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmAction.open} onOpenChange={(open) => setConfirmAction((a) => ({ ...a, open }))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmAction.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmAction.desc}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { void confirmAction.onConfirm(); setConfirmAction((a) => ({ ...a, open: false })); }}>Confirm</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OwnerLayout>
  );
}
