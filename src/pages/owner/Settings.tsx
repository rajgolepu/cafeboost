import { useEffect, useMemo, useState } from "react";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Copy, CreditCard, Loader2, Monitor, RefreshCw, Store, Settings2, Wifi, Bell, Trash2 } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { PushNotificationToggle } from "@/components/PushNotificationToggle";
import { useNavigate } from "react-router-dom";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { currencySymbol } from "@/lib/currency";
import { INDIA_STATE_NAMES } from "@/lib/indiaCities";
import type { Tables } from "@/integrations/supabase/types";
import { fmtDate, fmtDateTime } from "@/lib/datetime";

const makePairingCode = () => {
  // 6-char human-friendly pairing code (no ambiguous chars).
  // Uses CSPRNG (crypto.getRandomValues) — NOT Math.random() which is
  // predictable and brute-forceable. alphabet.length=32 divides 256 evenly
  // so there is no modulo bias.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => alphabet[b % alphabet.length]).join("");
};

export default function OwnerSettings() {
  const { cafe, loading, refresh } = useOwnerCafe();
  const [form, setForm] = useState<{ name: string; email: string; phone: string; address: string; city: string; state: string; description: string; accept_online_orders: boolean; accept_reservations: boolean; loyalty_enabled: boolean; table_ordering_enabled: boolean; sound_alerts_enabled: boolean; staff_runner_enabled: boolean; kds_enabled: boolean; stuck_unaccepted_minutes: number; stuck_kitchen_minutes: number; stuck_ready_minutes: number; eta_presets: string; gstin: string; tax_rate: number; booking_duration_minutes: number; prep_minutes: number; points_per_rupee: number; }>({
    name: "", email: "", phone: "", address: "", city: "", state: "", description: "",
    accept_online_orders: true, accept_reservations: true, loyalty_enabled: true,
    table_ordering_enabled: false, sound_alerts_enabled: true,
    staff_runner_enabled: true, kds_enabled: true,
    stuck_unaccepted_minutes: 2, stuck_kitchen_minutes: 10, stuck_ready_minutes: 5,
    eta_presets: "5,10,15,20,30",
    gstin: "",
    tax_rate: 0,
    booking_duration_minutes: 90,
    prep_minutes: 15,
    points_per_rupee: 10,
  });
  const [saving, setSaving] = useState(false);
  // KDS device management
  type KdsDevice = Pick<Tables<"kds_devices">, "id" | "label" | "paired_at" | "last_seen_at">;
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [savingPin, setSavingPin] = useState(false);
  const [genCodeBusy, setGenCodeBusy] = useState(false);
  const [devices, setDevices] = useState<KdsDevice[]>([]);
  const kdsUrl = useMemo(() => `${window.location.origin}/#/kds`, []);

  useEffect(() => {
    if (!cafe) return;
    setForm({
      name: cafe.name, email: cafe.email ?? "", phone: cafe.phone ?? "",
      address: cafe.address ?? "", city: cafe.city ?? "", state: cafe.state ?? "", description: cafe.description ?? "",
      // These columns are nullable in the DB; default to true so a fresh cafe
      // is open for business until the owner explicitly opts out.
      accept_online_orders: cafe.accept_online_orders ?? true,
      accept_reservations: cafe.accept_reservations ?? true,
      loyalty_enabled: cafe.loyalty_enabled ?? true,
      table_ordering_enabled: cafe.table_ordering_enabled ?? false,
      sound_alerts_enabled: cafe.sound_alerts_enabled ?? true,
      staff_runner_enabled: cafe.staff_runner_enabled ?? true,
      kds_enabled: cafe.kds_enabled ?? true,
      stuck_unaccepted_minutes: cafe.stuck_unaccepted_minutes ?? 2,
      stuck_kitchen_minutes: cafe.stuck_kitchen_minutes ?? 10,
      stuck_ready_minutes: cafe.stuck_ready_minutes ?? 5,
      eta_presets: (cafe.eta_presets ?? [5, 10, 15, 20, 30]).join(","),
      gstin: cafe.gstin ?? "",
      tax_rate: cafe.tax_rate ?? 0,
      booking_duration_minutes: (cafe as Record<string, unknown>).booking_duration_minutes as number ?? 90,
      prep_minutes: (cafe as Record<string, unknown>).prep_minutes as number ?? 15,
      points_per_rupee: cafe.points_per_currency ? Math.round(1 / Number(cafe.points_per_currency)) : 10,
    });
    setPairingCode(cafe.kds_pairing_code ?? null);
  }, [cafe]);

  // Load paired KDS devices for this cafe.
  useEffect(() => {
    if (!cafe) return;
    let cancel = false;
    void supabase
      .from("kds_devices")
      .select("id, label, paired_at, last_seen_at, active")
      .eq("cafe_id", cafe.id)
      .eq("active", true)
      .order("paired_at", { ascending: false })
      .then(({ data }: { data: KdsDevice[] | null }) => {
        if (!cancel) setDevices(data ?? []);
      });
    return () => { cancel = true; };
  }, [cafe, savingPin, genCodeBusy]);

  const generateNewPairingCode = async () => {
    if (!cafe) return;
    setGenCodeBusy(true);
    const code = makePairingCode();
    const { error } = await supabase.from("cafes").update({
      kds_pairing_code: code,
      kds_pairing_code_set_at: new Date().toISOString(),
    }).eq("id", cafe.id);
    setGenCodeBusy(false);
    if (error) { toast.error(error.message); return; }
    setPairingCode(code);
    toast.success("New pairing code generated");
  };

  const setKdsPin = async () => {
    if (!cafe) return;
    if (!/^\d{4,8}$/.test(pin)) { toast.error("PIN must be 4–8 digits"); return; }
    if (pin !== confirmPin) { toast.error("PINs don't match"); return; }
    setSavingPin(true);
    // Hash the PIN client-side using SHA-256 so the raw PIN never leaves the device.
    // The kds_pair_device RPC accepts both code and pin, comparing this hash.
    const enc = new TextEncoder().encode(`${cafe.id}:${pin}`);
    const buf = await crypto.subtle.digest("SHA-256", enc);
    const hashed = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const { error } = await supabase.from("cafes").update({ kds_pin_hash: hashed }).eq("id", cafe.id);
    setSavingPin(false);
    if (error) { toast.error(error.message); return; }
    setPin(""); setConfirmPin("");
    toast.success("KDS PIN set — kitchen can pair using this PIN");
  };

  const [revokeId, setRevokeId] = useState<string | null>(null);
  const revokeDevice = async (id: string) => {
    setRevokeId(id);
  };

  // ── Payments (per-cafe Razorpay account) ───────────────────────────────
  // Food money settles ONLY in the cafe's own Razorpay account (v2.1, no
  // platform fallback). Connecting the account flips
  // cafes.online_payments_enabled via trigger — customers then see the
  // online payment option. Secrets are write-only: get_cafe_payment_account
  // returns just the public key id and configured state — never the secret
  // or webhook secret.
  interface PaymentAccount {
    configured: boolean;
    key_id?: string;
    has_webhook_secret?: boolean;
    configured_at?: string;
  }
  const [payAcct, setPayAcct] = useState<PaymentAccount | null>(null);
  const [payLoading, setPayLoading] = useState(true);
  const [rzpKeyId, setRzpKeyId] = useState("");
  const [rzpKeySecret, setRzpKeySecret] = useState("");
  const [rzpWebhookSecret, setRzpWebhookSecret] = useState("");
  const [paySaving, setPaySaving] = useState(false);
  const [payClearing, setPayClearing] = useState(false);
  // Disconnecting the payment account is irreversible and breaks refunds for
  // already-paid online orders, so it is behind an explicit confirmation.
  const [showDisconnectPay, setShowDisconnectPay] = useState(false);

  useEffect(() => {
    let cancel = false;
    setPayLoading(true);
    void supabase.rpc("get_cafe_payment_account").then(({ data, error }) => {
      if (cancel) return;
      setPayLoading(false);
      if (error) { toast.error(error.message); return; }
      setPayAcct((data ?? { configured: false }) as unknown as PaymentAccount);
    });
    return () => { cancel = true; };
  }, [paySaving, payClearing]);

  const savePaymentAccount = async () => {
    if (!rzpKeyId.trim() || !rzpKeySecret.trim()) {
      toast.error("Key id and key secret are both required");
      return;
    }
    setPaySaving(true);
    // LIVE check first: the keys must actually authenticate with Razorpay
    // before we accept them (garbage keys used to save fine and only broke
    // customer checkout later). Saving is blocked until the pair verifies.
    let mode: "test" | "live" | null = null;
    try {
      const { data: v, error: vErr } = await supabase.functions.invoke("razorpay-validate-keys", {
        body: { key_id: rzpKeyId.trim(), key_secret: rzpKeySecret.trim() },
      });
      const vr = v as { valid?: boolean; mode?: "test" | "live"; error?: string } | null;
      if (vErr || !vr?.valid) {
        setPaySaving(false);
        toast.error(vr?.error ?? vErr?.message ?? "Razorpay rejected this key pair — nothing was saved");
        return;
      }
      mode = vr.mode ?? null;
    } catch {
      setPaySaving(false);
      toast.error("Could not reach Razorpay to verify the keys — nothing was saved. Try again.");
      return;
    }
    const { data, error } = await supabase.rpc("set_cafe_payment_account", {
      _razorpay_key_id: rzpKeyId.trim(),
      _razorpay_key_secret: rzpKeySecret.trim(),
      _razorpay_webhook_secret: rzpWebhookSecret.trim() || null,
    });
    setPaySaving(false);
    if (error) { toast.error(error.message); return; }
    const r = data as { error?: string; configured?: boolean };
    if (r?.error) { toast.error(r.error); return; }
    setRzpKeyId(""); setRzpKeySecret(""); setRzpWebhookSecret("");
    toast.success(
      mode === "live"
        ? "Payment account saved and verified — LIVE keys: real orders will settle to your Razorpay account"
        : "Payment account saved and verified with Razorpay (TEST mode — use live keys to accept real payments)",
    );
  };

  const clearPaymentAccount = async () => {
    setPayClearing(true);
    const { error } = await supabase.rpc("set_cafe_payment_account", {
      _razorpay_key_id: null, _razorpay_key_secret: null, _razorpay_webhook_secret: null,
    });
    setPayClearing(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Payment account removed — customers now see Pay at Counter only");
  };

  // ── Danger zone: delete the owner account (and close the cafe) ──
  const [showDelete, setShowDelete] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [signingOutOthers, setSigningOutOthers] = useState(false);
  const navigate = useNavigate();
  const deleteOwnerAccount = async () => {
    if (deleteConfirm.trim() !== "DELETE") return;
    setDeleting(true);
    const { data, error } = await supabase.rpc("delete_my_account", { p_confirm: "DELETE" });
    const r = data as { error?: string } | null;
    if (error || r?.error) {
      setDeleting(false);
      toast.error(r?.error ?? error?.message ?? "Deletion failed");
      return;
    }
    await supabase.auth.signOut();
    navigate("/", { replace: true });
  };

  const handleRevokeConfirm = async () => {
    if (!revokeId) return;
    const { error } = await supabase.from("kds_devices").delete().eq("id", revokeId);
    if (error) { toast.error(error.message); setRevokeId(null); return; }
    setDevices((d) => d.filter((x) => x.id !== revokeId));
    setRevokeId(null);
    toast.success("Device revoked");
  };

  const copy = async (text: string, what = "Copied") => {
    try { await navigator.clipboard.writeText(text); toast.success(what); } catch { toast.error("Copy failed"); }
  };

  const save = async () => {
    if (!cafe) return;
    setSaving(true);
    const presets = form.eta_presets.split(",").map(s => parseInt(s.trim(), 10)).filter(n => Number.isFinite(n) && n >= 0 && n <= 240);
    const { error } = await supabase.from("cafes").update({
      name: form.name, email: form.email || null, phone: form.phone || null,
      address: form.address || null, city: form.city || null, state: form.state || null, description: form.description || null,
      accept_online_orders: form.accept_online_orders, accept_reservations: form.accept_reservations, loyalty_enabled: form.loyalty_enabled,
      table_ordering_enabled: form.table_ordering_enabled, sound_alerts_enabled: form.sound_alerts_enabled,
      staff_runner_enabled: form.staff_runner_enabled, kds_enabled: form.kds_enabled,
      stuck_unaccepted_minutes: form.stuck_unaccepted_minutes,
      stuck_kitchen_minutes: form.stuck_kitchen_minutes,
      stuck_ready_minutes: form.stuck_ready_minutes,
      eta_presets: presets.length ? presets : [5, 10, 15, 20, 30],
      gstin: form.gstin.trim() || null,
      tax_rate: Number(form.tax_rate),
      booking_duration_minutes: form.booking_duration_minutes,
      prep_minutes: Math.max(1, Math.min(240, Math.round(Number(form.prep_minutes) || 15))),
      points_per_currency: form.points_per_rupee > 0 ? 1 / form.points_per_rupee : 0.1,
    }).eq("id", cafe.id);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Settings saved");
    void refresh();
  };

  if (loading) return <OwnerLayout title="Settings"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin" /></div></OwnerLayout>;

  return (
    <OwnerLayout title="Cafe Settings">
    <Tabs defaultValue="general" className="max-w-2xl">
      {/* 5 labelled tabs measure ~530px — wider than a phone, which made the
          whole Settings page scroll sideways (375px viewport, 2026-09-12).
          The strip scrolls horizontally instead; -mx/px keeps the first tab
          flush with the page gutter. */}
      <div className="-mx-4 px-4 overflow-x-auto">
        <TabsList className="mb-4 w-max">
          <TabsTrigger value="general"><Store className="w-4 h-4 mr-1.5" /> General</TabsTrigger>
          <TabsTrigger value="features"><Settings2 className="w-4 h-4 mr-1.5" /> Features</TabsTrigger>
          <TabsTrigger value="kds"><Wifi className="w-4 h-4 mr-1.5" /> KDS</TabsTrigger>
          <TabsTrigger value="payments"><CreditCard className="w-4 h-4 mr-1.5" /> Payments</TabsTrigger>
          <TabsTrigger value="notifications"><Bell className="w-4 h-4 mr-1.5" /> Notifications</TabsTrigger>
        </TabsList>
      </div>
      {/* Persistent save (2026-09-26 review): the only save button used to
          live inside the Features tab, so General-tab edits had no visible
          way to save. The form state is shared across tabs. */}
      <div className="flex justify-end mb-3">
        <Button variant="hero" onClick={save} disabled={saving}>
          {saving ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Saving…</> : "Save changes"}
        </Button>
      </div>
      <TabsContent value="general">
      <Card className="p-6 space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-2"><Label>Name</Label><Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></div>
          <div className="space-y-2"><Label>Email</Label><Input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></div>
          <div className="space-y-2"><Label>Phone</Label><Input value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} /></div>
          <div className="space-y-2"><Label>City</Label><Input value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))} /></div>
          <div className="space-y-2">
            <Label htmlFor="cafe_state">State</Label>
            <select
              id="cafe_state"
              value={form.state}
              onChange={e => setForm(f => ({ ...f, state: e.target.value }))}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              <option value="">(unspecified)</option>
              {INDIA_STATE_NAMES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          {/* GST Rate */}
          <div className="space-y-1.5">
            <Label htmlFor="tax_rate">GST Rate (%)</Label>
            <Input
              id="tax_rate"
              type="number"
              min={0}
              max={28}
              step={0.5}
              placeholder="0"
              value={form.tax_rate}
              onChange={e => setForm(f => ({ ...f, tax_rate: Number(e.target.value) }))}
            />
            <p className="text-xs text-muted-foreground">
              Standard rates: 5% (small cafes) or 18% (with ITC). Set to 0 if you don't charge GST.
              This splits equally as CGST + SGST on invoices.
            </p>
          </div>

          {/* GSTIN */}
          <div className="space-y-1.5">
            <Label htmlFor="gstin">GSTIN <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Input
              id="gstin"
              placeholder="e.g. 33AAAAA0000A1Z5"
              value={form.gstin}
              onChange={e => setForm(f => ({ ...f, gstin: e.target.value.toUpperCase() }))}
              maxLength={15}
            />
            <p className="text-xs text-muted-foreground">
              Your 15-digit GST Identification Number. Only needed if your cafe is GST registered
              (annual turnover above {currencySymbol("INR")}20 lakhs). Adding this converts receipts into proper Tax Invoices.
            </p>
          </div>
          <div className="space-y-2 sm:col-span-2"><Label>Address</Label><Input value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} /></div>
          <div className="space-y-2 sm:col-span-2"><Label>Description</Label><Input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} /></div>
        </div>
        </Card>

        <Card className="p-6 space-y-3">
          <h2 className="text-lg font-bold">Devices & sessions</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            You stay signed in on this device until you sign out. If you left
            yourself signed in on another phone or tablet, sign those sessions
            out here. This device stays signed in.
          </p>
          <Button
            variant="outline"
            disabled={signingOutOthers}
            onClick={async () => {
              setSigningOutOthers(true);
              const { error } = await supabase.auth.signOut({ scope: "others" });
              setSigningOutOthers(false);
              if (error) toast.error(error.message);
              else toast.success("Signed out on all other devices");
            }}
          >
            {signingOutOthers ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            Sign out of other devices
          </Button>
        </Card>

        <Card className="p-6 space-y-3 border-destructive/40">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-destructive" />
            <h2 className="text-lg font-bold text-destructive">Delete account & close cafe</h2>
          </div>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Erases your account and personal data and closes this cafe on
            CafeBoost: payment secrets are destroyed, staff access is revoked
            and the cafe stops accepting orders. Order history is kept for
            accounting without customer identities. This cannot be undone.
          </p>
          <AlertDialog open={showDelete} onOpenChange={setShowDelete}>
            <AlertDialogTrigger asChild>
              <Button variant="destructive">Delete account & cafe</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete your account and close {form.name || "your cafe"}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Payment secrets are destroyed, staff access is revoked and the
                  cafe stops accepting orders. Order history is kept for
                  accounting without customer identities. Type DELETE to confirm —
                  this cannot be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} placeholder="Type DELETE to confirm" />
              <AlertDialogFooter>
                <AlertDialogCancel onClick={() => setDeleteConfirm("")}>Cancel</AlertDialogCancel>
                <Button variant="destructive" disabled={deleting || deleteConfirm.trim() !== "DELETE"} onClick={deleteOwnerAccount}>
                  {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : "Permanently delete"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </Card>
      </TabsContent>
      <TabsContent value="features">
      <Card className="p-6 space-y-4">
        <div className="space-y-3">
          <div className="flex items-center justify-between"><div><Label>Accept online orders</Label><p className="text-xs text-muted-foreground">Customers can place orders from the menu.</p></div><Switch checked={form.accept_online_orders} onCheckedChange={v => setForm(f => ({ ...f, accept_online_orders: v }))} /></div>
          <div className="flex items-center justify-between"><div><Label>Accept reservations</Label><p className="text-xs text-muted-foreground">Allow table bookings via the customer app.</p></div><Switch checked={form.accept_reservations} onCheckedChange={v => setForm(f => ({ ...f, accept_reservations: v }))} /></div>
          {form.accept_reservations && (
            <>
              <div className="flex items-center justify-between pl-4 border-l-2 border-accent/20"><div><Label>Booking duration (minutes)</Label><p className="text-xs text-muted-foreground">How long each table reservation lasts.</p></div><Input type="number" min={30} max={240} step={15} value={form.booking_duration_minutes} onChange={e => setForm(f => ({ ...f, booking_duration_minutes: parseInt(e.target.value) || 90 }))} className="w-20 text-center" /></div>
              <div className="flex items-center justify-between pl-4 border-l-2 border-accent/20"><div><Label>Typical prep time (minutes)</Label><p className="text-xs text-muted-foreground">Shown to customers as "ready in ~X min" at checkout.</p></div><Input type="number" min={1} max={240} value={form.prep_minutes} onChange={e => setForm(f => ({ ...f, prep_minutes: parseInt(e.target.value) || 15 }))} className="w-20 text-center" /></div>
            </>
          )}
          <div className="flex items-center justify-between"><div><Label>Loyalty program enabled</Label><p className="text-xs text-muted-foreground">Earn points, rewards and birthday perks.</p></div><Switch checked={form.loyalty_enabled} onCheckedChange={v => setForm(f => ({ ...f, loyalty_enabled: v }))} /></div>
          {form.loyalty_enabled && (
            <div className="flex items-center justify-between pl-4 border-l-2 border-accent/20"><div><Label>1 point for every ₹___ spent</Label><p className="text-xs text-muted-foreground">Lower = more generous. Default: ₹10 per point.</p></div><Input type="number" min={1} max={1000} value={form.points_per_rupee} onChange={e => setForm(f => ({ ...f, points_per_rupee: parseInt(e.target.value) || 10 }))} className="w-20 text-center" /></div>
          )}
          <div className="flex items-center justify-between"><div><Label>Table ordering QR</Label><p className="text-xs text-muted-foreground">Show per-table QR generator on the QR page.</p></div><Switch checked={form.table_ordering_enabled} onCheckedChange={v => setForm(f => ({ ...f, table_ordering_enabled: v }))} /></div>
          <div className="flex items-center justify-between"><div><Label>Sound alerts</Label><p className="text-xs text-muted-foreground">Play a chime when new orders arrive.</p></div><Switch checked={form.sound_alerts_enabled} onCheckedChange={v => setForm(f => ({ ...f, sound_alerts_enabled: v }))} /></div>
          <div className="flex items-center justify-between"><div><Label>Staff runner enabled</Label><p className="text-xs text-muted-foreground">Enable staff dashboard, shift management, and runner features.</p></div><Switch checked={form.staff_runner_enabled} onCheckedChange={v => setForm(f => ({ ...f, staff_runner_enabled: v }))} /></div>
          <div className="flex items-center justify-between"><div><Label>KDS enabled</Label><p className="text-xs text-muted-foreground">Enable Kitchen Display System (KDS) for kitchen tablets.</p></div><Switch checked={form.kds_enabled} onCheckedChange={v => setForm(f => ({ ...f, kds_enabled: v }))} /></div>
        </div>
        <div className="space-y-3 pt-4 border-t border-border">
          <div>
            <Label className="text-base font-semibold">Workflow monitoring</Label>
            <p className="text-xs text-muted-foreground">When orders sit longer than these limits, the owner gets a stuck-order alert in the Payments dashboard activity feed.</p>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="space-y-1"><Label className="text-xs">Unaccepted (min)</Label><Input type="number" min={1} max={60} value={form.stuck_unaccepted_minutes} onChange={e => setForm(f => ({ ...f, stuck_unaccepted_minutes: parseInt(e.target.value || "0", 10) }))} /></div>
            <div className="space-y-1"><Label className="text-xs">In kitchen (min)</Label><Input type="number" min={1} max={120} value={form.stuck_kitchen_minutes} onChange={e => setForm(f => ({ ...f, stuck_kitchen_minutes: parseInt(e.target.value || "0", 10) }))} /></div>
            <div className="space-y-1"><Label className="text-xs">Ready not served (min)</Label><Input type="number" min={1} max={60} value={form.stuck_ready_minutes} onChange={e => setForm(f => ({ ...f, stuck_ready_minutes: parseInt(e.target.value || "0", 10) }))} /></div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Chef ETA presets (comma separated minutes)</Label>
            <Input value={form.eta_presets} onChange={e => setForm(f => ({ ...f, eta_presets: e.target.value }))} placeholder="5,10,15,20,30" />
            <p className="text-xs text-muted-foreground">Quick-pick buttons chef sees when setting cooking ETA.</p>
          </div>
        </div>
        <Button variant="hero" onClick={save} disabled={saving}>{saving ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Saving…</> : "Save changes"}</Button>
      </Card>
      </TabsContent>
      <TabsContent value="kds">
      <Card className="p-6 space-y-5">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><Monitor className="w-5 h-5" /> Kitchen Display (KDS)</h2>
          <p className="text-sm text-muted-foreground mt-1">Pair a tablet inside the kitchen. Once paired, it stays signed in and shows live tickets without a user login.</p>
        </div>

        {!form.kds_enabled && (
          <div className="rounded-lg bg-warning/10 border border-warning/30 px-4 py-3 text-sm flex items-start gap-2">
            <Monitor className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
            <div>
              <p className="font-semibold text-warning dark:text-amber-300">KDS is currently disabled</p>
              <p className="text-muted-foreground">Kitchen tablets cannot pair or display orders. Enable KDS above to use this feature.</p>
            </div>
          </div>
        )}

        {form.kds_enabled && (
          <>
            <div className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-wider text-muted-foreground">KDS URL</p>
                  <p className="font-mono text-sm break-all">{kdsUrl}</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => copy(kdsUrl, "KDS URL copied")}><Copy className="w-3.5 h-3.5" /></Button>
              </div>
              <div className="grid sm:grid-cols-[1fr_auto_auto] gap-3 items-end">
                <div>
                  <Label className="text-xs">Pairing code</Label>
                  <p className="font-mono text-2xl font-bold tracking-widest">{pairingCode ?? "—"}</p>
                  <p className="text-[11px] text-muted-foreground mt-1">Enter this code on the KDS tablet to pair it.</p>
                </div>
                {pairingCode && (
                  <Button variant="outline" size="sm" onClick={() => copy(pairingCode!, "Code copied")}><Copy className="w-3.5 h-3.5" /></Button>
                )}
                <Button variant="outline" size="sm" onClick={generateNewPairingCode} disabled={genCodeBusy} className="gap-1">
                  <RefreshCw className={`w-3.5 h-3.5 ${genCodeBusy ? "animate-spin" : ""}`} /> New code
                </Button>
              </div>
            </div>

            <div className="rounded-lg border border-border p-4 space-y-3">
              <div>
                <Label>PIN fallback</Label>
                <p className="text-xs text-muted-foreground">Set a 4–8 digit PIN as a backup pairing method — staff pairs with it plus your cafe shortcode <span className="font-mono font-semibold">{cafe?.slug ?? "…"}</span> (Settings → KDS on the tablet, then “PIN fallback”). No pairing code needed.</p>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1"><Label className="text-xs">PIN</Label><Input type="password" inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder="••••" /></div>
                <div className="space-y-1"><Label className="text-xs">Confirm PIN</Label><Input type="password" inputMode="numeric" maxLength={8} value={confirmPin} onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))} placeholder="••••" /></div>
              </div>
              <Button variant="outline" size="sm" onClick={setKdsPin} disabled={savingPin || !pin}>{savingPin ? <Loader2 className="w-4 h-4 animate-spin" /> : "Update PIN"}</Button>
            </div>

            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground mb-2">Paired devices</p>
              {devices.length === 0 ? (
                <p className="text-sm text-muted-foreground">No devices paired yet. Open the KDS URL on a kitchen tablet and enter the pairing code.</p>
              ) : (
                <div className="space-y-2">
                  {devices.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm">{d.label || "Kitchen tablet"}</p>
                        <p className="text-[11px] text-muted-foreground">Paired {fmtDateTime(d.paired_at)} · last seen {d.last_seen_at ? fmtDateTime(d.last_seen_at) : "never"}</p>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => revokeDevice(d.id)}>Revoke</Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </Card>
      </TabsContent>
      <TabsContent value="payments">
      <Card className="p-6 space-y-5">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><CreditCard className="w-5 h-5" /> Payment account</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Connect your own Razorpay account and online payments for your cafe settle directly to you.
            Until you connect one, customers see only <strong>Pay at Counter</strong> — the platform
            never collects your food money. Your CafeBoost subscription is always billed by CafeBoost.
          </p>
        </div>

        {payLoading ? (
          <div className="grid place-items-center py-8"><Loader2 className="w-5 h-5 animate-spin" /></div>
        ) : payAcct?.configured ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-border p-4 space-y-2">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Currently connected</p>
              <p className="font-mono text-sm break-all">{payAcct.key_id ?? "—"}</p>
              <p className="text-[11px] text-muted-foreground">
                Webhook secret: {payAcct.has_webhook_secret ? "set" : "not set"}
                {payAcct.configured_at ? ` · connected ${fmtDate(payAcct.configured_at)}` : ""}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Enter new values below to replace the keys. Secrets are write-only — they can never be read back.
            </p>
          </div>
        ) : (
          <div className="rounded-lg bg-accent/10 border border-accent/30 px-4 py-3 text-sm">
            <p className="font-semibold">No cafe account connected</p>
            <p className="text-muted-foreground">Customers can only pay at the counter right now. Connect your Razorpay keys to offer online payment.</p>
          </div>
        )}

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="rzp_key_id">Razorpay Key ID</Label>
            <Input id="rzp_key_id" placeholder="rzp_live_xxxxxxxx" value={rzpKeyId} onChange={(e) => setRzpKeyId(e.target.value.trim())} autoComplete="off" />
            <p className="text-xs text-muted-foreground">
              We verify these keys live with Razorpay before saving — a wrong pair can't reach your customers.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rzp_key_secret">Key Secret</Label>
            <Input id="rzp_key_secret" type="password" placeholder={payAcct?.configured ? "Enter to replace" : "rzp_live_secret"} value={rzpKeySecret} onChange={(e) => setRzpKeySecret(e.target.value)} autoComplete="new-password" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rzp_wh_secret">Webhook Secret <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Input id="rzp_wh_secret" type="password" placeholder="For your own webhook endpoint" value={rzpWebhookSecret} onChange={(e) => setRzpWebhookSecret(e.target.value)} autoComplete="new-password" />
            <p className="text-xs text-muted-foreground">
              Razorpay Dashboard → Settings → Webhooks. Point it at the CafeBoost payment webhook and paste the signing secret here.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button variant="hero" onClick={savePaymentAccount} disabled={paySaving || (!rzpKeyId && !rzpKeySecret)}>
            {paySaving ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Saving…</> : payAcct?.configured ? "Replace keys" : "Connect account"}
          </Button>
          {payAcct?.configured && (
            <AlertDialog open={showDisconnectPay} onOpenChange={setShowDisconnectPay}>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" disabled={payClearing}>
                  {payClearing ? <Loader2 className="w-4 h-4 animate-spin" /> : "Disconnect"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Disconnect your Razorpay account?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently deletes your Razorpay Key ID, Key Secret and webhook secret.
                    Online checkout switches off immediately and customers will see{" "}
                    <strong>Pay at Counter</strong> instead.
                    <br /><br />
                    <strong>This cannot be undone, and it will break refunds.</strong> A refund can
                    only be issued by the Razorpay account that took the payment. Once these keys are
                    gone, any order already paid online can no longer be refunded through CafeBoost,
                    and you must issue that refund directly in the Razorpay dashboard.
                    <br /><br />
                    Reconnecting the same keys later restores online payments.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep connected</AlertDialogCancel>
                  <AlertDialogAction onClick={clearPaymentAccount}>
                    Disconnect permanently
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </Card>
      </TabsContent>
      <TabsContent value="notifications">
      <Card className="p-6 space-y-3">
        <div>
          <h2 className="text-xl font-bold">Push notifications on this device</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Get a browser/desktop notification the moment a new order or booking comes in. You'll need to enable notifications on each device you sign into.
          </p>
        </div>
        <PushNotificationToggle cafeId={cafe?.id} label="Order &amp; booking alerts" />
      </Card>
      </TabsContent>
      </Tabs>

      <AlertDialog open={!!revokeId} onOpenChange={(open) => { if (!open) setRevokeId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke kitchen device?</AlertDialogTitle>
            <AlertDialogDescription>This will sign the device out. It will need to pair again using a new code.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRevokeConfirm}>Revoke</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </OwnerLayout>
  );
}
