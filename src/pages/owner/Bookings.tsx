/**
 * OwnerBookings — v2: cafe-side bookings manager.
 *
 * Adds: no-show risk badge based on history, occasion/requests display,
 * waitlist section, time-period grouping in Today view, inline stats footer.
 */
import { useEffect, useRef, useState } from "react";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Input } from "@/components/ui/input";
import {
  Loader2, CalendarCheck, Phone, X, Search, Users, Armchair,
  ChevronDown, CheckCircle2, AlertTriangle, Cake, Heart, Star, Briefcase,
  Laptop, Coffee, Clock, Sparkles, ChevronRight, Hourglass, ArrowDownToLine,
} from "lucide-react";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import { localDateStr } from "@/lib/date";
import type { Database } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Booking = Database["public"]["Tables"]["bookings"]["Row"];
type Status = Database["public"]["Enums"]["booking_status"];
type TableRow = Database["public"]["Tables"]["tables"]["Row"];
type Tab = "today" | "upcoming" | "waitlist" | "past" | "all";

const TABS: { key: Tab; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "upcoming", label: "Upcoming" },
  { key: "waitlist", label: "Waitlist" },
  { key: "past", label: "Past" },
  { key: "all", label: "All" },
];

const OCCASION_ICON: Record<string, typeof Cake> = {
  birthday: Cake, date_night: Heart, anniversary: Star, business: Briefcase, remote_work: Laptop, friends: Users, just_dining: Coffee,
};

function statusPill(s: Status) {
  if (s === "confirmed" || s === "checked_in") return "bg-success/15 text-success";
  if (s === "cancelled" || s === "no_show") return "bg-destructive/15 text-destructive";
  if (s === "completed") return "bg-muted text-muted-foreground";
  return "bg-amber-500/15 text-warning";
}

function startMs(b: Booking): number {
  const hhmm = b.booking_time.slice(0, 5);
  return new Date(`${b.booking_date}T${hhmm}:00`).getTime();
}

function timePeriod(time: string): string {
  const [h] = time.split(":").map(Number);
  if (h < 11) return "🌅 Breakfast";
  if (h < 15) return "☀️ Lunch";
  if (h < 18) return "🌇 Afternoon";
  if (h < 22) return "🌙 Dinner";
  return "🌃 Late";
}

export default function OwnerBookings() {
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingTotal, setBookingTotal] = useState<number | null>(null);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("today");
  const [search, setSearch] = useState("");
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const [assignOpenFor, setAssignOpenFor] = useState<string | null>(null);
  const [stats, setStats] = useState<{ noShowRate: number; avgParty: number; peakPeriod: string }>({ noShowRate: 0, avgParty: 0, peakPeriod: "—" });

  useEffect(() => {
    if (!cafe) return;
    let cancelled = false;
    setLoading(true);

    const fetcher = async () => {
      const [bRes, tRes] = await Promise.all([
        supabase.from("bookings").select("*", { count: "exact" }).eq("cafe_id", cafe.id)
          .order("booking_date", { ascending: false })
          .order("booking_time", { ascending: false })
          .limit(500), // cap keeps the page fast — the true total comes from `count`
        supabase.from("tables").select("*").eq("cafe_id", cafe.id).order("table_number"),
      ]);
      if (!cancelled) {
        const bs = (bRes.data as Booking[]) ?? [];
        setBookings(bs);
        // True row count, independent of the display cap below.
        setBookingTotal(bRes.count ?? bs.length);
        setTables((tRes.data as TableRow[]) ?? []);

        // Compute stats
        const completed = bs.filter(b => b.status === "completed" || b.status === "no_show");
        const noShowRate = completed.length > 0 ? (bs.filter(b => b.status === "no_show").length / completed.length) * 100 : 0;
        const parties = bs.filter(b => b.status !== "no_show" && b.status !== "cancelled").map(b => b.persons);
        const avgParty = parties.length > 0 ? parties.reduce((a, c) => a + c, 0) / parties.length : 0;
        // Peak period: which period has the most completed bookings
        const periodCounts: Record<string, number> = {};
        for (const b of bs.filter(b => b.status === "completed")) {
          const p = timePeriod(b.booking_time);
          periodCounts[p] = (periodCounts[p] ?? 0) + 1;
        }
        const peakPeriod = Object.entries(periodCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "—";
        setStats({ noShowRate, avgParty, peakPeriod });

        setLoading(false);
      }
    };
    void fetcher();

    if (channelRef.current) { void supabase.removeChannel(channelRef.current); channelRef.current = null; }
    const ch = supabase
      .channel(`bookings:${cafe.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "bookings", filter: `cafe_id=eq.${cafe.id}` },
        (p) => {
          const fresh = p.new as Booking;
          setBookings((prev) => prev.find(b => b.id === fresh.id) ? prev : [fresh, ...prev]);
          toast.success(`New booking from ${fresh.customer_name}`, { description: `${fresh.booking_date} · ${fresh.booking_time} · ${fresh.persons} ppl` });
        })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "bookings", filter: `cafe_id=eq.${cafe.id}` },
        (p) => setBookings((prev) => prev.map(b => b.id === (p.new as Booking).id ? (p.new as Booking) : b)))
      .on("postgres_changes", { event: "*", schema: "public", table: "tables", filter: `cafe_id=eq.${cafe.id}` },
        async () => {
          const { data } = await supabase.from("tables").select("*").eq("cafe_id", cafe.id).order("table_number");
          setTables((data as TableRow[]) ?? []);
        })
      .subscribe();
    channelRef.current = ch;
    return () => {
      cancelled = true;
      if (channelRef.current) { void supabase.removeChannel(channelRef.current); channelRef.current = null; }
    };
  }, [cafe]);

  const doCheckIn = async (b: Booking) => {
    if (!b.table_no) { toast.error("Assign a table first"); return; }
    const { error } = await supabase.rpc("check_in_booking", { _booking_id: b.id });
    if (error) { toast.error(error.message); return; }
    setBookings((prev) => prev.map((x) => x.id === b.id ? { ...x, status: "checked_in" as const, checked_in_at: new Date().toISOString() } : x));
    toast.success("Checked in — table marked occupied");
    void refreshTables();
  };

  const doComplete = async (b: Booking) => {
    const { error } = await supabase.rpc("complete_booking", { _booking_id: b.id });
    if (error) { toast.error(error.message); return; }
    setBookings((prev) => prev.map((x) => x.id === b.id ? { ...x, status: "completed" as const, checked_out_at: new Date().toISOString() } : x));
    toast.success("Completed — table freed");
    void refreshTables();
  };

  const doNoShow = async (b: Booking) => {
    if (!window.confirm(`Mark ${b.customer_name} as a no-show?`)) return;
    const { error } = await supabase.rpc("increment_no_show_count", { _booking_id: b.id });
    if (error) { toast.error(error.message); return; }
    setBookings((prev) => prev.map((x) => x.id === b.id ? { ...x, status: "no_show" as const, no_show_count: (x.no_show_count ?? 0) + 1 } : x));
    toast.success("Marked no-show");
    void refreshTables();
  };

  const doCancel = async (b: Booking) => {
    if (!window.confirm(`Cancel ${b.customer_name}'s booking?`)) return;
    const { error } = await supabase.rpc("cancel_booking_atomic", { _booking_id: b.id });
    if (error) { toast.error(error.message); return; }
    setBookings((prev) => prev.map((x) => x.id === b.id ? { ...x, status: "cancelled" as const } : x));
    toast.success("Cancelled — table freed");
    void refreshTables();
  };

  const doAssignTable = async (b: Booking, tableNo: string) => {
    const { error } = await supabase.rpc("assign_table_to_booking", { _booking_id: b.id, _table_no: tableNo });
    if (error) { toast.error(error.message); return; }
    setBookings((prev) => prev.map((x) => x.id === b.id ? { ...x, table_no: tableNo } : x));
    toast.success(`Assigned Table ${tableNo}`);
    setAssignOpenFor(null);
    void refreshTables();
  };

  const refreshTables = async () => {
    if (!cafe) return;
    const { data } = await supabase.from("tables").select("*").eq("cafe_id", cafe.id).order("table_number");
    setTables((data as TableRow[]) ?? []);
  };

  if (cafeLoading || loading) {
    return <OwnerLayout title="Bookings"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div></OwnerLayout>;
  }
  if (!cafe) {
    return <OwnerLayout title="Bookings"><p className="text-muted-foreground">No cafe found.</p></OwnerLayout>;
  }

  const today = localDateStr();

  // Group visible bookings by time period (only for Today tab)
  const visible = bookings.filter(b => {
    if (tab === "all") return true;
    if (tab === "today") return b.booking_date === today;
    if (tab === "waitlist") return b.waitlist_status === "waiting" || b.waitlist_status === "notified";
    if (tab === "past") return b.booking_date < today || b.status === "completed" || b.status === "no_show";
    return b.booking_date > today;
  })
  .filter(b => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      b.customer_name?.toLowerCase().includes(q) ||
      b.customer_phone?.toLowerCase().includes(q) ||
      b.booking_date?.includes(q) ||
      b.table_no?.toLowerCase().includes(q) ||
      b.id.toLowerCase().includes(q) ||
      b.occasion?.toLowerCase().includes(q)
    );
  })
  .sort((a, b) => {
    if (tab === "waitlist") return (a.waitlist_position ?? 0) - (b.waitlist_position ?? 0);
    if (tab === "today" || tab === "upcoming") return startMs(a) - startMs(b);
    return startMs(b) - startMs(a);
  });

  const todayCount = bookings.filter(b => b.booking_date === today).length;
  const waitlistCount = bookings.filter(b => b.waitlist_status === "waiting" || b.waitlist_status === "notified").length;

  // Group today's bookings by time period
  const groupedByPeriod: Record<string, Booking[]> = {};
  if (tab === "today") {
    for (const b of visible) {
      const p = timePeriod(b.booking_time);
      if (!groupedByPeriod[p]) groupedByPeriod[p] = [];
      groupedByPeriod[p].push(b);
    }
  }

  return (
    <OwnerLayout
      title="Bookings"
      subtitle={`${bookingTotal ?? bookings.length} total · ${todayCount} today${
        (bookingTotal ?? 0) > bookings.length ? ` (showing latest ${bookings.length})` : ""
      }`}
    >
      {/* Stats footer */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <SurfaceCard elevation="raised" className="p-3">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Today</p>
          <p className="text-2xl font-bold mt-0.5">{todayCount}</p>
        </SurfaceCard>
        <SurfaceCard elevation="raised" className="p-3">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Waitlist</p>
          <p className="text-2xl font-bold mt-0.5 flex items-center gap-1.5">
            {waitlistCount > 0 ? <Hourglass className="w-5 h-5 text-accent" /> : null}
            {waitlistCount}
          </p>
        </SurfaceCard>
        <SurfaceCard elevation="raised" className="p-3">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">No-show rate</p>
          <p className="text-2xl font-bold mt-0.5 flex items-center gap-1.5">
            {stats.noShowRate.toFixed(0)}%
            {stats.noShowRate > 15 && <AlertTriangle className="w-4 h-4 text-warning" />}
          </p>
        </SurfaceCard>
        <SurfaceCard elevation="raised" className="p-3">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">Avg party · peak</p>
          <p className="text-lg font-bold mt-0.5">{stats.avgParty.toFixed(1)} · <span className="text-sm font-normal">{stats.peakPeriod}</span></p>
        </SurfaceCard>
      </div>

      <div className="flex gap-2 mb-5 border-b border-border overflow-x-auto">
        {TABS.map(t => {
          const isActive = tab === t.key;
          const badge = t.key === "today" ? todayCount : t.key === "waitlist" ? waitlistCount : 0;
          return (
            <button key={t.key} type="button" onClick={() => setTab(t.key)}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-smooth whitespace-nowrap inline-flex items-center gap-1.5 ${
                isActive ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
              }`}>
              {t.label}
              {badge > 0 && (
                <span className="text-[11px] font-bold rounded-full px-1.5 py-0.5 bg-accent/15 text-accent">{badge}</span>
              )}
            </button>
          );
        })}
      </div>
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input placeholder="Search by name, phone, date, table, or occasion..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" />
      </div>
      {tables.length === 0 && tab !== "past" && tab !== "all" && (
        <Card className="p-5 mb-4 border-warning/30 bg-warning/5">
          <p className="text-sm">⚠️ You don't have any tables set up yet. <a href="/#/owner/tables" className="underline font-semibold">Add tables</a> so customers can pick a spot when they book.</p>
        </Card>
      )}
      {visible.length === 0 ? (
        <Card className="p-10 text-center">
          <CalendarCheck className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">{search.trim() ? "No matching bookings" : `No ${tab} bookings`}</p>
          {tab === "today" && <p className="text-sm text-muted-foreground mt-1">When customers book for today, they'll appear here in real time.</p>}
        </Card>
      ) : tab === "today" ? (
        // Grouped by time period
        <div className="space-y-5">
          {Object.entries(groupedByPeriod).map(([period, items]) => (
            <div key={period}>
              <h3 className="text-sm font-bold text-muted-foreground mb-2 flex items-center gap-1.5">
                {period} <span className="text-xs font-normal">· {items.length} {items.length === 1 ? "booking" : "bookings"}</span>
              </h3>
              <div className="space-y-2.5">
                {items.map(b => <BookingRow key={b.id} b={b} tables={tables} assignOpenFor={assignOpenFor} setAssignOpenFor={setAssignOpenFor} doAssignTable={doAssignTable} doCheckIn={doCheckIn} doComplete={doComplete} doNoShow={doNoShow} doCancel={doCancel} />)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map(b => <BookingRow key={b.id} b={b} tables={tables} assignOpenFor={assignOpenFor} setAssignOpenFor={setAssignOpenFor} doAssignTable={doAssignTable} doCheckIn={doCheckIn} doComplete={doComplete} doNoShow={doNoShow} doCancel={doCancel} />)}
        </div>
      )}
    </OwnerLayout>
  );
}

function BookingRow({ b, tables, assignOpenFor, setAssignOpenFor, doAssignTable, doCheckIn, doComplete, doNoShow, doCancel }: {
  b: Booking;
  tables: TableRow[];
  assignOpenFor: string | null;
  setAssignOpenFor: (v: string | null) => void;
  doAssignTable: (b: Booking, t: string) => void;
  doCheckIn: (b: Booking) => void;
  doComplete: (b: Booking) => void;
  doNoShow: (b: Booking) => void;
  doCancel: (b: Booking) => void;
}) {
  const code = b.id.slice(-6).toUpperCase();
  const isOpen = assignOpenFor === b.id;
  const otherTables = tables.filter(t => t.table_number !== b.table_no);
  const isWaitlisted = b.waitlist_status === "waiting" || b.waitlist_status === "notified";
  const OccIcon = b.occasion ? OCCASION_ICON[b.occasion] : null;
  const isHighNoShowRisk = (b.no_show_count ?? 0) >= 1;

  return (
    <Card className={`p-4 ${isWaitlisted ? "border-l-4 border-l-warning" : b.status === "no_show" ? "border-l-4 border-l-destructive" : ""}`}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-bold">{b.customer_name}</p>
            <span className="font-mono text-[11px] tracking-wider text-muted-foreground">#{code}</span>
            <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${statusPill(b.status)}`}>{b.status.replace("_", " ")}</span>
            {isWaitlisted && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-warning inline-flex items-center gap-0.5">
                <Hourglass className="w-2.5 h-2.5" /> #{b.waitlist_position ?? "?"}
              </span>
            )}
            {isHighNoShowRisk && b.status !== "no_show" && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 inline-flex items-center gap-0.5" title={`${b.no_show_count} previous no-show(s)`}>
                <AlertTriangle className="w-2.5 h-2.5" /> No-show risk ({b.no_show_count})
              </span>
            )}
            {OccIcon && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-700 inline-flex items-center gap-0.5">
                <OccIcon className="w-2.5 h-2.5" /> {b.occasion?.replace(/_/g, ' ')}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {new Date(`${b.booking_date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} · {b.booking_time} · {b.persons} {b.persons === 1 ? "person" : "people"}
          </p>
          {b.customer_phone && (
            <p className="text-xs text-muted-foreground inline-flex items-center gap-1 mt-1"><Phone className="w-3 h-3" /> {b.customer_phone}</p>
          )}
          {b.requests && b.requests.length > 0 && (
            <p className="text-xs text-muted-foreground mt-1 inline-flex items-center gap-1 flex-wrap">
              <Sparkles className="w-3 h-3" />
              {b.requests.map(r => <span key={r} className="px-1.5 py-0.5 rounded-full bg-muted text-[11px]">{r.replace(/_/g, ' ')}</span>)}
            </p>
          )}
          {b.notes && <p className="text-xs text-muted-foreground mt-1">📝 {b.notes}</p>}
        </div>
        {/* Table badge / assign */}
        <div className="shrink-0">
          {b.table_no ? (
            <div className="inline-flex items-center gap-1.5 bg-accent/15 text-accent border border-accent/20 rounded-full px-3 py-1 text-xs font-semibold">
              <Armchair className="w-3.5 h-3.5" /> Table {b.table_no}
              {(b.status === "pending" || b.status === "confirmed") && (
                <button type="button" onClick={() => setAssignOpenFor(isOpen ? null : b.id)} className="ml-1 hover:text-foreground" aria-label="Reassign table">
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (b.status === "pending" || b.status === "confirmed") ? (
            <div className="relative">
              <Button size="sm" variant="outline" onClick={() => setAssignOpenFor(isOpen ? null : b.id)}>
                <Armchair className="w-3.5 h-3.5 mr-1" /> Assign table <ChevronDown className="w-3.5 h-3.5 ml-1" />
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Assign table dropdown */}
      {isOpen && (
        <div className="mt-3 p-3 bg-muted/40 rounded-lg border border-border/60">
          <p className="text-xs font-semibold text-muted-foreground mb-2 inline-flex items-center gap-1.5"><Armchair className="w-3.5 h-3.5" /> Pick a table</p>
          {otherTables.length === 0 && !b.table_no ? (
            <p className="text-xs text-muted-foreground">No tables set up. <a href="/#/owner/tables" className="underline">Add one</a>.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {b.table_no && (
                <button type="button" onClick={() => setAssignOpenFor(null)}
                  className="text-xs px-2.5 py-1.5 rounded-md border border-border bg-card hover:bg-muted text-muted-foreground">
                  Unassign
                </button>
              )}
              {otherTables.map(t => (
                <button key={t.id} type="button" onClick={() => doAssignTable(b, t.table_number)}
                  className="text-xs px-2.5 py-1.5 rounded-md border border-border bg-card hover:border-accent hover:bg-accent/5 inline-flex items-center gap-1.5">
                  <span className="font-semibold">{t.table_number}</span>
                  <span className="text-muted-foreground">·</span>
                  <Users className="w-3 h-3 text-muted-foreground" />{t.capacity}
                  {t.status === "occupied" && <span className="text-blue-600">· occupied</span>}
                  {t.status === "reserved" && <span className="text-warning">· reserved</span>}
                  {t.status === "cleaning" && <span className="text-accent">· cleaning</span>}
                  {t.status === "out_of_service" && <span className="text-zinc-500">· OOS</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-3 flex gap-2 justify-end flex-wrap">
        {b.status === "pending" && b.status !== "pending" && null}
        {b.status === "checked_in" && (
          <Button variant="outline" size="sm" onClick={() => doComplete(b)}>
            <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Complete
          </Button>
        )}
        {(b.status === "pending" || b.status === "confirmed") && (
          <Button variant="outline" size="sm" onClick={() => doCheckIn(b)} disabled={!b.table_no} title={!b.table_no ? "Assign a table first" : undefined}>
            <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Check in
          </Button>
        )}
        {(b.status === "pending" || b.status === "confirmed") && (
          <>
            <Button variant="ghost" size="sm" onClick={() => doNoShow(b)}>No-show</Button>
            <Button variant="ghost" size="sm" onClick={() => doCancel(b)}><X className="w-3 h-3 mr-1" /> Cancel</Button>
          </>
        )}
        {isWaitlisted && (
          <Button variant="outline" size="sm" onClick={() => doCancel(b)}>
            <X className="w-3 h-3 mr-1" /> Remove
          </Button>
        )}
      </div>
    </Card>
  );
}
