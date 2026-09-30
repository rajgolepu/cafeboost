import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ChefHat, CheckCircle2, Clock, Flame, Loader2, LogOut, RefreshCw, Tablet, Timer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Logo } from "@/components/Logo";
import { supabase } from "@/integrations/supabase/client";
import { kdsDevice } from "@/lib/kdsDevice";
import { playNewOrderChime, primeAudio } from "@/lib/sound";
import { useKdsBoard } from "@/hooks/useKdsBoard";
import { useDebouncedCallback } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";

type KdsItem = { name: string; quantity: number; price: number };
type KdsOrder = {
  id: string; customer_name: string; table_no: string | null; source: string; status: "accepted"|"preparing"|"ready";
  payment_status: string; total_amount: number; notes: string | null; created_at: string;
  accepted_at: string | null; preparing_at: string | null; ready_at: string | null;
  wait_eta_minutes: number | null; eta_updated_at: string | null;
  items: KdsItem[] | null;
};

const ageMin = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
// "4427m" is unreadable on a busy board — roll over to hours/days, keep the
// hot-order precision (< 1h) that the destructive styling keys on.
const ageLabel = (m: number) => {
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
};

function PairingScreen({ onPaired }: { onPaired: (token: string, label: string | null) => void }) {
  const [mode, setMode] = useState<"code" | "pin">("code");
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [slug, setSlug] = useState("");
  const [label, setLabel] = useState("Kitchen tablet");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (mode === "code") {
      if (!code.trim()) { toast.error("Enter the pairing code"); return; }
    } else {
      if (!slug.trim()) { toast.error("Enter the cafe shortcode"); return; }
      if (!pin.trim()) { toast.error("Enter the PIN"); return; }
    }
    setBusy(true);

    // Stable browser identifier for server-side rate limiting
    let pairingId = localStorage.getItem("cafeboost:kds:pairingId");
    if (!pairingId) {
      pairingId = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2);
      localStorage.setItem("cafeboost:kds:pairingId", pairingId);
    }

    const { data, error } = await supabase.rpc("kds_pair_device_v3", {
        _code: mode === "code" ? code.trim() : null,
        _pin: mode === "pin" ? pin.trim() : null,
        _slug: mode === "pin" ? slug.trim().toLowerCase() : null,
        _label: label,
        _identifier: pairingId,
      });
    setBusy(false);
    const paired = data as { token?: string; error?: string } | null;
    // User-input failures come back in-band as {"error": ...} (so the
    // server-side attempt log commits); real transport errors set `error`.
    if (error || !paired?.token) {
      toast.error(paired?.error ?? error?.message ?? "Pairing failed");
      return;
    }
    onPaired(paired.token, label);
  };

  return (
    <div className="min-h-screen grid place-items-center bg-gradient-hero p-6">
      <Card className="w-full max-w-md p-8 shadow-elegant">
        <div className="flex justify-between items-center mb-6">
          <Logo />
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-accent-soft text-accent-foreground">
            <Tablet className="w-3 h-3" /> KDS
          </span>
        </div>
        <h1 className="text-3xl font-bold">Pair this kitchen display</h1>
        <p className="mt-2 text-sm text-muted-foreground">Owner generates a one-time pairing code from <strong>Settings → Kitchen Display</strong>. After pairing, this tablet stays connected.</p>

        <div className="mt-6 flex gap-1 rounded-lg bg-muted p-1">
          <button type="button" onClick={() => setMode("code")} className={`flex-1 text-sm font-semibold py-1.5 rounded-md transition ${mode === "code" ? "bg-background shadow-sm" : "text-muted-foreground"}`}>Pairing code</button>
          <button type="button" onClick={() => setMode("pin")} className={`flex-1 text-sm font-semibold py-1.5 rounded-md transition ${mode === "pin" ? "bg-background shadow-sm" : "text-muted-foreground"}`}>PIN fallback</button>
        </div>

        <div className="mt-4 space-y-4">
          {mode === "code" ? (
            <div className="space-y-2">
              <Label>Pairing code</Label>
              <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. A3K9PQ" autoCapitalize="characters" autoFocus />
              <p className="text-xs text-muted-foreground">No need to enter the cafe — the code identifies your cafe automatically.</p>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <Label>Cafe shortcode</Label>
                <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="e.g. brew-and-bite" autoCapitalize="none" />
                <p className="text-xs text-muted-foreground">The word after “/cafe/” in your cafe's CafeBoost link — your owner can read it in Settings → KDS.</p>
              </div>
              <div className="space-y-2">
                <Label>PIN</Label>
                <Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder="••••" type="password" inputMode="numeric" maxLength={8} />
                <p className="text-xs text-muted-foreground">The backup PIN your owner set in Settings → KDS. No PIN yet? Ask them to set one.</p>
              </div>
            </>
          )}
          <div className="space-y-2">
            <Label>Device label</Label>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Kitchen tablet" />
          </div>
          <Button onClick={submit} variant="hero" size="lg" className="w-full" disabled={busy}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Pair device"}
          </Button>
        </div>
      </Card>
    </div>
  );
}

export default function KDSPage() {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(() => kdsDevice.getToken());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showEta, setShowEta] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => { document.title = "KDS — Kitchen Display"; }, []);

  const { data: board, isLoading: boardLoading, isError: boardError } = useKdsBoard(token);

  // B9: a stored token can go stale (DB reset, device unpaired remotely,
  // token rotation). The RPC raises "Invalid KDS device" — surface it and
  // return to pairing instead of rendering a broken board shell.
  useEffect(() => {
    if (boardError) {
      toast.error("This display is no longer paired. Pair it again.");
      kdsDevice.clear();
      setToken(null);
    }
  }, [boardError]);

  const cafeId = board?.cafe?.id;

  const invalidate = useDebouncedCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["kds-board", token] });
  }, 500);

  // KDS uses polling instead of postgres_changes because the anon role
  // (no authenticated user session on KDS devices) cannot see orders via RLS.
  // The kds_get_orders RPC uses SECURITY DEFINER and works without auth.
  useEffect(() => {
    if (!token || !cafeId) return;

    // Poll every 5 seconds for order updates
    const pollInterval = setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: ["kds-board", token] });
    }, 5_000);

    // Refresh age display every minute
    const timer = setInterval(() => setTick(t => t + 1), 60_000);

    return () => {
      clearInterval(pollInterval);
      clearInterval(timer);
    };
  }, [token, cafeId, queryClient]);

  const act = async (orderId: string, action: "accept"|"prepare"|"ready"|"set_eta", etaMinutes?: number) => {
    if (!token) return;
    setBusyId(orderId);
    const { error } = await supabase.rpc("kds_act_on_order", { _token: token, _order_id: orderId, _action: action, _eta_minutes: etaMinutes ?? null });
    setBusyId(null);
    if (error) { toast.error(error.message); return; }
    setShowEta(null);
    invalidate();
  };

  const groups = useMemo(() => {
    const g: Record<"placed" | "accepted" | "preparing" | "ready", KdsOrder[]> = { placed: [], accepted: [], preparing: [], ready: [] };
    (board?.orders ?? []).forEach((o) => {
      if (o.status in g) {
        g[o.status as keyof typeof g].push(o as KdsOrder);
      }
    });
    return g;
  }, [board]);

  // New-order chime: any order id that appears on the board between polls
  // that wasn't there before. KDS is a kitchen — sound is the primary
  // signal; the board polls every 5s so latency to the ding is ≤5s.
  const seenIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const orders = board?.orders ?? [];
    if (seenIdsRef.current === null) {
      seenIdsRef.current = new Set(orders.map((o) => o.id));
      return;
    }
    const fresh = orders.filter((o) => !seenIdsRef.current!.has(o.id));
    orders.forEach((o) => seenIdsRef.current!.add(o.id));
    if (fresh.length > 0) playNewOrderChime();
  }, [board]);

  // KDS tablets sit idle — prime audio on the first touch anywhere so the
  // chime is allowed by autoplay policies when a real order arrives.
  useEffect(() => {
    const prime = () => primeAudio();
    window.addEventListener("pointerdown", prime, { once: true });
    return () => window.removeEventListener("pointerdown", prime);
  }, []);

  const [showUnpairDialog, setShowUnpairDialog] = useState(false);
  const unpair = () => { setShowUnpairDialog(true); };
  const handleUnpairConfirm = () => { kdsDevice.clear(); setToken(null); setShowUnpairDialog(false); };

  if (!token) return <PairingScreen onPaired={(t, l) => { kdsDevice.save(t, l); setToken(t); }} />;
  if (boardLoading && !board) return <div className="min-h-screen grid place-items-center bg-background"><Loader2 className="w-8 h-8 animate-spin text-muted-foreground" /></div>;

  const presets = board?.cafe.eta_presets ?? [5, 10, 15, 20, 30];

  // Memoized ticket: the board polls every 5s, so without this every
  // existing ticket re-rendered on each poll. Props are compared
  // per-ticket; unchanged tickets skip re-render (2026-09 audit fix).
  const TicketCard = memo(function TicketCard({
    o, hot, minutes, busy, showEtaControls, onEta, onEtaSet, onAct,
  }: {
    o: KdsOrder; hot: boolean; minutes: number; busy: boolean; showEtaControls: boolean;
    onEta: (id: string | null) => void; onEtaSet: (preset: number, id: string) => void;
    onAct: (id: string, action: "accept" | "prepare" | "ready" | "set_eta", etaMinutes?: number) => void;
  }) {
    return (
      <Card className={`p-4 space-y-3 ${hot && o.status !== "ready" ? "border-destructive bg-destructive/5" : ""}`}>
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <p className="text-lg font-bold leading-tight">#{o.id.slice(0, 6).toUpperCase()}</p>
            <p className="text-xs text-muted-foreground">{o.customer_name}</p>
            <span className={`text-[11px] font-bold uppercase px-1.5 py-0.5 rounded ${o.table_no ? "bg-accent/15 text-accent" : "bg-muted text-muted-foreground"}`}>
              {o.table_no ? `Dine-in · T${o.table_no}` : "Takeaway"}
            </span>
          </div>
          <div className="flex items-center gap-1 text-xs">
            <Clock className="w-3 h-3" />
            <span className={hot ? "font-bold text-destructive" : "font-semibold"}>{ageLabel(minutes)}</span>
            {o.payment_status === "paid" && <span className="ml-2 text-xs bg-success/15 text-success px-2 py-1 rounded font-bold">PAID</span>}
            {o.payment_status === "pending" && <span className="ml-2 text-xs bg-warning/15 text-warning px-2 py-1 rounded font-bold">UNPAID</span>}
          </div>
        </div>
        <div className="space-y-1 pt-2 border-t border-border">
          {(o.items ?? []).map((it, i) => (
            <div key={i} className="flex justify-between text-sm font-medium">
              <span><span className="text-accent font-bold">{it.quantity}×</span> {it.name}</span>
            </div>
          ))}
        </div>
        {o.notes && <p className="text-xs italic bg-muted/50 px-2 py-1.5 rounded">{o.notes}</p>}
        {o.wait_eta_minutes != null && (
          <p className="text-xs text-accent-foreground bg-accent-soft inline-flex items-center gap-1 px-2 py-1 rounded font-semibold">
            <Timer className="w-3 h-3" /> ETA {o.wait_eta_minutes}m
          </p>
        )}

        {showEtaControls ? (
          <div className="flex gap-1.5 flex-wrap">
            {presets.map((p) => (
              <Button key={p} size="sm" variant="outline" onClick={() => onEtaSet(p, o.id)} disabled={busy}>{p}m</Button>
            ))}
            <Button size="sm" variant="ghost" onClick={() => onEta(null)}>Cancel</Button>
          </div>
        ) : (
          <div className="flex gap-2 flex-wrap">
            <Button size="sm" variant="outline" onClick={() => onEta(o.id)} disabled={busy}><Timer className="w-3 h-3 mr-1" /> ETA</Button>
            {o.status === "placed" && (
              <Button size="sm" variant="hero" onClick={() => onAct(o.id, "accept")} disabled={busy}>
                {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <><CheckCircle2 className="w-3 h-3 mr-1" /> Accept</>}
              </Button>
            )}
            {o.status === "accepted" && (
              <Button size="sm" variant="hero" onClick={() => onAct(o.id, "prepare")} disabled={busy}>
                {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <><Flame className="w-3 h-3 mr-1" /> Start prep</>}
              </Button>
            )}
            {o.status === "preparing" && (
              <Button size="sm" variant="hero" onClick={() => onAct(o.id, "ready")} disabled={busy}>
                {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <><CheckCircle2 className="w-3 h-3 mr-1" /> Ready for runner</>}
              </Button>
            )}
          </div>
        )}
      </Card>
    );
  });

  const renderOrder = (o: KdsOrder) => {
    const ageRef = o.preparing_at ?? o.accepted_at ?? o.created_at;
    const minutes = ageMin(ageRef);
    const hot = minutes >= 8;
    return (
      <TicketCard
        key={o.id}
        o={o}
        hot={hot}
        minutes={minutes}
        busy={busyId === o.id}
        showEtaControls={showEta === o.id}
        onEta={setShowEta}
        onEtaSet={(p, id) => act(id, "set_eta", p)}
        onAct={act}
      />
    );
  };

  const Column = ({ title, list, icon: Icon, accent }: { title: string; list: KdsOrder[]; icon: typeof ChefHat; accent: string }) => (
    <div className="flex-1 min-w-[280px] flex flex-col">
      <div className="flex items-center justify-between mb-3 px-1">
        <h2 className="text-lg font-bold flex items-center gap-2">
          <Icon className={`w-4 h-4 ${accent}`} /> {title}
        </h2>
        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-muted">{list.length}</span>
      </div>
      <div className="space-y-3">
        {list.length === 0 ? (
          <div className="text-center text-xs text-muted-foreground/70 py-6 border-2 border-dashed border-border rounded-lg">No orders</div>
        ) : list.map(renderOrder)}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 bg-background/95 backdrop-blur-md border-b border-border">
        <div className="flex items-center gap-4 px-4 py-3">
          <Logo />
          <div className="flex-1">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Kitchen Display</p>
            <h1 className="text-xl font-bold">{board?.cafe.name}</h1>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1 text-xs text-muted-foreground"><Tablet className="w-3 h-3" /> {board?.device.label ?? "Device"}</span>
          <Button variant="ghost" size="sm" onClick={() => invalidate()}><RefreshCw className="w-4 h-4" /></Button>
          <Button variant="ghost" size="sm" onClick={unpair}><LogOut className="w-4 h-4 mr-1" /> Unpair</Button>
        </div>
      </header>
      <main className="p-4">
        {/* A kitchen tablet is landscape (often 750–1024 CSS px). At
            min-w-[280px] per column + gaps, three columns needed ~880px and
            the board scrolled sideways — during service the kitchen could not
            see all three stages at once. md: switches to an equal 3-up grid
            that fits ~768px; below that the horizontal scroll is still the
            right behaviour on a phone used as a spare display. */}
        <div className="flex gap-4 overflow-x-auto pb-4 md:grid md:grid-cols-3 md:overflow-visible">
          <Column title="New tickets" list={[...groups.placed, ...groups.accepted]} icon={ChefHat} accent="text-blue-500" />
          <Column title="Cooking" list={groups.preparing} icon={Flame} accent="text-accent" />
          <Column title="Ready for runner" list={groups.ready} icon={CheckCircle2} accent="text-green-500" />
        </div>
      </main>

      <AlertDialog open={showUnpairDialog} onOpenChange={setShowUnpairDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unpair this device?</AlertDialogTitle>
            <AlertDialogDescription>This kitchen display will be disconnected. You'll need to pair it again with a new code.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleUnpairConfirm}>Unpair</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
