import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { FileText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

/**
 * Version-aware policy re-acceptance gate.
 *
 * Renders NOTHING unless `pending_reacceptance()` says the signed-in user is
 * missing acceptance of a policy version explicitly flagged
 * requires_reacceptance=true (i.e. a materially updated document). Ordinary
 * edits that don't set the flag never nag existing users; once accepted,
 * the record persists in user_consents and this stays invisible forever.
 *
 * Non-blocking: a bottom sheet over the app, not a full-screen wall — the
 * user can dismiss it and keep ordering, but it reappears on next app open
 * until accepted (that's what "material update" means).
 */
export function PolicyReacceptance({ surface }: { surface: "customer" | "owner" }) {
  const { user, hasRole, rolesLoaded } = useAuth();
  const location = useLocation();
  const [pending, setPending] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  // Never render inside an auth flow. This sheet is `fixed bottom-16 z-50`, so
  // during signup it sat directly on top of the "Start ordering" button and
  // swallowed the tap — a phone customer physically could not finish signing
  // up (reproduced 2026-09-12). Someone still authenticating has nothing to
  // re-accept: the signup form collects consent itself.
  const inAuthFlow =
    location.pathname.startsWith("/auth") || location.pathname.startsWith("/for-cafes/auth");

  // Only ask on the surface the user is actually working in: the customer
  // sheet is for customer sessions (an owner testing their own cafe via the
  // customer app gets asked on their next customer login, not mid-dashboard).
  // rolesLoaded gates the "customer" check too: a zombie session (user
  // deleted server-side, roles fetch empty) must never render legal sheets
  // to a ghost — the 2026-09-10 prod bug where a deleted user's tab nagged
  // every visitor surface with the Privacy sheet.
  const isOperator = hasRole("owner") || hasRole("super_admin") || hasRole("runner");
  const relevant = surface === "customer" ? !!(user && rolesLoaded && !isOperator) : !!(user && isOperator);

  useEffect(() => {
    if (!user || !relevant) { setPending([]); return; }
    let cancel = false;
    void supabase.rpc("pending_reacceptance").then(({ data }) => {
      if (cancel) return;
      const p = (data as { pending?: string[] } | null)?.pending;
      setPending(Array.isArray(p) ? p.filter((x) => x === "terms" || x === "privacy") : []);
    }).catch(() => setPending([]));
    return () => { cancel = true; };
  }, [user?.id, relevant]);

  if (!relevant || pending.length === 0 || dismissed || inAuthFlow) return null;

  const label = pending
    .map((t) => (t === "terms" ? "Terms & Conditions" : "Privacy Policy"))
    .join(" and ");

  const accept = async () => {
    setBusy(true);
    try {
      const { data: docs } = await supabase
        .from("policy_documents")
        .select("policy_type, version")
        .in("policy_type", pending)
        .order("version", { ascending: false });
      const latest: Record<string, number> = {};
      for (const d of (docs ?? []) as { policy_type: string; version: number }[]) {
        if (!latest[d.policy_type]) latest[d.policy_type] = d.version; // ordered desc → first is max
      }
      for (const [type, version] of Object.entries(latest)) {
        const { error } = await supabase.rpc("record_consent", {
          _policy_type: type, _policy_version: version, _surface: "reaccept",
        });
        if (error) throw error;
      }
      toast.success("Thanks — updated policies accepted.");
      setPending([]);
    } catch (e) {
      toast.error((e as Error).message || "Couldn't record acceptance — please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed bottom-16 sm:bottom-20 left-0 right-0 z-50 px-4 pb-4 pointer-events-none"
      data-testid="policy-reacceptance"
    >
      <div className="max-w-3xl mx-auto pointer-events-auto rounded-2xl border border-accent/40 bg-card shadow-elegant p-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <FileText className="w-5 h-5 text-accent shrink-0 mx-auto sm:mx-0" />
        <p className="text-xs leading-relaxed text-muted-foreground flex-1">
          We've updated our {label}. Please review and accept to keep using{" "}
          {surface === "customer" ? "CafeBoost" : "your dashboard"} —{" "}
          <Link to="/terms" target="_blank" className="text-accent font-semibold hover:underline">Terms</Link>
          {" · "}
          <Link to="/privacy" target="_blank" className="text-accent font-semibold hover:underline">Privacy</Link>
        </p>
        <div className="flex gap-2 shrink-0">
          <Button variant="ghost" size="sm" onClick={() => setDismissed(true)} disabled={busy}>
            Later
          </Button>
          <Button variant="hero" size="sm" onClick={accept} disabled={busy}>
            {busy ? "Saving…" : "I accept"}
          </Button>
        </div>
      </div>
    </div>
  );
}
