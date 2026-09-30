/**
 * CustomerBook — v2: smart booking flow inspired by OpenTable / Resy / Tock.
 *
 * Flow: date → party size → time slot grid (grouped, popularity, scarcity,
 *       quiet hour) → table-type chips → table picker → occasion + request
 *       chips → notes → submit. Includes:
 *   - Smart time-slot grid grouped by Breakfast / Lunch / Afternoon / Dinner
 *     with "Most booked" + "Quiet hour" badges
 *   - Scarcity only on slots with < 3 tables remaining (peak signal)
 *   - Table-type chip filter (Window / Quiet / Center / Group / No preference)
 *   - One-tap rebook for return customers at this cafe
 *   - Party-size smart table recommender (best fit badge)
 *   - Occasion + request chips → structured data stored in bookings table
 *   - Auto-waitlist when slot is full
 *   - No-show policy inline (cafe-configurable)
 *   - Confirmation page with pre-order + share + modify CTAs
 *   - Direct onClick on the submit button (works around browser-MCP bug
 *     where type=submit on form didn't fire in some envs)
 */
import { trackAsUser } from "@/lib/analytics";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/PageHeader";
import { realName } from "@/lib/profileDisplay";
import { NoCafeSelected } from "@/components/NoCafeSelected";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import {
  Loader2, CalendarCheck, AlertCircle, Users, Minus, Plus, CalendarPlus,
  Navigation, Copy, Check, MapPin, Coffee, Clock, Sparkles, Sun, Moon,
  Sunrise, Sunset, Volume2, VolumeX, Crown, Star, Heart, Briefcase,
  Laptop, Baby, AccessibilityIcon, Share2, RefreshCcw, X, Armchair,
} from "lucide-react";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { localDateStr } from "@/lib/date";
import { createBooking, validateAgainstOpeningHours } from "@/services/bookingService";

type DayHours = { open: string; close: string; closed?: boolean };
type OpeningHours = Partial<Record<string, DayHours>>;

const PHONE_RE = /^[6-9]\d{9}$/;

const OCCASIONS = [
  { value: "just_dining",   label: "Just dining",  icon: Coffee },
  { value: "birthday",      label: "Birthday",     icon: Cake },
  { value: "date_night",    label: "Date night",   icon: Heart },
  { value: "anniversary",   label: "Anniversary",  icon: Star },
  { value: "business",      label: "Business",     icon: Briefcase },
  { value: "remote_work",   label: "Remote work",  icon: Laptop },
  { value: "friends",       label: "Friends",      icon: Users },
] as const;

const REQUESTS = [
  { value: "highchair",           label: "High chair",       icon: Baby },
  { value: "wheelchair_access",   label: "Wheelchair access",icon: AccessibilityIcon },
  { value: "outlet_nearby",       label: "Outlet nearby",    icon: Volume2 },
  { value: "quiet_area",          label: "Quiet area",       icon: VolumeX },
  { value: "celebration_cake",    label: "Bringing cake",    icon: Cake },
  { value: "allergies",           label: "Allergies",        icon: AlertCircle },
] as const;

const TABLE_TYPE_CHIPS = [
  { value: "any",       label: "No preference",     icon: Sparkles },
  { value: "window",    label: "Window seat",       icon: Sun },
  { value: "quiet",     label: "Quiet corner",      icon: VolumeX },
  { value: "outlet",    label: "Outlet nearby",     icon: Volume2 },
  { value: "booth",     label: "Booth",             icon: Crown },
  { value: "group",     label: "Group table",       icon: Users },
  { value: "patio",     label: "Outdoor / Patio",   icon: Sunrise },
  { value: "bar",       label: "Bar seating",       icon: Coffee },
] as const;

const TABLE_TYPE_KEYWORDS: Record<string, string[]> = {
  window:    ["window", "front"],
  quiet:     ["quiet", "corner", "cozy", "private"],
  outlet:    ["outlet", "laptop", "work"],
  booth:     ["booth"],
  group:     ["group", "large", "big"],
  patio:     ["patio", "outdoor", "garden", "terrace"],
  bar:       ["bar", "counter", "high"],
};

type Slot = {
  time_slot: string;
  total_tables: number;
  available_tables: number;
  remaining_seats: number;
  is_quiet_hour: boolean;
  is_popular: boolean;
};

type AvailableTable = {
  table_id: string;
  table_number: string;
  table_name: string | null;
  seats: number;
  location_description: string | null;
  table_tags?: string[] | null;
};

type ReturnHint = {
  partySize: number;
  time: string;
  tableNo: string | null;
  date: string;
};

type Confirmation = {
  bookingId: string;
  code: string;
  cafeName: string;
  cafeAddress: string | null;
  cafeSlug: string;
  occasion: string | null;
  tableNo: string | null;
};

type WaitlistConfirm = {
  bookingId: string;
  pos: number;
  estimated: number;
} | null;

function mealPeriod(time: string): "breakfast" | "lunch" | "afternoon" | "dinner" | "late" {
  const [h] = time.split(":").map(Number);
  if (h < 11) return "breakfast";
  if (h < 15) return "lunch";
  if (h < 18) return "afternoon";
  if (h < 22) return "dinner";
  return "late";
}

const MEAL_LABEL: Record<string, string> = {
  breakfast: "Breakfast", lunch: "Lunch", afternoon: "Afternoon", dinner: "Dinner", late: "Late night",
};
const MEAL_ICON: Record<string, typeof Sunrise> = {
  breakfast: Sunrise, lunch: Sun, afternoon: Sunset, dinner: Moon, late: Moon,
};

function Cake({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8" />
      <path d="M4 16h16" />
      <path d="M4 21h16" />
      <path d="M12 11v-1" />
      <path d="M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />
    </svg>
  );
}

function tableMatchesType(t: AvailableTable, type: string): boolean {
  if (type === "any") return true;
  const haystack = `${t.table_name ?? ""} ${t.location_description ?? ""} ${(t.table_tags ?? []).join(" ")}`.toLowerCase();
  const keywords = TABLE_TYPE_KEYWORDS[type] ?? [];
  return keywords.some(kw => haystack.includes(kw));
}

function tableTypeBadges(t: AvailableTable): string[] {
  const tags: string[] = [];
  const text = `${t.table_name ?? ""} ${t.location_description ?? ""}`.toLowerCase();
  if (text.includes("window")) tags.push("Window");
  if (text.includes("quiet") || text.includes("cozy") || text.includes("corner")) tags.push("Quiet");
  if (text.includes("outlet") || text.includes("laptop")) tags.push("Outlet");
  if (text.includes("booth")) tags.push("Booth");
  if (text.includes("group") || text.includes("large")) tags.push("Group");
  if (text.includes("patio") || text.includes("outdoor")) tags.push("Patio");
  if (text.includes("bar") || text.includes("counter")) tags.push("Bar");
  if (text.includes("center") || text.includes("middle")) tags.push("Center");
  return tags;
}

function formatOccasion(occ: string | null | undefined): string {
  if (!occ) return "";
  return OCCASIONS.find(o => o.value === occ)?.label ?? occ;
}

export default function CustomerBook() {
  const cafe = useActiveCafe();
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Today in the user's local timezone (NOT UTC). For single-region deploys
  // this is also the cafe's local day. Multi-region would require cafe.timezone.
  const today = localDateStr();

  const [date, setDate] = useState(today);
  const [time, setTime] = useState<string>("");
  const [persons, setPersons] = useState(2);
  const [notes, setNotes] = useState("");
  const [name, setName] = useState(realName(profile?.full_name, profile?.phone) ?? "");
  const [phone, setPhone] = useState((profile?.phone ?? "").replace(/\D/g, "").slice(-10));
  // Rebook hints (from the Bookings page) + profile prefill both resolve
  // AFTER first render on cold starts — apply each exactly once.
  const seededProfile = useRef(false);
  const appliedRebook = useRef(false);
  useEffect(() => {
    const rebook = (location.state as { rebook?: { persons: number; time: string; tableNo: string | null } } | null)?.rebook;
    if (rebook && !appliedRebook.current) {
      appliedRebook.current = true;
      setPersons(rebook.persons);
      setTime(rebook.time);
      if (rebook.tableNo) setSelectedTable(rebook.tableNo);
      if (rebook.tableNo) setTableType("specific");
    }
  }, [location.state]);
  useEffect(() => {
    if (profile && !seededProfile.current) {
      seededProfile.current = true;
      setName(realName(profile.full_name, profile.phone) ?? "");
      setPhone((profile.phone ?? "").replace(/\D/g, "").slice(-10));
    }
  }, [profile]);
  const [occasion, setOccasion] = useState<string>("");
  const [requests, setRequests] = useState<string[]>([]);
  const [tableType, setTableType] = useState<string>("any");

  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Confirmation | null>(null);
  const [openingHours, setOpeningHours] = useState<OpeningHours | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [availableTables, setAvailableTables] = useState<AvailableTable[]>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);

  const [returnHint, setReturnHint] = useState<ReturnHint | null>(null);
  const [noShowPolicy, setNoShowPolicy] = useState<{ grace: number; fee: number } | null>(null);
  const [waitlist, setWaitlist] = useState<WaitlistConfirm>(null);
  const [joiningWaitlist, setJoiningWaitlist] = useState(false);

  // Load cafe meta + opening hours + no-show policy.
  //
  // Ownership guard (2026-09-12): this used to `return` when the cafe was
  // missing and never clear, so switching cafes kept rendering the PREVIOUS
  // cafe's opening hours and no-show policy until the new fetch landed — and a
  // slow response from the old cafe could overwrite the new one. Clear on
  // change and ignore responses that no longer belong to the current cafe.
  useEffect(() => {
    if (!cafe) {
      setOpeningHours(null);
      setNoShowPolicy({ grace: 1, fee: 0 });
      return;
    }
    let cancelled = false;
    void supabase.from("cafes_safe")
      .select("opening_hours, no_show_grace_count, no_show_fee_inr, avg_visit_minutes, address, name, slug")
      .eq("id", cafe.id).maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        setOpeningHours((data.opening_hours as OpeningHours) ?? null);
        setNoShowPolicy({ grace: data.no_show_grace_count ?? 1, fee: Number(data.no_show_fee_inr ?? 0) });
      });
    return () => { cancelled = true; };
  }, [cafe]);

  // One-tap rebook hint.
  //
  // Ownership guard (2026-09-12): the `if (!data || data.length === 0) return`
  // below meant a customer with no past bookings at the NEW cafe kept seeing
  // the previous cafe's "book your usual" hint indefinitely — it was never
  // cleared because the empty case returned early instead of clearing.
  useEffect(() => {
    if (!user || !cafe) { setReturnHint(null); return; }
    let cancelled = false;
    void supabase.from("bookings")
      .select("booking_date, booking_time, persons, table_no, status")
      .eq("cafe_id", cafe.id).eq("customer_user_id", user.id)
      .in("status", ["confirmed", "checked_in", "completed"])
      .order("created_at", { ascending: false })
      .limit(1)
      .then(({ data }) => {
        if (cancelled) return;
        if (!data || data.length === 0) { setReturnHint(null); return; }
        const b = data[0];
        setReturnHint({
          partySize: b.persons,
          time: b.booking_time?.slice(0, 5) ?? "19:00",
          tableNo: b.table_no,
          date: b.booking_date,
        });
      });
    return () => { cancelled = true; };
  }, [user, cafe]);

  // Load smart slot grid.
  // Ownership guard (2026-09-12): clear on cafe/date change and drop responses
  // that arrive after the customer moved on — otherwise cafe A's availability
  // could render as cafe B's (or a stale date's) slots.
  useEffect(() => {
    if (!cafe || !date) { setSlots([]); return; }
    let cancelled = false;
    setSlots([]);
    setLoadingSlots(true);
    void supabase.rpc("get_available_slots_for_cafe", {
      _cafe_id: cafe.id, _booking_date: date, _persons: persons,
    })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { console.warn("get_available_slots_for_cafe", error); return; }
        setSlots((data ?? []) as Slot[]);
      })
      .finally(() => { if (!cancelled) setLoadingSlots(false); });
    return () => { cancelled = true; };
  }, [cafe, date, persons]);

  // Load available tables for the selected slot + table type. Re-runs on
  // realtime table-events too: when a dining session closes (table frees)
  // or opens (table occupied), the picker updates without a manual
  // refresh — occupancy in booking stays in sync with ordering.
  useEffect(() => {
    if (!cafe || !date || !time) { setAvailableTables([]); return; }
    let cancelled = false;

    const load = () => {
      setLoadingTables(true);
      void supabase.rpc("get_available_tables_for_booking", {
        _cafe_id: cafe.id, _persons: persons, _booking_date: date, _booking_time: time,
      })
        .then(({ data, error }) => {
          if (cancelled) return;
          if (error) { console.warn("get_available_tables_for_booking", error); return; }
          setAvailableTables(((data ?? []) as AvailableTable[]).filter(t => tableMatchesType(t, tableType)));
        })
        .finally(() => { if (!cancelled) setLoadingTables(false); });
    };
    load();

    const ch = supabase
      .channel(`book-tables:${cafe.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tables", filter: `cafe_id=eq.${cafe.id}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "table_sessions", filter: `cafe_id=eq.${cafe.id}` }, load)
      .subscribe();
    return () => { cancelled = true; void supabase.removeChannel(ch); };
  }, [cafe, date, time, persons, tableType]);

  // A slot is bookable only if it's at least LEAD_MIN away (matches the
  // server's 30-minute lead-time rejection in create/modify booking RPCs).
  const LEAD_MIN = 30;
  const slotIsPast = (slotTime: string, forDate: string) =>
    forDate === today && new Date(`${forDate}T${slotTime}:00`).getTime() <= Date.now() + LEAD_MIN * 60 * 1000;

  // Auto-pick first reasonable time when date/persons change. Never fall
  // back to a past slot — leaving time empty disables submit instead
  // (B10: booking 08:00 at 23:40 used to be selectable, then rejected).
  useEffect(() => {
    if (slots.length === 0) { setTime(""); return; }
    if (time && slots.some(s => s.time_slot === time) && !slotIsPast(time, date)) return;
    const futureSlot = slots.find(s => !slotIsPast(s.time_slot, date));
    setTime(futureSlot?.time_slot ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, date]);

  // Group slots by meal period — BEFORE any early return (rules of hooks)
  const slotsByPeriod = useMemo(() => {
    const groups: Record<string, Slot[]> = {};
    for (const s of slots) {
      const p = mealPeriod(s.time_slot);
      if (!groups[p]) groups[p] = [];
      groups[p].push(s);
    }
    return groups;
  }, [slots]);

  const phoneError = phone && !PHONE_RE.test(phone) ? "Enter a valid 10-digit Indian mobile number" : null;
  const showPhoneError = phoneTouched && !!phoneError;

  const selectedSlot = slots.find(s => s.time_slot === time);
  const slotFull = selectedSlot ? selectedSlot.available_tables === 0 : false;
  const slotScarce = selectedSlot ? selectedSlot.available_tables > 0 && selectedSlot.available_tables < 3 : false;
  const ohErr = validateAgainstOpeningHours(date, time, openingHours);
  const cafeClosedToday = ohErr != null && (ohErr.includes("closed") || ohErr.includes("Pick"));
  const inlineHasError = !!inlineError || !!ohErr;

  const toggleRequest = (v: string) => {
    setRequests(prev => prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v]);
  };

  const sortedTables = useMemo(() => {
    return [...availableTables].sort((a, b) => {
      const aFit = Math.abs(a.seats - persons);
      const bFit = Math.abs(b.seats - persons);
      return aFit - bFit;
    });
  }, [availableTables, persons]);

  const handleRebook = useCallback(() => {
    if (!returnHint) return;
    setPersons(returnHint.partySize);
    if (slots.some(s => s.time_slot === returnHint.time)) {
      setTime(returnHint.time);
    }
    toast.success("Rebook prefilled — pick a date and confirm");
  }, [returnHint, slots]);

  const handleJoinWaitlist = async () => {
    if (!cafe || !user) return;
    setJoiningWaitlist(true);
    try {
      const { data, error } = await supabase.rpc("join_waitlist", {
        _cafe_id: cafe.id, _booking_date: date, _booking_time: time, _persons: persons,
        _customer_name: name.trim(), _customer_phone: phone || null, _notes: notes.trim() || null,
      });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as { booking_id: string; waitlist_pos: number; estimated_wait_minutes: number };
      setWaitlist({ bookingId: row.booking_id, pos: row.waitlist_pos, estimated: row.estimated_wait_minutes });
      toast.success(`You're #${row.waitlist_pos} on the waitlist`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not join waitlist");
    } finally {
      setJoiningWaitlist(false);
    }
  };

  const submit = async (e?: React.FormEvent | React.MouseEvent) => {
    e?.preventDefault();
    if (!cafe) return;
    if (!user) {
      navigate(`/auth?mode=signup&returnTo=${encodeURIComponent("/app/book")}`);
      return;
    }
    if (inlineError) { toast.error(inlineError); return; }
    if (ohErr) { toast.error(ohErr); return; }
    if (!time) { toast.error("Please select a time"); return; }
    if (!name.trim()) { toast.error("Please enter your name"); return; }
    if (phone && !PHONE_RE.test(phone)) {
      toast.error("Enter a valid 10-digit Indian mobile number");
      return;
    }
    if (slotFull) {
      toast.error("That slot is full — try another time or join the waitlist");
      return;
    }
    setSaving(true);
    try {
      const { id } = await createBooking({
        cafeId: cafe.id,
        customerUserId: user.id,
        customerName: name.trim(),
        customerPhone: phone || null,
        date, time, persons,
        notes: notes.trim() || null,
        tableNo: selectedTable,
        occasion: occasion || null,
        requests,
      });
      trackAsUser(user.id, "booking_created", { cafeId: cafe.id, props: { persons, date, time } });
      const { data: cafeRow } = await supabase
        .from("cafes_safe").select("address, slug, name").eq("id", cafe.id).maybeSingle();
      const code = (id as string).slice(-6).toUpperCase();
      setDone({
        bookingId: id as string,
        code,
        cafeAddress: cafeRow?.address ?? null,
        cafeName: cafeRow?.name ?? cafe.name ?? "",
        cafeSlug: cafeRow?.slug ?? "",
        occasion: occasion || null,
        tableNo: selectedTable,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not book");
    } finally {
      setSaving(false);
    }
  };

  // ── Early returns (after all hooks) ──
  if (!cafe) {
    return (
      <>
        <PageHeader title="Book a Table" />
        <NoCafeSelected message="Pick a cafe to see real-time table availability and book a spot." />
      </>
    );
  }

  if (done) {
    return (
      <>
        <PageHeader title="Table booked!" subtitle={done.cafeName} />
        <SurfaceCard elevation="overlay" className="p-6 sm:p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-success/15 grid place-items-center mx-auto mb-4">
            <CalendarCheck className="w-9 h-9 text-success" />
          </div>
          <p className="text-2xl font-bold">You're all set ☕</p>
          <p className="text-sm text-muted-foreground mt-2">
            {date} at {time} · {persons} {persons === 1 ? "person" : "people"}
            {done.tableNo ? ` · Table ${done.tableNo}` : ""}
            {done.occasion ? ` · ${formatOccasion(done.occasion)}` : ""}
          </p>

          <div className="mt-5 mx-auto max-w-xs rounded-2xl border-2 border-dashed border-accent/40 bg-accent/5 p-4">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Show this code on arrival</p>
            <div className="flex items-center justify-center gap-2 mt-1.5">
              <p className="text-3xl font-bold tracking-widest text-accent">{done.code}</p>
              <button type="button" onClick={() => { void navigator.clipboard.writeText(done.code).then(() => { setCodeCopied(true); setTimeout(() => setCodeCopied(false), 1500); }); }}
                className="w-8 h-8 grid place-items-center rounded-md hover:bg-accent/10 text-muted-foreground" aria-label="Copy code">
                {codeCopied ? <Check className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Button variant="outline" size="sm" asChild>
              <a href={buildICSLink(done, date, time, persons)} download={`booking-${done.code}.ics`}>
                <CalendarPlus className="w-4 h-4 mr-1.5" /> Add to calendar
              </a>
            </Button>
            {done.cafeAddress && (
              <Button variant="outline" size="sm" asChild>
                <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(done.cafeAddress)}`} target="_blank" rel="noreferrer">
                  <Navigation className="w-4 h-4 mr-1.5" /> Directions
                </a>
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => void navigator.share?.({ title: `Booking at ${done.cafeName}`, text: `My booking code: ${done.code}`, url: window.location.href }).catch(() => toast.info("Share not supported"))}>
              <Share2 className="w-4 h-4 mr-1.5" /> Share
            </Button>
          </div>

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate(`/cafe/${done.cafeSlug}`)}>
              <Coffee className="w-4 h-4 mr-1.5" /> Pre-order a coffee
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate("/app/bookings")}>
              <RefreshCcw className="w-4 h-4 mr-1.5" /> Modify or view
            </Button>
          </div>

          <div className="flex gap-2 justify-center mt-6">
            <Button variant="ghost" onClick={() => { setDone(null); setNotes(""); setSelectedTable(null); setOccasion(""); setRequests([]); }}>Book another</Button>
            <Button variant="hero" onClick={() => navigate("/app/bookings")}>My Bookings</Button>
          </div>
        </SurfaceCard>
      </>
    );
  }

  if (waitlist) {
    return (
      <>
        <PageHeader title="On the waitlist" subtitle={cafe.name} />
        <SurfaceCard elevation="overlay" className="p-6 sm:p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-accent/15 grid place-items-center mx-auto mb-4">
            <Clock className="w-9 h-9 text-accent" />
          </div>
          <p className="text-2xl font-bold">You're #{waitlist.pos} in line</p>
          <p className="text-sm text-muted-foreground mt-2 max-w-sm mx-auto">
            We'll text you within ~{waitlist.estimated} min if a table opens up at {time} on {date}. No need to wait around.
          </p>
          <div className="mt-5 mx-auto max-w-xs rounded-2xl border border-border bg-muted/30 p-4">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Waitlist code</p>
            <p className="text-2xl font-bold tracking-widest mt-1">{waitlist.bookingId.slice(-6).toUpperCase()}</p>
          </div>
          <div className="flex gap-2 justify-center mt-6">
            <Button variant="outline" onClick={async () => {
              try {
                await supabase.rpc("leave_waitlist", { _booking_id: waitlist.bookingId });
                setWaitlist(null);
                toast.success("Left the waitlist");
              } catch (e) { toast.error(e instanceof Error ? e.message : "Could not leave"); }
            }}>Leave waitlist</Button>
            <Button variant="hero" onClick={() => navigate("/app/bookings")}>My Bookings</Button>
          </div>
        </SurfaceCard>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Book a Table" subtitle={cafe?.name} />

      {returnHint && (
        <button type="button" onClick={handleRebook}
          className="w-full mb-4 p-3 rounded-2xl border-2 border-dashed border-accent/40 bg-accent/5 hover:bg-accent/10 transition-smooth text-left flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-accent/15 grid place-items-center shrink-0">
            <RefreshCcw className="w-5 h-5 text-accent" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Welcome back! Book your usual</p>
            <p className="text-xs text-muted-foreground">
              {returnHint.partySize} {returnHint.partySize === 1 ? "person" : "people"}
              {returnHint.tableNo ? ` · Table ${returnHint.tableNo}` : ""}
              {returnHint.time ? ` · ${returnHint.time}` : ""}
              {" "}· last visit {returnHint.date}
            </p>
          </div>
          <span className="text-accent text-xs font-semibold shrink-0">PRE-FILL →</span>
        </button>
      )}

      <SurfaceCard elevation="raised" className="p-5 sm:p-6">
        <form onSubmit={submit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="bk-name" className="text-xs font-semibold">Name *</Label>
              <Input id="bk-name" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" required maxLength={80} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bk-phone" className="text-xs font-semibold">
                Phone <span className="text-muted-foreground font-normal">(optional, for updates)</span>
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground select-none">🇮🇳 +91</span>
                <Input id="bk-phone" type="tel" inputMode="numeric" value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  onBlur={() => setPhoneTouched(true)}
                  placeholder="98765 43210" maxLength={10} className="pl-16"
                  aria-invalid={showPhoneError} />
              </div>
              {showPhoneError && <p className="text-xs text-destructive">{phoneError}</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="bk-date" className="text-xs font-semibold">Date *</Label>
              <Input id="bk-date" type="date" min={today} value={date} onChange={e => setDate(e.target.value)} required className="appearance-none" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Party Size *</Label>
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => setPersons(Math.max(1, persons - 1))}
                  className="w-11 h-11 rounded-full bg-muted grid place-items-center hover:bg-muted/80 active:scale-90 transition-transform transition-colors">
                  <Minus className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-muted-foreground" />
                  <span className="text-lg font-bold w-6 text-center">{persons}</span>
                </div>
                <button type="button" onClick={() => setPersons(Math.min(20, persons + 1))}
                  className="w-11 h-11 rounded-full bg-muted grid place-items-center hover:bg-muted/80 active:scale-90 transition-transform transition-colors">
                  <Plus className="w-4 h-4" />
                </button>
                <span className="text-xs text-muted-foreground ml-1">{persons === 1 ? "person" : "people"}</span>
              </div>
            </div>
          </div>

          {/* Smart time-slot grid grouped by meal period */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Time *</Label>
            {cafeClosedToday ? (
              <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4" /> {ohErr}
              </div>
            ) : loadingSlots ? (
              <div className="grid place-items-center py-4"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
            ) : slots.length === 0 ? (
              <p className="text-sm text-muted-foreground bg-muted/40 rounded-lg px-3 py-2">No time slots available for this date.</p>
            ) : (
              <div className="space-y-3">
                {Object.entries(slotsByPeriod).map(([period, items]) => {
                  const Icon = MEAL_ICON[period] ?? Clock;
                  return (
                    <div key={period}>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground mb-1.5">
                        <Icon className="w-3.5 h-3.5" /> {MEAL_LABEL[period]}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {items.map(s => {
                          const isSel = time === s.time_slot;
                          const scarce = s.available_tables > 0 && s.available_tables < 3;
                          const full = s.available_tables === 0;
                          const past = slotIsPast(s.time_slot, date);
                          const dead = full || past;
                          return (
                            <button key={s.time_slot} type="button" disabled={dead}
                              aria-pressed={isSel}
                              onClick={() => { setTime(s.time_slot); setSelectedTable(null); }}
                              title={past ? "This time has passed" : undefined}
                              className={`relative px-2.5 py-2 rounded-lg text-sm font-medium transition-all inline-flex flex-col items-center min-w-[68px] ${
                                isSel ? "bg-accent text-accent-foreground shadow-sm"
                                  : dead ? "bg-muted/40 text-muted-foreground/50 line-through cursor-not-allowed"
                                  : "bg-muted text-muted-foreground hover:bg-muted/80"
                              }`}>
                              <span className="font-bold">{s.time_slot}</span>
                              <div className="flex items-center gap-1 mt-0.5 text-[11px] font-medium">
                                {s.is_popular && !full && <Star className={`w-2.5 h-2.5 ${isSel ? "fill-current" : "text-warning fill-current"}`} />}
                                {s.is_quiet_hour && !full && <VolumeX className={`w-2.5 h-2.5 ${isSel ? "" : "text-blue-500"}`} />}
                                {scarce && !isSel && <span className="text-rose-500">·{s.available_tables} left</span>}
                              </div>
                              {s.is_popular && !full && (
                                <span className={`absolute -top-1.5 -right-1 text-[11px] font-bold px-1 rounded-full ${isSel ? "bg-white text-accent" : "bg-amber-500 text-white"}`}>
                                  HOT
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {selectedSlot && (
              <p className="text-xs text-muted-foreground mt-2">
                {selectedSlot.is_popular && <span className="text-warning font-medium">🔥 Popular time · </span>}
                {selectedSlot.is_quiet_hour && <span className="text-blue-600 font-medium">🤫 Quiet hour · </span>}
                {selectedSlot.available_tables} of {selectedSlot.total_tables} tables free
                {selectedSlot.remaining_seats ? ` · ${selectedSlot.remaining_seats} seats total` : ""}
              </p>
            )}
          </div>

          {/* Table-type chip filter */}
          {time && !cafeClosedToday && (
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Where would you like to sit?</Label>
              <div className="flex flex-wrap gap-1.5">
                {TABLE_TYPE_CHIPS.map(c => {
                  const Icon = c.icon;
                  const active = tableType === c.value;
                  return (
                    <button key={c.value} type="button" onClick={() => { setTableType(c.value); setSelectedTable(null); }}
                      className={`px-2.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-all ${
                        active ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"
                      }`}>
                      <Icon className="w-3 h-3" /> {c.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Table picker */}
          {time && !cafeClosedToday && (
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Choose a table <span className="text-muted-foreground font-normal">(optional)</span></Label>
              {loadingTables ? (
                <div className="grid place-items-center py-4"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
              ) : availableTables.length === 0 ? (
                <p className="text-xs text-muted-foreground bg-muted/40 rounded-lg px-3 py-2">
                  No specific tables free at this time. Your booking will be queued and the host will seat you.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {sortedTables.map((t, idx) => {
                      const tags = tableTypeBadges(t);
                      const isSel = selectedTable === t.table_number;
                      const isBestFit = idx === 0 && t.seats - persons <= 1;
                      return (
                        <button key={t.table_id} type="button"
                          onClick={() => setSelectedTable(isSel ? null : t.table_number)}
                          className={`relative text-left p-3 rounded-xl border transition-all ${
                            isSel ? "border-accent bg-accent/10 ring-2 ring-accent/30"
                              : "border-border bg-card hover:border-accent/40 hover:bg-accent/5"
                          }`}>
                          {isBestFit && !isSel && (
                            <span className="absolute -top-1.5 -right-1.5 text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-success text-white inline-flex items-center gap-0.5">
                              <Sparkles className="w-2 h-2" /> BEST FIT
                            </span>
                          )}
                          <div className="flex items-center justify-between">
                            <p className="font-bold text-sm">Table {t.table_number}</p>
                            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{t.seats} seats</span>
                          </div>
                          {(t.table_name || t.location_description) && (
                            <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                              {t.table_name || t.location_description}
                            </p>
                          )}
                          {tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {tags.slice(0, 2).map(tag => (
                                <span key={tag} className="text-[11px] font-medium px-1.5 py-0.5 rounded-full bg-accent/10 text-accent">{tag}</span>
                              ))}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {selectedTable && (
                    <button type="button" onClick={() => setSelectedTable(null)}
                      className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
                      <X className="w-3 h-3" /> No preference — let the host choose
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* Occasion chips */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">What's the occasion? <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <div className="flex flex-wrap gap-1.5">
              {OCCASIONS.map(o => {
                const Icon = o.icon;
                const active = occasion === o.value;
                return (
                  <button key={o.value} type="button" onClick={() => setOccasion(active ? "" : o.value)}
                    className={`px-2.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-all ${
                      active ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"
                    }`}>
                    <Icon className="w-3 h-3" /> {o.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Request chips */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Anything we should know? <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <div className="flex flex-wrap gap-1.5">
              {REQUESTS.map(r => {
                const Icon = r.icon;
                const active = requests.includes(r.value);
                return (
                  <button key={r.value} type="button" onClick={() => toggleRequest(r.value)}
                    className={`px-2.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-all ${
                      active ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"
                    }`}>
                    {active ? <Check className="w-3 h-3" /> : <Icon className="w-3 h-3" />} {r.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Notes (always-visible so structured chips don't cover free text) */}
          <div className="space-y-1.5">
            <Label htmlFor="bk-notes" className="text-xs font-semibold">Additional notes <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Textarea id="bk-notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Allergies, specific request, occasion details…" maxLength={500} rows={2} />
          </div>

          {/* No-show policy inline */}
          {noShowPolicy && (noShowPolicy.fee > 0 || noShowPolicy.grace > 0) && (
            <p className="text-[11px] text-muted-foreground bg-muted/30 rounded-lg px-3 py-2">
              <strong>No-show policy:</strong> Your first {noShowPolicy.grace} {noShowPolicy.grace === 1 ? "miss is" : "misses are"} free.
              {noShowPolicy.fee > 0 && ` After that, a ₹${noShowPolicy.fee}/head courtesy hold applies (released on arrival).`}
            </p>
          )}

          {/* Availability feedback */}
          {inlineHasError && (
            <div className="flex items-start gap-2 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> {inlineError ?? ohErr}
            </div>
          )}
          {!inlineHasError && slotScarce && time && (
            <div className="flex items-start gap-2 text-sm text-rose-700 bg-rose-500/10 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>Only {selectedSlot!.available_tables} table{selectedSlot!.available_tables === 1 ? "" : "s"} left at this time.</span>
            </div>
          )}
          {slotFull && time && !cafeClosedToday && (
            <div className="space-y-2">
              <div className="flex items-start gap-2 text-sm text-warning bg-warning/10 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>This slot is fully booked. Pick another time, or join the waitlist.</span>
              </div>
              <Button type="button" variant="outline" className="w-full" disabled={joiningWaitlist} onClick={handleJoinWaitlist}>
                {joiningWaitlist ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Clock className="w-4 h-4 mr-2" />}
                Join the waitlist for {time}
              </Button>
            </div>
          )}

          {/* Submit — single fire via form onSubmit; onClick left empty to avoid double-submit. */}
          <Button
            type="submit"
            variant="hero"
            size="lg"
            className="w-full h-12 text-base"
            disabled={saving || slotFull || cafeClosedToday || !time || (!!phone && !!phoneError)}
          >
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <>Book Table{selectedTable ? ` · ${selectedTable}` : ""}{occasion ? ` · ${formatOccasion(occasion)}` : ""}</>}
          </Button>
          <p className="text-[11px] text-muted-foreground text-center">
            Free cancellation up to 30 min before. <Clock className="w-3 h-3 inline" /> 90-min hold at peak.
          </p>
        </form>
      </SurfaceCard>
    </>
  );
}

function buildICSLink(done: Confirmation, date: string, time: string, persons: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const start = `${y}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}T${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}00`;
  const endDate = new Date(Date.UTC(y, m - 1, d, hh, mm + 90));
  const end = `${endDate.getUTCFullYear()}${String(endDate.getUTCMonth() + 1).padStart(2, "0")}${String(endDate.getUTCDate()).padStart(2, "0")}T${String(endDate.getUTCHours()).padStart(2, "0")}${String(endDate.getUTCMinutes()).padStart(2, "0")}00`;
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CafeBoost//Booking//EN",
    "BEGIN:VEVENT",
    `UID:${done.bookingId}@cafeboost`,
    `DTSTAMP:${start}`, `DTSTART:${start}`, `DTEND:${end}`,
    `SUMMARY:Table at ${done.cafeName} (${done.code})`,
    `DESCRIPTION:Booking code: ${done.code}\\nParty: ${persons}${done.occasion ? "\\nOccasion: " + formatOccasion(done.occasion) : ""}`,
    done.cafeAddress ? `LOCATION:${done.cafeAddress}` : "",
    "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}
