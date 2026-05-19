import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CustomerLayout } from "@/components/CustomerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, CalendarCheck, AlertCircle, Users, Minus, Plus } from "lucide-react";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { createBooking, validateAgainstOpeningHours } from "@/services/bookingService";
import { supabase } from "@/integrations/supabase/client";

type DayHours = { open: string; close: string; closed?: boolean };
type OpeningHours = Partial<Record<string, DayHours>>;

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function generateTimeSlots(open?: string, close?: string): string[] {
  const start = open ?? "09:00";
  const end = close ?? "22:00";
  const slots: string[] = [];
  let h = parseInt(start.split(":")[0]);
  const m = 0;
  const eh = parseInt(end.split(":")[0]);
  while (h < eh) {
    slots.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    h++;
  }
  return slots;
}

export default function CustomerBook() {
  const cafe = useActiveCafe();
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const today = new Date().toISOString().slice(0, 10);

  const [date, setDate] = useState(today);
  const [time, setTime] = useState("");
  const [persons, setPersons] = useState(2);
  const [notes, setNotes] = useState("");
  const [name, setName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [openingHours, setOpeningHours] = useState<OpeningHours | null>(null);
  const [slotInfo, setSlotInfo] = useState<{ remaining: number; capacity: number } | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [tables, setTables] = useState<{ table_id: string; table_number: string; table_name: string; seats: number }[]>([]);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [tablesLoading, setTablesLoading] = useState(false);

  useEffect(() => {
    if (!cafe) return;
    void supabase.from("cafes").select("opening_hours").eq("id", cafe.id).maybeSingle()
      .then(({ data }) => setOpeningHours((data?.opening_hours as OpeningHours) ?? null));
  }, [cafe]);

  // Generate time slots based on opening hours for the selected day
  const timeSlots = useMemo(() => {
    if (!date) return generateTimeSlots();
    // If no opening hours configured at all, treat as open all day
    if (!openingHours || Object.keys(openingHours).length === 0) return generateTimeSlots();
    const dayIdx = new Date(`${date}T00:00:00`).getDay();
    const dayKey = DAY_KEYS[dayIdx];
    const cfg = openingHours[dayKey];
    // If this specific day isn't configured, treat as open all day
    if (!cfg) return generateTimeSlots();
    // Only show "closed" if explicitly marked closed
    if (cfg.closed) return [];
    return generateTimeSlots(cfg.open, cfg.close);
  }, [date, openingHours]);

  // Auto-select first available time when slots change
  useEffect(() => {
    if (timeSlots.length > 0 && !timeSlots.includes(time)) {
      // Pick a reasonable default (evening for dinner, or first slot)
      const evening = timeSlots.find(t => t >= "18:00") ?? timeSlots[Math.floor(timeSlots.length / 2)];
      setTime(evening);
    }
  }, [timeSlots, time]);

  // Live availability check
  useEffect(() => {
    if (!cafe || !date || !time) return;
    const ohErr = validateAgainstOpeningHours(date, time, openingHours);
    if (ohErr) { setInlineError(ohErr); setSlotInfo(null); setTables([]); return; }
    setInlineError(null);
    void supabase.rpc("check_slot_availability", { _cafe_id: cafe.id, _date: date, _time: time })
      .then(({ data }) => {
        if (!data) return;
        const a = data as { remaining: number; capacity: number; taken: number };
        setSlotInfo({ remaining: a.remaining, capacity: a.capacity });
      });
  }, [cafe, date, time, openingHours]);

  // Fetch available tables when date/time/persons change
  useEffect(() => {
    if (!cafe || !date || !time || inlineError) { setTables([]); return; }
    setTablesLoading(true);
    setSelectedTable(null);
    void supabase.rpc("get_available_tables_for_booking", {
      _cafe_id: cafe.id, _persons: persons, _booking_date: date, _booking_time: time,
    }).then(({ data }) => {
      setTables((data as typeof tables) ?? []);
      setTablesLoading(false);
    });
  }, [cafe, date, time, persons, inlineError]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cafe) return;
    if (!user) {
      navigate(`/auth?mode=signup&returnTo=${encodeURIComponent("/app/book")}`);
      return;
    }
    if (inlineError) { toast.error(inlineError); return; }
    if (!time) { toast.error("Please select a time"); return; }
    const customerName = (name || profile?.full_name || user.email || "Customer").trim();
    setSaving(true);
    try {
      const result = await createBooking({
        cafeId: cafe.id,
        customerUserId: user.id,
        customerName,
        customerPhone: (phone || profile?.phone || "").trim() || null,
        date, time, persons,
        notes: notes.trim() || null,
      });
      // Save the selected table on the booking
      if (selectedTable && result?.id) {
        await supabase.from("bookings").update({ table_no: selectedTable }).eq("id", result.id);
      }
      toast.success("Table booked!");
      setDone(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not book");
    } finally {
      setSaving(false);
    }
  };

  if (!cafe) {
    navigate("/discover");
    return null;
  }

  if (done) {
    return (
      <CustomerLayout title="Book a Table" subtitle={cafe?.name}>
        <Card className="p-8 text-center">
          <CalendarCheck className="w-14 h-14 text-success mx-auto mb-4" />
          <p className="font-display text-2xl font-bold">Table Booked!</p>
          <p className="text-sm text-muted-foreground mt-2">
            {date} at {time} for {persons} {persons === 1 ? "person" : "people"}
          </p>
          <p className="text-xs text-muted-foreground mt-1">You'll see it in your bookings.</p>
          <div className="flex gap-2 justify-center mt-6">
            <Button variant="outline" onClick={() => { setDone(false); setNotes(""); }}>Book another</Button>
            <Button variant="hero" onClick={() => navigate("/app/bookings")}>My Bookings</Button>
          </div>
        </Card>
      </CustomerLayout>
    );
  }

  const slotFull = slotInfo != null && slotInfo.remaining < persons;
  const cafeClosedToday = timeSlots.length === 0;

  return (
    <CustomerLayout title="Book a Table" subtitle={cafe?.name}>
      <Card className="p-5 sm:p-6">
        <form onSubmit={submit} className="space-y-5">
          {/* Name & Phone */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="bk-name" className="text-xs font-semibold">Name *</Label>
              <Input id="bk-name" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" required maxLength={80} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bk-phone" className="text-xs font-semibold">Phone</Label>
              <Input id="bk-phone" type="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+91 98765 43210" maxLength={20} />
            </div>
          </div>

          {/* Date */}
          <div className="space-y-1.5">
            <Label htmlFor="bk-date" className="text-xs font-semibold">Date *</Label>
            <Input id="bk-date" type="date" min={today} value={date} onChange={e => setDate(e.target.value)} required className="appearance-none" />
          </div>

          {/* Time — grouped by period for cleaner UI */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Time *</Label>
            {cafeClosedToday ? (
              <p className="text-sm text-destructive">Cafe is closed on this day. Pick another date.</p>
            ) : (
              <div className="space-y-3">
                {(() => {
                  const groups: Record<string, string[]> = {};
                  for (const t of timeSlots) {
                    const h = parseInt(t);
                    const label = h < 12 ? "Morning" : h < 15 ? "Afternoon" : h < 18 ? "Evening" : "Night";
                    if (!groups[label]) groups[label] = [];
                    groups[label].push(t);
                  }
                  return Object.entries(groups).map(([label, slots]) => (
                    <div key={label}>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">{label}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {slots.map(t => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setTime(t)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
                              time === t
                                ? "bg-accent text-accent-foreground shadow-sm"
                                : "bg-muted/60 text-muted-foreground hover:bg-muted"
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>
                  ));
                })()}
              </div>
            )}
          </div>

          {/* Party size — stepper */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Party Size *</Label>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setPersons(Math.max(1, persons - 1))}
                className="w-10 h-10 rounded-full bg-muted grid place-items-center hover:bg-muted/80 transition-colors">
                <Minus className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-muted-foreground" />
                <span className="text-lg font-bold w-6 text-center">{persons}</span>
              </div>
              <button type="button" onClick={() => setPersons(Math.min(20, persons + 1))}
                className="w-10 h-10 rounded-full bg-muted grid place-items-center hover:bg-muted/80 transition-colors">
                <Plus className="w-4 h-4" />
              </button>
              <span className="text-xs text-muted-foreground ml-2">{persons === 1 ? "person" : "people"}</span>
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <Label htmlFor="bk-notes" className="text-xs font-semibold">Special requests</Label>
            <Input id="bk-notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Allergies, high chair, window seat…" maxLength={300} />
          </div>

          {/* Table picker */}
          {time && !inlineError && !cafeClosedToday && (
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Choose a Table (optional)</Label>
              {tablesLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Checking tables…
                </div>
              ) : tables.length === 0 ? (
                <p className="text-xs text-muted-foreground py-1">No specific tables to choose — the cafe will assign one on arrival.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {tables.map(t => (
                    <button
                      key={t.table_id}
                      type="button"
                      onClick={() => setSelectedTable(selectedTable === t.table_number ? null : t.table_number)}
                      className={`p-3 rounded-xl border text-left transition-all ${
                        selectedTable === t.table_number
                          ? "border-accent bg-accent/10 ring-2 ring-accent/30"
                          : "border-border hover:border-accent/50 hover:bg-muted/50"
                      }`}
                    >
                      <p className="font-bold text-sm">Table {t.table_number}</p>
                      <p className="text-xs text-muted-foreground">{t.seats} seats{t.table_name ? ` · ${t.table_name}` : ''}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Availability feedback */}
          {inlineError && (
            <div className="flex items-start gap-2 text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> {inlineError}
            </div>
          )}
          {!inlineError && slotFull && (
            <div className="flex items-start gap-2 text-sm text-amber-700 bg-amber-500/10 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>Only {slotInfo!.remaining} seats left. Reduce party size or pick another time.</span>
            </div>
          )}
          {!inlineError && !slotFull && slotInfo && time && (
            <p className="text-xs text-muted-foreground flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" /> {slotInfo.remaining} seats available
            </p>
          )}

          <Button type="submit" variant="hero" size="lg" className="w-full h-12 text-base"
            disabled={saving || !!inlineError || cafeClosedToday || !time}>
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : "Book Table"}
          </Button>
        </form>
      </Card>
    </CustomerLayout>
  );
}
