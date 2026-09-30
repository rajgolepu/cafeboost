import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/Logo";
import { ArrowLeft, Loader2, Store, Rocket, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { slugify } from "@/lib/validation";
import { useAuth } from "@/hooks/useAuth";
import { ConsentCheckbox, recordConsent } from "@/components/ConsentCheckbox";
import { StateCitySelect } from "@/components/StateCitySelect";
import { logger } from "@/lib/logger";

type Mode = "signin" | "signup" | "forgot";
type SignupStep = 1 | 2;

export default function OwnerAuth() {
  const [mode, setMode] = useState<Mode>("signin");
  const [signupStep, setSignupStep] = useState<SignupStep>(1);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [cafeName, setCafeName] = useState("");
  const [cafeSlug, setCafeSlug] = useState("");
  const [cafeCity, setCafeCity] = useState("");
  const [cafeState, setCafeState] = useState("");
  const [cafeDescription, setCafeDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotSent, setForgotSent] = useState(false);
  const [canRetryPromotion, setCanRetryPromotion] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const navigate = useNavigate();
  const { refreshProfile } = useAuth();

  // AUTO-LOGIN (2026-09-26, owner report): an operator session already in
  // this browser must sign the owner straight into the dashboard — the
  // sign-in form asked them to re-authenticate every visit while the
  // customer side auto-logged-in. Only the default sign-in view redirects
  // (signup/forgot flows stay put; the mid-signup resume path needs the
  // form and has no operator role yet by definition).
  useEffect(() => {
    if (mode !== "signin") return;
    let cancelled = false;
    void (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled || !session?.user) return;
      const { data: roles } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", session.user.id);
      const list = (roles ?? []).map((r) => r.role);
      if (list.includes("owner")) { navigate("/dashboard", { replace: true }); return; }
      if (list.includes("super_admin")) { navigate("/admin", { replace: true }); return; }
    })();
    return () => { cancelled = true; };
  }, [mode, navigate]);

  const handleCafeNameChange = (value: string) => {
    setCafeName(value);
    if (signupStep === 2 && !cafeSlug) {
      setCafeSlug(slugify(value));
    }
  };

  const handleSignupMode = () => {
    setMode("signup");
    setSignupStep(1);
    setError(null);
  };

  const onForgot = async (e: React.FormEvent) => {
    e.preventDefault(); setError(null); setLoading(true);
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/#/reset-password`,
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
        // Check role — owner OR super_admin can sign in here.
        // Super admins get routed to /admin instead of /dashboard.
        const { data: hasOwner } = await supabase.rpc("has_role", {
          _user_id: data.user.id, _role: "owner",
        });
        const { data: hasSuper } = await supabase.rpc("has_role", {
          _user_id: data.user.id, _role: "super_admin",
        });
        if (!hasOwner && !hasSuper) {
          // Email confirmation splits signup across two visits: a user who
          // confirmed via the email link but never finished "Set up your
          // cafe" has no owner role yet (become_cafe_owner only runs once a
          // cafe row exists). Resume their onboarding instead of rejecting —
          // the session is live, which is exactly what Step D/E need.
          const { data: orphanCafe } = await supabase
            .from("cafes")
            .select("id")
            .eq("owner_user_id", data.user.id)
            .maybeSingle();
          if (!orphanCafe) {
            setMode("signup");
            setSignupStep(2);
            toast.info("Your email is verified — set up your cafe to finish.");
            setLoading(false);
            return;
          }
          await supabase.auth.signOut();
          setError("This account isn't a cafe owner. Use the customer sign-in page.");
          setLoading(false);
          return;
        }
        toast.success("Welcome back!");
        navigate(hasSuper && !hasOwner ? "/admin" : "/dashboard", { replace: true });
      } else {
        // Step 1 → Step 2
        if (signupStep === 1) {
          if (!email.trim() || !password || !fullName.trim()) {
            setError("Please fill in all fields");
            setLoading(false);
            return;
          }
          if (password.length < 8) {
            setError("Password must be at least 8 characters");
            setLoading(false);
            return;
          }
          // Reserved domain: phone-OTP accounts are synthesized on
          // @otp.cafeboost.app (otp-verify). A password account there could
          // pre-hijack that phone's future OTP logins — the owner of the
          // number is protected at verify-time (credential rotation,
          // 20260930000009) and this form simply refuses the domain.
          if (/@otp\.cafeboost\.app$/i.test(email.trim())) {
            setError("This email domain is reserved. Please use your work email.");
            setLoading(false);
            return;
          }
          setSignupStep(2);
          setLoading(false);
          return;
        }

        // Step 2: Create account, then sign in, then create cafe
        if (!cafeName.trim() || !cafeSlug.trim()) {
          setError("Please enter your cafe name and slug");
          setLoading(false);
          return;
        }
        if (!agreed) {
          setError("Please accept the Terms & Conditions and Privacy Policy to continue.");
          setLoading(false);
          return;
        }

        // RESUME: if the email link already signed this exact user in
        // (confirmation flow), skip account creation entirely and go
        // straight to cafe setup — signUp here would just error.
        let userId: string | undefined;
        const { data: sessData } = await supabase.auth.getSession();
        const sessUser = sessData.session?.user;
        const resumed = Boolean(sessUser && sessUser.email?.toLowerCase() === email.trim().toLowerCase());
        if (resumed && sessUser) {
          userId = sessUser.id;
        }

        // Step A: Sign up. We deliberately do NOT pass a role in the
        // signUp metadata — handle_new_user always defaults new users to
        // 'customer'. Owner role is granted after a cafe row exists, by
        // calling the become_cafe_owner RPC below.
        if (!resumed) {
        const { data: signupData, error: signupErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim() },
            emailRedirectTo: `${window.location.origin}/#/for-cafes/auth`,
          },
        });

        if (signupErr && signupErr.message !== "User already registered") {
          setError(signupErr.message);
          setLoading(false);
          return;
        }

        // If Supabase has email confirmation ON (the default), signUp returns
        // the user but no session. We can't sign them in until they click
        // the confirmation link. Tell them — don't let the next signIn
        // attempt fail silently.
        const alreadyExisted = signupErr?.message === "User already registered";
        if (!alreadyExisted && signupData && !signupData.session) {
          toast.success("Check your email to confirm your account, then come back to set up your cafe.");
          setMode("signin");
          setSignupStep(1);
          setLoading(false);
          return;
        }

        // Step B: Sign in (to ensure we have a session, regardless of if they just signed up or already existed)
        const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (signInErr) {
          // Most common cause when email confirmation is on:
          if (signInErr.message.toLowerCase().includes("email not confirmed")) {
            setError("Please confirm your email first — check your inbox for the link, then come back here to sign in.");
          } else {
            setError(signInErr.message);
          }
          setLoading(false);
          return;
        }

        userId = signInData.user?.id;
        } // end !resumed
        if (!userId) throw new Error("No user ID found");

        // Step C: Check if cafe already exists for this owner
        const { data: existingCafe } = await supabase
          .from("cafes")
          .select("id")
          .eq("owner_user_id", userId)
          .maybeSingle();

        if (existingCafe) {
          toast.success("Welcome back! Your cafe is ready.");
          navigate("/dashboard", { replace: true });
          return;
        }

        // Step D: Create cafe. We mark onboarding_incomplete here — the
        // dashboard's empty-state will guide them through menu/tables/QR
        // before flipping it to true. Keeping it false also prevents the
        // cafe from showing up on /discover with an empty menu.
        const { error: cafeErr } = await supabase.from("cafes").insert({
          name: cafeName.trim(),
          slug: slugify(cafeSlug.trim()),
          city: cafeCity.trim() || null,
          state: cafeState.trim() || null,
          description: cafeDescription.trim() || null,
          owner_user_id: userId,
          onboarding_completed: false,
          accept_online_orders: false,
          accept_reservations: true,
          loyalty_enabled: true,
        });

        if (cafeErr) {
          logger.error("owner-auth", "[CafeCreation]", cafeErr);
          if (cafeErr.code === "23505") {
            setError("This cafe slug is already taken. Please try another one.");
          } else {
            setError("Account created! Please try creating your cafe again or contact support.");
          }
          setLoading(false);
          return;
        }

        // Step E: Promote this user to owner role. handle_new_user only
        // assigns 'customer'; become_cafe_owner verifies a cafe row exists
        // and then grants 'owner' atomically. Without this, the next
        // sign-in's has_role('owner') check would reject them.
        const { error: promoteErr } = await supabase.rpc("become_cafe_owner");
        if (promoteErr) {
          logger.error("owner-auth", "[BecomeCafeOwner]", promoteErr);
          setError("Cafe created, but couldn't complete owner setup. Please try again.");
          setCanRetryPromotion(true);
          setLoading(false);
          return;
        }

        // Record the policy acceptance against this account + exact
        // versions shown on the signup form. Best-effort AFTER the critical
        // path — a failure must not block cafe creation, but is logged.
        try {
          await recordConsent("owner_signup");
        } catch (consentErr) {
          logger.error("owner-auth", "[ConsentRecording]", consentErr);
        }

        // Refresh auth state so RequireRole sees the new 'owner' role
        // before the navigate triggers a role check.
        await refreshProfile();

        toast.success("Cafe created! Let's set up your menu and QR codes.");
        navigate("/dashboard", { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-background">
      <div className="hidden lg:flex flex-col justify-between p-12 bg-gradient-primary text-primary-foreground relative overflow-hidden">
        {/* Pre-baked radial washes (never blur-* layers — house rule from the
            hero-jank profiling round). Declared FIRST; content carries z-10
            so the washes can never paint over the logo or footer. */}
        <div aria-hidden className="absolute -right-32 -bottom-32 w-[28rem] h-[28rem] rounded-full pointer-events-none" style={{ background: "radial-gradient(circle at center, hsl(var(--accent) / 0.18), transparent 65%)" }} />
        <div aria-hidden className="absolute -left-24 -top-24 w-80 h-80 rounded-full pointer-events-none" style={{ background: "radial-gradient(circle at center, hsl(var(--accent) / 0.10), transparent 60%)" }} />
        <div className="relative z-10">
          <Logo variant="light" />
        </div>
        <div className="relative z-10 max-w-md">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-xs font-medium mb-6">
            <Store className="w-3.5 h-3.5" /> For cafe owners
          </div>
          <h2 className="text-3xl font-bold leading-snug tracking-tight">
            Run your cafe on one platform.
          </h2>
          <ul className="mt-8 space-y-4">
            {[
              "QR ordering, bookings, and loyalty in one dashboard",
              "Kitchen display and staff tools included",
              "GST invoices and payment reconciliation out of the box",
            ].map((line) => (
              <li key={line} className="flex items-start gap-3 text-sm text-primary-foreground/80">
                <span className="mt-0.5 h-1.5 w-1.5 rounded-full bg-sidebar-primary shrink-0" />
                {line}
              </li>
            ))}
          </ul>
          <div className="mt-10 pt-6 border-t border-white/10 text-sm text-primary-foreground/60">
            "Our regulars feel seen, and our weekday sales are up 32%."
            <span className="block mt-1 text-primary-foreground/40">— Sofia Alvarez, Aurora Coffee</span>
          </div>
        </div>
        <div className="relative z-10 text-sm text-primary-foreground/50">© 2026 CafeBoost</div>
      </div>

      <div className="flex flex-col p-6 sm:p-12">
        <div className="flex justify-between items-center">
          <Link to="/for-cafes" className="lg:hidden"><Logo /></Link>
          <Link to="/for-cafes" className="text-sm text-muted-foreground hover:text-foreground transition-smooth flex items-center gap-1.5 ml-auto">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
        </div>

        <div className="flex-1 flex items-center justify-center py-12">
          <Card className="w-full max-w-md p-8 shadow-soft">
            {mode === "forgot" ? (
              <>
                <h1 className="text-2xl font-bold tracking-tight">Reset password</h1>
                <p className="mt-2 text-muted-foreground text-sm">We'll email you a reset link.</p>
                {forgotSent ? (
                  <div className="mt-6 text-center">
                    <p className="text-sm text-success bg-success/10 rounded-lg px-4 py-3">
                      Check <strong>{email}</strong> for your reset link.
                    </p>
                    <button type="button" onClick={() => { setMode("signin"); setForgotSent(false); setError(null); }}
                      className="mt-4 text-sm text-muted-foreground hover:text-foreground">
                      Back to Sign In
                    </button>
                  </div>
                ) : (
                  <form onSubmit={onForgot} className="mt-5 space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="forgot-email">Email</Label>
                      <Input id="forgot-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@cafe.com" required />
                    </div>
                    {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>}
                    <Button type="submit" variant="hero" className="w-full" size="lg" disabled={loading}>
                      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send reset link"}
                    </Button>
                    <button type="button" onClick={() => { setMode("signin"); setError(null); }} className="w-full text-center text-sm text-muted-foreground hover:text-foreground mt-2">
                      Back to Sign In
                    </button>
                  </form>
                )}
              </>
            ) : mode === "signup" ? (
              <>
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-accent-soft text-accent text-xs font-medium mb-3">
                  <Store className="w-3 h-3" /> Owner portal
                </div>
                <h1 className="text-2xl font-bold tracking-tight">
                  {signupStep === 1 ? "Start your free trial" : "Set up your cafe"}
                </h1>
                <p className="mt-2 text-muted-foreground text-sm">
                  {signupStep === 1
                    ? "14-day free trial. No card required."
                    : "Almost done — tell us about your cafe."}
                </p>

                <div className="flex items-center gap-2 mt-4">
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${signupStep >= 1 ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>1</div>
                  <div className="flex-1 h-0.5 bg-muted" />
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${signupStep >= 2 ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>2</div>
                </div>

                <form onSubmit={onSubmit} className="mt-6 space-y-4">
                  {signupStep === 1 && (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="full_name">Your name</Label>
                        <Input id="full_name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jane Doe" required maxLength={80} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="email">Work email</Label>
                        <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@cafe.com" required autoComplete="email" />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="password">Password</Label>
                        <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required minLength={8} autoComplete="new-password" />
                      </div>
                    </>
                  )}

                  {signupStep === 2 && (
                    <>
                      <Button type="button" variant="ghost" size="sm" onClick={() => { setSignupStep(1); setError(null); }} className="-ml-2 mb-2 text-muted-foreground">
                        ← Back
                      </Button>
                      <div className="space-y-2">
                        <Label htmlFor="cafe_name">Cafe name *</Label>
                        <Input id="cafe_name" value={cafeName} onChange={(e) => handleCafeNameChange(e.target.value)} placeholder="Aurora Coffee" required maxLength={80} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="cafe_slug">Public slug *</Label>
                        <Input id="cafe_slug" value={cafeSlug} onChange={(e) => setCafeSlug(slugify(e.target.value))} placeholder="aurora-coffee" required maxLength={60} />
                        <p className="text-xs text-muted-foreground">Your cafe will be at /cafe/{cafeSlug || "your-cafe"}</p>
                      </div>
                      <div className="space-y-2">
                        <StateCitySelect city={cafeCity} onCityChange={setCafeCity} onStateChange={setCafeState} />
                        <p className="text-xs text-muted-foreground">Where your cafe operates — customers find you by city.</p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="cafe_desc">Description</Label>
                        <Input id="cafe_desc" value={cafeDescription} onChange={(e) => setCafeDescription(e.target.value)} placeholder="Specialty coffee in the heart of the city" maxLength={200} />
                      </div>
                      <ConsentCheckbox checked={agreed} onChange={setAgreed} />
                    </>
                  )}

                  {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>}
                  {canRetryPromotion && (
                    <Button type="button" variant="outline" className="w-full" onClick={async () => {
                      setLoading(true); setError(null);
                      const { error: retryErr } = await supabase.rpc("become_cafe_owner");
                      if (retryErr) { setError("Still couldn't complete owner setup. Please contact support."); setLoading(false); }
                      else {
                        try { await recordConsent("owner_signup"); } catch { /* best-effort */ }
                        setCanRetryPromotion(false); toast.success("Cafe created! Let's set up your menu and QR codes."); navigate("/dashboard", { replace: true }); }
                    }} disabled={loading}>
                      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Retry owner setup"}
                    </Button>
                  )}
                  <Button type="submit" variant="hero" className="w-full" size="lg" disabled={loading || (mode === "signup" && signupStep === 2 && !agreed)}>
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> :
                      signupStep === 1 ? <><ArrowRight className="w-4 h-4 mr-1" /> Continue</> : <><Rocket className="w-4 h-4 mr-1" /> Launch my cafe</>}
                  </Button>
                </form>

                <p className="mt-6 text-sm text-center text-muted-foreground">
                  Already have an account?{" "}
                  <button type="button" onClick={() => { setMode("signin"); setError(null); }} className="text-accent font-semibold hover:underline">
                    Sign in
                  </button>
                </p>

                <div className="mt-6 pt-6 border-t border-border text-center text-xs text-muted-foreground">
                  Are you a customer?{" "}
                  <Link to="/auth" className="text-accent hover:underline font-medium">Use the customer sign-in →</Link>
                </div>
              </>
            ) : (
              <>
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-accent-soft text-accent text-xs font-medium mb-3">
                  <Store className="w-3 h-3" /> Owner portal
                </div>
                <h1 className="text-2xl font-bold tracking-tight">Sign in to your cafe</h1>
                <p className="mt-2 text-muted-foreground text-sm">Manage bookings, orders, loyalty & menu.</p>

                <form onSubmit={onSubmit} className="mt-6 space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="email">Work email</Label>
                    <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@cafe.com" required autoComplete="email" />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password">Password</Label>
                      <button type="button" onClick={() => { setMode("forgot"); setError(null); }} className="text-xs text-accent hover:underline">
                        Forgot?
                      </button>
                    </div>
                    <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required autoComplete="current-password" />
                  </div>
                  {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>}
                  <Button type="submit" variant="hero" className="w-full" size="lg" disabled={loading}>
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Sign in"}
                  </Button>
                </form>

                <p className="mt-6 text-sm text-center text-muted-foreground">
                  New to CafeBoost?{" "}
                  <button type="button" onClick={handleSignupMode} className="text-accent font-semibold hover:underline">
                    Start free trial
                  </button>
                </p>

                <div className="mt-6 pt-6 border-t border-border text-center text-xs text-muted-foreground">
                  Are you a customer?{" "}
                  <Link to="/auth" className="text-accent hover:underline font-medium">Use the customer sign-in →</Link>
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
