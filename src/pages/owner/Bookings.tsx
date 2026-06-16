/**
 * OwnerBookings — the cafe-side bookings manager.
 *
 * Phase 1 fix: all the lifecycle buttons now call RPCs that atomically
 * update the booking AND the assigned table. No more naked UPDATEs that
 * leave tables in stale "available" state while a customer is sitting
 * there. Also adds a "Today" default tab and an inline table assignment
 * dropdown.
 */
import { useEffect, useRef, useState } from "react";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, CalendarCheck, Phone, X, Search, Users, MapPin, Armchair, ChevronDown, CheckCircle2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { toast } from "sonner";

type Booking = Database["public"]["Tables"]["bookings"]["Row"];
type Status = Database["public"]["Enums"]["booking_status"];
type TableRow = Database["public"]["Tables"]["tables"]["Row"];

type Tab = "today" | "upcoming" | "past" | "all";

const TABS: { key: Tab; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "upcoming", label: "Upcoming" },
  { key: "past", label: "Past" },
  { key: "all", label: "All" },
];

function statusPill(s: Status) {
  if (s === "confirmed" || s === "checked_in") return "bg-success/15 text-success";
  if (s === "cancelled" || s === "no_show") return "bg-destructive/15 text-destructive";
  if (s === "completed") return "bg-muted text-muted-foreground";
  return "bg-amber-500/15 text-amber-700";
}

function startMs(b: Booking): number {
  // ISO date YYYY-MM-DD + HH:mm[:ss] time → local Date.
  // booking_time is stored as "HH:mm" or "HH:mm:ss" in the DB — trim to HH:mm
  // before constructing the ISO string, otherwise we end up with invalid
  // "T18:00:00:00" and Date returns NaN.
  const hhmm = b.booking_time.slice(0, 5);
  return new Date(`${b.booking_date}T${hhmm}:00`).getTime();
}

export default function OwnerBookings() {
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("today");
  const [search, setSearch] = useState("");
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const [assignOpenFor, setAssignOpenFor] = useState<string | null>(null);

  useEffect(() => {
    if (!cafe) return;
    let cancelled = false;
    setLoading(true);

    const fetcher = async () => {
      const [bRes, tRes] = await Promise.all([
        supabase.from("bookings").select("*").eq("cafe_id", cafe.id)
          .order("booking_date", { ascending: false }).order("booking_time", { ascending: false }).limit(200),
        supabase.from("tables").select("*").eq("cafe_id", cafe.id).order("table_number"),
      ]);
      if (!cancelled) {
        setBookings((bRes.data as Booking[]) ?? []);
        setTables((tRes.data as TableRow[]) ?? []);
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

  const update = async (id: string, status: Status, extra: Partial<Booking> = {}) => {
    const { error } = await supabase.from("bookings").update({ status, ...extra }).eq("id", id);
    if (error) toast.error(error.message);
    else setBookings((prev) => prev.map(b => b.id === id ? { ...b, status, ...extra } : b));
  };

  // Lifecycle buttons use the new RPCs so the assigned table moves with the booking
  const doCheckIn = async (b: Booking) => {
    if (!b.table_no) {
      toast.error("Assign a table first");
      return;
    }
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

  const today = new Date().toISOString().slice(0, 10);
  const visible = bookings.filter(b => {
    if (tab === "all") return true;
    if (tab === "today") return b.booking_date === today;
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
      b.id.toLowerCase().includes(q)
    );
  })
  .sort((a, b) => {
    // Within each tab, sort by date+time:
    //   - Today/Upcoming: ASC (earliest first)
    //   - Past/All: most recent first
    if (tab === "today" || tab === "upcoming") return startMs(a) - startMs(b);
    return startMs(b) - startMs(a);
  });

  const todayCount = bookings.filter(b => b.booking_date === today).length;

  return (
    <OwnerLayout title="Bookings" subtitle={`${bookings.length} total · ${todayCount} today`}>
      <div className="flex gap-2 mb-5 border-b border-border overflow-x-auto">
        {TABS.map(t => {
          const isActive = tab === t.key;
          return (
            <button key={t.key} type="button" onClick={() => setTab(t.key)}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-smooth whitespace-nowrap ${
                isActive ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
              }`}>
              {t.label}
              {t.key === "today" && todayCount > 0 && (
                <span className="ml-1.5 text-[10px] font-bold rounded-full px-1.5 py-0.5 bg-accent/15 text-accent">{todayCount}</span>
              )}
            </button>
          );
        })}
      </div>
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          placeholder="Search by customer name, phone, date, or table..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-10"
        />
      </div>
      {tables.length === 0 && tab !== "past" && tab !== "all" && (
        <Card className="p-5 mb-4 border-amber-500/30 bg-amber-500/5">
          <p className="text-sm">
            ⚠️ You don't have any tables set up yet. <a href="/#/owner/tables" className="underline font-semibold">Add tables</a> so customers can pick a spot when they book.
          </p>
        </Card>
      )}
      {visible.length === 0 ? (
        <Card className="p-10 text-center">
          <CalendarCheck className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="font-display text-xl font-bold">{search.trim() ? "No matching bookings" : `No ${tab} bookings`}</p>
          {tab === "today" && (
            <p className="text-sm text-muted-foreground mt-1">When customers book for today, they'll appear here in real time.</p>
          )}
        </Card>
      ) : (
        <div className="space-y-3">
          {visible.map(b => {
            const code = b.id.slice(-6).toUpperCase();
            const isOpen = assignOpenFor === b.id;
            const otherTables = tables.filter(t => t.table_number !== b.table_no);
            return (
              <Card key={b.id} className="p-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold">{b.customer_name}</p>
                      <span className="font-mono text-[10px] tracking-wider text-muted-foreground">#{code}</span>
                      <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${statusPill(b.status)}`}>
                        {b.status.replace("_", " ")}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {new Date(`${b.booking_date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} · {b.booking_time} · {b.persons} {b.persons === 1 ? "person" : "people"}
                    </p>
                    {b.customer_phone && (
                      <p className="text-xs text-muted-foreground inline-flex items-center gap-1 mt-1">
                        <Phone className="w-3 h-3" /> {b.customer_phone}
                      </p>
                    )}
                    {b.notes && <p className="text-xs text-muted-foreground mt-1">📝 {b.notes}</p>}
                  </div>
                  {/* Table badge / assign */}
                  <div className="shrink-0">
                    {b.table_no ? (
                      <div className="inline-flex items-center gap-1.5 bg-accent/15 text-accent border border-accent/20 rounded-full px-3 py-1 text-xs font-semibold">
                        <Armchair className="w-3.5 h-3.5" />
                        Table {b.table_no}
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
                          <button type="button" onClick={() => { setAssignOpenFor(null); }}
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
                            {t.status === "reserved" && <span className="text-amber-600">· reserved</span>}
                            {t.status === "cleaning" && <span className="text-orange-600">· cleaning</span>}
                            {t.status === "out_of_service" && <span className="text-zinc-500">· OOS</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-3 flex gap-2 justify-end flex-wrap">
                  {b.status === "pending" && <Button variant="hero" size="sm" onClick={() => update(b.id, "confirmed", { confirmed_at: new Date().toISOString() })}>Confirm</Button>}
                  {(b.status === "pending" || b.status === "confirmed") && (
                    <Button variant="outline" size="sm" onClick={() => doCheckIn(b)} disabled={!b.table_no} title={!b.table_no ? "Assign a table first" : undefined}>
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Check in
                    </Button>
                  )}
                  {b.status === "checked_in" && (
                    <Button variant="outline" size="sm" onClick={() => doComplete(b)}>
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Complete
                    </Button>
                  )}
                  {(b.status === "pending" || b.status === "confirmed") && (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => doNoShow(b)}>No-show</Button>
                      <Button variant="ghost" size="sm" onClick={() => doCancel(b)}><X className="w-3 h-3 mr-1" /> Cancel</Button>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </OwnerLayout>
  );
}
