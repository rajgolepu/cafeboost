import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/Logo";
import { ArrowLeft, Loader2, Smartphone, Mail } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { normalizePhone, requestOtp, verifyOtp } from "@/services/otp";

type Mode = "signin" | "signup" | "forgot";
type Method = "email" | "phone";

// Email/magic-link redirects use the hash router so the link lands on the right page.
const authRedirectUrl = (path: string) => `${window.location.origin}/#${path.startsWith("/") ? path : `/${path}`}`;

/**
 * Customer auth page (/auth).
 * Owners should use /for-cafes/auth.
 */
export default function Auth() {
  const [params] = useSearchParams();
  const rawReturnTo = params.get("returnTo") || "/discover";
  // Prevent open redirect: must start with / and not contain protocol-relative URLs
  const returnTo = rawReturnTo.startsWith("/") && !rawReturnTo.startsWith("//") ? rawReturnTo : "/discover";
  const initialMode = (params.get("mode") === "signup" ? "signup" : "signin") as Mode;
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [magicLoading, setMagicLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotSent, setForgotSent] = useState(false);
  const [magicSent, setMagicSent] = useState(false);
  const navigate = useNavigate();

  // ── Phone-OTP state ─────────────────────────────────────
  const [method, setMethod] = useState<Method>("email");
  const [otpPhone, setOtpPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [devCode, setDevCode] = useState<string | null>(null);
  // phone for OTP is a separate field from the email-signup "phone" — different format (10-digit Indian mobile), different purpose (login vs profile).

  useEffect(() => { document.title = mode === "signup" ? "Create account — CafeBoost" : "Sign in — CafeBoost"; }, [mode]);

  // Auto-redirect already-signed-in customers to the returnTo destination.
  useEffect(() => {
    let cancel = false;
    void supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (cancel || !session?.user) return;
      const { data: hasOwner } = await supabase.rpc("has_role", {
        _user_id: session.user.id, _role: "owner",
      });
      if (cancel) return;
      let dest = returnTo;
      try {
        const stashed = sessionStorage.getItem("cafeboost:postAuthReturnTo");
        if (stashed) { dest = stashed; sessionStorage.removeItem("cafeboost:postAuthReturnTo"); }
      } catch { /* ignore */ }
      navigate(hasOwner ? "/dashboard" : dest, { replace: true });
    });
    return () => { cancel = true; };
  }, [navigate, returnTo]);

  const onMagicLink = async () => {
    if (!email.trim()) { setError("Enter your email to get a magic link."); return; }
    setMagicLoading(true); setError(null);
    const { error: err } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: authRedirectUrl(returnTo), data: { role: "customer" } },
    });
    setMagicLoading(false);
    if (err) { setError(err.message); return; }
    setMagicSent(true);
  };

  // Resend cooldown ticker (server enforces its own 60s limit too).
  useEffect(() => {
    if (resendSeconds <= 0) return;
    const t = setTimeout(() => setResendSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendSeconds]);

  const onPhoneSendCode = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    if (!normalizePhone(otpPhone)) {
      setError("Enter a valid 10-digit Indian mobile number (or full +CC format).");
      return;
    }
    setOtpSending(true);
    try {
      const res = await requestOtp(otpPhone);
      setDevCode(res.devCode ?? null);
      setOtp("");
      setOtpSent(true);
      setResendSeconds(60);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send code");
    } finally {
      setOtpSending(false);
    }
  };

  const onPhoneVerify = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null);
    // SMS shows the code split as three pairs (carrier workaround) — accept
    // "55 12 90", "55-12-90", or pasted autofill.
    if (!/^\d{6}$/.test(otp.replace(/[^0-9]/g, ""))) { setError("Enter the 6-digit code from your SMS."); return; }
    setOtpSending(true);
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
        return;
      }
      toast.success(res.isNewUser ? "Account created — welcome to CafeBoost!" : "Welcome back!");
      navigate(returnTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify code");
    } finally {
      setOtpSending(false);
    }
  };

  const onForgot = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null); setLoading(true);
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: authRedirectUrl("/reset-password"),
    });
    if (err) { setError(err.message); setLoading(false); return; }
    setForgotSent(true); setLoading(false);
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null); setLoading(true);
    try {
      if (mode === "signin") {
        const { data, error: err } = await supabase.auth.signInWithPassword({
          email: email.trim(), password,
        });
        if (err) throw err;
        if (!data.user) return;
        const { data: hasOwner } = await supabase.rpc("has_role", {
          _user_id: data.user.id, _role: "owner",
        });
        if (hasOwner) {
          await supabase.auth.signOut();
          setError("This is a cafe owner account. Sign in at the owner page instead.");
          setLoading(false);
          return;
        }
        toast.success("Welcome back!");
        navigate(returnTo);
      } else {
        const meta: Record<string, string> = { full_name: fullName, role: "customer" };
        if (phone) meta.phone = phone;
        const { data, error: err } = await supabase.auth.signUp({
          email: email.trim(), password,
          options: { emailRedirectTo: authRedirectUrl(returnTo), data: meta },
        });
        if (err) throw err;
        if (data.session) {
          toast.success("Account created!");
          navigate(returnTo);
        } else {
          toast.success("Check your email to confirm your account.");
          setMode("signin");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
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
          {mode === "forgot" ? (
            <>
              <h1 className="text-2xl font-bold tracking-tight">Reset password</h1>
              <p className="mt-2 text-muted-foreground text-sm">We'll email you a reset link.</p>
              {forgotSent ? (
                <div className="mt-6 text-center">
                  <p className="text-sm text-success bg-success/10 rounded-lg px-4 py-3">
                    Check <strong>{email}</strong> for your reset link.
                  </p>
                  <button type="button" onClick={() => { setMode("signin"); setForgotSent(false); setError(null); }} className="mt-4 text-sm text-muted-foreground hover:text-foreground">
                    Back to Sign In
                  </button>
                </div>
              ) : (
                <form onSubmit={onForgot} className="mt-5 space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="forgot-email">Email</Label>
                    <Input id="forgot-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" required />
                  </div>
                  {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2 font-medium">{error}</p>}
                  <Button type="submit" variant="hero" className="w-full" size="lg" disabled={loading}>
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send reset link"}
                  </Button>
                  <button type="button" onClick={() => { setMode("signin"); setError(null); }} className="w-full text-center text-sm text-muted-foreground hover:text-foreground mt-2">
                    Back to Sign In
                  </button>
                </form>
              )}
            </>
          ) : (
            <>
              <h1 className="text-3xl font-bold">
                {mode === "signin" ? "Welcome back" : "Join CafeBoost"}
              </h1>
              <p className="mt-2 text-muted-foreground text-sm">
                {mode === "signin" ? "Order, book a table & track your rewards." : "Earn rewards at your favorite cafes."}
              </p>

              {/* Email ↔ Phone method toggle (forgot-password is email-only) */}
              {mode !== "forgot" && (
                <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="tablist" aria-label="Sign-in method">
                  {([
                    { key: "email", label: "Email", icon: Mail },
                    { key: "phone", label: "Phone", icon: Smartphone },
                  ] as const).map(({ key, label, icon: Icon }) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={method === key}
                      data-testid={`auth-method-${key}`}
                      onClick={() => { setMethod(key); setError(null); setOtpSent(false); setDevCode(null); }}
                      className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-smooth ${
                        method === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Icon className="w-4 h-4" /> {label}
                    </button>
                  ))}
                </div>
              )}

              {mode === "forgot" ? (
                <div className="relative my-5">
                  <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-border" /></div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-card px-2 text-muted-foreground">Reset by email</span>
                  </div>
                </div>
              ) : method === "email" ? (
                <div className="relative my-5">
                  <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-border" /></div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-card px-2 text-muted-foreground">{mode === "signup" ? "Create with email" : "Email & password"}</span>
                  </div>
                </div>
              ) : null}

              {mode !== "forgot" && method === "phone" && !otpSent ? (
                <form onSubmit={onPhoneSendCode} className="mt-5 space-y-4">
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
                      required
                    />
                    <p className="text-xs text-muted-foreground">
                      We'll text you a 6-digit code. No password needed — standard SMS rates apply.
                    </p>
                  </div>
                  {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2 font-medium">{error}</p>}
                  <Button type="submit" variant="hero" className="w-full" size="lg" disabled={otpSending}>
                    {otpSending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send code"}
                  </Button>
                </form>
              ) : mode !== "forgot" && method === "phone" && otpSent ? (
                <form onSubmit={onPhoneVerify} className="mt-5 space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="otp-code">Enter code</Label>
                    <p className="text-xs text-muted-foreground">
                      Sent to <span className="font-semibold text-foreground">{normalizePhone(otpPhone) ?? otpPhone}</span>
                      {" · "}
                      <button type="button" onClick={() => { setOtpSent(false); setError(null); }} className="text-accent hover:underline">
                        change number
                      </button>
                    </p>
                    <Input
                      id="otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="••••••"
                      className="text-center text-2xl tracking-[0.5em] font-bold"
                      autoFocus
                      required
                    />
                    {devCode && (
                      <p data-testid="otp-dev-code" className="text-xs text-muted-foreground bg-muted rounded-lg px-3 py-2">
                        Dev mode — your code: <strong className="text-foreground">{devCode}</strong>
                      </p>
                    )}
                  </div>
                  {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2 font-medium">{error}</p>}
                  <Button type="submit" variant="hero" className="w-full" size="lg" disabled={otpSending}>
                    {otpSending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Verify & sign in"}
                  </Button>
                  <button
                    type="button"
                    onClick={onPhoneSendCode}
                    className="w-full text-center text-xs text-muted-foreground hover:text-foreground"
                    disabled={resendSeconds > 0 || otpSending}
                  >
                    {resendSeconds > 0 ? `Resend code in ${resendSeconds}s` : "Resend code"}
                  </button>
                </form>
              ) : null}

              <form onSubmit={onSubmit} data-testid="email-auth-form" className={`space-y-4 ${mode !== "forgot" && method === "phone" ? "hidden" : ""}`}>
                {mode === "signup" && (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="full_name">Full name</Label>
                      <Input id="full_name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jane Doe" required maxLength={80} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="phone">Phone <span className="text-muted-foreground font-normal">(optional)</span></Label>
                      <Input id="phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 555 123 4567" />
                    </div>
                  </>
                )}
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" required autoComplete="email" />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password">Password</Label>
                    {mode === "signin" && (
                      <button type="button" onClick={() => { setMode("forgot"); setError(null); }} className="text-xs text-accent hover:underline">
                        Forgot?
                      </button>
                    )}
                  </div>
                  <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required minLength={8} autoComplete={mode === "signin" ? "current-password" : "new-password"} />
                </div>
                {error && (
                  <div className="space-y-1.5">
                    <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2 font-medium">
                      {error}
                    </p>
                    {mode === "signin" && /invalid|credentials|password/i.test(error) && (
                      <p className="text-xs text-muted-foreground px-1">
                        Forgot your password?{" "}
                        <button
                          type="button"
                          onClick={() => { setMode("forgot"); setError(null); }}
                          className="text-accent font-semibold hover:underline"
                        >
                          Reset it
                        </button>
                        {" "}·{" "}
                        <span>New here?</span>{" "}
                        <button
                          type="button"
                          onClick={() => { setMode("signup"); setError(null); }}
                          className="text-accent font-semibold hover:underline"
                        >
                          Create an account
                        </button>
                      </p>
                    )}
                  </div>
                )}
                {magicSent && <p className="text-sm text-success bg-success/10 rounded-lg px-3 py-2">Magic link sent! Check {email}.</p>}
                <Button type="submit" variant="hero" className="w-full" size="lg" disabled={loading}>
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : mode === "signin" ? "Sign in" : "Create account"}
                </Button>
                {mode === "signin" && (
                  <button type="button" onClick={onMagicLink} className="w-full text-xs text-muted-foreground hover:text-foreground inline-flex items-center justify-center gap-1.5" disabled={magicLoading}>
                    {magicLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <>Email me a magic link instead</>}
                  </button>
                )}
              </form>

              {method === "email" && (
                <p className="mt-4 text-sm text-center text-muted-foreground">
                  {mode === "signin" ? "New here?" : "Already have an account?"}{" "}
                  <button type="button" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(null); }} className="text-accent font-semibold hover:underline">
                    {mode === "signin" ? "Create account" : "Sign in"}
                  </button>
                </p>
              )}

              <div className="mt-6 pt-6 border-t border-border text-center text-xs text-muted-foreground">
                Cafe owner?{" "}
                <Link to="/for-cafes/auth" className="text-accent hover:underline font-medium">Sign in to manage your cafe →</Link>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
