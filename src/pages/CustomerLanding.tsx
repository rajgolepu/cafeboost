/**
 * CustomerLanding — the first page a guest sees at `/`.
 * Editorial Cafe OS — same design language as /for-cafes but for guests.
 * Animations match the owner Landing.tsx (TextReveal, MagneticButton,
 * StaggerList, motion entrances, HeroParallax, TiltCard, floating cards).
 * Sections: Hero w/ phone mockup of the REAL app, marquee, perks,
 * how-it-works, live stats, testimonials, for-owners CTA, 4-col footer.
 */
import { fmtInt, fmtStat } from "@/lib/numbers";
import { Link, useNavigate } from "react-router-dom";
import { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Logo } from "@/components/Logo";
import { AnimatedCounter } from "@/components/design-system/AnimatedCounter";
import { LiveMarquee } from "@/components/LiveMarquee";
import { MeshGradient } from "@/components/MeshGradient";
import { useLiveCafes, useLiveStats } from "@/hooks/useLiveData";
import { setActiveCafe } from "@/lib/cafeContext";
import { useOwnerDashboardEntry } from "@/hooks/useOwnerDashboardEntry";
import { useAuth } from "@/hooks/useAuth";
import {
  FadeInOnView,
  MagneticButton,
  StaggerList,
  StaggerItem,
  TiltCard,
  RevealOnScroll,
} from "@/components/design-system/AnimatedPrimitives";
import { useScroll, useSpring, useTransform } from "framer-motion";
import { TextReveal } from "@/components/TextReveal";
import { HeroParallax } from "@/components/HeroParallax";
import { ScrollToSection } from "@/components/ScrollToSection";
import { CursorParallax, DrawLine, HeroScrub, Parallax, ScrollProgress, useScrolled } from "@/components/design-system/ScrollFX";
import { motion } from "framer-motion";
import {
  ArrowRight, Coffee, Gift, CalendarCheck, QrCode, Heart, Search,
  Sparkles, Star, MapPin, Shield, Smartphone, Zap, ChevronDown,
  Play, UtensilsCrossed, ShoppingBag, TrendingUp, Bell, ClipboardList, Home, User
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
  // Operator session present → offer "Open dashboard" instead of Sign in.
  //
  // 2026-09-28 fix: this used to be `Boolean(mostRecentLiveUserId("operator"))`
  // — "does ANY operator session slot exist in this browser profile". That is
  // a localStorage probe, not an authorization check, so it was true for
  // CUSTOMERS whose browser had an owner login slot left over (reproduced live:
  // a customer signed in on the customer side still saw the owner-only
  // "Open dashboard" button on "/"). It also never re-evaluated, because it
  // ran once in a mount-only effect and did not track the auth session.
  //
  // Owner-only header control. The role check and the "this browser still
  // holds an owner login" check are SEPARATE signals with different jobs:
  //
  //  - `isOwnerHere` is an authorization answer for the identity THIS tab is
  //    authenticated as (user_roles under RLS, the same source RequireRole
  //    uses). Only this may render an owner-only affordance by itself.
  //  - `hasAdoptableOperatorSlot` is a statement about the BROWSER, not the
  //    visitor. It only ever renders an explicit, opt-in "Continue as
  //    owner" control; clicking it performs a deliberate identity switch
  //    that the app then re-validates. It is deliberately NOT shown to
  //    someone already signed in as a different user.
  //
  // Both are gated on `rolesLoaded`, so nothing renders while the role
  // lookup is in flight (which previously let the previous user's roles
  // show through).
  const { isOwnerHere } = useOwnerDashboardEntry();
  const { user } = useAuth();
  const liveStats = useLiveStats();
  const scrolled = useScrolled();

  useEffect(() => {
    document.title = "CafeBoost — Find cafes, earn rewards, skip the queue";
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground transition-smooth overflow-x-clip">
      {/* overflow-x-clip (not hidden): `hidden` makes this div a scroll
          container, which silently BREAKS position:sticky — the header used
          to scroll away. `clip` clips the same way without creating a
          scrollport, so the sticky top bar stays pinned. */}
      <ScrollProgress />
      {/* ==================== HEADER ==================== */}
      <header
        className={`sticky top-0 z-50 bg-background/80 backdrop-blur-md border-b transition-all duration-300 ${
          scrolled ? "border-border/60 shadow-soft" : "border-transparent"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
          <Logo />
          <nav className="hidden md:flex items-center gap-8 text-xs font-bold text-muted-foreground tracking-wide uppercase">
            {/* ScrollToSection bypasses HashRouter so anchor links don't 404 */}
            <ScrollToSection targetId="how" className="hover:text-foreground transition-colors">How it works</ScrollToSection>
            <ScrollToSection targetId="cafes" className="hover:text-foreground transition-colors">Find a cafe</ScrollToSection>
            <Link to="/for-cafes" className="hover:text-foreground transition-colors text-accent">For cafes</Link>
          </nav>
          <div className="flex items-center gap-2">
            {isOwnerHere ? (
              // The customer surface carries NO owner control at all — not
              // "Continue as owner", and not "Open dashboard" either.
              //
              // "Open dashboard" looked conditional but was not: it rendered
              // whenever THIS TAB was the owner, so bouncing between / and
              // /for-cafes put the owner control back on the customer landing
              // every single time (reproduced 6/6). Rendering nothing is the
              // honest state — an operator has no customer account to manage
              // here, and "Sign in" would be a lie for someone already signed
              // in (that is the original "I got turned into a customer" trap).
              // The header's "For cafes" nav item is the operator path.
              null
            ) : user ? (
              // Signed in as a customer: point at their own account rather than
              // offering to sign in again.
              <Link to="/app/profile">
                <Button variant="ghost" size="sm" className="font-bold text-xs">My account</Button>
              </Link>
            ) : (
              // Signed out. The customer surface NEVER offers an owner handoff.
              // A visitor who is not signed in is a customer here, full stop —
              // even when the browser profile happens to hold an owner
              // session. Handing the owner back is an operator-side concern
              // and lives on /for-cafes, where the person is unambiguously
              // on the owner side.
              <Link to="/auth">
                <Button variant="ghost" size="sm" className="font-bold text-xs">Sign in</Button>
              </Link>
            )}
            <Link to="/discover">
              <Button variant="hero" size="sm" className="font-bold text-xs h-9 px-4 rounded-xl">
                Find a cafe
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* ==================== HERO ==================== */}
      <section className="relative overflow-hidden bg-gradient-hero border-b border-border/40">
        {/* Mesh gradient + parallax — same composition as Landing.tsx hero.
            CursorParallax: the wash drifts gently toward the pointer (fine
            pointers only) — the modern-landing touch, transform-only. */}
        <CursorParallax strength={22} className="absolute inset-0 opacity-70">
          <MeshGradient colors={["#FFAE7A", "#FF8B47", "#FF6B2C", "#E54A1A"]} />
        </CursorParallax>
        <HeroParallax />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-12 lg:gap-16 items-center py-16 md:py-24 w-full">
          {/* Left: text + chips — 5 cols (matches owner's 5-col text layout for visual parity) */}
          <StaggerList speed="hero" className="lg:col-span-5 text-left relative z-10">
            <StaggerItem>
              {/* H1 size matches owner's "Increase Repeat Customers" pattern (text-4xl sm:text-5xl lg:text-6xl) */}
              {/* Each line is its own block element with its own TextReveal — no <br /> between
                  TextReveals (that caused layout shift). display:block + leading-[1.05] controls
                  the line rhythm precisely. The middle "next favorite" line uses a simple span
                  (no TextReveal) because the gradient+clip-text combination is fragile when GSAP
                  splits the text into per-word spans. */}
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-foreground leading-[1.05] flex flex-col items-start">
                <TextReveal triggerOnView={false} delay={0.1} y={40} as="span" className="block">
                  Find your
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
              <p className="mt-6 text-sm sm:text-base text-muted-foreground max-w-lg leading-relaxed font-medium">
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
                    className="group inline-flex items-center gap-2 rounded-xl font-bold h-12 px-6 bg-accent text-accent-foreground shadow-soft hover:bg-accent/90 hover:shadow-elegant transition-all"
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
                    <span className="font-bold text-foreground ml-1">{fmtInt(liveStats.completedOrders)}</span>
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
              On mobile: stacks BELOW the text so users can see it.
              HeroScrub adds the scroll-recede choreography around the
              spring entrance. */}
          <HeroScrub className="lg:col-span-7 relative z-10 mt-12 lg:mt-0">
            <CursorParallax strength={9} reverse>
            <motion.div
              className="relative flex justify-center"
              initial={{ opacity: 0, y: 40, scale: 0.95, rotateX: 8 }}
              animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
              transition={{ type: "spring", stiffness: 80, damping: 20, delay: 0.3, mass: 1.2 }}
              style={{ transformPerspective: 1200 }}
            >
            {/* Glowing underlay — STATIC gradient (was infinite framer-motion
                opacity loop, removed for scroll lag fix). */}
            <div
              className="hero-iphone-glow absolute -inset-4 rounded-3xl"
              style={{ opacity: 0.2 }}
            />

            {/* iPhone — no TiltCard wrapper (was heavy useSpring mouse-track).
                Replaced with a tiny CSS transform on hover via parent.
                z-10 (below the float cards' z-20): the mockup root is its own
                stacking context, so its inner notch/status-bar layers (z-30/40)
                can never paint over the floating cards. */}
            <div className="relative z-10">
              <HeroPhoneMockup cafeName={cafes[0]?.name} />
            </div>

            {/* Floating rewards card — desktop only. Card 1: bottom-left
                corner. Spring entrance, then infinite CSS float (GPU).
                Uses POSITIVE left offsets (left-4 sm:left-6) to pull the
                card INTO the iPhone body (the iPhone is centered in
                col-span-7, so negative offsets would push it into empty
                column space). */}
            <motion.div
              className="absolute -bottom-3 left-4 sm:left-6 w-48 hidden sm:block z-30"
              initial={{ opacity: 0, y: 30, rotate: -8, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, rotate: -3, scale: 1 }}
              transition={{ type: "spring", stiffness: 120, damping: 18, delay: 1 }}
            >
              <div className="float-card-1">
                <SurfaceCard
                  glow
                  glowColor="rgba(34, 197, 94, 0.18)"
                  className="p-3 h-20 flex items-center shadow-2xl bg-card/95 border border-border/60"
                >
                  <div className="flex items-center justify-between gap-2 flex-1">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase text-muted-foreground tracking-wider">Rewards</p>
                      <p className="font-bold text-xs text-foreground mt-0.5 whitespace-nowrap">Free Drink Unlocked</p>
                      <p className="text-[10px] font-bold text-success mt-0.5">Gold · Ananya S.</p>
                    </div>
                    <div className="shrink-0 w-7 h-7 rounded-lg bg-success/10 flex items-center justify-center float-icon-pulse">
                      <Gift className="w-3.5 h-3.5 text-success" />
                    </div>
                  </div>
                </SurfaceCard>
              </div>
            </motion.div>

            {/* Floating menu-item card — desktop only. Card 2: top-right
              corner. Spring entrance, then infinite CSS float (GPU).
              Uses POSITIVE right offsets (right-4 sm:right-6) to pull the
              card INTO the iPhone body — the iPhone is centered in
              col-span-7, so negative right offsets would push the card
              out of the column past the iPhone, creating a visible gap. */}
            <motion.div
              className="absolute -top-2 right-4 sm:right-6 w-48 hidden sm:block z-30"
              initial={{ opacity: 0, y: 20, rotate: 5 }}
              animate={{ opacity: 1, y: 0, rotate: 3 }}
              transition={{ type: "spring", stiffness: 120, damping: 18, delay: 1.2 }}
            >
              <div className="float-card-2">
                <SurfaceCard
                  glow
                  glowColor="rgba(255, 120, 73, 0.18)"
                  className="p-3 h-20 flex items-center shadow-2xl bg-card/95 border border-border/60"
                >
                  <div className="flex items-center justify-between gap-2 flex-1">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase text-muted-foreground tracking-wider">In your cart</p>
                      <p className="font-bold text-xs text-foreground mt-0.5 whitespace-nowrap">Iced Latte · Oat Milk</p>
                      <p className="text-[10px] font-bold text-accent mt-0.5">₹220 · Qty 2</p>
                    </div>
                    <div className="shrink-0 w-7 h-7 rounded-lg bg-accent/10 flex items-center justify-center float-icon-pulse">
                      <ShoppingBag className="w-3.5 h-3.5 text-accent" />
                    </div>
                  </div>
                </SurfaceCard>
              </div>
            </motion.div>
            </motion.div>
            </CursorParallax>
          </HeroScrub>
        </div>

        {/* Scroll indicator — LAG FIX: CSS bounce (GPU) instead of framer-motion loop. */}
        <div className="scroll-bounce absolute bottom-6 left-1/2 -translate-x-1/2 text-muted-foreground">
          <ChevronDown className="w-5 h-5" />
        </div>
      </section>

      {/* ==================== LIVE CAFE MARQUEE (real cafes from DB) ==================== */}
      <LiveMarquee speed={30} />

      {/* ==================== PERKS ==================== */}
      <section id="perks" className="py-20 md:py-28 bg-background" data-cv="1">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Parallax speed={0.1}>
            <RevealOnScroll>
              <div className="text-center max-w-2xl mx-auto">
                <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">App Benefits</p>
                <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
                  Everything coffee lovers want
                </h2>
                <p className="mt-4 text-base text-muted-foreground font-medium">
                  From discovery to your first free drink — all in one gorgeous place.
                </p>
              </div>
            </RevealOnScroll>
          </Parallax>
          {/* Editorial hairline matrix — no card boxes. Divided grid, index
              numbers, plain icons: designed typography, not the rounded-card
              template. The accent baseline grows in on hover. */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 mt-14 border-t border-l border-border/60">
            {perks.map((p, i) => (
              <FadeInOnView key={p.title} delay={i * 0.06} y={18} className="h-full">
                <div className="group relative h-full border-b border-r border-border/60 p-7 text-left hover:bg-secondary/40 transition-colors duration-300">
                  <div className="flex items-center justify-between">
                    <p.icon className="w-5 h-5 text-accent" strokeWidth={1.75} />
                    <span className="font-mono-numbers text-[11px] font-bold text-muted-foreground/50 tracking-widest">
                      0{i + 1}
                    </span>
                  </div>
                  <h3 className="mt-5 text-lg font-bold tracking-tight">{p.title}</h3>
                  <p className="mt-2 text-sm text-muted-foreground leading-relaxed font-medium">{p.desc}</p>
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

      {/* ==================== HOW IT WORKS ==================== */}
      <section id="how" className="py-20 md:py-28 bg-secondary/5 border-t border-b border-border/40 relative overflow-hidden" data-cv="1">
        <div className="absolute inset-0 opacity-30">
          <MeshGradient colors={["#FFE4D2", "#FFD0AC", "#F5B889"]} />
        </div>
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealOnScroll>
            <div className="text-center max-w-2xl mx-auto">
              <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">Simple flow</p>
              <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
                Three taps to coffee
              </h2>
              <p className="mt-4 text-base text-muted-foreground font-medium">
                Seriously, that's it. No accounts, no apps to download, no friction.
              </p>
            </div>
          </RevealOnScroll>
          <div className="relative mt-16">
            {/* Connector draws itself between the step badges as the section
                scrolls in. Painted under the badges (badges carry z-10);
                top-10 = badge center (badge is w-20 h-20). The mt-16 lives on
                this wrapper — putting it on the grid would margin-collapse
                through and shift the line's reference frame. */}
            <DrawLine className="absolute left-0 right-0 top-10 h-20 hidden md:block" />
            <div className="grid md:grid-cols-3 gap-6">
            {steps.map((s) => (
              <HowStep key={s.step} s={s} />
            ))}
            </div>
          </div>
          <FadeInOnView delay={0.4} y={16}>
            <div className="mt-14 text-center">
              <Link to="/discover">
                <MagneticButton
                  strength={0.2}
                  className="inline-flex items-center gap-2 font-bold text-sm h-12 px-7 rounded-xl bg-accent text-accent-foreground shadow-soft hover:bg-accent/90 hover:shadow-elegant transition-all"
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
      <section id="cafes" className="py-20 md:py-28 bg-background border-b border-border/40" data-cv="1">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Parallax speed={0.1}>
            <RevealOnScroll>
              <div className="flex flex-col md:flex-row items-end justify-between gap-4 mb-10">
                <div>
                  <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">Featured spots</p>
                  <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
                    Cafes near you
                  </h2>
                </div>
                {/* min-h-11 = 44px: a bare text link measured ~16px tall, below
                    the touch-target minimum on a phone (mobile audit 2026-09-12). */}
                <Link to="/discover" className="inline-flex items-center min-h-11 text-xs font-bold uppercase tracking-wider text-accent hover:underline">
                  View all cafes →
                </Link>
              </div>
            </RevealOnScroll>
          </Parallax>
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
                      <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-accent/15 to-accent/25 border border-accent/15 grid place-items-center text-accent text-xl group-hover:scale-110 group-hover:rotate-3 transition-all duration-300">
                        ☕
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-foreground">{c.name}</h3>
                        <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5 font-medium">
                          <MapPin className="w-3 h-3 text-accent" /> {c.address || "Local Cafe"}
                        </p>
                      </div>
                    </div>
                    <div className="mt-5 flex items-center justify-between">
                      <span className="text-[11px] font-bold bg-accent-soft text-accent px-2 py-0.5 rounded uppercase tracking-wider">
                        Open
                      </span>
                      <Link
                        to={`/app/menu?cafe=${c.slug}`}
                        onClick={() => {
                          // Switch the active cafe BEFORE navigating — the Menu
                          // page renders from useActiveCafe and ignores the
                          // query param; without this the customer gets the
                          // previously-active cafe's menu (2026-09-26 review).
                          setActiveCafe({ id: c.id, slug: c.slug, name: c.name, currency: c.currency ?? null, table: null });
                        }}
                        className="text-xs font-bold uppercase tracking-wider text-accent group-hover:underline"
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
          mode, LIGHT on dark bg in dark mode — i.e. always readable.
          Container width, card style, label margin, counter props all
          match Landing.tsx (#stats) byte-for-byte. */}
      <section className="py-20 md:py-28 bg-muted/40 text-foreground relative overflow-hidden border-y border-border/40" data-cv="1">
        {/* Accent wash drifts slower than the section content (parallax) */}
        <Parallax speed={0.3} className="absolute inset-0">
          <div className="absolute -inset-8 opacity-20" style={{ background: "radial-gradient(ellipse at center, var(--accent), transparent 60%)" }} />
        </Parallax>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
          <FadeInOnView className="text-center max-w-2xl mx-auto mb-12" y={16}>
            <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">By the numbers</p>
            <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
              Built for coffee cities
            </h2>
            <p className="mt-4 text-base text-muted-foreground font-medium">
              From Bangalore to Mumbai — independent cafes and their regulars.
            </p>
          </FadeInOnView>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
            {[
              { label: "Live cafes", value: liveStats.liveCafes },
              { label: "Orders completed", value: liveStats.completedOrders },
              { label: "Coffee lovers", value: liveStats.totalUsers },
              { label: "Cities live", value: liveStats.distinctCities },
            ].map((s, i) => {
              // Reserve 2-digit width visually so 1-digit values ("3", "8")
              // and 2-digit values ("29") occupy the same character cell
              // on mobile 2x2 grid. Uses \u00A0 (nbsp) so it doesn't
              // collapse + tabular-nums for equal digit width.
              const targetWidth = Math.max(2, String(s.value).length);
              // fmtStat: identical below 10K, compacts (1.2K/3.4M) above —
              // raw digits used to break the tile past 5-6 digits.
              const pad = (n: number) =>
                fmtStat(Math.floor(n)).padStart(Math.min(targetWidth, 5), "\u00A0");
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
      <section className="py-20 md:py-28 bg-background" data-cv="1">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <Parallax speed={0.1}>
            <RevealOnScroll>
              <div className="text-center max-w-2xl mx-auto">
                <p className="inline-block kicker text-xs font-bold text-accent uppercase tracking-widest">Customer love</p>
                <h2 className="mt-3 text-3xl md:text-5xl font-bold tracking-tight">
                  Loved by regulars
                </h2>
                <p className="mt-4 text-base text-muted-foreground font-medium">
                  {liveStats.completedOrders > 0 ? (
                    <>{fmtInt(liveStats.completedOrders)} orders completed · {liveStats.liveCafes} live cafes across {liveStats.distinctCities} {liveStats.distinctCities === 1 ? "city" : "cities"}</>
                  ) : (
                    <>Real orders from real cafe regulars</>
                  )}
                </p>
              </div>
            </RevealOnScroll>
          </Parallax>
          {/* Mirrors Landing.tsx testimonials — gap-6 + text-sm italic quote + font-bold name */}
          <div className="grid md:grid-cols-3 gap-6 mt-14">
            {testimonials.map((t, i) => (
              <FadeInOnView key={t.name} delay={i * 0.1} y={24}>
                <SurfaceCard
                  elevation="interactive"
                  className="p-7 text-left flex flex-col justify-between h-full border border-border/60 hover:border-accent/30 transition-all duration-300"
                >
                  <div>
                    <div className="flex gap-1 mb-4">
                      {[...Array(t.rating)].map((_, i) => (
                        <Star key={i} className="w-5 h-5 fill-accent text-accent" />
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

      {/* ==================== FOR OWNERS STRIP ==================== */}
      {/* Simple closing CTA: heading + subtitle + 1 primary button only.
          Theme-aware muted band (bg-muted/40) so it blends with the page in
          BOTH light and dark mode — light cream in light, dark charcoal
          in dark. Matches the /for-cafes pre-footer style. */}
      <section className="relative py-20 md:py-24 bg-muted/40 border-t border-border/40 overflow-hidden">
        <div className="relative max-w-2xl mx-auto px-4 sm:px-6 text-center">
          <h2 className="text-3xl md:text-5xl font-bold tracking-tight text-foreground">
            Run a cafe? Get more regulars.
          </h2>
          <p className="mt-4 text-sm sm:text-base text-muted-foreground max-w-xl mx-auto leading-relaxed">
            CafeBoost gives independent cafes their own ordering app, loyalty program, table reservations, and CRM — for free during early access.
          </p>
          <Link to="/for-cafes" className="inline-block mt-8">
            <MagneticButton
              strength={0.25}
              data-cursor="Owner info"
              className="inline-flex items-center gap-2 font-bold text-sm h-12 px-6 rounded-xl bg-accent text-accent-foreground shadow-soft hover:bg-accent/90 hover:shadow-elegant transition-all"
            >
              CafeBoost for Cafes
              <ArrowRight className="w-4 h-4" />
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

/* ============================================================ */
/* HowStep — scrub-choreographed step. As the connector line     */
/* draws across the section, each badge "charges" (scale +       */
/* brightness snap to full) and its copy rises in — the scroll   */
/* position, not a timer, drives the sequence.                   */
/* ============================================================ */
function HowStep({ s }: { s: (typeof steps)[number] }) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.92", "start 0.58"] });
  const progress = useSpring(scrollYProgress, { stiffness: 90, damping: 22, mass: 0.5 });
  const badgeScale = useTransform(progress, [0, 1], [0.85, 1]);
  const badgeOpacity = useTransform(progress, [0, 1], [0.3, 1]);
  const textOpacity = useTransform(progress, [0, 0.75], [0.2, 1]);
  const textY = useTransform(progress, [0, 1], [14, 0]);

  return (
    <motion.div ref={ref} style={{ opacity: textOpacity, y: textY }} className="text-center">
      <div className="relative inline-block">
        <motion.div
          style={{ scale: badgeScale, opacity: badgeOpacity }}
          className="relative z-10 w-20 h-20 rounded-3xl bg-accent text-accent-foreground font-bold grid place-items-center text-2xl shadow-glow"
        >
          {s.step}
        </motion.div>
      </div>
      <h3 className="mt-6 text-xl font-bold tracking-tight">{s.title}</h3>
      <p className="mt-2 text-sm text-muted-foreground font-medium leading-relaxed max-w-xs mx-auto">{s.desc}</p>
    </motion.div>
  );
}

/* ============================================================ */
/* Hero Phone Mockup — mirrors the REAL Customer Home screen    */
/* (see src/pages/app/Home.tsx). Layout, copy, and components   */
/* mirror the real app so the preview is a faithful replica.    */
/* ============================================================ */
function HeroPhoneMockup({ cafeName }: { cafeName?: string }) {
  /* Faithful replica of src/pages/app/Home.tsx rendered as a static
     preview inside an iPhone shell. Key spec:
     - iPhone: 300×600px (proportional, real iPhone 15 Pro ratio 2.1685,
       a touch wider and shorter than before for better hero balance).
     - NO wifi in status bar (signal + battery only).
     - NO fake loyalty card (Home.tsx has none).
     - 2x2 action tiles: NOT aspect-square. Real Home.tsx uses
       flex flex-col justify-between p-4 h-full with a 44x44 icon
       at top-left + label+sub at bottom-left. Tile ratio ~2.15:1
       (282×131 at desktop width).
     - Welcome: avatar + greeting + h1 + sub (Home.tsx L116-129).
     - Popular list: real list-row pattern (Home.tsx L153-201).
     - Bottom nav: 6-tab floating dock, no home indicator.
     - LAG FIX: no internal framer-motion animations. All transforms
       are CSS-only or static so scroll/render stays at 60fps. */
  return (
    <div
      className="relative mx-auto w-[280px] sm:w-[300px] h-[560px] sm:h-[600px] rounded-[42px] sm:rounded-[46px] p-[3px] shadow-[0_50px_120px_-30px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255,255,255,0.04)_inset]"
      style={{
        // Outer titanium frame — subtle brushed-metal gradient (constant in both modes)
        background:
          "linear-gradient(135deg, #4a4a4a 0%, #2a2a2a 25%, #1a1a1a 50%, #2a2a2a 75%, #4a4a4a 100%)",
      }}
    >
      {/* Middle black bezel — 2px gap visible between titanium and iOS screen */}
      <div className="relative w-full h-full rounded-[38px] sm:rounded-[42px] overflow-hidden bg-black p-[2px]">
        {/* Inner iOS screen — uses bg-card (theme-aware) */}
        <div className="relative w-full h-full rounded-[36px] sm:rounded-[40px] overflow-hidden bg-card">

          {/* Dynamic Island — always BLACK in both light and dark mode (real iOS) */}
          <div className="absolute top-2 left-1/2 -translate-x-1/2 w-[88px] sm:w-[100px] h-[26px] sm:h-[28px] bg-black rounded-full z-40 flex items-center justify-end pr-2">
            <div className="w-1.5 h-1.5 rounded-full bg-[#1a1a1a] ring-1 ring-[#2a2a2a] shadow-[inset_0_0_2px_rgba(0,0,0,0.8)]" />
          </div>

          {/* iOS Status bar — 32px (real iOS 44pt scaled to 280px width).
              Time LEFT, signal bars + battery RIGHT (no wifi). */}
          <div className="absolute top-0 left-0 right-0 h-8 flex justify-between items-end pb-0.5 px-4 sm:px-5 z-30 pointer-events-none">
            <span className="text-[11px] font-semibold text-foreground tracking-[-0.01em] tabular-nums leading-none">9:41</span>
            <div className="flex items-center gap-[4px]">
              {/* Signal — 4 ascending bars (iOS 16+ style) */}
              <svg width="14" height="9" viewBox="0 0 17 11" className="fill-foreground">
                <rect x="0"  y="7"   width="3" height="4"   rx="0.5" />
                <rect x="4.5" y="5"   width="3" height="6"   rx="0.5" />
                <rect x="9"   y="2.5" width="3" height="8.5" rx="0.5" />
                <rect x="13.5" y="0"  width="3" height="11"  rx="0.5" />
              </svg>
              {/* Battery — rounded rect with positive terminal nub, 80% filled */}
              <div className="relative w-[20px] h-[9px] border border-foreground/60 rounded-[2.5px] flex items-center px-[1px]">
                <div className="h-[5.5px] bg-foreground rounded-[1px]" style={{ width: '80%' }} />
                <div className="absolute -right-[2.5px] top-1/2 -translate-y-1/2 w-[1.5px] h-[3.5px] bg-foreground/60 rounded-r-sm" />
              </div>
            </div>
          </div>

          {/* iOS screen content — EXACT mirror of src/pages/app/Home.tsx.
              Scrollable in real app, clipped here for static preview. */}
          <div className="h-full pt-9 sm:pt-10 pb-12 px-3 flex flex-col gap-2.5 overflow-hidden">

            {/* === SECTION 1: Welcome — avatar + greeting (matches Home.tsx L116-129) === */}
            <div className="px-0.5 pt-1 flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-full bg-gradient-accent grid place-items-center text-accent-foreground font-bold text-[12px] shrink-0 shadow-soft">
                A
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-bold text-accent uppercase tracking-wider leading-none">Good afternoon</p>
                <h4 className="text-[13px] font-bold tracking-tight text-foreground leading-tight mt-0.5 truncate">
                  Ananya <span className="inline-block">☕</span>
                </h4>
                <p className="text-[11px] text-muted-foreground font-semibold mt-0.5 leading-snug truncate">
                  Ready for a fresh cup of coffee?
                </p>
              </div>
            </div>

            {/* === SECTION 2: Quick action 2x2 grid (matches Home.tsx L131-151).
                NOT aspect-square — natural height with flex flex-col justify-between
                + p-3 + 32x32 icon at top-left + label+sub at bottom-left.
                Tile ratio is wide-rectangle (2.15:1 at desktop), NOT boxy square. */}
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: "Browse Menu", sub: "Hot coffee & food", icon: UtensilsCrossed },
                { label: "Book Table", sub: "Save a cozy spot", icon: CalendarCheck },
                { label: "Rewards", sub: "Redeem free drinks", icon: Gift },
                { label: "My Orders", sub: "Track live", icon: ShoppingBag },
              ].map((t) => (
                <div key={t.label} className="rounded-xl border border-border/60 bg-card/80 backdrop-blur-sm p-2.5 flex flex-col justify-between text-left h-[64px]">
                  <div className="w-7 h-7 rounded-lg bg-accent-soft border border-accent/15 flex items-center justify-center">
                    <t.icon className="w-3.5 h-3.5 text-accent" />
                  </div>
                  <div>
                    <p className="text-[11px] font-bold text-foreground leading-tight">{t.label}</p>
                    <p className="text-[7px] text-muted-foreground font-semibold mt-px leading-tight">{t.sub}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* === SECTION 3: Popular at {cafe} (matches Home.tsx L153-201).
                Real list-row pattern: 32x32 rounded emoji thumb + name+cat + price + Add. */}
            <div className="space-y-1 flex-1 min-h-0">
              <div className="flex items-center justify-between px-0.5">
                <p className="text-[8.5px] font-bold text-foreground flex items-center gap-1">
                  <Sparkles className="w-2.5 h-2.5 text-accent" /> Popular at {cafeName ?? "your cafe"}
                </p>
                <p className="text-[7px] text-accent font-bold">See Menu</p>
              </div>
              <div className="rounded-xl border border-border/60 bg-card overflow-hidden divide-y divide-border/40">
                {[
                  { name: "Cappuccino", price: "180", emoji: "☕", cat: "Coffee" },
                  { name: "Cold Brew", price: "200", emoji: "☕", cat: "Coffee" },
                  { name: "Almond Croissant", price: "240", emoji: "🥐", cat: "Bakery" },
                ].map((m) => (
                  <div key={m.name} className="flex items-center gap-1.5 px-2 py-1.5">
                    <div className="w-6 h-6 shrink-0 rounded-md bg-gradient-to-br from-accent/15 to-accent/5 border border-accent/20 grid place-items-center text-[11px]">
                      {m.emoji}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-bold text-foreground truncate leading-tight">{m.name}</p>
                      <p className="text-[5px] text-muted-foreground font-semibold uppercase tracking-wider leading-tight mt-px">
                        {m.cat}
                      </p>
                    </div>
                    <span className="font-mono-numbers text-[7.5px] font-bold text-foreground shrink-0">₹{m.price}</span>
                    <span className="text-[5px] font-bold uppercase tracking-wider border border-border/80 rounded px-1 py-px text-foreground shrink-0">Add</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* === iOS Tab Bar (DOCK) — floating pill, no home indicator.
              Solid bg (no backdrop-filter): this sits inside the hero layer
              that transforms every scroll frame, and a backdrop-filter there
              resamples per frame (measured jank); the mockup content behind
              it is static, so a solid pill is visually identical. === */}
          <div className="absolute bottom-2 left-2 right-2 mx-auto bg-card/95 border border-border/70 shadow-[0_8px_24px_-4px_rgba(0,0,0,0.18)] rounded-xl z-30 px-1 py-1">
            <div className="flex justify-around items-end px-0.5">
              {[
                { icon: Home, label: "Home", active: true },
                { icon: UtensilsCrossed, label: "Menu" },
                { icon: CalendarCheck, label: "Book" },
                { icon: Gift, label: "Rewards" },
                { icon: ShoppingBag, label: "Orders" },
                { icon: User, label: "Me" },
              ].map((n) => (
                <button
                  key={n.label}
                  className="flex flex-col items-center gap-[2px] px-0.5 py-0.5 group min-w-[34px]"
                  aria-label={n.label}
                >
                  <n.icon
                    className={`w-[15px] h-[15px] transition-colors ${n.active ? "text-accent" : "text-muted-foreground"}`}
                    strokeWidth={n.active ? 2.25 : 1.75}
                  />
                  <span
                    className={`text-[6.5px] tracking-[-0.01em] ${n.active ? "text-accent font-semibold" : "text-muted-foreground font-medium"}`}
                  >
                    {n.label}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* === Home Indicator (GESTURE BAR) — at very bottom edge of screen.
              96×3.5 (real 134×5 scaled to 280px width). */}
          <div className="absolute bottom-1 left-0 right-0 flex justify-center z-20 pointer-events-none">
            <span className="w-[96px] h-[3.5px] bg-foreground/55 rounded-full" />
          </div>
        </div>
      </div>
    </div>
  );
}
