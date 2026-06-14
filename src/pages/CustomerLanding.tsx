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
import { Marquee } from "@/components/Marquee";
import { MeshGradient } from "@/components/MeshGradient";
import { supabase } from "@/integrations/supabase/client";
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
  ArrowRight, Coffee, Gift, CalendarCheck, QrCode, Search, Heart,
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

const stats = [
  { label: "Cafes on platform", value: 42, suffix: "+" },
  { label: "Customer stamps earned", value: 12400, suffix: "" },
  { label: "Tables booked this month", value: 890, suffix: "" },
  { label: "Average wait reduction", value: 18, suffix: "min" },
];

const marqueeCafes = [
  "Bean There", "The Daily Drip", "Espresso Lane", "Brew House", "Faze Coffee",
  "Third Wave", "Cup & Saucer", "Roast Co.", "Aroma Lab", "Mocha Mama",
  "Grind House", "Steam Room", "Doppio", "Pour Decisions",
];

export default function CustomerLanding() {
  const [searchQuery, setSearchQuery] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [cafes, setCafes] = useState<Array<{id: string; name: string; slug: string; address: string | null}>>([]);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    document.title = "CafeBoost — Find cafes, earn rewards, skip the queue";

    const handleClickOutside = (event: MouseEvent) => {
      if (suggestionsRef.current && !suggestionsRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    void supabase.from("cafes_safe").select("id, name, slug, address").limit(6).then(({data}) => {
      if (data) setCafes(data as unknown as Array<{id: string; name: string; slug: string; address: string | null}>);
    });
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/discover?q=${encodeURIComponent(searchQuery)}`);
    } else {
      navigate("/discover");
    }
  };

  const filteredCafes = searchQuery
    ? cafes.filter((c) => c.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : cafes;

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
          {/* Left: text + search — staggered entrance on mount (this IS the hero) */}
          <StaggerList speed="hero" className="lg:col-span-7 text-left relative z-10">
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
              <h1 className="font-display text-5xl sm:text-6xl lg:text-7xl font-extrabold tracking-tighter text-foreground leading-[0.95]">
                <TextReveal triggerOnView={false} delay={0.1} y={40}>Find your</TextReveal>
                <br />
                <TextReveal triggerOnView={false} delay={0.2} y={40}>
                  <span className="relative inline-block">
                    <span className="absolute inset-0 bg-gradient-to-r from-accent via-orange-500 to-amber-500 blur-2xl opacity-40" aria-hidden="true" />
                    <span className="relative bg-gradient-to-r from-accent via-orange-500 to-amber-500 bg-clip-text text-transparent">
                      next favorite
                    </span>
                  </span>
                </TextReveal>
                <br />
                <TextReveal triggerOnView={false} delay={0.3} y={40}>cafe</TextReveal>{" "}
                <motion.span
                  className="inline-block"
                  animate={{ rotate: [0, -10, 10, -10, 0] }}
                  transition={{ duration: 2, repeat: Infinity, repeatDelay: 3, ease: "easeInOut" }}
                >☕</motion.span>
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
              {/* Search — wraps in z-20 so it stays above the phone glow on mobile.
                  Mobile layout: stacked column (full-width input, full-width Go button) — no cramping.
                  Desktop layout: side-by-side input + compact Go button. */}
              <div className="mt-8 max-w-xl relative z-20" ref={suggestionsRef}>
                <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Search by cafe name or area..."
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setShowSuggestions(true);
                      }}
                      onFocus={() => setShowSuggestions(true)}
                      className="w-full pl-11 pr-4 py-3.5 bg-card border border-border/80 rounded-xl text-sm font-bold placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent shadow-soft"
                    />
                  </div>
                  {/* Mobile: full-width Go with text. Desktop: just arrow icon to save space. */}
                  <MagneticButton
                    type="submit"
                    strength={0.2}
                    aria-label="Find cafe"
                    className="font-bold text-sm h-[50px] rounded-xl shadow-glow bg-gradient-accent text-accent-foreground shrink-0 inline-flex items-center justify-center gap-2 px-6"
                    data-cursor="Find cafe"
                  >
                    <Search className="w-4 h-4 sm:hidden" />
                    <ArrowRight className="w-4 h-4 hidden sm:block" />
                    <span className="sm:hidden">Find a cafe</span>
                  </MagneticButton>
                </form>

                {showSuggestions && (
                  <div className="absolute top-full left-0 right-0 mt-2 bg-card/95 border border-border/80 rounded-xl shadow-elegant z-50 overflow-hidden divide-y divide-border/30 backdrop-blur-md">
                    <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest px-4 py-2.5 bg-muted/20 text-left">
                      Popular Spots Near You
                    </p>
                    {filteredCafes.length > 0 ? (
                      filteredCafes.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setSearchQuery(c.name);
                            setShowSuggestions(false);
                            navigate(`/app/menu?cafe=${c.slug}`);
                          }}
                          className="w-full px-4 py-3 hover:bg-muted/30 flex items-center justify-between text-left transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-lg bg-accent-soft flex items-center justify-center text-sm">☕</div>
                            <div>
                              <p className="text-sm font-bold text-foreground">{c.name}</p>
                              <p className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                                <MapPin className="w-3 h-3 text-accent" /> {c.address || "Local Cafe"}
                              </p>
                            </div>
                          </div>
                          <span className="text-[9px] font-black bg-accent-soft text-accent px-2 py-0.5 rounded uppercase tracking-wider">
                            Open
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="px-4 py-4 text-xs font-medium text-muted-foreground text-center">
                        No cafes found for "{searchQuery}" — <Link to="/discover" className="text-accent font-bold underline">browse all</Link>
                      </div>
                    )}
                  </div>
                )}

                {/* Secondary CTA — matches owner landing's "Watch Demo" pattern */}
                <div className="mt-4 flex items-center gap-4">
                  <Link
                    to="/discover"
                    className="group inline-flex items-center gap-1.5 text-sm font-bold text-foreground hover:text-accent transition-colors"
                  >
                    Or browse all cafes
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                  </Link>
                  <span className="text-border/60">·</span>
                  <Link
                    to="/auth?mode=signin"
                    className="text-sm font-bold text-muted-foreground hover:text-foreground transition-colors"
                  >
                    Sign in
                  </Link>
                </div>
              </div>
            </StaggerItem>

            <StaggerItem>
              {/* Trust strip — animated star entrance matching Landing.tsx */}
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
                  <span className="font-bold text-foreground ml-1">4.9</span>
                  <span>from 2,400+ orders</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-success" />
                  <span>No card needed to browse</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-accent" />
                  <span>Live in 42+ cities</span>
                </div>
              </div>
            </StaggerItem>
          </StaggerList>

          {/* Right: phone mockup with floating cards — same composition as Landing.tsx hero */}
          <motion.div
            className="lg:col-span-5 relative z-10 hidden md:block"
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

            <TiltCard maxTilt={5}>
              <HeroPhoneMockup />
            </TiltCard>

            {/* Floating rewards card — single motion wrapper for entrance + float */}
            <motion.div
              className="absolute -bottom-6 -left-4 sm:-left-8 w-52 hidden md:block z-20"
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

            {/* Floating menu-item card — second visual element adds density like owner's two floating cards */}
            <motion.div
              className="absolute top-1/3 -right-2 sm:-right-8 w-56 hidden md:block z-20"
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

      {/* ==================== CAFE MARQUEE ==================== */}
      <section className="bg-foreground text-background py-4 border-b border-background/10 overflow-hidden">
        <Marquee speed={30} className="opacity-80">
          {marqueeCafes.map((c) => (
            <span key={c} className="text-sm font-bold tracking-wide uppercase flex items-center gap-3 px-6">
              ☕ {c}
            </span>
          ))}
        </Marquee>
      </section>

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
          {/* FadeInOnView fires per-card on scroll (same pattern as owner landing's bento features) */}
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-5 mt-14">
            {perks.map((p, i) => (
              <FadeInOnView key={p.title} delay={i * 0.08} y={28}>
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
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {(cafes.length > 0 ? cafes : [
              { id: "demo-1", name: "Bean There", slug: "bean-there", address: "Indiranagar, Bangalore" },
              { id: "demo-2", name: "The Daily Drip", slug: "the-daily-drip", address: "Koramangala, Bangalore" },
              { id: "demo-3", name: "Espresso Lane", slug: "espresso-lane", address: "Bandra, Mumbai" },
            ]).slice(0, 3).map((c, i) => (
              <FadeInOnView key={c.id} delay={i * 0.1} y={24}>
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
              </FadeInOnView>
            ))}
          </div>
        </div>
      </section>

      {/* ==================== LIVE STATS ==================== */}
      <section className="py-20 md:py-28 bg-foreground text-background relative overflow-hidden">
        <div className="absolute inset-0 opacity-20">
          <MeshGradient colors={["#FF6B2C", "#E54A1A", "#BF360C"]} />
        </div>
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <p className="text-xs font-black text-accent uppercase tracking-widest">By the numbers</p>
            <h2 className="mt-3 font-display text-4xl sm:text-5xl font-extrabold tracking-tight">
              Built for coffee cities
            </h2>
            <p className="mt-4 text-base text-background/70 font-medium">
              From Bangalore to Mumbai — independent cafes and their regulars.
            </p>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
            {stats.map((s) => (
              <FadeInOnView key={s.label} y={20}>
                <div className="text-center p-6 rounded-2xl bg-background/5 backdrop-blur-sm border border-background/10">
                  <p className="font-display text-5xl sm:text-6xl font-extrabold tracking-tighter text-background">
                    <AnimatedCounter value={s.value} />{s.suffix}
                  </p>
                  <p className="mt-2 text-xs font-bold text-background/70 uppercase tracking-wider">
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
                2,400+ verified customer reviews · 4.9 average rating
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
                  <div className="flex gap-0.5 mb-4">
                    {[...Array(t.rating)].map((_, i) => (
                      <Star key={i} className="w-4 h-4 fill-accent text-accent" />
                    ))}
                  </div>
                  <p className="text-base text-foreground font-medium leading-relaxed flex-1">
                    "{t.quote}"
                  </p>
                  <div className="mt-6 pt-4 border-t border-border/40">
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
      <section className="relative py-16 md:py-20 bg-foreground text-white overflow-hidden">
        <div className="absolute inset-0 opacity-40">
          <MeshGradient colors={["#FF6B2C", "#E54A1A", "#2C1810"]} />
        </div>
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-8">
          <div className="text-left flex-1">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent/20 text-accent text-[10px] font-black uppercase tracking-widest mb-4 border border-accent/20">
              <Users className="w-3 h-3" /> For Cafe Owners
            </div>
            <h3 className="font-display text-3xl sm:text-4xl font-black tracking-tight">
              Run a cafe? Get more regulars.
            </h3>
            <p className="text-white/70 font-medium text-sm sm:text-base mt-2 max-w-2xl">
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
      <footer className="py-14 bg-background border-t border-border/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-10">
            <div className="col-span-2 md:col-span-1">
              <Logo />
              <p className="mt-4 text-xs text-muted-foreground font-medium leading-relaxed max-w-xs">
                The loyalty and ordering app for specialty coffee. Built for regulars, loved by independent cafes.
              </p>
            </div>
            <div>
              <p className="font-bold text-xs uppercase tracking-wider text-foreground mb-4">Product</p>
              <ul className="space-y-2.5 text-xs text-muted-foreground font-medium">
                <li><ScrollToSection targetId="how" className="hover:text-foreground transition-colors">How it works</ScrollToSection></li>
                <li><Link to="/discover" className="hover:text-foreground transition-colors">Find a cafe</Link></li>
                <li><Link to="/auth" className="hover:text-foreground transition-colors">Sign in</Link></li>
                <li><ScrollToSection targetId="perks" className="hover:text-foreground transition-colors">Features</ScrollToSection></li>
              </ul>
            </div>
            <div>
              <p className="font-bold text-xs uppercase tracking-wider text-foreground mb-4">For Cafes</p>
              <ul className="space-y-2.5 text-xs text-muted-foreground font-medium">
                <li><Link to="/for-cafes" className="hover:text-foreground transition-colors">CafeBoost for cafes</Link></li>
                <li><Link to="/for-cafes/auth" className="hover:text-foreground transition-colors">Cafe sign in</Link></li>
                <li><a href="mailto:hello@cafeboost.app" className="hover:text-foreground transition-colors">Get in touch</a></li>
              </ul>
            </div>
            <div>
              <p className="font-bold text-xs uppercase tracking-wider text-foreground mb-4">Company</p>
              <ul className="space-y-2.5 text-xs text-muted-foreground font-medium">
                <li><a href="#" className="hover:text-foreground transition-colors">About</a></li>
                <li><a href="mailto:hello@cafeboost.app" className="hover:text-foreground transition-colors">Contact</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Privacy</a></li>
                <li><a href="#" className="hover:text-foreground transition-colors">Terms</a></li>
              </ul>
            </div>
          </div>
          <div className="mt-10 pt-6 border-t border-border/40 flex flex-col sm:flex-row items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground font-semibold">© 2026 CafeBoost. All rights reserved.</p>
            <p className="text-xs text-muted-foreground font-semibold flex items-center gap-1.5">
              <Coffee className="w-3 h-3 text-accent" /> Made with care for independent cafes
            </p>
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
  return (
    <div className="relative mx-auto w-[280px] sm:w-[300px] h-[580px] sm:h-[620px] rounded-[40px] sm:rounded-[44px] border-[6px] border-foreground bg-card shadow-2xl overflow-hidden select-none font-sans">
      {/* Notch */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-32 sm:w-36 h-6 bg-foreground rounded-b-2xl z-20" />

      <div className="h-full pt-8 pb-5 px-3 flex flex-col gap-2 overflow-hidden bg-gradient-to-b from-[#fbf9f6] to-[#f3ebde]">
        {/* Status bar */}
        <div className="flex justify-between items-center px-1.5 text-[10px] font-bold text-muted-foreground">
          <span>12:05</span>
          <div className="flex gap-1 items-center">
            <span className="w-3 h-1.5 bg-muted-foreground/60 rounded-sm" />
            <span className="w-2 h-2 rounded-full bg-success/80" />
          </div>
        </div>

        {/* Greeting — matches Home.tsx "Good morning" + avatar (KM in real app) */}
        <div className="flex justify-between items-center mt-0.5">
          <div>
            <p className="text-[10px] text-muted-foreground font-semibold">Good morning</p>
            <h4 className="text-sm font-display font-black text-foreground mt-0.5">Hey, Kavya ☕</h4>
          </div>
          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-accent to-amber-500 text-accent-foreground flex items-center justify-center text-[11px] font-black border-2 border-white shadow-md">
            KM
          </div>
        </div>

        {/* Apple Wallet Style Virtual Cafe Pass — uses brand bg-gradient-accent
            (orange→deep-orange) + decorative circles, points, visits, Scan Pass.
            Mirrors Home.tsx lines 113-156 exactly. */}
        <div className="rounded-2xl bg-gradient-accent text-white p-3 shadow-xl relative overflow-hidden h-[88px] flex flex-col justify-between">
          <div className="absolute -right-8 -bottom-8 w-32 h-32 bg-white/5 rounded-full border border-white/10" />
          <div className="absolute right-12 bottom-6 w-20 h-20 bg-white/5 rounded-full border border-white/10" />
          <div className="relative flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-white" />
            <span className="text-[9px] font-black tracking-widest uppercase text-white/95">
              Bean There Rewards
            </span>
          </div>
          <div className="relative flex items-end justify-between">
            <div>
              <p className="text-[8px] font-black uppercase text-white/80 tracking-wider">Points</p>
              <p className="font-mono-numbers text-xl font-extrabold tracking-tighter leading-none mt-0.5">128</p>
            </div>
            <div className="text-right">
              <p className="text-[8px] font-black uppercase text-white/80 tracking-wider">Visits</p>
              <p className="font-mono-numbers text-xl font-extrabold tracking-tighter leading-none mt-0.5">14</p>
            </div>
            <button className="bg-white text-accent rounded-md h-5 px-2 text-[8px] font-black tracking-wider uppercase shadow-sm">
              Scan
            </button>
          </div>
        </div>

        {/* Quick action grid — 2x2 (matches Home.tsx Quick Action Navigation Grid) */}
        <div className="grid grid-cols-2 gap-1.5">
          {[
            { label: "Menu", sub: "Hot coffee", icon: UtensilsCrossed },
            { label: "Book", sub: "Reserve", icon: CalendarCheck },
            { label: "Rewards", sub: "Free drinks", icon: Gift },
            { label: "Orders", sub: "Live prep", icon: ClipboardList },
          ].map((q) => (
            <div
              key={q.label}
              className="bg-white border border-border/40 rounded-lg p-1.5 flex items-center gap-1.5 shadow-xs"
            >
              <div className="w-6 h-6 rounded-md bg-accent/10 grid place-items-center shrink-0">
                <q.icon className="w-3 h-3 text-accent" />
              </div>
              <div className="min-w-0">
                <p className="text-[9px] font-extrabold text-foreground leading-tight truncate">{q.label}</p>
                <p className="text-[7px] text-muted-foreground font-semibold leading-tight truncate">{q.sub}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Customer Favorites — 2 items in 2-col grid (matches Home.tsx) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <p className="text-[8px] font-black text-muted-foreground uppercase tracking-wider">⭐ Favorites</p>
            <p className="text-[7px] font-bold text-accent">View All</p>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {[
              { name: "Iced Latte", price: "₹220", emoji: "🥤" },
              { name: "Cappuccino", price: "₹180", emoji: "☕" },
            ].map((f) => (
              <div
                key={f.name}
                className="bg-white border border-border/40 rounded-lg p-1.5 shadow-xs"
              >
                <span className="w-5 h-5 rounded-md bg-accent/10 grid place-items-center text-[10px] block mb-1">{f.emoji}</span>
                <p className="text-[8px] font-extrabold text-foreground leading-tight truncate">{f.name}</p>
                <p className="text-[7px] text-muted-foreground font-bold mt-0.5">{f.price}</p>
                <button className="mt-1 w-full h-4 rounded-md bg-accent text-accent-foreground text-[8px] font-black uppercase">
                  + Add
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Recent Order — adds the missing Order History strip from real Home.tsx */}
        <div className="space-y-1">
          <p className="text-[8px] font-black text-muted-foreground uppercase tracking-wider">Recent</p>
          <div className="bg-white border border-border/40 rounded-lg p-1.5 flex items-center justify-between shadow-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-5 h-5 rounded-md bg-accent/10 grid place-items-center shrink-0">
                <ShoppingBag className="w-2.5 h-2.5 text-accent" />
              </div>
              <div className="min-w-0">
                <p className="text-[8px] font-extrabold text-foreground leading-tight truncate">Espresso × 2</p>
                <p className="text-[7px] text-muted-foreground font-medium">Yesterday · ₹240</p>
              </div>
            </div>
            <span className="text-[7px] font-black bg-success/15 text-success px-1.5 py-0.5 rounded uppercase tracking-wider shrink-0">
              ✓ Done
            </span>
          </div>
        </div>

        {/* Bottom dock — matches real CustomerLayout bottom nav (icon + label) */}
        <div className="mt-auto bg-white/95 border border-border/50 rounded-2xl py-1.5 px-3 flex justify-between items-center shadow-lg backdrop-blur-md">
          {[
            { icon: Home, label: "Home", active: true },
            { icon: Search, label: "Find" },
            { icon: UtensilsCrossed, label: "Menu" },
            { icon: ShoppingBag, label: "Orders" },
            { icon: User, label: "Me" },
          ].map((n) => (
            <div key={n.label} className="flex flex-col items-center gap-0.5">
              <n.icon className={`w-3.5 h-3.5 ${n.active ? "text-accent" : "text-muted-foreground"}`} />
              <span className={`text-[7px] font-black uppercase ${n.active ? "text-accent" : "text-muted-foreground"}`}>
                {n.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Home indicator */}
      <div className="h-5 flex items-center justify-center bg-card">
        <span className="w-24 h-1 bg-muted-foreground/30 rounded-full" />
      </div>
    </div>
  );
}
