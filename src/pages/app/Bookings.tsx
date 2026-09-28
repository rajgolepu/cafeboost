/**
 * CustomerBookings — view + manage the signed-in user's reservations.
 *
 * v2: adds one-tap rebook, inline modify dialog, structured occasion/requests
 * display, and better empty states.
 */
import { useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/PageHeader";
import { localDateStr } from "@/lib/date";
import { PageSkeleton } from "@/components/PageSkeleton";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Calendar, MapPin, Users, Clock, CalendarCheck, Navigation, CalendarPlus,
  X, AlertCircle, Sparkles, RefreshCcw, Cake, Heart, Star, Briefcase, Laptop,
  Coffee, Armchair, Loader2, Edit3, Check,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useNavigate } from "react-router-dom";
import { setActiveCafe } from "@/lib/cafeContext";
import { toast } from "sonner";
import { logger } from "@/lib/logger";

type Booking = {
  id: string;
  cafe_id: string;
  booking_date: string;
  booking_time: string;
  persons: number;
  status: 'pending' | 'confirmed' | 'checked_in' | 'no_show' | 'cancelled' | 'completed';
  notes: string | null;
  table_no: string | null;
  occasion: string | null;
  requests: string[] | null;
  customer_name: string;
  customer_phone: string | null;
  cafe: { name: string; address: string | null; slug: string };
};

type Tab = "upcoming" | "past" | "cancelled";

const OCCASION_ICON: Record<string, typeof Cake> = {
  birthday: Cake, date_night: Heart, anniversary: Star, business: Briefcase, remote_work: Laptop, friends: Users, just_dining: Coffee,
};
const REQUEST_ICON: Record<string, typeof Sparkles> = {
  highchair: Users, wheelchair_access: Armchair, outlet_nearby: Laptop, quiet_area: Sparkles, celebration_cake: Cake, allergies: AlertCircle,
};

function startMs(b: Booking): number {
  const hhmm = b.booking_time.slice(0, 5);
  return new Date(`${b.booking_date}T${hhmm}:00`).getTime();
}

function timePeriod(time: string): string {
  const [h] = time.split(":").map(Number);
  if (h < 11) return "Breakfast";
  if (h < 15) return "Lunch";
  if (h < 18) return "Afternoon";
  return "Dinner";
}

export default function CustomerBookings() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("upcoming");
  const [confirmCancel, setConfirmCancel] = useState<Booking | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [modifyTarget, setModifyTarget] = useState<Booking | null>(null);
  const [rebookSeed, setRebookSeed] = useState<Booking | null>(null);

  useEffect(() => {
    if (!user) { setLoading(false); return; }
    const fetchBookings = async () => {
      const { data, error } = await supabase
        .from("bookings")
        .select("*, cafe:cafes_safe(name, address, slug)")
        .eq("customer_user_id", user.id)
        .order("booking_date", { ascending: false });
      if (error) { logger.error("customer-bookings", "error", error); toast.error("Couldn't load your bookings. Please try again."); }
      else { setBookings((data ?? []) as unknown as Booking[]); }
      setLoading(false);
    };
    void fetchBookings();
  }, [user]);

  // Realtime
  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel(`my-bookings:${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `customer_user_id=eq.${user.id}` },
        async () => {
          const { data } = await supabase
            .from("bookings").select("*, cafe:cafes_safe(name, address, slug)")
            .eq("customer_user_id", user.id).order("booking_date", { ascending: false });
          setBookings((data ?? []) as unknown as Booking[]);
        })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [user]);

  const getStatusColor = (s: Booking['status']) => {
    switch (s) {
      case 'confirmed': case 'checked_in': return 'bg-success/15 text-success border-success/20';
      case 'pending': return 'bg-amber-500/15 text-warning border-amber-500/20';
      case 'cancelled': case 'no_show': return 'bg-destructive/15 text-destructive border-destructive/20';
      case 'completed': return 'bg-muted text-muted-foreground border-border';
      default: return 'bg-muted text-muted-foreground border-border';
    }
  };

  const now = Date.now();

  const filtered = useMemo(() => {
    const byTab = bookings.filter((b) => {
      if (tab === "cancelled") return b.status === "cancelled";
      if (tab === "past") return b.status === "completed" || b.status === "no_show" || startMs(b) < now;
      return (b.status === "pending" || b.status === "confirmed" || b.status === "checked_in") && startMs(b) >= now;
    });
    if (tab === "upcoming") return [...byTab].sort((a, b) => startMs(a) - startMs(b));
    return [...byTab].sort((a, b) => startMs(b) - startMs(a));
  }, [bookings, tab, now]);

  const counts = useMemo(() => {
    let upcoming = 0, past = 0, cancelled = 0;
    for (const b of bookings) {
      if (b.status === "cancelled") cancelled++;
      else if (b.status === "completed" || b.status === "no_show" || startMs(b) < now) past++;
      else if (b.status === "pending" || b.status === "confirmed" || b.status === "checked_in") upcoming++;
    }
    return { upcoming, past, cancelled };
  }, [bookings, now]);

  const handleCancel = async (b: Booking, reason?: string) => {
    setCancelling(true);
    try {
      const { error } = await supabase.rpc("cancel_booking_atomic", { _booking_id: b.id, _reason: reason ?? null });
      if (error) throw error;
      setBookings((prev) => prev.map((x) => x.id === b.id ? { ...x, status: "cancelled" as const } : x));
      toast.success("Booking cancelled");
      setConfirmCancel(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not cancel");
    } finally {
      setCancelling(false);
    }
  };

  if (!user) {
    return (
      <>
        <PageHeader title="My Bookings" subtitle="Manage your table reservations" />
        <div className="text-center py-20 bg-muted/30 rounded-3xl border border-dashed border-border px-6">
          <CalendarCheck className="w-16 h-16 text-muted-foreground/20 mx-auto mb-4" />
          <h3 className="text-xl font-bold">Sign in to view bookings</h3>
          <p className="text-muted-foreground mt-2 mb-6">Book tables and manage your reservations.</p>
          <Button onClick={() => navigate("/auth?mode=signin&returnTo=/app/bookings")}>Sign in</Button>
        </div>
      </>
    );
  }

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "upcoming", label: "Upcoming", count: counts.upcoming },
    { key: "past", label: "Past", count: counts.past },
    { key: "cancelled", label: "Cancelled", count: counts.cancelled },
  ];

  return (
    <>
      <PageHeader title="My Bookings" subtitle="Manage your table reservations" />

      <div className="flex gap-2 mb-5 border-b border-border">
        {tabs.map((t) => {
          const isActive = tab === t.key;
          return (
            <button key={t.key} type="button" onClick={() => setTab(t.key)}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-smooth inline-flex items-center gap-1.5 ${
                isActive ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
              }`}>
              {t.label}
              <span className={`text-[11px] font-bold rounded-full px-1.5 py-0.5 ${isActive ? "bg-accent/15 text-accent" : "bg-muted text-muted-foreground"}`}>
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {loading ? <PageSkeleton variant="list" rows={3} /> : filtered.length === 0 ? (
        <Card className="p-12 text-center">
          <CalendarCheck className="w-16 h-16 text-muted-foreground/20 mx-auto mb-4" />
          <h3 className="text-xl font-bold">
            {tab === "upcoming" ? "No upcoming bookings" : tab === "past" ? "No past bookings" : "Nothing cancelled"}
          </h3>
          <p className="text-muted-foreground mt-2 mb-6">
            {tab === "upcoming" ? "Reserve a table and we'll see you soon." : tab === "past" ? "Your completed visits show up here." : "Cancelled reservations will appear here."}
          </p>
          {tab === "upcoming" && <Button onClick={() => navigate("/discover")}>Find a cafe</Button>}
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((b) => {
            const code = b.id.slice(-6).toUpperCase();
            const isFuture = startMs(b) >= now && b.status !== "cancelled";
            const OccIcon = b.occasion ? OCCASION_ICON[b.occasion] : null;
            return (
              <Card key={b.id} className="p-4 sm:p-5 overflow-hidden border-l-4 border-l-accent">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-base">{b.cafe.name}</h4>
                      <Badge variant="outline" className={`capitalize ${getStatusColor(b.status)}`}>{b.status.replace('_', ' ')}</Badge>
                      {b.table_no && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-accent/15 text-accent border border-accent/20">
                          <Armchair className="w-3 h-3 inline mr-0.5" />{b.table_no}
                        </span>
                      )}
                      {OccIcon && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-700 border border-purple-500/20 inline-flex items-center gap-0.5">
                          <OccIcon className="w-3 h-3" /> {b.occasion?.replace('_', ' ')}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      <div className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" /> {new Date(`${b.booking_date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
                      <div className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> {b.booking_time} <span className="text-xs">· {timePeriod(b.booking_time)}</span></div>
                      <div className="flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> {b.persons} {b.persons === 1 ? "person" : "people"}</div>
                      <div className="flex items-center gap-1.5 font-mono text-xs tracking-wider">#{code}</div>
                    </div>
                    {b.requests && b.requests.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {b.requests.map(r => {
                          const Icon = REQUEST_ICON[r] ?? Sparkles;
                          return (
                            <span key={r} className="text-[11px] inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">
                              <Icon className="w-2.5 h-2.5" /> {r.replace(/_/g, ' ')}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {b.cafe.address && (
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <MapPin className="w-3.5 h-3.5" /> {b.cafe.address}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {isFuture && b.cafe.address && (
                      <Button variant="outline" size="sm" asChild>
                        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.cafe.address)}`} target="_blank" rel="noreferrer">
                          <Navigation className="w-3.5 h-3.5 mr-1" /> Directions
                        </a>
                      </Button>
                    )}
                    {isFuture && (
                      <Button variant="outline" size="sm" asChild>
                        <a href={buildICSLink(b)} download={`booking-${code}.ics`}>
                          <CalendarPlus className="w-3.5 h-3.5 mr-1" /> Calendar
                        </a>
                      </Button>
                    )}
                    {(b.status === 'pending' || b.status === 'confirmed') && (
                      <Button variant="outline" size="sm" onClick={() => setModifyTarget(b)}>
                        <Edit3 className="w-3.5 h-3.5 mr-1" /> Modify
                      </Button>
                    )}
                    {(b.status === 'pending' || b.status === 'confirmed') && (
                      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmCancel(b)}>
                        <X className="w-3.5 h-3.5 mr-1" /> Cancel
                      </Button>
                    )}
                    {/* Rebook CTA for past/cancelled */}
                    {(b.status === 'completed' || b.status === 'cancelled' || b.status === 'no_show') && (
                      <Button variant="hero" size="sm" onClick={() => setRebookSeed(b)}>
                        <RefreshCcw className="w-3.5 h-3.5 mr-1" /> Rebook
                      </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => navigate(`/cafe/${b.cafe.slug}`)}>
                      View
                    </Button>
                  </div>
                </div>
                {b.notes && (
                  <div className="mt-3 pt-3 border-t border-border/50 text-sm text-muted-foreground bg-muted/30 p-3 rounded-lg">
                    <span className="font-semibold text-foreground mr-1">Notes:</span> {b.notes}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Cancel confirm modal */}
      {confirmCancel && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 backdrop-blur-sm p-4" onClick={() => !cancelling && setConfirmCancel(null)}>
          <SurfaceCard elevation="overlay" className="w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-destructive/15 grid place-items-center shrink-0">
                <AlertCircle className="w-5 h-5 text-destructive" />
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-lg">Cancel this booking?</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  {confirmCancel.cafe.name} on {confirmCancel.booking_date} at {confirmCancel.booking_time} for {confirmCancel.persons} {confirmCancel.persons === 1 ? "person" : "people"}.
                </p>
                {isWithinTwoHours(confirmCancel) && (
                  <p className="text-xs text-warning bg-warning/10 rounded-lg px-2 py-1.5 mt-2">
                    ⚠️ You're cancelling within 2 hours of the reservation. The cafe may still hold this table for you.
                  </p>
                )}
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <Button variant="outline" className="flex-1" onClick={() => setConfirmCancel(null)} disabled={cancelling}>Keep booking</Button>
              <Button variant="destructive" className="flex-1" onClick={() => handleCancel(confirmCancel)} disabled={cancelling}>
                {cancelling ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null} Yes, cancel
              </Button>
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* Modify dialog */}
      {modifyTarget && (
        <ModifyBookingDialog
          booking={modifyTarget}
          onClose={() => setModifyTarget(null)}
          onSaved={() => {
            setModifyTarget(null);
            // Realtime will refetch
          }}
        />
      )}

      {/* Rebook redirect — go to Book page with prefilled hints */}
      {rebookSeed && (
        <RebookHint
          booking={rebookSeed}
          onClose={() => setRebookSeed(null)}
          onProceed={async (hints) => {
            setRebookSeed(null);
            // Switch the active cafe to the booked one BEFORE navigating —
            // the Book form renders from useActiveCafe, and the rebooked
            // booking may belong to a different cafe than the active one
            // (the list spans all of the customer's bookings).
            try {
              const { data: cafe } = await supabase
                .from("cafes_safe")
                .select("id, slug, name, currency")
                .eq("slug", rebookSeed.cafe.slug)
                .maybeSingle();
              if (cafe) {
                setActiveCafe({ id: cafe.id, slug: cafe.slug, name: cafe.name, currency: cafe.currency ?? null, table: null });
              }
            } catch { /* fall through with the current active cafe */ }
            navigate("/app/book", { state: { rebook: { persons: hints.persons, time: hints.time, tableNo: hints.tableNo } } });
          }}
        />
      )}
    </>
  );
}

function isWithinTwoHours(b: Booking): boolean {
  return startMs(b) - Date.now() < 2 * 60 * 60 * 1000;
}

function buildICSLink(b: Booking): string {
  const [y, m, d] = b.booking_date.split("-").map(Number);
  const [hh, mm] = b.booking_time.split(":").map(Number);
  const start = `${y}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}T${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}00`;
  const endDate = new Date(Date.UTC(y, m - 1, d, hh, mm + 90));
  const end = `${endDate.getUTCFullYear()}${String(endDate.getUTCMonth() + 1).padStart(2, "0")}${String(endDate.getUTCDate()).padStart(2, "0")}T${String(endDate.getUTCHours()).padStart(2, "0")}${String(endDate.getUTCMinutes()).padStart(2, "0")}00`;
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CafeBoost//Booking//EN",
    "BEGIN:VEVENT", `UID:${b.id}@cafeboost`, `DTSTAMP:${start}`, `DTSTART:${start}`, `DTEND:${end}`,
    `SUMMARY:Table at ${b.cafe.name}`,
    `DESCRIPTION:Booking code: ${b.id.slice(-6).toUpperCase()}\\nParty: ${b.persons}${b.occasion ? "\\nOccasion: " + b.occasion : ""}`,
    b.cafe.address ? `LOCATION:${b.cafe.address}` : "",
    "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}

function ModifyBookingDialog({ booking, onClose, onSaved }: { booking: Booking; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(booking.booking_date);
  const [time, setTime] = useState(booking.booking_time.slice(0, 5));
  const [persons, setPersons] = useState(booking.persons);
  const [tableNo, setTableNo] = useState(booking.table_no ?? "");
  const [notes, setNotes] = useState(booking.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [availableTables, setAvailableTables] = useState<{ table_number: string; seats: number }[]>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [slots, setSlots] = useState<{ time_slot: string; available_tables: number }[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const today = localDateStr();
  const isToday = date === today;

  useEffect(() => {
    void supabase.rpc("get_available_slots_for_cafe", { _cafe_id: booking.cafe_id, _booking_date: date, _persons: persons })
      .then(({ data }) => setSlots((data ?? []) as { time_slot: string; available_tables: number }[]));
  }, [booking.cafe_id, date, persons]);

  useEffect(() => {
    if (!time) return;
    setLoadingTables(true);
    void supabase.rpc("get_available_tables_for_booking", {
      _cafe_id: booking.cafe_id, _persons: persons, _booking_date: date, _booking_time: time,
    })
      .then(({ data, error }) => {
        if (error) { setAvailableTables([]); return; }
        const all = (data ?? []) as { table_number: string; seats: number }[];
        // Include the originally-assigned table even if no longer in the list
        if (booking.table_no && !all.some(t => t.table_number === booking.table_no)) {
          all.unshift({ table_number: booking.table_no, seats: booking.persons });
        }
        setAvailableTables(all);
      })
      .finally(() => setLoadingTables(false));
  }, [booking.cafe_id, date, time, persons, booking.table_no, booking.persons]);

  const save = async () => {
    if (isToday) {
      // Refuse if within 30 min (matches RPC)
      const [h, m] = time.split(":").map(Number);
      const t = new Date(`${date}T${time}:00`).getTime();
      if (t - Date.now() < 30 * 60 * 1000) {
        toast.error("Too close to booking time — cancel and rebook instead");
        return;
      }
    }
    setSaving(true);
    try {
      const { error } = await supabase.rpc("modify_booking_atomic", {
        _booking_id: booking.id,
        _new_date: date !== booking.booking_date ? date : null,
        _new_time: time !== booking.booking_time.slice(0, 5) ? time : null,
        _new_persons: persons !== booking.persons ? persons : null,
        _new_table_no: tableNo !== (booking.table_no ?? "") ? tableNo : null,
      });
      if (error) throw error;
      // Also update notes
      if (notes !== (booking.notes ?? "")) {
        await supabase.from("bookings").update({ notes }).eq("id", booking.id);
      }
      toast.success("Booking updated");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 backdrop-blur-sm p-4" onClick={() => !saving && onClose()}>
      <SurfaceCard elevation="overlay" className="w-full max-w-md p-5 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-lg">Modify booking</h3>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-muted" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <LabelSm>Date *</LabelSm>
              <Input type="date" min={today} value={date} onChange={e => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <LabelSm>Party Size *</LabelSm>
              <Input type="number" min={1} max={20} value={persons} onChange={e => setPersons(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
            </div>
          </div>
          <div className="space-y-1.5">
            <LabelSm>Time *</LabelSm>
            {loadingSlots ? <Loader2 className="w-4 h-4 animate-spin" /> : (
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {slots.map(s => (
                  <button key={s.time_slot} type="button" onClick={() => setTime(s.time_slot)}
                    disabled={s.available_tables === 0}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                      time === s.time_slot ? "bg-accent text-accent-foreground" : s.available_tables === 0 ? "bg-muted/40 text-muted-foreground/50 line-through" : "bg-muted text-muted-foreground hover:bg-muted/80"
                    }`}>
                    {s.time_slot}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <LabelSm>Table</LabelSm>
            {loadingTables ? <Loader2 className="w-4 h-4 animate-spin" /> : (
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => setTableNo("")}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${!tableNo ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>
                  No preference
                </button>
                {availableTables.map(t => (
                  <button key={t.table_number} type="button" onClick={() => setTableNo(t.table_number)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium ${tableNo === t.table_number ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>
                    {t.table_number} · {t.seats}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <LabelSm>Notes</LabelSm>
            <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} maxLength={300} />
          </div>
        </div>
        <div className="flex gap-2 mt-5">
          <Button variant="outline" className="flex-1" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="hero" className="flex-1" onClick={save} disabled={saving || !time}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Check className="w-4 h-4 mr-1" />} Save changes
          </Button>
        </div>
      </SurfaceCard>
    </div>
  );
}

function LabelSm({ children }: { children: React.ReactNode }) {
  return <label className="text-xs font-semibold block">{children}</label>;
}

function RebookHint({ booking, onClose, onProceed }: { booking: Booking; onClose: () => void; onProceed: (hints: { persons: number; time: string; tableNo: string | null }) => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 backdrop-blur-sm p-4" onClick={onClose}>
      <SurfaceCard elevation="overlay" className="w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-full bg-accent/15 grid place-items-center shrink-0">
            <RefreshCcw className="w-5 h-5 text-accent" />
          </div>
          <div className="flex-1">
            <h3 className="font-bold text-lg">Rebook {booking.cafe.name}?</h3>
            <p className="text-sm text-muted-foreground mt-1">
              We'll prefill the form with your usual: {booking.persons} {booking.persons === 1 ? "person" : "people"} at {booking.booking_time.slice(0, 5)}
              {booking.table_no ? `, Table ${booking.table_no}` : ""}.
            </p>
          </div>
        </div>
        <div className="flex gap-2 mt-5">
          <Button variant="outline" className="flex-1" onClick={onClose}>Not now</Button>
          <Button variant="hero" className="flex-1" onClick={() => onProceed({ persons: booking.persons, time: booking.booking_time.slice(0, 5), tableNo: booking.table_no })}>
            <Sparkles className="w-4 h-4 mr-1" /> Continue
          </Button>
        </div>
      </SurfaceCard>
    </div>
  );
}
