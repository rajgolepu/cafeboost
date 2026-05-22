import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Logo } from "@/components/Logo";
import { ArrowRight, Coffee, Gift, CalendarCheck, QrCode, Search, Heart, Sparkles, Star, MapPin } from "lucide-react";
import { lazy, Suspense, useEffect, useState, useRef } from "react";

// Lazy-load the heavy @zxing-based scanner
const QrScannerDialog = lazy(() =>
  import("@/components/QrScannerDialog").then((m) => ({ default: m.QrScannerDialog }))
);

const perks = [
  { icon: Gift, title: "Earn Rewards", desc: "Collect stamps and unlock free drinks automatically at your favorite local spots." },
  { icon: CalendarCheck, title: "Smart Reservations", desc: "Book your favorite table in seconds — instant confirmation, zero hassle." },
  { icon: QrCode, title: "Scan & Order", desc: "Order from your table, customize your brew, and pay without waiting for the bill." },
  { icon: Heart, title: "Save Favorites", desc: "Reorder your signature drink and keep your favorite spots just one tap away." },
];

const howItWorks = [
  { step: "1", title: "Discover Nearby", desc: "Find coffee roasters, workspace cafes, and hidden neighborhood spots near you." },
  { step: "2", title: "Browse & Customize", desc: "Check live menus, ingredients, and pricing as a guest with no signup required." },
  { step: "3", title: "Tap to Order", desc: "Check out securely, earn loyalty points, and watch your virtual stamp card fill up." },
];

const mockCafes = [
  { id: "daily-drip", name: "The Daily Drip", area: "Koramangala", rating: "4.9", distance: "0.8 km", tag: "Cozy" },
  { id: "craft-roasters", name: "Craft Coffee Roasters", area: "Jayanagar", rating: "4.8", distance: "1.2 km", tag: "Roastery" },
  { id: "araku", name: "Araku Cafe", area: "Indiranagar", rating: "4.9", distance: "2.4 km", tag: "Premium" },
];

function PhoneMockup() {
  return (
    <div className="w-[280px] h-[550px] rounded-[42px] border-[6px] border-foreground bg-card shadow-2xl relative overflow-hidden mx-auto select-none flex flex-col justify-between font-sans">
      {/* Speaker and Camera notch */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-32 h-5 bg-foreground rounded-b-2xl z-20 flex items-center justify-center">
        <span className="w-12 h-1 bg-muted-foreground/30 rounded-full" />
      </div>

      {/* Screen Content */}
      <div className="flex-1 pt-7 pb-4 px-3 flex flex-col justify-between overflow-y-auto scrollbar-none bg-[#fbf9f6]">
        {/* Status Header */}
        <div className="flex justify-between items-center px-1 text-[10px] font-bold text-muted-foreground">
          <span>12:05</span>
          <div className="flex gap-1 items-center">
            <span className="w-2.5 h-1.5 bg-muted-foreground/60 rounded-xs" />
            <span className="w-2 h-2 rounded-full bg-success/80" />
          </div>
        </div>

        {/* Cafe App Content */}
        <div className="mt-3 flex-1 flex flex-col gap-3.5">
          {/* Header */}
          <div className="flex justify-between items-center text-left">
            <div>
              <p className="text-[10px] text-muted-foreground font-semibold">Welcome back</p>
              <h4 className="text-xs font-black text-foreground">Hey Regular! ☕</h4>
            </div>
            <div className="w-7 h-7 rounded-full bg-accent/20 border border-accent/20 flex items-center justify-center text-[10px] font-bold text-accent">
              KM
            </div>
          </div>

          {/* Virtual Loyalty Pass Card */}
          <div className="rounded-2xl bg-gradient-to-br from-[#2c2621] to-[#1a1614] text-white p-3 shadow-md relative overflow-hidden text-left">
            <div className="absolute top-0 right-0 w-16 h-16 bg-accent/10 rounded-full blur-xl" />
            <div className="flex justify-between items-start">
              <div>
                <p className="text-[8px] font-black uppercase tracking-wider text-accent">The Daily Drip</p>
                <p className="text-[10px] font-bold mt-0.5">Gold Member</p>
              </div>
              <span className="text-[9px] font-black bg-white/10 px-1.5 py-0.5 rounded-full text-white">5/8 Stamps</span>
            </div>

            {/* Stamp Circles */}
            <div className="flex gap-2 mt-4 justify-between">
              {[...Array(6)].map((_, i) => (
                <div
                  key={i}
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[8px] border ${
                    i < 5 ? "border-accent bg-accent/25 text-accent font-bold" : "border-white/10 bg-white/5 text-white/20"
                  }`}
                >
                  ☕
                </div>
              ))}
            </div>
          </div>

          {/* Active Cafe Indicator */}
          <div className="bg-white border border-border/40 rounded-xl p-2.5 shadow-xs flex items-center justify-between text-left">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-success animate-pulse" />
              <div>
                <p className="text-[10px] font-black text-foreground">Current Cafe</p>
                <p className="text-[9px] text-muted-foreground font-medium">The Daily Drip · Table 04</p>
              </div>
            </div>
            <ArrowRight className="w-3 h-3 text-muted-foreground" />
          </div>

          {/* Featured Menu Item */}
          <div className="space-y-1.5 text-left">
            <p className="text-[9px] font-black text-muted-foreground uppercase tracking-wider">Your Favorites</p>
            <div className="bg-white border border-border/40 rounded-xl p-2.5 shadow-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center text-xs">🥤</span>
                <div>
                  <h5 className="text-[10px] font-bold text-foreground leading-tight">Iced Spanish Latte</h5>
                  <p className="text-[9px] text-muted-foreground">₹220 · Triple Shot</p>
                </div>
              </div>
              <button className="w-5 h-5 rounded-full bg-accent text-accent-foreground flex items-center justify-center text-xs font-black shadow-sm">
                +
              </button>
            </div>
          </div>
        </div>

        {/* Floating Navigation Dock */}
        <div className="bg-white/95 border border-border/50 rounded-xl py-1.5 px-3 flex justify-between items-center shadow-md">
          <span className="text-xs text-accent font-bold">🏠</span>
          <span className="text-xs text-muted-foreground font-medium">🔍</span>
          <span className="text-xs text-muted-foreground font-medium">🛍️</span>
          <span className="text-xs text-muted-foreground font-medium">👤</span>
        </div>
      </div>

      {/* Screen Home Indicator Bar */}
      <div className="h-4 flex items-center justify-center bg-card">
        <span className="w-20 h-1 bg-muted-foreground/30 rounded-full" />
      </div>
    </div>
  );
}

export default function CustomerLanding() {
  const [scanOpen, setScanOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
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
    ? mockCafes.filter((c) => c.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : mockCafes;

  return (
    <div className="min-h-screen bg-[#fcfbfa] text-foreground transition-smooth">
      <header className="sticky top-0 z-50 bg-[#fcfbfa]/80 backdrop-blur-md border-b border-border/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
          <Logo />
          <nav className="hidden md:flex items-center gap-8 text-xs font-bold text-muted-foreground tracking-wide uppercase">
            <a href="#perks" className="hover:text-foreground transition-swift">Why CafeBoost</a>
            <a href="#how" className="hover:text-foreground transition-swift">How it works</a>
            <Link to="/for-cafes" className="hover:text-foreground transition-swift text-accent">For cafes</Link>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/auth"><Button variant="ghost" size="sm" className="font-bold text-xs">Sign in</Button></Link>
            <Link to="/discover"><Button variant="hero" size="sm" className="font-bold text-xs h-9 px-4 rounded-xl shadow-glow">Find a cafe</Button></Link>
          </div>
        </div>
      </header>

      {/* HERO */}
      <section className="relative overflow-hidden bg-gradient-hero border-b border-border/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-12 lg:gap-16 items-center py-16 md:py-24">
          <div className="lg:col-span-7 text-left animate-fade-in">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-accent-soft text-accent text-[11px] font-black uppercase tracking-wider mb-6 border border-accent/10">
              <Sparkles className="w-3.5 h-3.5" /> Browse free · sign up when you order
            </div>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-foreground leading-[1.05]">
              Find your next <br className="hidden sm:block" />
              favorite cafe <span className="inline-block">☕</span>
            </h1>
            <p className="mt-6 text-sm sm:text-base text-muted-foreground max-w-xl leading-relaxed font-medium">
              Discover great specialty cafes nearby, book a table, and order ahead. Browse menus and rewards in real-time — create an account when you're ready to place your order.
            </p>

            {/* Interactive Search Overlay Bar */}
            <div className="mt-8 max-w-xl relative" ref={suggestionsRef}>
              <form onSubmit={handleSearchSubmit} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <input
                    type="text"
                    placeholder="Search by cafe name or area..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setShowSuggestions(true);
                    }}
                    onFocus={() => setShowSuggestions(true)}
                    className="w-full pl-11 pr-4 py-3 bg-card border border-border/80 rounded-xl text-xs sm:text-sm font-bold placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent shadow-soft"
                  />
                </div>
                <Button type="button" variant="outline" className="px-4 font-bold text-xs h-[46px] rounded-xl flex gap-1.5 border-border/80" onClick={() => setScanOpen(true)}>
                  <QrCode className="w-4 h-4 text-accent" />
                  <span className="hidden sm:inline">Scan QR</span>
                </Button>
                <Button type="submit" variant="hero" className="font-bold text-xs h-[46px] rounded-xl px-5">
                  Go
                </Button>
              </form>

              {/* Suggestions Dropdown */}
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
                          navigate(`/discover?q=${encodeURIComponent(c.name)}`);
                        }}
                        className="w-full px-4 py-3 hover:bg-muted/30 flex items-center justify-between text-left transition-smooth"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-lg bg-accent-soft flex items-center justify-center text-xs">
                            ☕
                          </div>
                          <div>
                            <p className="text-xs font-bold text-foreground">{c.name}</p>
                            <p className="text-[10px] text-muted-foreground flex items-center gap-1 mt-0.5">
                              <MapPin className="w-3 h-3 text-accent" /> {c.area}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[9px] font-black bg-accent-soft text-accent px-1.5 py-0.5 rounded">
                            {c.tag}
                          </span>
                          <span className="text-[10px] text-muted-foreground font-semibold">
                            {c.distance}
                          </span>
                        </div>
                      </button>
                    ))
                  ) : (
                    <div className="px-4 py-4 text-xs font-medium text-muted-foreground text-center">
                      No cafes found for "{searchQuery}"
                    </div>
                  )}
                </div>
              )}
            </div>

            {scanOpen && (
              <Suspense fallback={null}>
                <QrScannerDialog open={scanOpen} onOpenChange={setScanOpen} />
              </Suspense>
            )}

            <div className="mt-8 flex items-center gap-6 text-xs text-muted-foreground font-semibold">
              <div className="flex items-center gap-1.5">
                <div className="flex">
                  {[...Array(5)].map((_, i) => <Star key={i} className="w-3.5 h-3.5 fill-accent text-accent" />)}
                </div>
                <span className="font-bold text-foreground">New Platform Launch</span> — 20+ partner spots active
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 relative animate-fade-in" style={{ animationDelay: "120ms" }}>
            {/* Glowing background underlay */}
            <div className="absolute -inset-4 bg-gradient-accent rounded-3xl blur-3xl opacity-10" />

            {/* Layered CSS B2C App Phone Mockup */}
            <PhoneMockup />
          </div>
        </div>
      </section>

      {/* PERKS */}
      <section id="perks" className="py-20 bg-[#fcfbfa]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-xs font-black text-accent uppercase tracking-widest">App Benefits</p>
            <h2 className="mt-3 font-display text-3xl sm:text-4xl font-extrabold tracking-tight">Everything coffee lovers want</h2>
            <p className="mt-3 text-sm text-muted-foreground font-medium">From discovery to your first reward — all in one gorgeous place.</p>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6 mt-14">
            {perks.map((p) => (
              <SurfaceCard key={p.title} elevation="interactive" className="p-6 text-left flex flex-col justify-between h-full group transition-smooth">
                <div>
                  <div className="w-12 h-12 rounded-xl bg-accent-soft grid place-items-center text-accent group-hover:scale-105 duration-200 transition-transform">
                    <p.icon className="w-5 h-5" />
                  </div>
                  <h3 className="mt-5 font-display text-lg font-extrabold tracking-tight">{p.title}</h3>
                  <p className="mt-2 text-xs sm:text-sm text-muted-foreground leading-relaxed font-semibold">{p.desc}</p>
                </div>
              </SurfaceCard>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section id="how" className="py-20 bg-secondary/10 border-t border-b border-border/40">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-xs font-black text-accent uppercase tracking-widest">Simple flow</p>
            <h2 className="mt-3 font-display text-3xl sm:text-4xl font-extrabold tracking-tight">Three taps to coffee</h2>
            <p className="mt-3 text-sm text-muted-foreground font-medium">Seriously, that's it.</p>
          </div>
          <div className="grid md:grid-cols-3 gap-8 mt-14">
            {howItWorks.map((s) => (
              <div key={s.step} className="text-center group">
                <div className="w-12 h-12 rounded-full bg-accent text-accent-foreground font-black grid place-items-center mx-auto text-sm group-hover:scale-105 duration-200 transition-transform shadow-glow">
                  {s.step}
                </div>
                <h3 className="mt-5 font-display text-lg font-extrabold tracking-tight">{s.title}</h3>
                <p className="mt-2 text-xs sm:text-sm text-muted-foreground font-semibold leading-relaxed max-w-xs mx-auto">{s.desc}</p>
              </div>
            ))}
          </div>
          <div className="mt-14 text-center">
            <Link to="/discover">
              <Button variant="hero" size="lg" className="gap-2 font-bold text-xs h-11 px-5 rounded-xl shadow-glow">
                <Coffee className="w-4 h-4" /> Browse Cafes Near Me
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* FOR OWNERS STRIP */}
      <section className="py-14 bg-[#2c2621] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="text-left">
            <h3 className="font-display text-2xl font-black tracking-tight">Do you run a cafe?</h3>
            <p className="text-accent/80 font-bold text-xs sm:text-sm mt-1">Get more regulars and automate table orders with CafeBoost for cafes.</p>
          </div>
          <Link to="/for-cafes">
            <Button variant="hero" size="lg" className="gap-2 font-bold text-xs h-11 px-5 rounded-xl">
              For Cafe Owners <ArrowRight className="w-4 h-4" />
            </Button>
          </Link>
        </div>
      </section>

      <footer className="py-10 border-t border-border text-center text-xs text-muted-foreground font-semibold">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p>© 2026 CafeBoost. All rights reserved.</p>
          <div className="flex gap-6 items-center">
            <Link to="/for-cafes" className="hover:text-foreground transition-swift">For Cafes</Link>
            <span>·</span>
            <Link to="/auth" className="hover:text-foreground transition-swift">Sign In</Link>
            <span>·</span>
            <a href="mailto:hello@cafeboost.app" className="hover:text-foreground transition-swift">Contact</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
