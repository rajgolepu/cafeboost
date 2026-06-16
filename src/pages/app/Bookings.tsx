/**
 * CustomerBookings — view + manage the signed-in user's reservations.
 *
 * Phase 1 fix: tabs (Upcoming | Past | Cancelled) with the correct sort
 * (upcoming ASC = next first, past DESC = most recent first), plus a
 * confirm-modal for cancel and a "Get directions" / "Add to calendar"
 * quick action on each row.
 */
import { useEffect, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { Calendar, MapPin, Users, Clock, CalendarCheck, Navigation, CalendarPlus, X, AlertCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

type Booking = {
  id: string;
  cafe_id: string;
  booking_date: string;
  booking_time: string;
  persons: number;
  status: 'pending' | 'confirmed' | 'checked_in' | 'no_show' | 'cancelled' | 'completed';
  notes: string | null;
  table_no: string | null;
  cafe: { name: string; address: string | null; slug: string };
};

type Tab = "upcoming" | "past" | "cancelled";

function startMs(b: Booking): number {
  // ISO date YYYY-MM-DD + HH:mm[:ss] time → local Date.
  // booking_time is stored as "HH:mm" or "HH:mm:ss" in the DB — trim to HH:mm
  // before constructing the ISO string, otherwise we end up with invalid
  // "T18:00:00:00" and Date returns NaN.
  const hhmm = b.booking_time.slice(0, 5);
  return new Date(`${b.booking_date}T${hhmm}:00`).getTime();
}

export default function CustomerBookings() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("upcoming");
  const [confirmCancel, setConfirmCancel] = useState<Booking | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    const fetchBookings = async () => {
      const { data, error } = await supabase
        .from("bookings")
        .select("*, cafe:cafes_safe(name, address, slug)")
        .eq("customer_user_id", user.id)
        .order("booking_date", { ascending: false });

      if (error) {
        console.error("Error fetching bookings:", error);
        toast.error("Couldn't load your bookings. Please try again.");
      } else {
        setBookings((data ?? []) as unknown as Booking[]);
      }
      setLoading(false);
    };

    fetchBookings();
  }, [user]);

  // Realtime: refresh list when own bookings change
  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel(`my-bookings:${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings", filter: `customer_user_id=eq.${user.id}` },
        async () => {
          const { data } = await supabase
            .from("bookings")
            .select("*, cafe:cafes_safe(name, address, slug)")
            .eq("customer_user_id", user.id)
            .order("booking_date", { ascending: false });
          setBookings((data ?? []) as unknown as Booking[]);
        })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [user]);

  const getStatusColor = (status: Booking['status']) => {
    switch (status) {
      case 'confirmed':
      case 'checked_in':
        return 'bg-success/15 text-success border-success/20';
      case 'pending': return 'bg-amber-500/15 text-amber-700 border-amber-500/20';
      case 'cancelled':
      case 'no_show': return 'bg-destructive/15 text-destructive border-destructive/20';
      case 'completed': return 'bg-muted text-muted-foreground border-border';
      default: return 'bg-muted text-muted-foreground border-border';
    }
  };

  const now = Date.now();

  const filtered = useMemo(() => {
    const byTab = bookings.filter((b) => {
      if (tab === "cancelled") return b.status === "cancelled";
      if (tab === "past") {
        return b.status === "completed" || b.status === "no_show" || startMs(b) < now;
      }
      // upcoming
      return (b.status === "pending" || b.status === "confirmed" || b.status === "checked_in") && startMs(b) >= now;
    });
    if (tab === "upcoming") {
      return [...byTab].sort((a, b) => startMs(a) - startMs(b)); // next first
    }
    return [...byTab].sort((a, b) => startMs(b) - startMs(a));     // most recent first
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

  const handleCancel = async (b: Booking) => {
    setCancelling(true);
    try {
      const { error } = await supabase.rpc("cancel_booking_atomic", { _booking_id: b.id });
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

  // Guest: show prompt to sign in (rendered AFTER all hooks to obey rules-of-hooks)
  if (!user) {
    return (
      <>
        <PageHeader title="My Bookings" subtitle="Manage your table reservations" />
        <div className="text-center py-20 bg-muted/30 rounded-3xl border border-dashed border-border px-6">
          <CalendarCheck className="w-16 h-16 text-muted-foreground/20 mx-auto mb-4" />
          <h3 className="text-xl font-display font-bold">Sign in to view bookings</h3>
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
              <span className={`text-[10px] font-bold rounded-full px-1.5 py-0.5 ${isActive ? "bg-accent/15 text-accent" : "bg-muted text-muted-foreground"}`}>
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <PageSkeleton variant="list" rows={3} />
      ) : filtered.length === 0 ? (
        <Card className="p-12 text-center">
          <CalendarCheck className="w-16 h-16 text-muted-foreground/20 mx-auto mb-4" />
          <h3 className="text-xl font-display font-bold">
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
            return (
              <Card key={b.id} className="p-4 sm:p-5 overflow-hidden border-l-4 border-l-accent">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-base">{b.cafe.name}</h4>
                      <Badge variant="outline" className={`capitalize ${getStatusColor(b.status)}`}>
                        {b.status.replace('_', ' ')}
                      </Badge>
                      {b.table_no && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-accent/15 text-accent border border-accent/20">
                          Table {b.table_no}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      <div className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" /> {new Date(`${b.booking_date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
                      <div className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> {b.booking_time}</div>
                      <div className="flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> {b.persons} {b.persons === 1 ? "person" : "people"}</div>
                      <div className="flex items-center gap-1.5 font-mono text-xs tracking-wider">#{code}</div>
                    </div>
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
                      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmCancel(b)}>
                        <X className="w-3.5 h-3.5 mr-1" /> Cancel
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
          <div className="bg-card w-full max-w-sm rounded-2xl border border-border shadow-2xl p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-destructive/15 grid place-items-center shrink-0">
                <AlertCircle className="w-5 h-5 text-destructive" />
              </div>
              <div className="flex-1">
                <h3 className="font-display font-bold text-lg">Cancel this booking?</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  {confirmCancel.cafe.name} on {confirmCancel.booking_date} at {confirmCancel.booking_time} for {confirmCancel.persons} {confirmCancel.persons === 1 ? "person" : "people"}.
                </p>
                {isWithinTwoHours(confirmCancel) && (
                  <p className="text-xs text-amber-700 bg-amber-500/10 rounded-lg px-2 py-1.5 mt-2">
                    ⚠️ You're cancelling within 2 hours of the reservation. The cafe may still hold this table for you.
                  </p>
                )}
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <Button variant="outline" className="flex-1" onClick={() => setConfirmCancel(null)} disabled={cancelling}>
                Keep booking
              </Button>
              <Button variant="destructive" className="flex-1" onClick={() => handleCancel(confirmCancel)} disabled={cancelling}>
                {cancelling ? "Cancelling…" : "Yes, cancel"}
              </Button>
            </div>
          </div>
        </div>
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
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CafeBoost//Booking//EN",
    "BEGIN:VEVENT",
    `UID:${b.id}@cafeboost`,
    `DTSTAMP:${start}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:Table at ${b.cafe.name}`,
    `DESCRIPTION:Booking code: ${b.id.slice(-6).toUpperCase()}\\nParty: ${b.persons}`,
    b.cafe.address ? `LOCATION:${b.cafe.address}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}
