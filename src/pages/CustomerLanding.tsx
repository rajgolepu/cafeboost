/**
 * CustomerLanding — the first page a guest sees at `/`.
 * Editorial Cafe OS — same design language as /for-cafes but for guests.
 * Animations match the owner Landing.tsx (TextReveal, MagneticButton,
 * StaggerList, motion entrances, HeroParallax, TiltCard, floating cards).
 * Sections: Hero w/ phone mockup of the REAL app, marquee, perks,
 * how-it-works, live stats, testimonials, for-owners CTA, 4-col footer.
 */
import { Link, useNavigate } from "react-router-dom";
import { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Logo } from "@/components/Logo";
import { AnimatedCounter } from "@/components/design-system/AnimatedCounter";
import { LiveMarquee } from "@/components/LiveMarquee";
import { MeshGradient } from "@/components/MeshGradient";
import { useLiveCafes, useLiveStats } from "@/hooks/useLiveData";
import {
  FadeInOnView,
  MagneticButton,
  StaggerList,
  StaggerItem,
  TiltCard,
  RevealOnScroll,
} from "@/components/design-system/AnimatedPrimitives";
import { TextReveal } from "@/components/TextReveal";
import { HeroParallax } from "@/components/HeroParallax";
import { ScrollToSection } from "@/components/ScrollToSection";
import { motion } from "framer-motion";
import {
  ArrowRight, Coffee, Gift, CalendarCheck, QrCode, Heart, Search,
  Sparkles, Star, MapPin, Shield, Smartphone, Zap, ChevronDown, Users,
  Play, UtensilsCrossed, ShoppingBag, Award, TrendingUp, Bell, ClipboardList, Home, User
} from "lucide-react";

const perks = [
  { icon: Gift, title: "Earn Rewards", desc: "Stamps unlock free drinks automatically — no punch cards, no app switching." },
  { icon: CalendarCheck, title: "Smart Reservations", desc: "Book a table in seconds. Instant confirmation, easy reschedule." },
  { icon: QrCode, title: "Scan & Order", desc: "Order from your table, customize, and pay — no waiting for the bill." },
  { icon: Heart, title: "Save Favorites", desc: "Reorder your signature drink in one tap. Keep your spots close." },
];

const steps = [
  {
    step: "01",
    title: "Find your spot",
    desc: "Search by name, area, or vibe. See live menus, hours, and reviews.",
    icon: Search,
    visual: "search",
  },
  {
    step: "02",
    title: "Order or book",
    desc: "Add to cart, customize your brew, and pay. Or reserve a table for later.",
    icon: Coffee,
    visual: "order",
  },
  {
    step: "03",
    title: "Earn & redeem",
    desc: "Every visit fills your stamp card. Unlock free drinks, birthday perks.",
    icon: Gift,
    visual: "reward",
  },
];

const testimonials = [
  {
    quote: "Finally a coffee app that doesn't feel like it's from 2014. Booking the corner table at Bean There takes 4 seconds.",
    name: "Ananya R.",
    role: "Remote worker, Bangalore",
    rating: 5,
  },
  {
    quote: "I have stamps at 6 different cafes in the app. No more forgetting my loyalty card. Free latte on my birthday, every year.",
    name: "Vikram S.",
    role: "Specialty coffee fan, Mumbai",
    rating: 5,
  },
  {
    quote: "The QR ordering is genuinely fast. Skip the queue, customize my oat milk ratio, done.",
    name: "Priya M.",
    role: "Designer, Hyderabad",
    rating: 5,
  },
];

export default function CustomerLanding() {
  const navigate = useNavigate();
  const { cafes } = useLiveCafes(3);
  const liveStats = useLiveStats();

  useEffect(() => {
    document.title = "CafeBoost — Find cafes, earn rewards, skip the queue";
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground transition-smooth overflow-x-hidden">
      {/* ==================== HEADER ==================== */}
      <header className="sticky top-0 z-50 bg-background/80 backdrop-blur-md border-b border-border/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
          <Logo />
          <nav className="hidden md:flex items-center gap-8 text-xs font-bold text-muted-foreground tracking-wide uppercase">
            {/* ScrollToSection bypasses HashRouter so anchor links don't 404 */}
            <ScrollToSection targetId="how" className="hover:text-foreground transition-colors">How it works</ScrollToSection>
            <ScrollToSection targetId="cafes" className="hover:text-foreground transition-colors">Find a cafe</ScrollToSection>
            <Link to="/for-cafes" className="hover:text-foreground transition-colors text-accent">For cafes</Link>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/auth">
              <Button variant="ghost" size="sm" className="font-bold text-xs">Sign in</Button>
            </Link>
            <Link to="/discover">
              <Button variant="hero" size="sm" className="font-bold text-xs h-9 px-4 rounded-xl shadow-glow">
                Find a cafe
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* ==================== HERO ==================== */}
      <section className="relative overflow-hidden bg-gradient-hero border-b border-border/40">
        {/* Mesh gradient + parallax — same composition as Landing.tsx hero */}
        <div className="absolute inset-0 opacity-70">
          <MeshGradient colors={["#FFAE7A", "#FF8B47", "#FF6B2C", "#E54A1A"]} />
        </div>
        <HeroParallax />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-12 lg:gap-16 items-center py-16 md:py-24 w-full">
          {/* Left: text + chips — 5 cols (matches owner's 5-col text layout for visual parity) */}
          <StaggerList speed="hero" className="lg:col-span-5 text-left relative z-10">
            <StaggerItem>
              <motion.div
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-accent-soft text-accent text-[11px] font-black uppercase tracking-wider mb-6 border border-accent/10 backdrop-blur-sm"
                whileHover={{ scale: 1.04 }}
                transition={{ type: "spring", stiffness: 400, damping: 25 }}
              >
                <motion.span
                  animate={{ rotate: [0, 15, -15, 0] }}
                  transition={{ duration: 2.5, repeat: Infinity, ease: "easeInOut" }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </motion.span>
                Browse free · sign up when you order
              </motion.div>
            </StaggerItem>

            <StaggerItem>
              {/* H1 size matches owner's "Increase Repeat Customers" pattern (text-4xl sm:text-5xl lg:text-6xl) */}
              {/* Each line is its own block element with its own TextReveal — no <br /> between
                  TextReveals (that caused layout shift). display:block + leading-[1.05] controls
                  the line rhythm precisely. The middle "next favorite" line uses a simple span
                  (no TextReveal) because the gradient+clip-text combination is fragile when GSAP
                  splits the text into per-word spans. */}
              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-foreground leading-[1.05] flex flex-col items-start">
                <TextReveal triggerOnView={false} delay={0.1} y={40} as="span" className="block">
                  Find your
                </TextReveal>
                <span
                  className="block relative"
                  style={{
                    background: "linear-gradient(90deg, #f97316 0%, #f59e0b 100%)",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                    backgroundClip: "text",
                    color: "transparent",
                  }}
                >
                  next favorite
                </span>
                <span className="block">
                  <TextReveal triggerOnView={false} delay={0.34} y={40} as="span">cafe</TextReveal>{" "}
                  <motion.span
                    className="inline-block"
                    animate={{ rotate: [0, -10, 10, -10, 0] }}
                    transition={{ duration: 2, repeat: Infinity, repeatDelay: 3, ease: "easeInOut" }}
                  >☕</motion.span>
                </span>
              </h1>
            </StaggerItem>

            <StaggerItem>
              <p className="mt-6 text-base sm:text-lg text-muted-foreground max-w-xl leading-relaxed font-medium">
                <TextReveal triggerOnView={false} delay={0.5} splitBy="words">
                  Specialty coffee, table booking, contactless ordering, and a loyalty card that actually works. Browse free — sign up when you place your first order.
                </TextReveal>
              </p>
            </StaggerItem>

            <StaggerItem>
              {/* Primary CTA — single bold button (matches owner's 1-CTA pattern of focus) */}
              <div className="mt-8 flex flex-wrap items-center gap-3 relative z-20">
                <Link to="/discover">
                  <MagneticButton
                    strength={0.25}
                    className="group shadow-glow rounded-xl font-bold h-12 px-6 bg-gradient-accent text-accent-foreground hover:shadow-2xl transition-shadow inline-flex items-center gap-2"
                    data-cursor="Find cafes"
                  >
                    Find cafes near you
                    <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                  </MagneticButton>
                </Link>
                <Link
                  to="/auth?mode=signin"
                  className="text-sm font-bold text-foreground/70 hover:text-foreground transition-colors ml-1"
                >
                  Sign in
                </Link>
              </div>
            </StaggerItem>

            <StaggerItem>
              {/* Trust strip — uses REAL data from DB. No placeholder numbers. */}
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-muted-foreground font-semibold">
                {liveStats.completedOrders > 0 && (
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
                    <span className="font-bold text-foreground ml-1">{liveStats.completedOrders.toLocaleString()}</span>
                    <span>orders completed on platform</span>
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-success" />
                  <span>No card needed to browse</span>
                </div>
                {liveStats.distinctCities > 0 && (
                  <div className="flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-accent" />
                    <span>Live in {liveStats.distinctCities} {liveStats.distinctCities === 1 ? "city" : "cities"}</span>
                  </div>
                )}
              </div>
            </StaggerItem>
          </StaggerList>

          {/* Right: phone mockup — 7 cols (matches owner's 7-col dashboard for parity).
              On mobile: stacks BELOW the text so users can see it. */}
          <motion.div
            className="lg:col-span-7 relative z-10 mt-12 lg:mt-0 flex justify-center"
            initial={{ opacity: 0, y: 40, scale: 0.95, rotateX: 8 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
            transition={{ type: "spring", stiffness: 80, damping: 20, delay: 0.3, mass: 1.2 }}
            style={{ transformPerspective: 1200 }}
          >
            {/* Glowing underlay — same animated breathing pattern as Landing.tsx */}
            <motion.div
              className="absolute -inset-4 bg-gradient-accent rounded-3xl blur-3xl"
              animate={{ opacity: [0.15, 0.25, 0.15] }}
              transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
            />

            <TiltCard maxTilt={4}>
              <HeroPhoneMockup />
            </TiltCard>

            {/* Floating rewards card — desktop only */}
            <motion.div
              className="absolute -bottom-6 -left-4 sm:-left-8 w-52 hidden lg:block z-20"
              initial={{ opacity: 0, y: 30, rotate: -8, scale: 0.9 }}
              animate={{
                opacity: 1,
                y: [0, -8, 0],
                rotate: [-3, -1, -3],
                scale: 1,
              }}
              transition={{
                opacity: { type: "spring", stiffness: 120, damping: 18, delay: 1 },
                y: { duration: 5, repeat: Infinity, ease: "easeInOut", delay: 1.2 },
                rotate: { duration: 5, repeat: Infinity, ease: "easeInOut", delay: 1.2 },
                scale: { type: "spring", stiffness: 120, damping: 18, delay: 1 },
              }}
            >
              <SurfaceCard
                glow
                glowColor="rgba(34, 197, 94, 0.18)"
                className="p-4 shadow-2xl bg-card/95 border border-border/60 backdrop-blur-md"
              >
                <div className="flex items-center gap-3">
                  <motion.div
                    className="w-9 h-9 rounded-xl bg-success/10 border border-success/10 flex items-center justify-center shrink-0"
                    animate={{ scale: [1, 1.08, 1] }}
                    transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                  >
                    <Gift className="w-4 h-4 text-success" />
                  </motion.div>
                  <div className="text-left">
                    <p className="text-[9px] font-black uppercase text-muted-foreground tracking-wider">Free drink unlocked</p>
                    <p className="font-display font-black text-sm text-foreground mt-0.5">Ananya S. (Gold)</p>
                  </div>
                </div>
              </SurfaceCard>
            </motion.div>

            {/* Floating menu-item card — desktop only */}
            <motion.div
              className="absolute top-1/3 -right-2 sm:-right-8 w-56 hidden lg:block z-20"
              initial={{ opacity: 0, x: 40, rotate: 6 }}
              animate={{
                opacity: 1,
                x: 0,
                y: [0, -6, 0],
                rotate: [2, 0, 2],
              }}
              transition={{
                opacity: { type: "spring", stiffness: 140, damping: 18, delay: 1.1 },
                x: { type: "spring", stiffness: 140, damping: 18, delay: 1.1 },
                y: { duration: 6, repeat: Infinity, ease: "easeInOut", delay: 1.5 },
                rotate: { duration: 6, repeat: Infinity, ease: "easeInOut", delay: 1.5 },
              }}
            >
              <SurfaceCard
                glow
                glowColor="rgba(249, 115, 22, 0.18)"
                className="p-3.5 shadow-2xl bg-card/95 border border-border/60 backdrop-blur-md"
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-accent/10 border border-accent/10 grid place-items-center text-xl shrink-0">
                    ☕
                  </div>
                  <div className="text-left min-w-0 flex-1">
                    <p className="text-[9px] font-black uppercase text-muted-foreground tracking-wider">In your cart</p>
                    <p className="font-display font-black text-sm text-foreground mt-0.5 truncate">Iced Latte · Oat Milk</p>
                    <p className="text-[10px] font-bold text-accent mt-0.5">₹220 · Qty 2</p>
                  </div>
                  <div className="shrink-0 w-7 h-7 rounded-lg bg-accent text-accent-foreground grid place-items-center text-[11px] font-black shadow-sm">
                    2
                  </div>
                </div>
              </SurfaceCard>
            </motion.div>
          </motion.div>
        </div>

        {/* Scroll indicator — matches Landing.tsx */}
        <motion.div
          className="absolute bottom-6 left-1/2 -translate-x-1/2 text-muted-foreground"
          animate={{ y: [0, 8, 0] }}
          transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
        >
          <ChevronDown className="w-5 h-5" />
        </motion.div>
      </section>

      {/* ==================== LIVE CAFE MARQUEE (real cafes from DB) ==================== */}
      <LiveMarquee speed={30} />

      {/* ==================== PERKS ==================== */}
      <section id="perks" className="py-20 md:py-28 bg-background">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll>
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-xs font-black text-accent uppercase tracking-widest">App Benefits</p>
              <h2 className="mt-3 font-display text-4xl sm:text-5xl font-extrabold tracking-tight">
                Everything coffee lovers want
              </h2>
              <p className="mt-4 text-base text-muted-foreground font-medium">
                From discovery to your first free drink — all in one gorgeous place.
              </p>
            </div>
          </RevealOnScroll>
          {/* TiltCard + FadeInOnView — same pattern as owner landing's bento features */}
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-5 mt-14">
            {perks.map((p, i) => (
              <FadeInOnView key={p.title} delay={i * 0.08} y={28}>
                <TiltCard maxTilt={3} className="h-full">
                  <SurfaceCard
                    elevation="interactive"
                    className="p-7 text-left flex flex-col justify-between h-full group hover:border-accent/30 hover:shadow-soft transition-all duration-300 hover:-translate-y-1 hover:scale-[1.02]"
                  >
                    <div>
                      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-accent/15 to-accent/5 border border-accent/10 grid place-items-center text-accent group-hover:scale-110 group-hover:rotate-3 group-hover:from-accent/25 group-hover:to-accent/10 transition-all duration-300">
                        <p.icon className="w-6 h-6" />
                      </div>
                      <h3 className="mt-6 font-display text-xl font-extrabold tracking-tight">{p.title}</h3>
                      <p className="mt-2 text-sm text-muted-foreground leading-relaxed font-medium">{p.desc}</p>
                    </div>
                  </SurfaceCard>
                </TiltCard>
              </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== HOW IT WORKS ==================== */}
      <section id="how" className="py-20 md:py-28 bg-secondary/5 border-t border-b border-border/40 relative overflow-hidden">
        <div className="absolute inset-0 opacity-30">
          <MeshGradient colors={["#FFE4D2", "#FFD0AC", "#F5B889"]} />
        </div>
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll>
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-xs font-black text-accent uppercase tracking-widest">Simple flow</p>
              <h2 className="mt-3 font-display text-4xl sm:text-5xl font-extrabold tracking-tight">
                Three taps to coffee
              </h2>
              <p className="mt-4 text-base text-muted-foreground font-medium">
                Seriously, that's it. No accounts, no apps to download, no friction.
              </p>
            </div>
          </RevealOnScroll>
          <div className="grid md:grid-cols-3 gap-6 mt-16">
            {steps.map((s, i) => (
              <FadeInOnView key={s.step} delay={i * 0.12} y={32}>
                <div className="text-center group">
                  <div className="relative inline-block">
                    <motion.div
                      className="w-20 h-20 rounded-3xl bg-accent text-accent-foreground font-display font-black grid place-items-center text-2xl shadow-glow group-hover:scale-110 group-hover:rotate-6 transition-all duration-300"
                      whileHover={{ scale: 1.1, rotate: 6 }}
                      transition={{ type: "spring", stiffness: 300, damping: 20 }}
                    >
                      {s.step}
                    </motion.div>
                    <div className="absolute -inset-2 bg-accent/10 rounded-3xl blur-xl opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                  </div>
                  <h3 className="mt-6 font-display text-xl font-extrabold tracking-tight">{s.title}</h3>
                  <p className="mt-2 text-sm text-muted-foreground font-medium leading-relaxed max-w-xs mx-auto">{s.desc}</p>
                </div>
              </FadeInOnView>
            ))}
          </div>
          <FadeInOnView delay={0.4} y={16}>
            <div className="mt-14 text-center">
              <Link to="/discover">
                <MagneticButton
                  strength={0.2}
                  className="gap-2 font-bold text-sm h-12 px-7 rounded-xl shadow-glow bg-gradient-accent text-accent-foreground inline-flex items-center"
                  data-cursor="Browse cafes"
                >
                  <Coffee className="w-4 h-4" /> Browse Cafes Near Me <ArrowRight className="w-4 h-4" />
                </MagneticButton>
              </Link>
            </div>
          </FadeInOnView>
        </div>
      </section>

      {/* ==================== CAFE STRIP (matches #cafes anchor) ==================== */}
      <section id="cafes" className="py-20 md:py-28 bg-background border-b border-border/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll>
            <div className="flex flex-col md:flex-row items-end justify-between gap-4 mb-10">
              <div>
                <p className="text-xs font-black text-accent uppercase tracking-widest">Featured spots</p>
                <h2 className="mt-3 font-display text-4xl sm:text-5xl font-extrabold tracking-tight">
                  Cafes near you
                </h2>
              </div>
              <Link to="/discover" className="text-xs font-black uppercase tracking-wider text-accent hover:underline">
                View all cafes →
              </Link>
            </div>
          </RevealOnScroll>
          {cafes.length > 0 ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {cafes.map((c, i) => (
              <FadeInOnView key={c.id} delay={i * 0.1} y={24}>
                <TiltCard maxTilt={3} className="h-full">
                  <SurfaceCard
                    elevation="interactive"
                    className="p-6 text-left h-full group hover:border-accent/30 hover:-translate-y-1 transition-all duration-300"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-accent/20 to-amber-500/20 border border-accent/15 grid place-items-center text-accent text-xl group-hover:scale-110 group-hover:rotate-3 transition-all duration-300">
                        ☕
                      </div>
                      <div>
                        <h3 className="font-display text-lg font-extrabold text-foreground">{c.name}</h3>
                        <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5 font-medium">
                          <MapPin className="w-3 h-3 text-accent" /> {c.address || "Local Cafe"}
                        </p>
                      </div>
                    </div>
                    <div className="mt-5 flex items-center justify-between">
                      <span className="text-[9px] font-black bg-accent-soft text-accent px-2 py-0.5 rounded uppercase tracking-wider">
                        Open
                      </span>
                      <Link
                        to={`/app/menu?cafe=${c.slug}`}
                        className="text-xs font-black uppercase tracking-wider text-accent group-hover:underline"
                      >
                        View menu →
                      </Link>
                    </div>
                  </SurfaceCard>
                </TiltCard>
              </FadeInOnView>
              ))}
            </div>
          ) : (
            <div className="text-center py-12 text-muted-foreground">
              <p className="text-sm">No live cafes yet — check back soon!</p>
            </div>
          )}
        </div>
      </section>

      {/* ==================== LIVE STATS ==================== */}
      {/* Theme-aware: muted background + foreground text. In light mode the
          section is a soft off-white island; in dark mode it becomes a
          deeper charcoal island. Numbers are DARK on light bg in light
          mode, LIGHT on dark bg in dark mode — i.e. always readable. */}
      <section className="py-20 md:py-28 bg-muted/40 text-foreground relative overflow-hidden border-y border-border/40">
        <div className="absolute inset-0 opacity-20">
          <MeshGradient colors={["#FF6B2C", "#E54A1A", "#BF360C"]} />
        </div>
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <p className="text-xs font-black text-accent uppercase tracking-widest">By the numbers</p>
            <h2 className="mt-3 font-display text-4xl sm:text-5xl font-extrabold tracking-tight">
              Built for coffee cities
            </h2>
            <p className="mt-4 text-base text-muted-foreground font-medium">
              From Bangalore to Mumbai — independent cafes and their regulars.
            </p>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              { label: "Live cafes", value: liveStats.liveCafes },
              { label: "Orders completed", value: liveStats.completedOrders },
              { label: "Coffee lovers", value: liveStats.totalUsers },
              { label: "Cities live", value: liveStats.distinctCities },
            ].map((s) => (
              <FadeInOnView key={s.label} y={20}>
                <div className="text-center p-6 rounded-2xl bg-card/80 backdrop-blur-sm border border-border/60 shadow-soft">
                  <p className="font-display text-5xl sm:text-6xl font-extrabold tracking-tighter text-foreground">
                    <AnimatedCounter value={s.value} />
                  </p>
                  <p className="mt-2 text-xs font-bold text-muted-foreground uppercase tracking-wider">
                    {s.label}
                  </p>
                </div>
              </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== TESTIMONIALS ==================== */}
      <section className="py-20 md:py-28 bg-background">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll>
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-xs font-black text-accent uppercase tracking-widest">Customer love</p>
              <h2 className="mt-3 font-display text-4xl sm:text-5xl font-extrabold tracking-tight">
                Loved by regulars
              </h2>
              <p className="mt-4 text-base text-muted-foreground font-medium">
                {liveStats.completedOrders > 0 ? (
                  <>{liveStats.completedOrders.toLocaleString()} orders completed · {liveStats.liveCafes} live cafes across {liveStats.distinctCities} {liveStats.distinctCities === 1 ? "city" : "cities"}</>
                ) : (
                  <>Real orders from real cafe regulars</>
                )}
              </p>
            </div>
          </RevealOnScroll>
          <div className="grid md:grid-cols-3 gap-5 mt-14">
            {testimonials.map((t, i) => (
              <FadeInOnView key={t.name} delay={i * 0.1} y={24}>
                <SurfaceCard
                  elevation="interactive"
                  className="p-7 text-left flex flex-col h-full hover:border-accent/30 hover:scale-[1.02] transition-all duration-300 hover:-translate-y-1"
                >
                  <div className="flex gap-1 mb-4">
                    {[...Array(t.rating)].map((_, i) => (
                      <Star key={i} className="w-5 h-5 fill-accent text-accent" />
                    ))}
                  </div>
                  <p className="text-base text-foreground font-medium leading-relaxed flex-1">
                    "{t.quote}"
                  </p>
                  <div className="mt-6 pt-4 border-t border-border/60">
                    <p className="font-bold text-sm text-foreground">{t.name}</p>
                    <p className="text-xs text-muted-foreground font-medium mt-0.5">{t.role}</p>
                  </div>
                </SurfaceCard>
              </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== FOR OWNERS STRIP ==================== */}
      {/* Theme-aware CTA strip: dark in light mode (high contrast), light in
          dark mode. Text always uses text-background so it auto-flips. */}
      <section
        className="relative py-16 md:py-20 bg-foreground text-background overflow-hidden"
      >
        <div className="absolute inset-0 opacity-25">
          <MeshGradient colors={["#FF6B2C", "#E54A1A", "#2C1810", "#0a0604"]} />
        </div>
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-8">
          <div className="text-left flex-1">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent/20 text-accent text-[10px] font-black uppercase tracking-widest mb-4 border border-accent/20">
              <Users className="w-3 h-3" /> For Cafe Owners
            </div>
            <h3 className="font-display text-3xl sm:text-4xl font-black tracking-tight text-background">
              Run a cafe? Get more regulars.
            </h3>
            <p className="text-background/85 font-medium text-sm sm:text-base mt-2 max-w-2xl">
              CafeBoost gives independent cafes their own ordering app, loyalty program, table reservations, and CRM — for free during early access.
            </p>
          </div>
          <Link to="/for-cafes">
            <MagneticButton
              strength={0.2}
              className="gap-2 font-bold text-sm h-12 px-7 rounded-xl shadow-glow bg-gradient-accent text-accent-foreground shrink-0 inline-flex items-center"
              data-cursor="Owner info"
            >
              CafeBoost for Cafes <ArrowRight className="w-4 h-4" />
            </MagneticButton>
          </Link>
        </div>
      </section>

      {/* ==================== FOOTER ==================== */}
      {/* Modern minimal footer: brand + tagline + 3 essential links + 1 social row.
          No link-grid spam. Trust and clarity over SEO link volume. */}
      <footer className="py-16 md:py-20 bg-background border-t border-border/40">
        <div className="max-w-5xl mx-auto px-6 sm:px-8">
          <div className="flex flex-col items-center text-center gap-6">
            <Logo />
            <p className="text-sm text-muted-foreground font-medium max-w-md leading-relaxed">
              The loyalty and ordering app for specialty coffee. Built for regulars, loved by independent cafes.
            </p>
            <nav className="flex flex-wrap items-center justify-center gap-x-7 gap-y-2 text-sm font-bold text-foreground/80">
              <Link to="/discover" className="hover:text-accent transition-colors">Find a cafe</Link>
              <Link to="/for-cafes" className="hover:text-accent transition-colors">For cafes</Link>
              <Link to="/auth" className="hover:text-accent transition-colors">Sign in</Link>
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

/* ============================================================ */
/* Hero Phone Mockup — mirrors the REAL Customer Home screen    */
/* (see src/pages/app/Home.tsx). Layout, copy, and components   */
/* mirror the real app so the preview is a faithful replica.    */
/* ============================================================ */
function HeroPhoneMockup() {
  /* Realistic iPhone 15 Pro mockup with REAL cafe data + REAL menu items.
     Three-layer frame: outer titanium highlight → middle black bezel →
     inner iOS 17 screen. Dynamic Island is always black (real iOS). */
  return (
    <div
      className="relative mx-auto w-[290px] sm:w-[320px] h-[600px] sm:h-[640px] rounded-[48px] sm:rounded-[56px] p-[3px] shadow-[0_50px_120px_-30px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.04)_inset]"
      style={{
        // Outer titanium frame — subtle brushed-metal gradient (constant in both modes)
        background:
          "linear-gradient(135deg, #4a4a4a 0%, #2a2a2a 25%, #1a1a1a 50%, #2a2a2a 75%, #4a4a4a 100%)",
      }}
    >
      {/* Middle black bezel — 2px gap visible between titanium and iOS screen */}
      <div className="relative w-full h-full rounded-[45px] sm:rounded-[53px] overflow-hidden bg-black p-[2px]">
        {/* Inner iOS screen — uses bg-card (theme-aware) */}
        <div className="relative w-full h-full rounded-[43px] sm:rounded-[51px] overflow-hidden bg-card">

          {/* Dynamic Island — always BLACK in both light and dark mode (real iOS) */}
          <div className="absolute top-2.5 left-1/2 -translate-x-1/2 w-[100px] sm:w-[110px] h-[28px] sm:h-[30px] bg-black rounded-full z-40 flex items-center justify-end pr-3">
            {/* Camera lens inside Dynamic Island (right side) */}
            <div className="w-2 h-2 rounded-full bg-[#1a1a1a] ring-1 ring-[#2a2a2a] shadow-[inset_0_0_2px_rgba(0,0,0,0.8)]" />
          </div>

          {/* iOS Status bar — fixed 44px from top, time LEFT, signal/wifi/battery RIGHT */}
          {/* pl-14 leaves room for Dynamic Island on the LEFT only because the time is short, but we keep it on the far left per real iOS */}
          <div className="absolute top-0 left-0 right-0 h-11 flex justify-between items-end pb-1.5 px-5 sm:px-6 z-30 pointer-events-none">
            <span className="text-[12px] font-semibold text-foreground tracking-tight tabular-nums leading-none">9:41</span>
            <div className="flex items-center gap-1.5">
              {/* Signal — 4 bars */}
              <svg width="16" height="10" viewBox="0 0 16 10" className="fill-foreground">
                <rect x="0" y="7" width="2.5" height="3" rx="0.5" />
                <rect x="4" y="5" width="2.5" height="5" rx="0.5" />
                <rect x="8" y="2.5" width="2.5" height="7.5" rx="0.5" />
                <rect x="12" y="0" width="2.5" height="10" rx="0.5" />
              </svg>
              {/* WiFi */}
              <svg width="14" height="10" viewBox="0 0 14 10" className="fill-foreground">
                <path d="M7 8.5a1 1 0 100-2 1 1 0 000 2zM3.5 5.5a5 5 0 017 0M1 3a8 8 0 0112 0" stroke="currentColor" strokeWidth="1.2" fill="none" strokeLinecap="round" />
              </svg>
              {/* Battery */}
              <div className="relative w-6 h-2.5 border border-foreground/60 rounded-[3px] flex items-center px-[1.5px]">
                <div className="h-1.5 bg-foreground rounded-[1px]" style={{ width: '78%' }} />
                <div className="absolute -right-0.5 top-1/2 -translate-y-1/2 w-[2px] h-1.5 bg-foreground/60 rounded-r" />
              </div>
            </div>
          </div>

          {/* Scrollable iOS screen content — EXACT mirror of src/pages/app/Home.tsx */}
          <div className="h-full pt-12 sm:pt-[52px] pb-[68px] px-3 sm:px-3.5 flex flex-col gap-3 overflow-hidden">

            {/* === SECTION 1: Welcome (matches Home.tsx line 100-109) === */}
            <div className="px-1 mt-1">
              <p className="text-[9px] font-bold text-accent uppercase tracking-wider">Good morning</p>
              <h4 className="text-[18px] font-extrabold tracking-tight text-foreground leading-tight mt-0.5">
                Kavya <span className="inline-block">☕</span>
              </h4>
              <p className="text-[9px] text-muted-foreground font-semibold mt-0.5 leading-snug">
                Ready for a fresh cup of coffee?
              </p>
            </div>

            {/* === SECTION 2: Apple Wallet loyalty pass (matches Home.tsx line 111-156) === */}
            <div className="rounded-2xl bg-gradient-accent text-white p-3 relative overflow-hidden h-[110px] flex flex-col justify-between shadow-glow">
              {/* Design accents */}
              <div className="absolute -right-6 -bottom-6 w-20 h-20 bg-white/5 rounded-full border border-white/10" />
              <div className="absolute right-10 bottom-4 w-12 h-12 bg-white/5 rounded-full border border-white/10" />

              <div className="relative flex items-start justify-between">
                <div className="flex items-center gap-1.5">
                  <Award className="w-3 h-3 text-white" />
                  <span className="text-[8px] font-black tracking-widest uppercase text-white/90">
                    Hermes Cafe Rewards
                  </span>
                </div>
              </div>

              <div className="relative">
                <p className="text-[7px] font-black uppercase text-white/70 tracking-wider">Loyalty Balance</p>
                <div className="flex items-baseline gap-1 mt-0.5">
                  <span className="font-mono-numbers text-[18px] font-extrabold tracking-tighter">128</span>
                  <span className="text-[7px] font-black uppercase tracking-wider text-white/90">points</span>
                </div>
              </div>

              <div className="relative flex items-end justify-between border-t border-white/15 pt-2">
                <div>
                  <p className="text-[6.5px] font-bold text-white/60 uppercase tracking-wider">Visits</p>
                  <p className="font-mono-numbers text-[10px] font-extrabold mt-0.5">14</p>
                </div>
                <div className="bg-white text-accent rounded-lg h-5 px-2 text-[7.5px] font-black tracking-wider uppercase inline-flex items-center gap-0.5 shadow-soft">
                  <QrCode className="w-2 h-2" /> Scan
                </div>
              </div>
            </div>

            {/* === SECTION 3: Quick action 2x2 grid (matches Home.tsx line 174-194) === */}
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: "Browse Menu", sub: "Hot coffee & food", icon: UtensilsCrossed },
                { label: "Book Table", sub: "Save a cozy spot", icon: CalendarCheck },
                { label: "Rewards", sub: "Redeem free drinks", icon: Gift },
                { label: "My Orders", sub: "Track live", icon: ShoppingBag },
              ].map((t) => (
                <div key={t.label} className="rounded-xl border border-border/60 bg-card p-2.5 h-[58px] flex flex-col justify-between">
                  <div className="w-7 h-7 rounded-lg bg-accent-soft border border-accent/15 flex items-center justify-center">
                    <t.icon className="w-3.5 h-3.5 text-accent" />
                  </div>
                  <div>
                    <p className="text-[8.5px] font-extrabold text-foreground leading-tight">{t.label}</p>
                    <p className="text-[7px] text-muted-foreground font-semibold mt-0.5 leading-tight">{t.sub}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* === SECTION 4: Customer Favorites (matches Home.tsx line 196-265) === */}
            <div className="space-y-1.5 flex-1 min-h-0">
              <div className="flex items-center justify-between px-0.5">
                <p className="text-[9px] font-bold text-foreground flex items-center gap-1">
                  <Star className="w-2.5 h-2.5 text-accent fill-accent" /> Customer Favorites
                </p>
                <p className="text-[8px] text-accent font-extrabold">View All</p>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { name: "Cappuccino", desc: "Double shot espresso", price: "180", cat: "Hot Coffee" },
                  { name: "Almond Croissant", desc: "Baked this morning", price: "240", cat: "Bakery" },
                ].map((m) => (
                  <div key={m.name} className="rounded-lg border border-border/60 bg-card p-2 flex flex-col justify-between h-[64px]">
                    <div className="min-w-0">
                      <p className="text-[7px] font-black uppercase tracking-wider text-muted-foreground">{m.cat}</p>
                      <p className="text-[8.5px] font-extrabold text-foreground mt-0.5 truncate leading-tight">{m.name}</p>
                      <p className="text-[7px] text-muted-foreground font-medium mt-0.5 leading-tight line-clamp-1">{m.desc}</p>
                    </div>
                    <div className="flex items-center justify-between mt-1 pt-1 border-t border-border/40">
                      <span className="font-mono-numbers text-[8.5px] font-black text-foreground">₹{m.price}</span>
                      <span className="text-[7px] font-black uppercase tracking-wider border border-border/80 rounded-md px-1.5 py-0.5 text-foreground">
                        Add
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* iOS Tab Bar — frosted glass, fixed to bottom, SF Symbol style icons */}
          <div className="absolute bottom-0 left-0 right-0 bg-card/70 border-t border-border/40 backdrop-blur-xl pt-1.5 pb-2 z-30">
            <div className="flex justify-around items-end">
              {[
                { icon: Home, label: "Home", active: true },
                { icon: Search, label: "Find" },
                { icon: UtensilsCrossed, label: "Menu" },
                { icon: ShoppingBag, label: "Orders" },
                { icon: User, label: "Me" },
              ].map((n) => (
                <button key={n.label} className="flex flex-col items-center gap-0.5 px-1.5 py-1 group">
                  <n.icon
                    className={`w-[16px] h-[16px] transition-colors ${n.active ? "text-accent" : "text-muted-foreground"}`}
                    strokeWidth={n.active ? 2.5 : 1.8}
                  />
                  <span
                    className={`text-[8px] font-semibold ${n.active ? "text-accent" : "text-muted-foreground"}`}
                  >
                    {n.label}
                  </span>
                </button>
              ))}
            </div>
            {/* Home indicator — at the very bottom, centered */}
            <div className="flex justify-center pt-1.5">
              <span className="w-24 h-[3px] bg-foreground/40 rounded-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
