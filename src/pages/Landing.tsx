import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/Logo";
import {
  FadeInOnView,
} from "@/components/design-system/AnimatedPrimitives";
import { AnimatedCounter } from "@/components/AnimatedCounter";
import { ScrollToSection } from "@/components/ScrollToSection";
import { LiveMarquee } from "@/components/LiveMarquee";
import { useLiveStats, useLiveCafes } from "@/hooks/useLiveData";
import {
  ArrowRight, Check, Coffee, Gift, CalendarCheck, Users, QrCode, BarChart3, Star, Zap,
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

/** Static product screenshot-style mockup — quiet chrome, real data shape. */
function DashboardMockup() {
  return (
    <div className="w-full rounded-xl border border-border bg-card shadow-elegant overflow-hidden select-none text-left">
      {/* Window chrome */}
      <div className="h-9 border-b border-border/60 bg-muted/30 flex items-center justify-between px-4">
        <div className="flex gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-border" />
          <span className="w-2.5 h-2.5 rounded-full bg-border" />
          <span className="w-2.5 h-2.5 rounded-full bg-border" />
        </div>
        <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-success" />
          CafeBoost Console
        </div>
        <div className="w-10" />
      </div>

      <div className="flex h-[320px]">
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
          <div className="text-[11px] text-muted-foreground/60 px-2">Live · Secure</div>
        </div>

        {/* Content */}
        <div className="flex-1 p-4 space-y-3">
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
                <span className="text-[11px] font-medium text-muted-foreground">{m.label}</span>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span className="font-mono-numbers text-sm font-semibold text-foreground">{m.value}</span>
                  <span className="text-[11px] font-semibold text-success bg-success/10 px-1 py-0.5 rounded">{m.delta}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Chart */}
          <div className="bg-card border border-border/60 rounded-lg p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-medium text-muted-foreground">Revenue & orders · last 7 days</span>
              <span className="text-[11px] font-medium text-muted-foreground">Updated live</span>
            </div>
            <svg className="w-full h-20" viewBox="0 0 300 80" preserveAspectRatio="none">
              <defs>
                <linearGradient id="landingArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(16 82% 46%)" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="hsl(16 82% 46%)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {/* grid lines */}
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
              { id: "#4F2A", table: "T3 · 2 items", status: "preparing", tone: "bg-warning/15 text-warning" },
              { id: "#4F29", table: "T7 · 4 items", status: "ready", tone: "bg-success/10 text-success" },
            ].map((o) => (
              <div key={o.id} className="flex items-center justify-between px-3 py-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono-numbers text-[11px] font-semibold text-foreground">{o.id}</span>
                  <span className="text-[11px] text-muted-foreground">{o.table}</span>
                </div>
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${o.tone}`}>{o.status}</span>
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
  },
  {
    quote: "We're piloting CafeBoost and the QR ordering flow is exactly what we needed for busy weekend mornings.",
    name: "Early Access Cafe",
    role: "Chennai, Tamil Nadu",
  },
  {
    quote: "The loyalty system is simple enough that our regulars actually use it — that's rare.",
    name: "Independent Cafe Owner",
    role: "Hyderabad, Telangana",
  },
];

export default function Landing() {
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "yearly">("monthly");
  const liveStats = useLiveStats();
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
    <div className="min-h-screen bg-background text-foreground transition-smooth">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-background/85 backdrop-blur-md border-b border-border/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
          <Logo />
          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-muted-foreground">
            <ScrollToSection targetId="features" className="hover:text-foreground transition-colors">Features</ScrollToSection>
            <ScrollToSection targetId="pricing" className="hover:text-foreground transition-colors">Pricing</ScrollToSection>
            <ScrollToSection targetId="testimonials" className="hover:text-foreground transition-colors">Customers</ScrollToSection>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link to="/for-cafes/auth"><Button variant="ghost" size="sm" className="font-medium text-xs hidden sm:inline-flex">Sign in</Button></Link>
            <Link to="/for-cafes/auth"><Button variant="hero" size="sm" className="font-semibold text-xs h-9 px-4 whitespace-nowrap">Start free</Button></Link>
          </div>
        </div>
      </header>

      {/* Hero — headline, subcopy, one primary CTA, product mockup */}
      <section className="border-b border-border/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-12 lg:gap-14 items-center py-16 md:py-24">
          <div className="lg:col-span-5">
            <FadeInOnView y={16}>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent-soft text-accent text-xs font-medium mb-6 border border-accent/10">
                <Zap className="w-3.5 h-3.5" />
                Built for independent cafes
              </div>
              <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-foreground leading-[1.08]">
                Increase repeat customers for your cafe
              </h1>
              <p className="mt-6 text-base text-muted-foreground max-w-lg leading-relaxed">
                Loyalty rewards, table bookings, guest CRM, and contactless QR ordering — one platform
                your staff can run without training.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/for-cafes/auth">
                  <Button size="lg" variant="hero" className="group font-semibold">
                    Start free trial
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                  </Button>
                </Link>
                <Link
                  to={cafes[0] ? `/cafe/${cafes[0].slug}` : "/discover"}
                  className="h-11 px-5 rounded-md font-medium text-sm border border-border bg-card hover:bg-secondary transition-colors inline-flex items-center gap-2"
                >
                  See it live
                </Link>
              </div>
              <p className="mt-6 text-xs text-muted-foreground flex items-center gap-2">
                <span className="flex">
                  {[...Array(5)].map((_, i) => (
                    <Star key={i} className="w-3.5 h-3.5 fill-accent text-accent" />
                  ))}
                </span>
                Early access partner program — free for founding cafes
              </p>
            </FadeInOnView>
          </div>

          <FadeInOnView
            className="lg:col-span-7"
            y={24}
            delay={0.15}
          >
            <DashboardMockup />
          </FadeInOnView>
        </div>
      </section>

      {/* Live cafe marquee (real cafes from DB) */}
      <LiveMarquee speed={40} />

      {/* Features */}
      <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 md:py-28 border-b border-border/60">
        <FadeInOnView className="max-w-2xl mx-auto text-center mb-14" y={16}>
          <p className="text-sm font-semibold text-accent">Product</p>
          <h2 className="mt-2 text-3xl md:text-4xl font-bold tracking-tight">
            Everything a modern cafe runs on
          </h2>
          <p className="text-sm text-muted-foreground mt-4 max-w-lg mx-auto leading-relaxed">
            Ordering, bookings, loyalty, and analytics that work together — not five disconnected tools.
          </p>
        </FadeInOnView>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {features.map((f, i) => (
            <FadeInOnView key={f.title} delay={i * 0.05} y={20}>
              <div className="p-6 h-full rounded-lg border border-border/70 bg-card hover:border-accent/30 hover:shadow-soft transition-all duration-200 group text-left">
                <div className="w-10 h-10 rounded-lg bg-accent-soft border border-accent/10 flex items-center justify-center mb-5">
                  <f.icon className="w-5 h-5 text-accent" />
                </div>
                <h3 className="text-base font-semibold tracking-tight text-foreground">{f.title}</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
              </div>
            </FadeInOnView>
          ))}
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="bg-secondary/30 py-20 md:py-28 border-b border-border/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mx-auto text-center mb-8">
            <p className="text-sm font-semibold text-accent">Pricing</p>
            <h2 className="mt-2 text-3xl md:text-4xl font-bold tracking-tight">
              Simple plans that scale with your cafe
            </h2>
            <p className="text-sm text-muted-foreground mt-4 leading-relaxed">
              Every plan includes a 14-day trial, no lock-ins, and free QR template assets.
            </p>
          </div>

          {/* Billing period toggle */}
          <div className="flex justify-center mb-10">
            <div className="bg-muted/60 p-1 rounded-lg border border-border/50 flex gap-1">
              <button
                onClick={() => setBillingPeriod("monthly")}
                className={`px-4 py-1.5 rounded-md text-xs font-medium transition-swift ${
                  billingPeriod === "monthly"
                    ? "bg-card text-foreground shadow-soft"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Monthly
              </button>
              <button
                onClick={() => setBillingPeriod("yearly")}
                className={`px-4 py-1.5 rounded-md text-xs font-medium transition-swift flex items-center gap-1.5 ${
                  billingPeriod === "yearly"
                    ? "bg-card text-foreground shadow-soft"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Yearly
                <span className="text-[11px] font-semibold text-success bg-success/10 px-1 py-0.5 rounded">
                  Save 20%
                </span>
              </button>
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto items-stretch">
            {pricing.map((p, i) => (
              <FadeInOnView key={p.name} delay={i * 0.06} y={20}>
                <div
                  className={`p-7 relative flex flex-col justify-between h-full text-left rounded-lg border bg-card transition-all duration-200 ${
                    p.featured
                      ? "border-accent/50 shadow-elegant ring-1 ring-accent/20"
                      : "border-border/70 hover:border-border"
                  }`}
                >
                  {p.featured && (
                    <div className="absolute -top-3 left-6 px-2.5 py-0.5 rounded-full bg-accent text-accent-foreground text-[11px] font-semibold">
                      Most popular
                    </div>
                  )}
                  <div>
                    <h3 className="text-lg font-semibold tracking-tight text-foreground">{p.name}</h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{p.desc}</p>

                    <div className="mt-6 flex items-baseline gap-1">
                      <span className="font-mono-numbers text-4xl font-semibold text-foreground">{p.price}</span>
                      <span className="text-xs text-muted-foreground">{p.period}</span>
                    </div>

                    {p.cta === "Start Free Trial" && (
                      <p className="text-[11px] text-success font-medium mt-1.5 flex items-center gap-1">
                        <Zap className="w-3 h-3" /> 14-day free trial · Cancel anytime
                      </p>
                    )}

                    <Link to="/for-cafes/auth" className="block mt-6">
                      <Button variant={p.featured ? "hero" : "outline"} className="w-full font-medium text-xs h-10">
                        {p.cta}
                      </Button>
                    </Link>

                    <ul className="mt-7 space-y-3 border-t border-border/50 pt-5">
                      {p.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5 text-xs text-muted-foreground leading-relaxed">
                          <Check className="w-3.5 h-3.5 text-success mt-0.5 shrink-0" />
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

      {/* Stats */}
      <section id="stats" className="border-b border-border/60 py-20 md:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <FadeInOnView className="text-center mb-12" y={16}>
            <p className="text-sm font-semibold text-accent">By the numbers</p>
            <h2 className="mt-2 text-3xl md:text-4xl font-bold tracking-tight">Trusted by growing cafes</h2>
          </FadeInOnView>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            {[
              { value: liveStats.liveCafes, suffix: "", label: "Cafés onboarded" },
              { value: liveStats.completedOrders, suffix: "", label: "Orders served" },
              { value: liveStats.totalUsers, suffix: "", label: "Coffee lovers" },
              { value: liveStats.distinctCities, suffix: "", label: "Cities live" },
            ].map((s, i) => {
              // Pad 1-digit values to 2-digit width with \u00A0 (nbsp) so the
              // 1-vs-2 digit asymmetry on mobile 2x2 grid is fixed.
              const targetWidth = Math.max(2, String(s.value).length);
              const pad = (n: number) =>
                String(Math.round(n)).padStart(targetWidth, "\u00A0");
              return (
                <FadeInOnView key={s.label} delay={i * 0.08} y={16}>
                  <div className="text-center p-6 rounded-lg bg-card border border-border/70">
                    <p className="font-mono-numbers text-3xl sm:text-4xl font-semibold text-foreground">
                      <AnimatedCounter
                        to={s.value}
                        duration={2}
                        format={pad}
                        className="inline-block min-w-[1.6ch] text-center tabular-nums"
                      />
                      <span className="text-accent">{s.suffix}</span>
                    </p>
                    <p className="mt-2 text-xs font-medium text-muted-foreground whitespace-nowrap">
                      {s.label}
                    </p>
                  </div>
                </FadeInOnView>
              );
            })}
          </div>
        </div>
      </section>

      {/* Testimonials */}
      <section id="testimonials" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 md:py-28 border-b border-border/60">
        <div className="max-w-2xl mx-auto text-center mb-14">
          <p className="text-sm font-semibold text-accent">Customers</p>
          <h2 className="mt-2 text-3xl md:text-4xl font-bold tracking-tight">
            Loved by independent owners
          </h2>
        </div>
        <div className="grid md:grid-cols-3 gap-6">
          {testimonials.map((t) => (
            <div key={t.name} className="p-6 rounded-lg border border-border/70 bg-card flex flex-col justify-between text-left">
              <div>
                <div className="flex gap-1 mb-4">
                  {[...Array(5)].map((_, i) => (
                    <Star key={i} className="w-4 h-4 fill-accent text-accent" />
                  ))}
                </div>
                <p className="text-sm text-foreground/90 leading-relaxed">
                  "{t.quote}"
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-border/60">
                <p className="font-semibold text-sm text-foreground">{t.name}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{t.role}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Closing CTA */}
      <div className="bg-secondary/30 border-t border-border/60">
        <section className="py-20 md:py-24">
          <div className="max-w-2xl mx-auto px-4 sm:px-6 text-center">
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight text-foreground">
              Ready to grow your cafe?
            </h2>
            <p className="mt-4 text-sm sm:text-base text-muted-foreground max-w-xl mx-auto leading-relaxed">
              Setup takes under 20 minutes — menu, QR codes, and your first order the same day.
            </p>
            <FadeInOnView delay={0.1} y={10}>
              <Link to="/for-cafes/auth" className="inline-block mt-8">
                <Button size="lg" variant="hero" className="font-semibold">
                  Start free trial
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </Link>
            </FadeInOnView>
          </div>
        </section>
      </div>

      {/* Footer */}
      <footer className="py-14 bg-muted/20 border-t border-border/60">
        <div className="max-w-5xl mx-auto px-6 sm:px-8">
          <div className="flex flex-col items-center text-center gap-6">
            <Logo />
            <p className="text-sm text-muted-foreground max-w-md leading-relaxed">
              The all-in-one growth software suite for specialty cafes, roasters, and neighborhood dining.
            </p>
            <nav className="flex flex-wrap items-center justify-center gap-x-7 gap-y-2 text-sm font-medium text-foreground/80">
              <a href="#features" className="hover:text-accent transition-colors">Features</a>
              <a href="#pricing" className="hover:text-accent transition-colors">Pricing</a>
              <a href="#testimonials" className="hover:text-accent transition-colors">Customers</a>
              <a href="mailto:hello@cafeboost.app" className="hover:text-accent transition-colors">Contact</a>
            </nav>
            <div className="mt-2 w-full pt-6 border-t border-border/40 flex flex-col sm:flex-row items-center justify-center gap-3">
              <p className="text-xs text-muted-foreground">© 2026 CafeBoost</p>
              <span className="hidden sm:inline text-xs text-muted-foreground/40">·</span>
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Coffee className="w-3 h-3 text-accent" /> Brewed with care for independent cafes
              </p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
