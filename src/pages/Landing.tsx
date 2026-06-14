import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Logo } from "@/components/Logo";
import { BentoGrid, BentoItem } from "@/components/design-system/BentoGrid";
import {
  FadeInOnView,
  MagneticButton,
  StaggerItem,
  StaggerList,
  TiltCard,
} from "@/components/design-system/AnimatedPrimitives";
import { MeshGradient } from "@/components/MeshGradient";
import { TextReveal } from "@/components/TextReveal";
import { ScrollToSection } from "@/components/ScrollToSection";
import { Marquee } from "@/components/Marquee";
import { HeroParallax } from "@/components/HeroParallax";
import { AnimatedCounter } from "@/components/AnimatedCounter";
import {
  ArrowRight, Check, Coffee, Gift, CalendarCheck, Users, QrCode, BarChart3, Star, Sparkles, Zap, TrendingUp, Search, Play, ChevronDown
} from "lucide-react";
import { motion, useScroll, useTransform } from "framer-motion";
import { useEffect, useRef, useState } from "react";

function DashboardMockup() {
  return (
    <div className="w-full rounded-2xl border border-border bg-card/75 backdrop-blur-md overflow-hidden shadow-2xl relative select-none">
      {/* Top window controls */}
      <div className="h-10 border-b border-border/40 bg-muted/20 flex items-center justify-between px-4">
        <div className="flex gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#FF5F56]" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#FFBD2E]" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#27C93F]" />
        </div>
        <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-success animate-pulse" />
          The Daily Drip · Live Control Center
        </div>
        <div className="w-12" />
      </div>

      {/* Main interface layout */}
      <div className="flex h-[340px]">
        {/* Left Side menu */}
        <div className="w-36 border-r border-border/40 bg-card p-3 flex flex-col justify-between hidden sm:flex">
          <div className="space-y-1">
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-accent/10 text-accent text-[11px] font-bold">
              <BarChart3 className="w-3.5 h-3.5" /> Dashboard
            </div>
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-muted-foreground hover:bg-muted/30 hover:text-foreground text-[11px] font-medium transition-smooth">
              <QrCode className="w-3.5 h-3.5" /> QR Orders
            </div>
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-muted-foreground hover:bg-muted/30 hover:text-foreground text-[11px] font-medium transition-smooth">
              <CalendarCheck className="w-3.5 h-3.5" /> Bookings
            </div>
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-muted-foreground hover:bg-muted/30 hover:text-foreground text-[11px] font-medium transition-smooth">
              <Users className="w-3.5 h-3.5" /> Customers
            </div>
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-muted-foreground hover:bg-muted/30 hover:text-foreground text-[11px] font-medium transition-smooth">
              <Sparkles className="w-3.5 h-3.5" /> Reports
            </div>
          </div>
          <div className="text-[9px] text-muted-foreground/60 px-2 font-mono">
            v1.4.2 · Secure
          </div>
        </div>

        {/* Right dashboard area */}
        <div className="flex-1 bg-muted/5 p-4 overflow-y-auto space-y-3">
          {/* AI Banner */}
          <div className="bg-accent/5 border border-accent/10 rounded-xl p-2.5 flex items-center gap-2.5">
            <Zap className="w-4 h-4 text-accent shrink-0" />
            <p className="text-[10px] text-foreground font-semibold leading-normal text-left">
              <strong className="text-accent">Peak Alert:</strong> Lunch rush starting — 8 pending orders. Prep time averaging 4 min.
            </p>
          </div>

          {/* Metric Grid */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-card border border-border/40 rounded-xl p-3 flex flex-col justify-between text-left">
              <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-wider">Daily Sales</span>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="font-mono text-lg font-black text-foreground">₹14,280</span>
                <span className="text-[8px] font-bold text-success bg-success/15 px-1 py-0.5 rounded flex items-center">
                  +12%
                </span>
              </div>
              {/* Mini Sparkline Chart */}
              <div className="h-6 w-full mt-2">
                <svg className="w-full h-full" viewBox="0 0 100 20" preserveAspectRatio="none">
                  <path
                    d="M0 15 Q25 18 50 8 T100 5"
                    fill="none"
                    stroke="rgb(249, 115, 22)"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M0 15 Q25 18 50 8 T100 5 L100 20 L0 20 Z"
                    fill="url(#grad)"
                    opacity="0.1"
                  />
                  <defs>
                    <linearGradient id="grad" x1="0%" y1="0%" x2="0%" y2="100%">
                      <stop offset="0%" stopColor="rgb(249, 115, 22)" />
                      <stop offset="100%" stopColor="transparent" />
                    </linearGradient>
                  </defs>
                </svg>
              </div>
            </div>

            <div className="bg-card border border-border/40 rounded-xl p-3 flex flex-col justify-between text-left">
              <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-wider">Active Tables</span>
              <div className="flex items-baseline gap-1 mt-1">
                <span className="font-mono text-lg font-black text-foreground">12</span>
                <span className="text-[9px] font-bold text-muted-foreground">/ 15 occupied</span>
              </div>
              {/* Progress visual */}
              <div className="w-full bg-muted rounded-full h-1 mt-4 overflow-hidden">
                <div className="bg-accent h-full rounded-full" style={{ width: '80%' }} />
              </div>
            </div>

            <div className="bg-card border border-border/40 rounded-xl p-3 flex flex-col justify-between col-span-2 sm:col-span-1 text-left">
              <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-wider">Active Order Flow</span>
              <div className="mt-2 flex items-center justify-between">
                <div className="flex -space-x-1">
                  <span className="w-5 h-5 rounded-full bg-accent/20 border border-card flex items-center justify-center text-[8px] font-bold text-accent">T3</span>
                  <span className="w-5 h-5 rounded-full bg-success/20 border border-card flex items-center justify-center text-[8px] font-bold text-success">T7</span>
                  <span className="w-5 h-5 rounded-full bg-primary/20 border border-card flex items-center justify-center text-[8px] font-bold text-primary">T1</span>
                </div>
                <span className="text-[8px] font-bold text-muted-foreground bg-muted/40 px-1.5 py-0.5 rounded-full">
                  Avg: 6m prep
                </span>
              </div>
            </div>

            <div className="bg-card border border-border/40 rounded-xl p-3 flex flex-col justify-between col-span-2 sm:col-span-1 text-left">
              <span className="text-[9px] font-bold text-muted-foreground uppercase tracking-wider">Repeat Rate</span>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="font-mono text-lg font-black text-foreground">62%</span>
                <span className="text-[8px] font-bold text-accent bg-accent/15 px-1 py-0.5 rounded">
                  +4.8%
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const bentoFeatures = [
  {
    icon: Gift,
    title: "Loyalty Rewards",
    desc: "Create stamps, points, and tiers that bring regulars back. Guests earn stamps automatically when ordering.",
    colSpan: 2,
    preview: (
      <div className="mt-6 border border-border/30 bg-muted/20 rounded-xl p-4 flex flex-col gap-3 relative overflow-hidden select-none">
        <div className="flex justify-between items-center border-b border-border/20 pb-2">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-accent/15 flex items-center justify-center text-xs font-bold text-accent">5</span>
            <span className="text-xs font-bold text-foreground">Stamps Collected</span>
          </div>
          <span className="text-[10px] font-bold text-success bg-success/10 px-2 py-0.5 rounded-full">Free coffee next!</span>
        </div>
        <div className="flex justify-center gap-3.5 py-1">
          {[...Array(6)].map((_, idx) => (
            <div key={idx} className={`w-8 h-8 rounded-full border flex items-center justify-center transition-all ${idx < 5 ? 'border-accent bg-accent/10 text-accent scale-105 shadow-glow' : 'border-border/60 bg-card text-muted-foreground/30'}`}>
              <Coffee className={`w-4 h-4 ${idx < 5 ? 'fill-accent' : ''}`} />
            </div>
          ))}
        </div>
      </div>
    )
  },
  {
    icon: QrCode,
    title: "QR Table Ordering",
    desc: "Contactless ordering and payments directly at table. Scan to order, skip queues, and speed up turnover by 18%.",
    colSpan: 1,
    preview: (
      <div className="mt-6 border border-border/30 bg-muted/20 rounded-xl p-4 flex flex-col items-center justify-center gap-2 relative overflow-hidden select-none">
        <div className="w-20 h-20 rounded-xl border border-border bg-card p-2 shadow-soft relative flex items-center justify-center">
          <QrCode className="w-12 h-12 text-foreground/80" />
          <span className="absolute -bottom-2 px-2 py-0.5 rounded bg-foreground text-background text-[9px] font-black uppercase tracking-wider shadow">Table 04</span>
        </div>
      </div>
    )
  },
  {
    icon: CalendarCheck,
    title: "Smart Bookings",
    desc: "Automated dining reservations, occupancy planning, and text reminders. No double-bookings, ever.",
    colSpan: 1,
    preview: (
      <div className="mt-6 border border-border/30 bg-muted/20 rounded-xl p-4 flex flex-col gap-2 relative overflow-hidden select-none">
        <div className="flex justify-between items-center text-xs border-b border-border/20 pb-2">
          <span className="font-bold text-foreground">Table 12 (4 Guests)</span>
          <span className="text-[10px] font-bold text-accent bg-accent/10 px-2 py-0.5 rounded-full">7:30 PM Today</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-full bg-muted flex items-center justify-center text-[10px] font-bold">RM</div>
          <span className="text-xs font-semibold text-muted-foreground">Rahul Mishra · Regular</span>
        </div>
      </div>
    )
  },
  {
    icon: Users,
    title: "Customer CRM & Analytics",
    desc: "Compile automated guest histories, favorite items, visits, and average spends. Tailor rewards dynamically.",
    colSpan: 2,
    preview: (
      <div className="mt-6 border border-border/30 bg-muted/20 rounded-xl p-4 flex flex-col gap-3 relative overflow-hidden select-none">
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-card border border-border/30 rounded-lg p-2 text-center">
            <span className="text-[9px] font-bold text-muted-foreground uppercase">Top Regular</span>
            <p className="text-xs font-bold text-foreground mt-0.5">Anjali S.</p>
          </div>
          <div className="bg-card border border-border/30 rounded-lg p-2 text-center">
            <span className="text-[9px] font-bold text-muted-foreground uppercase">Favorite Order</span>
            <p className="text-xs font-bold text-foreground mt-0.5">Iced Latte</p>
          </div>
          <div className="bg-card border border-border/30 rounded-lg p-2 text-center">
            <span className="text-[9px] font-bold text-muted-foreground uppercase">Spends</span>
            <p className="text-xs font-bold text-foreground mt-0.5">₹4,820</p>
          </div>
        </div>
      </div>
    )
  },
  {
    icon: Sparkles,
    title: "Auto Marketing (Coming Soon)",
    desc: "Re-engage slipping customers automatically via SMS or email when their visits drop. Built-in automation recipes.",
    colSpan: 1,
    preview: (
      <div className="mt-6 border border-border/30 bg-muted/20 rounded-xl p-4 flex flex-col gap-2 relative overflow-hidden select-none">
        <div className="bg-card border border-border/30 rounded-lg p-2.5 shadow-soft text-left relative">
          <span className="absolute -top-1.5 right-2 px-1.5 py-0.5 rounded bg-accent text-accent-foreground text-[8px] font-black uppercase tracking-wider">SMS Auto</span>
          <p className="text-[9px] font-bold text-muted-foreground">To: +91 98212*****</p>
          <p className="text-[10px] text-foreground font-semibold leading-relaxed mt-1">
            "Hey Anjali! We haven't seen you in 2 weeks. Here is 15% off your next Iced Latte!"
          </p>
        </div>
      </div>
    )
  },
  {
    icon: BarChart3,
    title: "Live Operations Insights",
    desc: "Visual analytics for daily sales, peak hours, KDS preparation speed, and item popularity. Zero setup required.",
    colSpan: 2,
    preview: (
      <div className="mt-6 border border-border/30 bg-muted/20 rounded-xl p-4 flex items-center justify-between gap-4 relative overflow-hidden select-none">
        <div className="flex-1 space-y-1">
          <div className="flex justify-between items-center text-[10px] font-semibold text-muted-foreground">
            <span>Peak Hour Load</span>
            <span className="text-accent font-bold">11:00 AM - 1:00 PM</span>
          </div>
          <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
            <div className="bg-accent h-full rounded-full" style={{ width: '85%' }} />
          </div>
        </div>
        <div className="flex items-center gap-1.5 bg-success/15 border border-success/10 rounded-lg px-2.5 py-1">
          <TrendingUp className="w-3.5 h-3.5 text-success" />
          <span className="text-xs font-black text-success">98% Satisfied</span>
        </div>
      </div>
    )
  }
];

const testimonials = [
  {
    quote: "We're piloting CafeBoost at our cafe and the QR ordering flow is exactly what we needed for busy weekend mornings.",
    name: "Early Access Cafe",
    role: "Chennai, Tamil Nadu"
  },
  {
    quote: "Setup took less than 20 minutes. Menu was live, QR was printed, and the first order came in the same day.",
    name: "Founding Cafe Partner",
    role: "Bangalore, Karnataka"
  },
  {
    quote: "The loyalty system is simple enough that our regulars actually use it — that's rare.",
    name: "Independent Cafe Owner",
    role: "Hyderabad, Telangana"
  },
];

export default function Landing() {
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "yearly">("monthly");

  useEffect(() => {
    document.title = "CafeBoost — Increase Repeat Customers for Your Cafe";
  }, []);

  const pricing = [
    {
      name: "Starter",
      price: billingPeriod === "monthly" ? "₹999" : "₹799",
      period: "/mo",
      desc: "For new cafes finding their initial regulars.",
      features: ["Up to 500 customers", "Loyalty rewards program", "Basic reservation table bookings", "Email support within 24h"],
      cta: "Start Free Trial",
      featured: false
    },
    {
      name: "Growth",
      price: billingPeriod === "monthly" ? "₹2,499" : "₹1,999",
      period: "/mo",
      desc: "Most popular for busy neighborhood spots.",
      features: ["Unlimited customers", "Full QR ordering at tables", "Staff management & role-based access", "Advanced live analytics dashboard", "Priority 24/7 chat support"],
      cta: "Start Free Trial",
      featured: true
    },
    {
      name: "Roastery",
      price: billingPeriod === "monthly" ? "₹4,999" : "₹3,999",
      period: "/mo",
      desc: "For multi-location cafes & coffee roasters.",
      features: ["Up to 5 locations included", "Custom white-label branding", "API access & POS integrations", "Dedicated account success manager"],
      cta: "Book Demo",
      featured: false
    },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground transition-smooth">
      <header className="sticky top-0 z-50 bg-background/80 backdrop-blur-md border-b border-border/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
          <Logo />
          <nav className="hidden md:flex items-center gap-8 text-xs font-bold text-muted-foreground tracking-wide uppercase">
            <ScrollToSection targetId="features" className="hover:text-foreground transition-smooth">Features</ScrollToSection>
            <ScrollToSection targetId="pricing" className="hover:text-foreground transition-smooth">Pricing</ScrollToSection>
            <ScrollToSection targetId="testimonials" className="hover:text-foreground transition-smooth">Customers</ScrollToSection>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/for-cafes/auth"><Button variant="ghost" size="sm" className="font-bold text-xs">Sign in</Button></Link>
            <Link to="/for-cafes/auth"><Button variant="hero" size="sm" className="font-bold text-xs h-9 px-4 rounded-xl shadow-glow">Start Free</Button></Link>
          </div>
        </div>
      </header>

      {/* Hero Section — Apple-level with mesh gradient, text split, scroll-driven */}
      <section className="relative overflow-hidden bg-gradient-hero border-b border-border/40 min-h-[90vh] flex items-center">
        <MeshGradient colors={["#FF7849", "#FFB199", "#FFD9B8", "#FFE9D9"]} />

        {/* Scroll-driven background parallax */}
        <HeroParallax />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-12 lg:gap-16 items-center py-16 md:py-24 w-full">
          <StaggerList speed="hero" className="lg:col-span-5 text-left relative z-10">
            <StaggerItem>
              <motion.div
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-accent-soft text-accent text-[11px] font-black uppercase tracking-wider mb-6 border border-accent/10"
                whileHover={{ scale: 1.04 }}
                transition={{ type: "spring", stiffness: 400, damping: 25 }}
              >
                <motion.span
                  animate={{ rotate: [0, 15, -15, 0] }}
                  transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </motion.span>
                Built for Independent Cafes
              </motion.div>
            </StaggerItem>
            <StaggerItem>
              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-foreground leading-[1.05]">
                <TextReveal triggerOnView={false} delay={0.1} y={40}>Increase Repeat</TextReveal>
                <br className="hidden sm:block" />
                <TextReveal triggerOnView={false} delay={0.2} y={40}>Customers for</TextReveal>
                <br className="hidden sm:block" />
                <TextReveal triggerOnView={false} delay={0.3} y={40}>Your Cafe</TextReveal>{" "}
                <motion.span
                  className="inline-block"
                  animate={{ rotate: [0, -10, 10, -10, 0] }}
                  transition={{ duration: 2, repeat: Infinity, repeatDelay: 3, ease: "easeInOut" }}
                >☕</motion.span>
              </h1>
            </StaggerItem>
            <StaggerItem>
              <p className="mt-6 text-sm sm:text-base text-muted-foreground max-w-lg leading-relaxed font-medium">
                <TextReveal triggerOnView={false} delay={0.5} splitBy="words">
                  Loyalty rewards, table bookings, customer CRM, and contactless QR ordering combined into one gorgeous platform. The all-in-one growth engine your brand deserves.
                </TextReveal>
              </p>
            </StaggerItem>
            <StaggerItem>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/for-cafes/auth">
                  <MagneticButton
                    strength={0.2}
                    className="group shadow-glow rounded-xl font-bold h-12 px-6 bg-gradient-accent text-accent-foreground hover:shadow-2xl transition-shadow inline-flex items-center gap-2"
                    data-cursor="Get started"
                  >
                    Start Free Trial
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                  </MagneticButton>
                </Link>
                <button
                  data-cursor="Watch demo"
                  className="group h-12 px-6 rounded-xl font-bold border border-border/60 bg-card/40 backdrop-blur hover:bg-card/70 transition-colors inline-flex items-center gap-2"
                >
                  <span className="w-7 h-7 rounded-full bg-foreground text-background inline-flex items-center justify-center group-hover:scale-110 transition-transform">
                    <Play className="w-3 h-3 fill-current ml-0.5" />
                  </span>
                  Watch Demo
                </button>
              </div>
            </StaggerItem>
            <StaggerItem>
              <div className="mt-8 flex items-center gap-6 text-xs text-muted-foreground font-semibold">
                <div className="flex items-center gap-1.5">
                  <div className="flex">
                    {[...Array(5)].map((_, i) => (
                      <motion.div
                        key={i}
                        initial={{ opacity: 0, scale: 0, rotate: -180 }}
                        animate={{ opacity: 1, scale: 1, rotate: 0 }}
                        transition={{ delay: 1.2 + i * 0.08, type: "spring", stiffness: 200, damping: 15 }}
                      >
                        <Star className="w-3.5 h-3.5 fill-accent text-accent" />
                      </motion.div>
                    ))}
                  </div>
                  <span className="font-bold text-foreground">Early Access Partner</span> — Free for founding cafes
                </div>
              </div>
            </StaggerItem>
          </StaggerList>

          <motion.div
            className="lg:col-span-7 relative z-10"
            initial={{ opacity: 0, y: 40, scale: 0.95, rotateX: 8 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
            transition={{ type: "spring", stiffness: 80, damping: 20, delay: 0.3, mass: 1.2 }}
            style={{ transformPerspective: 1200 }}
          >
            {/* Glowing background underlay — animated */}
            <motion.div
              className="absolute -inset-4 bg-gradient-accent rounded-3xl blur-3xl"
              animate={{ opacity: [0.15, 0.25, 0.15] }}
              transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
            />

            {/* The Live Dashboard Mockup */}
            <TiltCard maxTilt={5}>
              <DashboardMockup />
            </TiltCard>

            {/* Overlapping Floating Pass — spring entrance + continuous float */}
            <motion.div
              className="absolute -bottom-6 -left-4 sm:-left-8 w-52 hidden sm:block z-20"
              initial={{ opacity: 0, y: 30, rotate: -8, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, rotate: -3, scale: 1 }}
              transition={{ type: "spring", stiffness: 120, damping: 18, delay: 1 }}
            >
              <motion.div
                animate={{ y: [0, -8, 0], rotate: [-3, -1, -3] }}
                transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
              >
                <SurfaceCard glow glowColor="rgba(34, 197, 94, 0.18)" className="p-4 shadow-2xl bg-card/95 border border-border/60 backdrop-blur-md">
                  <div className="flex items-center gap-3">
                    <motion.div
                      className="w-9 h-9 rounded-xl bg-success/10 border border-success/10 flex items-center justify-center shrink-0"
                      animate={{ scale: [1, 1.08, 1] }}
                      transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                    >
                      <Gift className="w-4 h-4 text-success" />
                    </motion.div>
                    <div className="text-left">
                      <p className="text-[9px] font-black uppercase text-muted-foreground tracking-wider">Active Guest Pass</p>
                      <p className="font-display font-black text-sm text-foreground mt-0.5">Aarav M. (Gold)</p>
                    </div>
                  </div>
                </SurfaceCard>
              </motion.div>
            </motion.div>

            {/* Second floating card — counter */}
            <motion.div
              className="absolute -top-4 -right-2 sm:-right-6 w-48 hidden sm:block z-20"
              initial={{ opacity: 0, y: 20, rotate: 5 }}
              animate={{ opacity: 1, y: 0, rotate: 3 }}
              transition={{ type: "spring", stiffness: 120, damping: 18, delay: 1.2 }}
            >
              <motion.div
                animate={{ y: [0, 6, 0], rotate: [3, 1, 3] }}
                transition={{ duration: 6, repeat: Infinity, ease: "easeInOut", delay: 1 }}
              >
                <SurfaceCard glow glowColor="rgba(255, 120, 73, 0.18)" className="p-3 shadow-2xl bg-card/95 border border-border/60 backdrop-blur-md">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[9px] font-black uppercase text-muted-foreground tracking-wider">Today's Revenue</p>
                      <p className="font-display font-black text-lg text-foreground mt-0.5">₹<AnimatedCounter to={12847} duration={2} /></p>
                    </div>
                    <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center">
                      <TrendingUp className="w-4 h-4 text-accent" />
                    </div>
                  </div>
                </SurfaceCard>
              </motion.div>
            </motion.div>
          </motion.div>
        </div>

        {/* Scroll indicator */}
        <motion.div
          className="absolute bottom-6 left-1/2 -translate-x-1/2 text-muted-foreground"
          animate={{ y: [0, 8, 0] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
        >
          <ChevronDown className="w-5 h-5" />
        </motion.div>
      </section>

      {/* Marquee — brand strip */}
      <section className="border-b border-border/40 bg-secondary/20 py-8 overflow-hidden">
        <p className="text-center text-[10px] font-black uppercase tracking-widest text-muted-foreground mb-4">Trusted by 200+ cafés across India</p>
        <Marquee speed={40} className="text-2xl font-display font-black text-muted-foreground/40">
          <span className="mx-12">☕ Brew &amp; Co</span>
          <span className="mx-12">★ The Daily Drip</span>
          <span className="mx-12">✦ Bean There</span>
          <span className="mx-12">◆ Espresso Lane</span>
          <span className="mx-12">☕ Roast House</span>
          <span className="mx-12">★ The Grind</span>
          <span className="mx-12">✦ Mocha Mingle</span>
          <span className="mx-12">◆ Latte Craft</span>
        </Marquee>
      </section>

      {/* Bento Grid Feature Mockups */}
      <section id="features" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 md:py-28 border-b border-border/40">
        <FadeInOnView className="max-w-2xl mx-auto text-center mb-16" y={20}>
          <p className="text-xs font-black text-accent uppercase tracking-widest">Digital Coffee Shop OS</p>
          <h2 className="mt-3 font-display text-3xl md:text-5xl font-extrabold tracking-tight">
            Run a café guests love coming back to
          </h2>
          <p className="text-sm text-muted-foreground mt-3 max-w-md mx-auto leading-relaxed">
            Beautifully modular components that work together to simplify ordering, bookings, and customer relationship building.
          </p>
        </FadeInOnView>

        <BentoGrid cols={3}>
          {bentoFeatures.map((f, i) => (
            <FadeInOnView key={f.title} delay={i * 0.06} y={28}>
              <BentoItem colSpan={f.colSpan as 1 | 2 | 3}>
                <SurfaceCard className="p-7 bg-gradient-card border-border/65 hover:border-accent/40 flex flex-col justify-between h-full group text-left transition-smooth">
                  <div>
                    <div className="w-11 h-11 rounded-xl bg-accent-soft border border-accent/15 flex items-center justify-center mb-6 group-hover:scale-105 duration-200 transition-transform">
                      <f.icon className="w-5 h-5 text-accent" />
                    </div>
                    <h3 className="font-display text-xl font-extrabold tracking-tight text-foreground">{f.title}</h3>
                    <p className="mt-2 text-xs sm:text-sm text-muted-foreground leading-relaxed font-medium">{f.desc}</p>
                    {f.preview}
                  </div>
                </SurfaceCard>
              </BentoItem>
            </FadeInOnView>
          ))}
        </BentoGrid>
      </section>

      {/* Enhanced Pricing Grid */}
      <section id="pricing" className="bg-secondary/10 py-20 md:py-28 border-b border-border/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mx-auto text-center mb-10">
            <p className="text-xs font-black text-accent uppercase tracking-widest">SaaS Plans</p>
            <h2 className="mt-3 font-display text-3xl md:text-5xl font-extrabold tracking-tight">
              Simple plans that scale with your cafe
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground mt-3 leading-relaxed">
              Every package comes with a 14-day trial period, zero lock-ins, and free QR template assets.
            </p>
          </div>

          {/* Billing Period Toggle */}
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
                <span className="text-[8px] font-black uppercase text-success bg-success/15 px-1 py-0.5 rounded">
                  Save 20%
                </span>
              </button>
            </div>
          </div>

          <div className="mt-10 grid md:grid-cols-3 gap-6 max-w-5xl mx-auto items-stretch">
            {pricing.map((p, i) => (
              <FadeInOnView key={p.name} delay={i * 0.08} y={24}>
                <SurfaceCard
                  featured={p.featured}
                  elevation={p.featured ? "overlay" : "raised"}
                  className="p-8 relative flex flex-col justify-between h-full text-left"
                >
                {p.featured && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-gradient-accent text-accent-foreground text-[10px] font-black uppercase tracking-wider shadow-soft">
                    Most Popular
                  </div>
                )}
                <div>
                  <h3 className="font-display text-2xl font-black tracking-tight text-foreground">{p.name}</h3>
                  <p className="text-xs text-muted-foreground mt-1 font-medium leading-relaxed">{p.desc}</p>

                  <div className="mt-6 flex items-baseline gap-1">
                    <span className="font-mono text-4xl sm:text-5xl font-black text-foreground">{p.price}</span>
                    <span className="text-xs font-bold text-muted-foreground">{p.period}</span>
                  </div>

                  {p.cta === "Start Free Trial" && (
                    <p className="text-[10px] text-success font-extrabold mt-1.5 uppercase tracking-wider flex items-center gap-1">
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
                      <li key={feat} className="flex items-start gap-2.5 text-xs text-muted-foreground font-semibold">
                        <Check className="w-4 h-4 text-success mt-0.5 shrink-0" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </SurfaceCard>
            </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      {/* Customer Testimonials */}
      <section id="stats" className="border-b border-border/40 py-20 md:py-28 bg-foreground text-background relative overflow-hidden">
        <div className="absolute inset-0 opacity-10" style={{ background: "radial-gradient(ellipse at center, var(--accent), transparent 60%)" }} />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
          <FadeInOnView className="text-center mb-12" y={16}>
            <p className="text-xs font-black text-accent uppercase tracking-widest">By the numbers</p>
            <h2 className="mt-3 font-display text-3xl md:text-5xl font-extrabold tracking-tight">
              Trusted by cafés that <em className="italic text-accent">mean</em> business
            </h2>
          </FadeInOnView>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
            {[
              { value: 200, suffix: "+", label: "Cafés onboarded" },
              { value: 1.2, suffix: "M", label: "QR orders served", decimals: 1 },
              { value: 98, suffix: "%", label: "Customer retention" },
              { value: 4.9, suffix: "★", label: "Average owner rating", decimals: 1 },
            ].map((s, i) => (
              <FadeInOnView key={s.label} delay={i * 0.1} y={24}>
                <div className="text-center">
                  <p className="font-display text-5xl md:text-6xl font-black tracking-tighter">
                    <AnimatedCounter to={s.value} duration={2.5} format={(n) => n.toFixed(s.decimals ?? 0)} />
                    <span className="text-accent">{s.suffix}</span>
                  </p>
                  <p className="mt-2 text-sm font-semibold text-background/60 uppercase tracking-wider">{s.label}</p>
                </div>
              </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      <section id="testimonials" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 md:py-28 border-b border-border/40">
        <div className="max-w-2xl mx-auto text-center mb-16">
          <p className="text-xs font-black text-accent uppercase tracking-widest">Cafe Reviews</p>
          <h2 className="mt-3 font-display text-3xl md:text-5xl font-extrabold tracking-tight">
            Loved by independent owners
          </h2>
        </div>
        <div className="grid md:grid-cols-3 gap-6">
          {testimonials.map((t) => (
            <SurfaceCard key={t.name} className="p-7 bg-gradient-card flex flex-col justify-between text-left">
              <div>
                <div className="flex gap-0.5 mb-4">
                  {[...Array(5)].map((_, i) => (
                    <Star key={i} className="w-4 h-4 fill-accent text-accent" />
                  ))}
                </div>
                <p className="text-xs sm:text-sm text-foreground/90 font-bold leading-relaxed italic">
                  "{t.quote}"
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-border/40">
                <p className="font-extrabold text-xs text-foreground">{t.name}</p>
                <p className="text-[10px] text-muted-foreground font-bold mt-0.5">{t.role}</p>
              </div>
            </SurfaceCard>
          ))}
        </div>
      </section>

      {/* CTA Footer Block — with mesh gradient + scroll trigger */}
      <div className="relative overflow-hidden">
        <MeshGradient colors={["#FF7849", "#FF5722", "#E64A19", "#BF360C"]} />
        <section className="py-24 md:py-32 text-accent-foreground relative z-10">
          <div className="max-w-3xl mx-auto px-4 text-center">
            <motion.div
              className="inline-block mb-5"
              animate={{ y: [0, -10, 0], rotate: [0, -5, 5, 0] }}
              transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
            >
              <Coffee className="w-14 h-14 mx-auto opacity-90" />
            </motion.div>
            <h2 className="font-display text-4xl md:text-6xl font-black tracking-tight text-white">
              <TextReveal>Ready to grow</TextReveal>
              <br />
              <TextReveal delay={0.15}>
                <span className="italic">your cafe?</span>
              </TextReveal>
            </h2>
            <TextReveal delay={0.3} splitBy="words" className="mt-5 text-sm sm:text-base opacity-90 max-w-lg mx-auto leading-relaxed block">
              Join the modern wave of digital cafes scaling their customer retention, table ordering, and loyalty points. Setup takes under 20 minutes.
            </TextReveal>
            <FadeInOnView delay={0.5} y={16}>
              <Link to="/for-cafes/auth" className="inline-block mt-10">
                <MagneticButton
                  strength={0.25}
                  data-cursor="Start now"
                  className="bg-card text-foreground hover:shadow-2xl font-extrabold text-sm h-14 px-8 rounded-2xl inline-flex items-center gap-2 shadow-2xl border border-border/40"
                >
                  Start Free Trial
                  <ArrowRight className="w-4 h-4" />
                </MagneticButton>
              </Link>
            </FadeInOnView>
          </div>
        </section>
      </div>

      {/* Footer */}
      <footer className="border-t border-border bg-muted/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-8 text-left">
            <div className="col-span-2">
              <Logo />
              <p className="text-xs text-muted-foreground mt-4 max-w-xs leading-relaxed font-medium">
                The all-in-one growth software suite engineered for specialty cafes, roasters, and neighborhood dining.
              </p>
              <Link to="/for-cafes/auth" className="inline-block mt-5">
                <Button variant="hero" size="sm" className="font-bold text-xs h-8 px-4 rounded-lg shadow-glow">
                  Start free trial <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                </Button>
              </Link>
            </div>
            <div>
              <h4 className="font-display text-xs font-black mb-4 uppercase tracking-wider text-foreground">Product</h4>
              <ul className="space-y-2.5 text-xs text-muted-foreground font-semibold">
                <li><a href="#features" className="hover:text-foreground transition-smooth">Features</a></li>
                <li><a href="#pricing" className="hover:text-foreground transition-smooth">Pricing</a></li>
                <li><Link to="/discover" className="hover:text-foreground transition-smooth">Discover cafes</Link></li>
                <li><Link to="/for-cafes/auth" className="hover:text-foreground transition-smooth">Sign in</Link></li>
              </ul>
            </div>
            <div>
              <h4 className="font-display text-xs font-black mb-4 uppercase tracking-wider text-foreground">Company</h4>
              <ul className="space-y-2.5 text-xs text-muted-foreground font-semibold">
                <li><a href="#testimonials" className="hover:text-foreground transition-smooth">Customers</a></li>
                <li><a href="mailto:hello@cafeboost.app" className="hover:text-foreground transition-smooth">Contact</a></li>
                <li><a href="#" className="hover:text-foreground transition-smooth">About</a></li>
                <li><a href="#" className="hover:text-foreground transition-smooth">Careers</a></li>
              </ul>
            </div>
            <div>
              <h4 className="font-display text-xs font-black mb-4 uppercase tracking-wider text-foreground">Legal</h4>
              <ul className="space-y-2.5 text-xs text-muted-foreground font-semibold">
                <li><a href="#" className="hover:text-foreground transition-smooth">Privacy</a></li>
                <li><a href="#" className="hover:text-foreground transition-smooth">Terms</a></li>
                <li><a href="#" className="hover:text-foreground transition-smooth">Security</a></li>
                <li><a href="#" className="hover:text-foreground transition-smooth">Cookies</a></li>
              </ul>
            </div>
          </div>
          <div className="mt-12 pt-6 border-t border-border/40 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted-foreground font-semibold">
            <p>© 2026 CafeBoost. Brewed with care.</p>
            <div className="flex items-center gap-4">
              <span>hello@cafeboost.app</span>
              <span className="hidden sm:inline">·</span>
              <span>Made for independent cafes</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
