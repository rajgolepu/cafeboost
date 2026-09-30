import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/Logo";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { normalizePhone, requestOtp, verifyOtp, saveDetails } from "@/services/otp";
import { getActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { ConsentCheckbox, recordConsent } from "@/components/ConsentCheckbox";
import { logger } from "@/lib/logger";
import { safeInternalPath } from "@/lib/safePath";

/**
 * Customer auth page (/auth) — PHONE-OTP ONLY.
 *
 * Three steps:
 *   1. Mobile number  → SMS code (rate limits: 5 sends/min/phone)
 *   2. Code entry     → session bootstrapped (gotrue magiclink)
 *   3. First-time users only: name (required), email + birthday (optional)
 *
 * Email/password auth for customers was removed 2026-09-05; owners and
 * staff sign in with email at /for-cafes/auth (unchanged).
 */

type Step = "phone" | "code" | "details";

export default function Auth() {
  const [params] = useSearchParams();
  const { refreshProfile } = useAuth();
  // Default post-login destination: if a cafe was already selected (QR
  // scan or manual pick before login), go straight into it — the user
  // should never have to pick the cafe again after signing in. Only
  // fall back to /discover when there's no active cafe.
  const activeCafe = getActiveCafe();
  const defaultDest = activeCafe?.id
    ? activeCafe.table
      ? "/app/menu"
      : "/app"
    : "/discover";
  const rawReturnTo = params.get("returnTo") || defaultDest;
  // Prevent open redirect. `startsWith("/") && !startsWith("//")` alone is
  // bypassable via backslashes (CVE-2025-68470) — see lib/safePath.ts.
  const returnTo = safeInternalPath(rawReturnTo, defaultDest);
  const navigate = useNavigate();

  const [step, setStep] = useState<Step>("phone");
  const [otpPhone, setOtpPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendSeconds, setResendSeconds] = useState(0);

  // Step 3 (first-time users): basic details + policy consent.
  const [fullName, setFullName] = useState("");
  const [detailEmail, setDetailEmail] = useState("");
  const [birthday, setBirthday] = useState("");
  const [agreed, setAgreed] = useState(false);

  useEffect(() => { document.title = "Sign in — CafeBoost"; }, []);

  // Auto-redirect already-signed-in CUSTOMERS to the returnTo destination.
  // Owners/staff are NOT redirected: /auth is the customer sign-in, and with
  // per-identity session slots a new tab inherits the most recent live
  // session — which may be an owner from another tab. Hijacking them to
  // /dashboard here made it impossible to sign in as a customer without
  // first signing out (and the sign-in attempt would corrupt the other
  // tab's session, the exact multi-tab bug this must never regress to).
  // Owners who land here keep the phone form; if their phone maps to an
  // owner account, the verify step below stops them explicitly.
  useEffect(() => {
    let cancel = false;
    void supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (cancel || !session?.user) return;
      const { data: hasOwner } = await supabase.rpc("has_role", {
        _user_id: session.user.id, _role: "owner",
      });
      if (cancel || hasOwner) return;
      let dest = returnTo;
      try {
        const stashed = sessionStorage.getItem("cafeboost:postAuthReturnTo");
        if (stashed) { dest = stashed; sessionStorage.removeItem("cafeboost:postAuthReturnTo"); }
      } catch { /* ignore */ }
      navigate(dest, { replace: true });
    });
    return () => { cancel = true; };
  }, [navigate, returnTo]);

  // Resend cooldown ticker. The server's otp_create_request allows one send
  // per 60s per phone — the UI cooldown matches it so the button never fires
  // a guaranteed-429 request.
  useEffect(() => {
    if (resendSeconds <= 0) return;
    const t = setTimeout(() => setResendSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendSeconds]);

  const onSendCode = async (e?: React.FormEvent) => {
    e?.preventDefault(); setError(null);
    if (!normalizePhone(otpPhone)) {
      setError("Enter a valid 10-digit Indian mobile number (or full +CC format).");
      return;
    }
    setBusy(true);
    try {
      await requestOtp(otpPhone);
      setOtp("");
      setStep("code");
      setResendSeconds(60);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send code");
    } finally {
      setBusy(false);
    }
  };

  const onVerify = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    // SMS shows the code split as three pairs (carrier workaround) — accept
    // "55 12 90", "55-12-90", or pasted autofill.
    if (!/^\d{6}$/.test(otp.replace(/[^0-9]/g, ""))) { setError("Enter the 6-digit code from your SMS."); return; }
    setBusy(true);
    try {
      const res = await verifyOtp(otpPhone, otp);
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) throw new Error("Session could not be established. Please try again.");
      const { data: hasOwner } = await supabase.rpc("has_role", {
        _user_id: user.id, _role: "owner",
      });
      if (hasOwner) {
        await supabase.auth.signOut();
        setError("This is a cafe owner account. Sign in at the owner page instead.");
        setStep("phone");
        return;
      }
      if (res.needsDetails) {
        setStep("details");
        return;
      }
      toast.success("Welcome back!");
      navigate(returnTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify code");
    } finally {
      setBusy(false);
    }
  };

  const onDetails = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    if (!fullName.trim()) { setError("Tell us your name — cafes use it for orders and bookings."); return; }
    if (detailEmail.trim() && !/^\S+@\S+\.\S+$/.test(detailEmail.trim())) { setError("Enter a valid email, or leave it blank."); return; }
    if (birthday && new Date(birthday) > new Date()) { setError("Birthday can't be in the future."); return; }
    if (!agreed) { setError("Please accept the Terms & Conditions and Privacy Policy to continue."); return; }
    setBusy(true);
    try {
      await saveDetails({ fullName, email: detailEmail || undefined, birthday: birthday || undefined });
      // Persist the policy acceptance against THIS account + the exact
      // versions shown. Failure to record is a real error — surface it.
      try {
        await recordConsent("signup");
      } catch (consentErr) {
        logger.error("auth", "consent recording failed", consentErr);
        toast.error("Account created, but we couldn't record your policy acceptance. Please try again from your profile.");
      }
      // The profile in context was fetched at session bootstrap — i.e. with
      // the phone-placeholder name. Refresh BEFORE navigating or the next
      // screen greets the brand-new customer with their phone number.
      await refreshProfile();
      toast.success("Account created — welcome to CafeBoost!");
      navigate(returnTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your details");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-gradient-hero">
      <header className="px-6 py-4 flex items-center justify-between max-w-7xl mx-auto w-full">
        <Link to="/"><Logo /></Link>
        <Link to="/" className="text-sm text-muted-foreground hover:text-foreground transition-smooth flex items-center gap-1.5">
          <ArrowLeft className="w-4 h-4" /> Back
        </Link>
      </header>

      <div className="flex-1 flex items-center justify-center p-6">
        <Card className="w-full max-w-md p-8 shadow-elegant">
          {step === "phone" && (
            <>
              <h1 className="text-3xl font-bold">Welcome</h1>
              <p className="mt-2 text-muted-foreground text-sm">
                Sign in with your mobile — we'll text you a code. No password needed.
              </p>
              <form onSubmit={onSendCode} className="mt-5 space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="phone-login">Mobile number</Label>
                  <Input
                    id="phone-login"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    value={otpPhone}
                    onChange={(e) => setOtpPhone(e.target.value)}
                    placeholder="98765 43210"
                    className="text-lg tracking-wide"
                    autoFocus
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    We'll text you a 6-digit code. Standard SMS rates apply.
                  </p>
                </div>
                {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2 font-medium">{error}</p>}
                <Button type="submit" variant="hero" className="w-full" size="lg" disabled={busy}>
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send code"}
                </Button>
              </form>
            </>
          )}

          {step === "code" && (
            <form onSubmit={onVerify} className="mt-2 space-y-4">
              <h1 className="text-2xl font-bold">Enter code</h1>
              <p className="text-xs text-muted-foreground">
                Sent to <span className="font-semibold text-foreground">{normalizePhone(otpPhone) ?? otpPhone}</span>
                {" · "}
                <button type="button" onClick={() => { setStep("phone"); setError(null); }} className="text-accent hover:underline">
                  change number
                </button>
              </p>
              <div className="space-y-2">
                <Label htmlFor="otp-code" className="sr-only">Enter code</Label>
                <Input
                  id="otp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/[^0-9 ]/g, "").slice(0, 8))}
                  placeholder="••••••"
                  className="text-center text-2xl tracking-[0.5em] font-bold"
                  autoFocus
                  required
                />
              </div>
              {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2 font-medium">{error}</p>}
              <Button type="submit" variant="hero" className="w-full" size="lg" disabled={busy}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Verify & sign in"}
              </Button>
              <button
                type="button"
                onClick={() => void onSendCode()}
                className="w-full text-center text-xs text-muted-foreground hover:text-foreground"
                disabled={resendSeconds > 0 || busy}
              >
                {resendSeconds > 0 ? `Resend code in ${resendSeconds}s` : "Resend code"}
              </button>
            </form>
          )}

          {step === "details" && (
            <form onSubmit={onDetails} className="mt-2 space-y-4">
              <h1 className="text-2xl font-bold">One last thing</h1>
              <p className="text-muted-foreground text-sm">
                Tell us a bit about you — cafes use your name for orders and bookings.
              </p>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="full_name">Your name</Label>
                  <Input
                    id="full_name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Jane Doe"
                    maxLength={80}
                    autoFocus
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="detail-email">Email <span className="text-muted-foreground font-normal">(optional)</span></Label>
                  <Input
                    id="detail-email"
                    type="email"
                    value={detailEmail}
                    onChange={(e) => setDetailEmail(e.target.value)}
                    placeholder="you@email.com"
                    autoComplete="email"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="birthday">Birthday <span className="text-muted-foreground font-normal">(optional — for birthday treats)</span></Label>
                  <Input
                    id="birthday"
                    type="date"
                    value={birthday}
                    onChange={(e) => setBirthday(e.target.value)}
                    max={new Date().toISOString().slice(0, 10)}
                  />
                </div>
              </div>
              <ConsentCheckbox checked={agreed} onChange={setAgreed} />
              {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2 font-medium">{error}</p>}
              <Button type="submit" variant="hero" className="w-full" size="lg" disabled={busy || !agreed}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Start ordering"}
              </Button>
              <button
                type="button"
                onClick={() => {
                  if (!agreed) { setError("Please accept the Terms & Conditions and Privacy Policy to continue."); return; }
                  void recordConsent("signup").catch(() => { toast.error("We couldn't record your policy acceptance — please try again."); return; });
                  toast.success("Welcome to CafeBoost!");
                  navigate(returnTo);
                }}
                className="w-full text-center text-xs text-muted-foreground hover:text-foreground"
              >
                Skip for now
              </button>
            </form>
          )}

          <div className="mt-6 pt-6 border-t border-border text-center text-xs text-muted-foreground">
            Cafe owner?{" "}
            <Link to="/for-cafes/auth" className="text-accent hover:underline font-medium">Sign in to manage your cafe →</Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
