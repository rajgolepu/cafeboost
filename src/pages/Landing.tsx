import { fmtStat } from "@/lib/numbers";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Logo } from "@/components/Logo";
import { AnimatedCounter } from "@/components/design-system/AnimatedCounter";
import { MeshGradient } from "@/components/MeshGradient";
import { HeroParallax } from "@/components/HeroParallax";
import { LiveMarquee } from "@/components/LiveMarquee";
import { ScrollToSection } from "@/components/ScrollToSection";
import { useLiveStats, useLiveCafes } from "@/hooks/useLiveData";
import { useOwnerDashboardEntry } from "@/hooks/useOwnerDashboardEntry";
import {
  FadeInOnView,
  MagneticButton,
  StaggerList,
  StaggerItem,
  TiltCard,
  RevealOnScroll,
} from "@/components/design-system/AnimatedPrimitives";
import { TextReveal } from "@/components/TextReveal";
import { CursorParallax, HeroScrub, Parallax, ScrollProgress, useScrolled } from "@/components/design-system/ScrollFX";
import { motion } from "framer-motion";
import {
  ArrowRight, Check, Coffee, Gift, CalendarCheck, Users, QrCode, BarChart3, Star,
  Zap, TrendingUp, ChevronDown, Shield,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

// Live plan row from subscription_plans (anon-readable via RLS). Falls back
// to the hardcoded marketing copy when the DB is unreachable.
type PlanRow = {
  code: string;
  name: string;
  price_monthly_inr: number;
  price_yearly_inr: number | null;
  features: string[] | null;
  display_order: number;
  is_active: boolean;
};

/** Static product mockup — quiet chrome, real data shape. Same visual
    language as the customer landing's phone mockup (window chrome,
    sidebar, live orders) but showing the OWNER console. */
function DashboardMockup() {
  return (
    <div className="w-full rounded-2xl border border-border bg-card/90 backdrop-blur-sm shadow-[0_40px_100px_-30px_rgba(0,0,0,0.4)] overflow-hidden select-none text-left">
      {/* Window chrome */}
      <div className="h-9 border-b border-border/60 bg-muted/30 flex items-center justify-between px-4">
        <div className="flex gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-border" />
          <span className="w-2.5 h-2.5 rounded-full bg-border" />
          <span className="w-2.5 h-2.5 rounded-full bg-border" />
        </div>
        <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-success animate-pulse" />
          CafeBoost Console
        </div>
        <div className="w-10" />
      </div>

      <div className="flex h-[340px]">
        {/* Sidebar */}
        <div className="w-36 border-r border-border/60 bg-muted/20 p-3 hidden sm:flex flex-col justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-accent/10 text-accent text-[11px] font-semibold">
              <BarChart3 className="w-3.5 h-3.5" /> Dashboard
            </div>
            {[
              { Icon: QrCode, label: "QR Orders" },
              { Icon: CalendarCheck, label: "Bookings" },
              { Icon: Users, label: "Customers" },
              { Icon: Gift, label: "Loyalty" },
            ].map(({ Icon, label }) => (
              <div key={label} className="flex items-center gap-2 px-2 py-1.5 rounded-md text-muted-foreground text-[11px] font-medium">
                <Icon className="w-3.5 h-3.5" /> {label}
              </div>
            ))}
          </div>
          <div className="text-[10px] text-muted-foreground/60 px-2">Live · Secure</div>
        </div>

        {/* Content */}
        <div className="flex-1 p-4 space-y-3 overflow-hidden">
          {/* Alert strip */}
          <div className="bg-accent-soft/60 border border-accent/10 rounded-lg p-2.5 flex items-center gap-2.5">
            <Zap className="w-4 h-4 text-accent shrink-0" />
            <p className="text-[11px] text-foreground leading-snug">
              <strong className="text-accent font-semibold">Peak alert:</strong> Lunch rush starting — 8 pending orders, avg prep 4 min.
            </p>
          </div>

          {/* Metrics */}
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: "Daily sales", value: "₹14,280", delta: "+12%" },
              { label: "Active tables", value: "12 / 15", delta: "80%" },
              { label: "Avg prep", value: "6m", delta: "-1m" },
            ].map((m) => (
              <div key={m.label} className="bg-card border border-border/60 rounded-lg p-2.5">
                <span className="text-[10px] font-medium text-muted-foreground">{m.label}</span>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span className="font-mono-numbers text-sm font-semibold text-foreground">{m.value}</span>
                  <span className="text-[9px] font-semibold text-success bg-success/10 px-1 py-0.5 rounded">{m.delta}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Chart */}
          <div className="bg-card border border-border/60 rounded-lg p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-medium text-muted-foreground">Revenue & orders · last 7 days</span>
              <span className="text-[9px] font-medium text-muted-foreground">Updated live</span>
            </div>
            <svg className="w-full h-20" viewBox="0 0 300 80" preserveAspectRatio="none">
              <defs>
                <linearGradient id="landingArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(16 82% 46%)" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="hsl(16 82% 46%)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {[20, 40, 60].map((y) => (
                <line key={y} x1="0" y1={y} x2="300" y2={y} stroke="hsl(var(--border))" strokeWidth="1" opacity="0.5" />
              ))}
              <path
                d="M0 62 C40 66, 70 40, 110 44 S180 22, 220 28 S280 10, 300 14 L300 80 L0 80 Z"
                fill="url(#landingArea)"
              />
              <path
                d="M0 62 C40 66, 70 40, 110 44 S180 22, 220 28 S280 10, 300 14"
                fill="none"
                stroke="hsl(16 82% 46%)"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>

          {/* Live orders */}
          <div className="bg-card border border-border/60 rounded-lg divide-y divide-border/50">
            {[
              { id: "#4F2A", table: "T3 · 2 items", status: "preparing", tone: "bg-warning/10 text-warning" },
              { id: "#4F29", table: "T7 · 4 items", status: "ready", tone: "bg-success/10 text-success" },
            ].map((o) => (
              <div key={o.id} className="flex items-center justify-between px-3 py-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono-numbers text-[11px] font-semibold text-foreground">{o.id}</span>
                  <span className="text-[11px] text-muted-foreground">{o.table}</span>
                </div>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${o.tone}`}>{o.status}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const features = [
  {
    icon: QrCode,
    title: "QR table ordering",
    desc: "Guests scan, order, and pay from their table — no app download. Fewer queues, faster table turnover.",
  },
  {
    icon: CalendarCheck,
    title: "Bookings that fill seats",
    desc: "Reservations with occupancy planning and reminders. No double-bookings, no phone tag.",
  },
  {
    icon: Gift,
    title: "Loyalty that regulars use",
    desc: "Stamps, points, and tiers earned automatically with each order. Simple enough that guests actually redeem.",
  },
  {
    icon: Users,
    title: "Guest CRM",
    desc: "Visit history, favorite items, and spend per guest — know your regulars by name and order.",
  },
  {
    icon: BarChart3,
    title: "Live operations analytics",
    desc: "Sales, peak hours, prep speed, and menu performance in one dashboard. Zero setup required.",
  },
  {
    icon: Coffee,
    title: "Kitchen display included",
    desc: "A paired KDS tablet view for your kitchen — tickets move New → Cooking → Ready without printers.",
  },
];

const testimonials = [
  {
    quote: "Setup took less than 20 minutes. Menu was live, QR was printed, and the first order came in the same day.",
    name: "Founding Cafe Partner",
    role: "Bangalore, Karnataka",
    rating: 5,
  },
  {
    quote: "We're piloting CafeBoost and the QR ordering flow is exactly what we needed for busy weekend mornings.",
    name: "Early Access Cafe",
    role: "Chennai, Tamil Nadu",
    rating: 5,
  },
  {
    quote: "The loyalty system is simple enough that our regulars actually use it — that's rare.",
    name: "Independent Cafe Owner",
    role: "Hyderabad, Telangana",
    rating: 5,
  },
];

export default function Landing() {
  // Operator session present → "Open dashboard" instead of Sign in.
  //
  // 2026-09-28 fix: was `Boolean(mostRecentLiveUserId("operator"))` — a
  // localStorage probe meaning "does ANY operator slot exist in this browser
  // profile", which is true for a customer sharing the profile with an owner
  // and is NOT an authorization check. Now gated on the role of the identity
  // this tab is actually authenticated as (user_roles under RLS), and it
  // re-evaluates as the session/roles resolve instead of running once on mount.
  // See useOwnerDashboardEntry: `isOwnerHere` is the authorization answer for
  // THIS tab's identity; `hasAdoptableOperatorSlot` is only a statement about
  // the browser and renders an explicit opt-in control, never a silent grant.
  const { isOwnerHere, hasAdoptableOperatorSlot, openDashboard } = useOwnerDashboardEntry();
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "yearly">("monthly");
  const liveStats = useLiveStats();
  const scrolled = useScrolled();
  const { cafes } = useLiveCafes(1);
  // 2026-09 audit fix (P0.2): pricing used to be hardcoded here and
  // contradicted what /owner/billing actually charges from subscription_plans
  // (marketing said Growth ₹1,999/mo yearly; the DB charges ₹24,990/yr).
  // The table is anon-readable, so we render live prices and only fall back
  // to these numbers when the DB is unreachable.
  const { data: plans } = useQuery({
    queryKey: ["subscription-plans-public"],
    queryFn: () =>
      supabase
        .from("subscription_plans")
        .select("code, name, price_monthly_inr, price_yearly_inr, features, display_order, is_active")
        .eq("is_active", true)
        .order("display_order", { ascending: true })
        .then((r) => r.data as PlanRow[] | null),
    staleTime: 10 * 60 * 1000,
  });

  useEffect(() => {
    document.title = "CafeBoost — Increase Repeat Customers for Your Cafe";
  }, []);

  const fmtInr = (n: number) => `₹${new Intl.NumberFormat("en-IN").format(n)}`;

  const planByCode = (code: string): PlanRow | undefined => (plans ?? []).find((p) => p.code === code);
  const planPrice = (code: string, fallbackMonthly: number, fallbackYearlyMonthly: number) => {
    const plan = planByCode(code);
    if (!plan) return billingPeriod === "monthly" ? fmtInr(fallbackMonthly) : fmtInr(fallbackYearlyMonthly);
    if (billingPeriod === "monthly") return fmtInr(plan.price_monthly_inr);
    // Yearly = the DB's annual price expressed per month. When the plan has
    // no yearly price, the monthly price is the same either way.
    const yearlyMonthly = plan.price_yearly_inr ? Math.round(plan.price_yearly_inr / 12) : plan.price_monthly_inr;
    return fmtInr(yearlyMonthly);
  };

  const pricing = [
    {
      name: "Starter",
      price: planPrice("starter", 999, 833),
      period: "/mo",
      desc: "For new cafes finding their first regulars.",
      features: (planByCode("starter")?.features?.length ? planByCode("starter")!.features : ["Up to 500 customers", "Loyalty rewards program", "Basic reservation bookings", "Email support within 24h"]),
      cta: "Start Free Trial",
      featured: false,
    },
    {
      name: "Growth",
      price: planPrice("growth", 2499, 2083),
      period: "/mo",
      desc: "Most popular for busy neighborhood spots.",
      features: (planByCode("growth")?.features?.length ? planByCode("growth")!.features : ["Unlimited customers", "Full QR ordering at tables", "Staff management & role-based access", "Advanced live analytics dashboard", "Priority 24/7 chat support"]),
      cta: "Start Free Trial",
      featured: true,
    },
    {
      name: "Roastery",
      price: planPrice("roastery", 4999, 4166),
      period: "/mo",
      desc: "For multi-location cafes & coffee roasters.",
      features: (planByCode("roastery")?.features?.length ? planByCode("roastery")!.features : ["Up to 5 locations included", "Custom white-label branding", "API access & POS integrations", "Dedicated account success manager"]),
      cta: "Book Demo",
      featured: false,
    },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground transition-smooth overflow-x-clip">
      {/* overflow-x-clip (not hidden): keeps the header position:sticky —
          `hidden` would turn this div into a scroll container and unpin it. */}
      <ScrollProgress />
      {/* Header — matches CustomerLanding header treatment for cross-page parity.
          Condenses (border + shadow) once the page scrolls. */}
      <header
        className={`sticky top-0 z-50 bg-background/80 backdrop-blur-md border-b transition-all duration-300 ${
          scrolled ? "border-border/60 shadow-soft" : "border-transparent"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
          <Logo />
          <nav className="hidden md:flex items-center gap-8 text-xs font-bold text-muted-foreground tracking-wide uppercase">
            <ScrollToSection targetId="features" className="hover:text-foreground transition-colors">Features</ScrollToSection>
            <ScrollToSection targetId="pricing" className="hover:text-foreground transition-colors">Pricing</ScrollToSection>
            <ScrollToSection targetId="testimonials" className="hover:text-foreground transition-colors">Customers</ScrollToSection>
          </nav>
          <div className="flex items-center gap-2">
            {isOwnerHere ? (
              <Button variant="ghost" size="sm" className="font-bold text-xs hidden sm:inline-flex" onClick={openDashboard}>Open dashboard</Button>
            ) : hasAdoptableOperatorSlot ? (
              <Button variant="ghost" size="sm" className="font-bold text-xs hidden sm:inline-flex" onClick={openDashboard}>Continue as owner</Button>
            ) : (
              <Link to="/for-cafes/auth">
                <Button variant="ghost" size="sm" className="font-bold text-xs hidden sm:inline-flex">Sign in</Button>
              </Link>
            )}
            {/* The marketing CTA and the account control are mutually
                exclusive. Whenever an owner control is on screen — whether
                this tab IS the owner ("Open dashboard") or it can adopt an
                existing owner session ("Continue as owner") — the visitor
                must never also be asked to "Start free". That is how a
                signed-in owner ends up looking like a prospect, and it is
                the mix that made the owner/customer sides feel "clubbed". */}
            {!isOwnerHere && !hasAdoptableOperatorSlot && (
              <Link to="/for-cafes/auth">
                <Button variant="hero" size="sm" className="font-bold text-xs h-9 px-4 rounded-xl whitespace-nowrap">Start free</Button>
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* ==================== HERO ==================== */}
      <section className="relative overflow-hidden bg-gradient-hero border-b border-border/40">
        {/* Mesh gradient + parallax — same composition as CustomerLanding hero.
            The console mockup keeps its own TiltCard cursor response, so only
            the wash gets the ambient pointer drift here. */}
        <CursorParallax strength={22} className="absolute inset-0 opacity-70">
          <MeshGradient colors={["#FFAE7A", "#FF8B47", "#FF6B2C", "#E54A1A"]} />
        </CursorParallax>
        <HeroParallax />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-12 lg:gap-16 items-center py-16 md:py-24 w-full">
          {/* Left: staggered text column — 5 cols */}
          <StaggerList speed="hero" className="lg:col-span-5 text-left relative z-10">
            <StaggerItem>
              {/* Same 3-line TextReveal headline pattern as CustomerLanding —
                  per-line block spans, gradient middle line without TextReveal
                  (GSAP word-splitting breaks clip-text). */}
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-foreground leading-[1.05] flex flex-col items-start">
                <TextReveal triggerOnView={false} delay={0.1} y={40} as="span" className="block">
                  Increase repeat
                </TextReveal>
                <span
                  className="block relative"
                  style={{
                    background: "linear-gradient(90deg, hsl(16 82% 46%) 0%, hsl(28 80% 50%) 100%)",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                    backgroundClip: "text",
                    color: "transparent",
                  }}
                >
                  customers for
                </span>
                <span className="block">
                  <TextReveal triggerOnView={false} delay={0.34} y={40} as="span">your cafe</TextReveal>{" "}
                  <motion.span
                    className="inline-block"
                    animate={{ rotate: [0, -10, 10, -10, 0] }}
                    transition={{ duration: 2, repeat: Infinity, repeatDelay: 3, ease: "easeInOut" }}
                  >☕</motion.span>
                </span>
              </h1>
            </StaggerItem>

            <StaggerItem>
              <p className="mt-6 text-sm sm:text-base text-muted-foreground max-w-lg leading-relaxed font-medium">
                <TextReveal triggerOnView={false} delay={0.5} splitBy="words">
                  Loyalty rewards, table bookings, guest CRM, and contactless QR ordering — one platform your staff can run without training.
                </TextReveal>
              </p>
            </StaggerItem>

            <StaggerItem>
              <div className="mt-8 flex flex-wrap items-center gap-3 relative z-20">
                <Link to="/for-cafes/auth">
                  <MagneticButton
                    strength={0.25}
                    className="group inline-flex items-center gap-2 rounded-xl font-bold h-12 px-6 bg-accent text-accent-foreground shadow-soft hover:bg-accent/90 hover:shadow-elegant transition-all"
                    data-cursor="Start free trial"
                  >
                    Start free trial
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                  </MagneticButton>
                </Link>
                <Link
                  to={cafes[0] ? `/cafe/${cafes[0].slug}` : "/discover"}
                  className="group h-12 px-6 rounded-xl font-bold text-sm border border-border/60 bg-card/40 backdrop-blur hover:bg-card/70 hover:border-accent/30 transition-all inline-flex items-center gap-2"
                >
                  See it live
                </Link>
              </div>
            </StaggerItem>

            <StaggerItem>
              {/* Trust strip — mirrors CustomerLanding's spring-in stars */}
              {/* Trust strip — spring-in stars, same energy as CustomerLanding */}
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-muted-foreground font-semibold">
                <div className="flex items-center gap-1.5">
                  <div className="flex">
                    {[...Array(5)].map((_, i) => (
                      <motion.div
                        key={i}
                        initial={{ opacity: 0, scale: 0, rotate: -180 }}
                        animate={{ opacity: 1, scale: 1, rotate: 0 }}
                        transition={{ delay: 1.2 + i * 0.08, type: "spring", stiffness: 200, damping: 15 }}
                      >
                        <Star className="w-4 h-4 fill-accent text-accent" />
                      </motion.div>
                    ))}
                  </div>
                  <span className="font-bold text-foreground ml-1">Early access partner</span>
                  <span>— free for founding cafes</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-success" />
                  <span>No card required to start</span>
                </div>
              </div>
            </StaggerItem>
          </StaggerList>

          {/* Right: console mockup — 7 cols, spring entrance + tilt + floating cards.
              Same composition as CustomerLanding's phone column. HeroScrub
              adds the scroll-recede choreography around the entrance. */}
          <HeroScrub className="lg:col-span-7 relative z-10">
            <motion.div
              className="relative"
              initial={{ opacity: 0, y: 40, scale: 0.95, rotateX: 8 }}
              animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
              transition={{ type: "spring", stiffness: 80, damping: 20, delay: 0.3, mass: 1.2 }}
              style={{ transformPerspective: 1200 }}
            >
            {/* Glowing underlay — static (matches CustomerLanding; infinite
                framer loops here were a documented scroll-lag source) */}
            <div
              className="hero-iphone-glow absolute -inset-4 rounded-3xl"
              style={{ opacity: 0.2 }}
            />

            {/* The console mockup — tilts with the cursor */}
            <TiltCard maxTilt={5}>
              <DashboardMockup />
            </TiltCard>

            {/* Floating guest-pass card — desktop only.
                Spring entrance, then infinite CSS float (GPU). */}
            <motion.div
              className="absolute -bottom-6 -left-4 sm:-left-8 w-52 hidden sm:block z-20"
              initial={{ opacity: 0, y: 30, rotate: -8, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, rotate: -3, scale: 1 }}
              transition={{ type: "spring", stiffness: 120, damping: 18, delay: 1 }}
            >
              <div className="float-card-1">
                <SurfaceCard
                  glow
                  glowColor="rgba(34, 197, 94, 0.18)"
                  className="p-4 shadow-2xl bg-card/95 border border-border/60"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-success/10 border border-success/10 flex items-center justify-center shrink-0 float-icon-pulse">
                      <Gift className="w-4 h-4 text-success" />
                    </div>
                    <div className="text-left">
                      <p className="text-[11px] font-bold uppercase text-muted-foreground tracking-wider">Active guest pass</p>
                      <p className="font-bold text-sm text-foreground mt-0.5">Aarav M. (Gold)</p>
                    </div>
                  </div>
                </SurfaceCard>
              </div>
            </motion.div>

            {/* Floating revenue card — desktop only.
                Spring entrance, then infinite CSS float (GPU). */}
            <motion.div
              className="absolute -top-4 -right-2 sm:-right-6 w-48 hidden sm:block z-20"
              initial={{ opacity: 0, y: 20, rotate: 5 }}
              animate={{ opacity: 1, y: 0, rotate: 3 }}
              transition={{ type: "spring", stiffness: 120, damping: 18, delay: 1.2 }}
            >
              <div className="float-card-2">
                <SurfaceCard
                  glow
                  glowColor="rgba(255, 120, 73, 0.18)"
                  className="p-3 shadow-2xl bg-card/95 border border-border/60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold uppercase text-muted-foreground tracking-wider">Today's revenue</p>
                      <p className="font-mono-numbers font-bold text-lg text-foreground mt-0.5">
                        ₹<AnimatedCounter value={12847} duration={2} />
                      </p>
                    </div>
                    <div className="shrink-0 w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center float-icon-pulse">
                      <TrendingUp className="w-4 h-4 text-accent" />
                    </div>
                  </div>
                </SurfaceCard>
              </div>
            </motion.div>
            </motion.div>
          </HeroScrub>
        </div>

        {/* Scroll indicator — CSS bounce (GPU) */}
        <div className="scroll-bounce absolute bottom-6 left-1/2 -translate-x-1/2 text-muted-foreground">
          <ChevronDown className="w-5 h-5" />
        </div>
      </section>

      {/* ==================== LIVE CAFE MARQUEE (real cafes from DB) ==================== */}
      <LiveMarquee speed={30} />

      {/* ==================== FEATURES ==================== */}
      <section id="features" className="py-20 md:py-28 bg-background border-b border-border/40 relative overflow-hidden" data-cv="1">
        {/* Soft mesh wash — same treatment as CustomerLanding's how-it-works section */}
        <div className="absolute inset-0 opacity-30">
          <MeshGradient colors={["#FFE4D2", "#FFD0AC", "#F5B889"]} />
        </div>
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Parallax speed={0.1}>
            <RevealOnScroll>
              <div className="text-center max-w-2xl mx-auto">
                <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">Product</p>
                <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
                  Everything a modern cafe runs on
                </h2>
                <p className="mt-4 text-base text-muted-foreground font-medium">
                  Ordering, bookings, loyalty, and analytics that work together — not five disconnected tools.
                </p>
              </div>
            </RevealOnScroll>
          </Parallax>

          {/* Editorial hairline matrix — matches CustomerLanding perks */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 mt-14 border-t border-l border-border/60">
            {features.map((f, i) => (
              <FadeInOnView key={f.title} delay={i * 0.06} y={18} className="h-full">
                <div className="group relative h-full border-b border-r border-border/60 p-7 text-left hover:bg-secondary/40 transition-colors duration-300">
                  <div className="flex items-center justify-between">
                    <f.icon className="w-5 h-5 text-accent" strokeWidth={1.75} />
                    <span className="font-mono-numbers text-[11px] font-bold text-muted-foreground/50 tracking-widest">
                      0{i + 1}
                    </span>
                  </div>
                  <h3 className="mt-5 text-lg font-bold tracking-tight">{f.title}</h3>
                  <p className="mt-2 text-sm text-muted-foreground leading-relaxed font-medium">{f.desc}</p>
                  <span
                    className="absolute bottom-0 left-0 h-0.5 w-0 bg-accent transition-[width] duration-300 group-hover:w-full"
                    aria-hidden="true"
                  />
                </div>
              </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== PRICING ==================== */}
      <section id="pricing" className="bg-secondary/10 py-20 md:py-28 border-b border-border/40" data-cv="1">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Parallax speed={0.1}>
            <div className="max-w-2xl mx-auto text-center mb-10">
              <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">SaaS Plans</p>
              <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
                Simple plans that scale with your cafe
              </h2>
              <p className="text-xs sm:text-sm text-muted-foreground mt-3 leading-relaxed">
                Every package comes with a 14-day trial period, zero lock-ins, and free QR template assets.
              </p>
            </div>
          </Parallax>

          {/* Billing period toggle */}
          <div className="flex justify-center mb-10">
            <div className="bg-muted/50 p-1 rounded-xl border border-border/40 flex gap-1">
              <button
                onClick={() => setBillingPeriod("monthly")}
                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-swift ${
                  billingPeriod === "monthly"
                    ? "bg-card text-foreground shadow-soft border border-border/20"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Monthly
              </button>
              <button
                onClick={() => setBillingPeriod("yearly")}
                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-swift flex items-center gap-1.5 ${
                  billingPeriod === "yearly"
                    ? "bg-card text-foreground shadow-soft border border-border/20"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Yearly
                <span className="text-[10px] font-bold uppercase text-success bg-success/15 px-1 py-0.5 rounded">
                  Save 20%
                </span>
              </button>
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto items-stretch">
            {pricing.map((p, i) => (
              <FadeInOnView key={p.name} delay={i * 0.08} y={24}>
                <div
                  className={`p-8 relative flex flex-col justify-between h-full text-left rounded-2xl border bg-card transition-all duration-300 hover:-translate-y-1 ${
                    p.featured
                      ? "border-accent/50 shadow-elegant ring-1 ring-accent/20"
                      : "border-border/70 hover:border-border hover:shadow-soft"
                  }`}
                >
                  {p.featured && (
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-gradient-accent text-accent-foreground text-[10px] font-bold uppercase tracking-wider shadow-soft">
                      Most popular
                    </div>
                  )}
                  <div>
                    <h3 className="text-2xl font-bold tracking-tight text-foreground">{p.name}</h3>
                    <p className="text-xs text-muted-foreground mt-1 font-medium leading-relaxed">{p.desc}</p>

                    <div className="mt-6 flex items-baseline gap-1">
                      <span className="font-mono-numbers text-4xl sm:text-5xl font-bold text-foreground">{p.price}</span>
                      <span className="text-xs font-bold text-muted-foreground">{p.period}</span>
                    </div>

                    {p.cta === "Start Free Trial" && (
                      <p className="text-[11px] text-success font-bold mt-1.5 uppercase tracking-wider flex items-center gap-1">
                        <Zap className="w-3 h-3" /> 14-day free trial · Cancel anytime
                      </p>
                    )}

                    <Link to="/for-cafes/auth" className="block mt-6">
                      <Button variant={p.featured ? "hero" : "outline"} className="w-full font-bold text-xs h-10 rounded-xl">
                        {p.cta}
                      </Button>
                    </Link>

                    <ul className="mt-8 space-y-3.5 border-t border-border/40 pt-6">
                      {p.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5 text-xs text-muted-foreground font-semibold leading-relaxed">
                          <Check className="w-4 h-4 text-success mt-0.5 shrink-0" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== LIVE STATS ==================== */}
      {/* Theme-aware stats island — matches CustomerLanding's #stats section
          (muted band, accent radial wash, big counters, uppercase labels). */}
      <section id="stats" className="py-20 md:py-28 bg-muted/40 text-foreground relative overflow-hidden border-y border-border/40" data-cv="1">
        {/* Accent wash drifts slower than the section content (parallax) */}
        <Parallax speed={0.3} className="absolute inset-0">
          <div className="absolute -inset-8 opacity-20" style={{ background: "radial-gradient(ellipse at center, var(--accent), transparent 60%)" }} />
        </Parallax>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
          <FadeInOnView className="text-center max-w-2xl mx-auto mb-12" y={16}>
            <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">By the numbers</p>
            <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
              Trusted by cafés that mean business
            </h2>
          </FadeInOnView>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
            {[
              { value: liveStats.liveCafes, suffix: "", label: "Cafés onboarded" },
              { value: liveStats.completedOrders, suffix: "", label: "Orders served" },
              { value: liveStats.totalUsers, suffix: "", label: "Coffee lovers" },
              { value: liveStats.distinctCities, suffix: "", label: "Cities live" },
            ].map((s, i) => {
              // Pad 1-digit values to 2-digit width with \u00A0 (nbsp) so the
              // 1-vs-2 digit asymmetry on mobile 2x2 grid is fixed.
              const targetWidth = Math.max(2, String(s.value).length);
              // fmtStat: identical below 10K, compacts (1.2K/3.4M) above.
              const pad = (n: number) =>
                fmtStat(Math.round(n)).padStart(Math.min(targetWidth, 5), "\u00A0");
              return (
                <FadeInOnView key={s.label} delay={i * 0.1} y={24}>
                  <div className="text-center p-6 rounded-2xl bg-card/80 backdrop-blur-sm border border-border/60 shadow-soft">
                    <p className="text-4xl sm:text-5xl md:text-6xl font-bold tracking-tighter text-foreground">
                      <AnimatedCounter
                        value={s.value}
                        duration={2}
                        format={pad}
                        className="inline-block min-w-[1.6ch] text-center tabular-nums"
                      />
                      <span className="text-accent">{s.suffix}</span>
                    </p>
                    <p className="mt-2 text-[11px] sm:text-sm font-semibold text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                      {s.label}
                    </p>
                  </div>
                </FadeInOnView>
              );
            })}
          </div>
        </div>
      </section>

      {/* ==================== TESTIMONIALS ==================== */}
      <section id="testimonials" className="py-20 md:py-28 bg-background border-b border-border/40" data-cv="1">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <Parallax speed={0.1}>
            <RevealOnScroll>
              <div className="text-center max-w-2xl mx-auto">
                <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">Cafe reviews</p>
                <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
                  Loved by independent owners
                </h2>
              </div>
            </RevealOnScroll>
          </Parallax>
          <div className="grid md:grid-cols-3 gap-6 mt-14">
            {testimonials.map((t, i) => (
              <FadeInOnView key={t.name} delay={i * 0.1} y={24}>
                <SurfaceCard
                  elevation="interactive"
                  className="p-7 text-left flex flex-col justify-between h-full border border-border/60 hover:border-accent/30 transition-all duration-300"
                >
                  <div>
                    <div className="flex gap-1 mb-4">
                      {[...Array(t.rating)].map((_, j) => (
                        <Star key={j} className="w-5 h-5 fill-accent text-accent" />
                      ))}
                    </div>
                    <p className="text-sm text-foreground/95 font-semibold leading-relaxed italic flex-1">
                      "{t.quote}"
                    </p>
                  </div>
                  <div className="mt-6 pt-4 border-t border-border/60">
                    <p className="font-bold text-sm text-foreground">{t.name}</p>
                    <p className="text-xs text-muted-foreground font-semibold mt-0.5">{t.role}</p>
                  </div>
                </SurfaceCard>
              </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== CLOSING CTA ==================== */}
      {/* Simple closing CTA band — matches CustomerLanding's for-owners strip */}
      <div className="relative overflow-hidden bg-muted/40 border-t border-border/40">
        <section className="py-20 md:py-24 relative">
          <div className="max-w-2xl mx-auto px-4 sm:px-6 text-center">
            <h2 className="text-3xl md:text-5xl font-bold tracking-tight text-foreground">
              <TextReveal>Ready to grow your cafe?</TextReveal>
            </h2>
            <p className="mt-4 text-sm sm:text-base text-muted-foreground max-w-xl mx-auto leading-relaxed">
              Join the modern wave of digital cafes scaling their customer retention, table ordering, and loyalty points. Setup takes under 20 minutes.
            </p>
            <FadeInOnView delay={0.2} y={12}>
              <Link to="/for-cafes/auth" className="inline-block mt-8">
                <MagneticButton
                  strength={0.25}
                  data-cursor="Start free trial"
                  className="inline-flex items-center gap-2 font-bold text-sm h-12 px-6 rounded-xl bg-accent text-accent-foreground shadow-soft hover:bg-accent/90 hover:shadow-elegant transition-all"
                >
                  Start Free Trial
                  <ArrowRight className="w-4 h-4" />
                </MagneticButton>
              </Link>
            </FadeInOnView>
          </div>
        </section>
      </div>

      {/* ==================== FOOTER ==================== */}
      <footer className="py-16 md:py-20 bg-muted/20 border-t border-border/40">
        <div className="max-w-5xl mx-auto px-6 sm:px-8">
          <div className="flex flex-col items-center text-center gap-6">
            <Logo />
            <p className="text-sm text-muted-foreground font-medium max-w-md leading-relaxed">
              The all-in-one growth software suite engineered for specialty cafes, roasters, and neighborhood dining.
            </p>
            <nav className="flex flex-wrap items-center justify-center gap-x-7 gap-y-2 text-sm font-bold text-foreground/80">
              <ScrollToSection targetId="features" className="hover:text-accent transition-colors">Features</ScrollToSection>
              <ScrollToSection targetId="pricing" className="hover:text-accent transition-colors">Pricing</ScrollToSection>
              <ScrollToSection targetId="testimonials" className="hover:text-accent transition-colors">Customers</ScrollToSection>
              <a href="mailto:support@golepu.in" className="hover:text-accent transition-colors">Contact</a>
              <Link to="/privacy" className="hover:text-accent transition-colors">Privacy</Link>
              <Link to="/terms" className="hover:text-accent transition-colors">Terms</Link>
            </nav>
            <div className="mt-2 w-full pt-6 border-t border-border/30 flex flex-col sm:flex-row items-center justify-center gap-3">
              <p className="text-xs text-muted-foreground font-semibold">© 2026 CafeBoost</p>
              <span className="hidden sm:inline text-xs text-muted-foreground/40">·</span>
              <p className="text-xs text-muted-foreground font-semibold flex items-center gap-1.5">
                <Coffee className="w-3 h-3 text-accent" /> Brewed with care for independent cafes
              </p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
