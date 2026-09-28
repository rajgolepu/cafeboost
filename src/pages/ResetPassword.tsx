import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Logo } from "@/components/Logo";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

/**
 * /reset-password — handles the supabase recovery flow.
 *
 * Public route (must NOT be behind auth guard) — Supabase redirects here
 * with a recovery token in the URL hash, then signs the user in temporarily.
 */
export default function ResetPassword() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    document.title = "Reset Password — CafeBoost";

    // Nested-fragment auth callback (see main.tsx normalizer): gotrue put
    // the recovery tokens in a second '#'-fragment which the router can't
    // carry, so the params were parked in sessionStorage. Establish the
    // recovery session from them directly. Route-checked + time-boxed so
    // params from other auth pages can never be replayed here.
    try {
      const route = sessionStorage.getItem("cb:auth-callback-route");
      const raw = sessionStorage.getItem("cb:auth-callback-params");
      const ts = Number(sessionStorage.getItem("cb:auth-callback-at") ?? 0);
      sessionStorage.removeItem("cb:auth-callback-route");
      sessionStorage.removeItem("cb:auth-callback-params");
      sessionStorage.removeItem("cb:auth-callback-at");
      if (route === "reset-password" && raw && Date.now() - ts < 10 * 60 * 1000) {
        const params = new URLSearchParams(raw);
        const errorDesc = params.get("error_description") ?? params.get("error_code");
        const accessToken = params.get("access_token");
        const refreshToken = params.get("refresh_token");
        const type = params.get("type");
        if (errorDesc) {
          setError("This reset link is invalid or has expired. Please request a new one.");
          setReady(false);
          return;
        }
        if (type === "recovery" && accessToken && refreshToken) {
          void supabase.auth
            .setSession({ access_token: accessToken, refresh_token: refreshToken })
            .then(({ error: sessErr }) => {
              if (sessErr) setError("This reset link is invalid or has expired. Please request a new one.");
              else setReady(true);
            })
            .catch(() => setError("Could not validate this reset link. Please request a new one."));
          return;
        }
      }
    } catch { /* fall through to the standard detection below */ }

    // Confirm we have a recovery session before showing the form.
    // supabase-js v2 returns { data: { subscription } } — there is no
    // top-level unsubscribe(). Destructuring it as one and calling
    // `stop.unsubscribe()` threw "stop?.unsubscribe is not a function" on
    // every mount/unmount, caught by the ErrorBoundary (sweep 2026-09-28).
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") setReady(true);
    });
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 6) { setError("Password must be at least 6 characters."); return; }
    if (password !== confirm) { setError("Passwords don't match."); return; }
    setLoading(true);
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) { setError(err.message); setLoading(false); return; }
    toast.success("Password updated. Please sign in again.");
    await supabase.auth.signOut();
    navigate("/auth", { replace: true });
  };

  return (
    <div className="min-h-screen grid place-items-center bg-gradient-hero p-4">
      <Card className="w-full max-w-md p-8 shadow-soft">
        <Logo />
        <h1 className="mt-6 text-3xl font-bold">Set a new password</h1>
        <p className="mt-2 text-sm text-muted-foreground">Pick something memorable but strong.</p>

        {!ready ? (
          error ? (
            <p className="mt-8 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>
          ) : (
            <div className="mt-8 grid place-items-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              <p className="mt-3 text-xs text-muted-foreground">Validating reset link…</p>
            </div>
          )
        ) : (
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="pw">New password</Label>
              <Input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="pw2">Confirm password</Label>
              <Input id="pw2" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} />
            </div>
            {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>}
            <Button type="submit" variant="hero" size="lg" className="w-full" disabled={loading}>
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Update password"}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
