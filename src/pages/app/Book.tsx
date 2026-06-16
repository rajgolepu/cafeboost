/**
 * CustomerBook — reserve a table at the active cafe.
 *
 * Flow: date → time → party size → contact → (optional) table → confirm.
 * Uses the `get_available_tables_for_booking` RPC (with 90-min overlap
 * check) for the table picker, and the `create_booking_atomic` RPC
 * for the reservation itself. If the cafe has zero tables configured
 * we fall back to a no-table reservation.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/PageHeader";
import { SurfaceCard } from "@/components/design-system/SurfaceCard";
import { Loader2, CalendarCheck, AlertCircle, Users, Minus, Plus, CalendarPlus, Navigation, Copy, Check, MapPin, Coffee, Clock } from "lucide-react";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { createBooking, validateAgainstOpeningHours } from "@/services/bookingService";
import { supabase } from "@/integrations/supabase/client";

type DayHours = { open: string; close: string; closed?: boolean };
type OpeningHours = Partial<Record<string, DayHours>>;

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const PHONE_RE = /^[6-9]\d{9}$/; // Indian 10-digit, no country code

function generateTimeSlots(open?: string, close?: string): string[] {
  const start = open ?? "08:00";
  const end = close ?? "22:00";
  const slots: string[] = [];
  let [h, m] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  while (h < eh || (h === eh && m <= em)) {
    slots.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    m += 30;
    if (m >= 60) { h++; m = 0; }
  }
  return slots;
}

type AvailableTable = {
  table_id: string;
  table_number: string;
  table_name: string | null;
  seats: number;
  location_description: string | null;
};

type ConfirmationState = {
  bookingId: string;
  code: string;
  cafeAddress: string | null;
  cafeName: string;
  cafeSlug: string;
};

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
  const [done, setDone] = useState<ConfirmationState | null>(null);
  const [openingHours, setOpeningHours] = useState<OpeningHours | null>(null);
  const [slotInfo, setSlotInfo] = useState<{ remaining: number; capacity: number } | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const [availableTables, setAvailableTables] = useState<AvailableTable[]>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  useEffect(() => {
    if (!cafe) return;
    void supabase.from("cafes_safe").select("opening_hours").eq("id", cafe.id).maybeSingle()
      .then(({ data }) => setOpeningHours((data?.opening_hours as OpeningHours) ?? null));
  }, [cafe]);

  // Generate time slots based on opening hours for the selected day.
  // Empty opening_hours (or no config for the day) = open with default hours
  // (8:00–22:00). Only return [] when the day is explicitly marked closed.
  const timeSlots = useMemo(() => {
    if (!date) return generateTimeSlots();
    const dayIdx = new Date(`${date}T00:00:00`).getDay();
    const dayKey = DAY_KEYS[dayIdx];
    const cfg = openingHours?.[dayKey];
    if (cfg?.closed) return [];
    return generateTimeSlots(cfg?.open, cfg?.close);
  }, [date, openingHours]);

  // Auto-pick the first time slot ONLY on first render or when date changes
  // and the current time isn't in the new slot list. Prevents yanking the
  // user's manual selection when slots regenerate.
  useEffect(() => {
    if (timeSlots.length > 0 && (!time || !timeSlots.includes(time))) {
      const evening = timeSlots.find(t => t >= "18:00") ?? timeSlots[Math.floor(timeSlots.length / 2)];
      setTime(evening);
    } else if (timeSlots.length === 0 && time) {
      setTime("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeSlots.join(","), date]);

  // Live availability check + table list
  useEffect(() => {
    if (!cafe || !date || !time) return;
    const ohErr = validateAgainstOpeningHours(date, time, openingHours);
    if (ohErr) { setInlineError(ohErr); setSlotInfo(null); setAvailableTables([]); return; }
    setInlineError(null);
    void supabase.rpc("check_slot_availability", { _cafe_id: cafe.id, _date: date, _time: time })
      .then(({ data }) => {
        if (!data) return;
        const a = data as { remaining: number; capacity: number; taken: number };
        setSlotInfo({ remaining: a.remaining, capacity: a.capacity });
      });

    // Reset table selection when slot changes
    setSelectedTable(null);
    setLoadingTables(true);
    void supabase.rpc("get_available_tables_for_booking", {
      _cafe_id: cafe.id,
      _persons: persons,
      _booking_date: date,
      _booking_time: time,
    })
      .then(({ data, error }) => {
        if (error) { console.warn("get_available_tables_for_booking", error); return; }
        setAvailableTables((data ?? []) as AvailableTable[]);
      })
      .finally(() => setLoadingTables(false));
  }, [cafe, date, time, persons, openingHours]);

  const phoneError = phone && !PHONE_RE.test(phone.replace(/\D/g, "").slice(-10))
    ? "Enter a valid 10-digit Indian mobile number"
    : null;
  const showPhoneError = phoneTouched && !!phoneError;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cafe) return;
    if (!user) {
      navigate(`/auth?mode=signup&returnTo=${encodeURIComponent("/app/book")}`);
      return;
    }
    if (inlineError) { toast.error(inlineError); return; }
    if (!time) { toast.error("Please select a time"); return; }
    if (!name.trim()) { toast.error("Please enter your name"); return; }
    if (phone && !PHONE_RE.test(phone.replace(/\D/g, "").slice(-10))) {
      toast.error("Enter a valid 10-digit Indian mobile number");
      return;
    }
    const customerName = name.trim();
    const cleanPhone = phone.replace(/\D/g, "").slice(-10);
    setSaving(true);
    try {
      const { id } = await createBooking({
        cafeId: cafe.id,
        customerUserId: user.id,
        customerName,
        customerPhone: cleanPhone || null,
        date, time, persons,
        notes: notes.trim() || null,
        tableNo: selectedTable,
      });
      // Fetch the cafe's address for the directions link
      const { data: cafeRow } = await supabase
        .from("cafes_safe")
        .select("address, slug, name")
        .eq("id", cafe.id)
        .maybeSingle();
      const code = (id as string).slice(-6).toUpperCase();
      setDone({
        bookingId: id as string,
        code,
        cafeAddress: cafeRow?.address ?? null,
        cafeName: cafeRow?.name ?? cafe.name ?? "",
        cafeSlug: cafeRow?.slug ?? "",
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not book");
    } finally {
      setSaving(false);
    }
  };

  if (!cafe) {
    // No active cafe context — render nothing while the parent route handles
    // the navigation to /discover (the public cafe entry sets the active cafe).
    return null;
  }

  if (done) {
    return (
      <>
        <PageHeader title="Table booked!" subtitle={done.cafeName} />
        <SurfaceCard elevation="overlay" className="p-6 sm:p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-success/15 grid place-items-center mx-auto mb-4">
            <CalendarCheck className="w-9 h-9 text-success" />
          </div>
          <p className="font-display text-2xl font-bold">You're all set ☕</p>
          <p className="text-sm text-muted-foreground mt-2">
            {date} at {time} · {persons} {persons === 1 ? "person" : "people"}
            {selectedTable ? ` · Table ${selectedTable}` : ""}
          </p>

          {/* Booking code */}
          <div className="mt-5 mx-auto max-w-xs rounded-2xl border-2 border-dashed border-accent/40 bg-accent/5 p-4">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Show this code on arrival</p>
            <div className="flex items-center justify-center gap-2 mt-1.5">
              <p className="font-display text-3xl font-bold tracking-widest text-accent">{done.code}</p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(done.code).then(() => {
                    setCodeCopied(true);
                    setTimeout(() => setCodeCopied(false), 1500);
                  });
                }}
                className="w-8 h-8 grid place-items-center rounded-md hover:bg-accent/10 text-muted-foreground"
                aria-label="Copy code"
              >
                {codeCopied ? <Check className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Quick actions */}
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Button variant="outline" size="sm" asChild>
              <a href={buildICSLink(done, date, time, persons)} download={`booking-${done.code}.ics`}>
                <CalendarPlus className="w-4 h-4 mr-1.5" /> Add to calendar
              </a>
            </Button>
            {done.cafeAddress && (
              <Button variant="outline" size="sm" asChild>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(done.cafeAddress)}`}
                  target="_blank" rel="noreferrer"
                >
                  <Navigation className="w-4 h-4 mr-1.5" /> Directions
                </a>
              </Button>
            )}
            {done.cafeSlug && (
              <Button variant="outline" size="sm" onClick={() => navigate(`/cafe/${done.cafeSlug}`)}>
                <Coffee className="w-4 h-4 mr-1.5" /> View cafe
              </Button>
            )}
          </div>

          <div className="flex gap-2 justify-center mt-6">
            <Button variant="ghost" onClick={() => { setDone(null); setNotes(""); setSelectedTable(null); }}>Book another</Button>
            <Button variant="hero" onClick={() => navigate("/app/bookings")}>My Bookings</Button>
          </div>
        </SurfaceCard>
      </>
    );
  }

  const slotFull = slotInfo != null && slotInfo.remaining < persons;
  const cafeClosedToday = timeSlots.length === 0;

  return (
    <>
      <PageHeader title="Book a Table" subtitle={cafe?.name} />
      <SurfaceCard elevation="raised" className="p-5 sm:p-6">
        <form onSubmit={submit} className="space-y-5">
          {/* Name & Phone */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="bk-name" className="text-xs font-semibold">Name *</Label>
              <Input id="bk-name" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" required maxLength={80} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bk-phone" className="text-xs font-semibold">
                Phone <span className="text-muted-foreground font-normal">(optional)</span>
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground select-none">🇮🇳 +91</span>
                <Input
                  id="bk-phone"
                  type="tel"
                  inputMode="numeric"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  onBlur={() => setPhoneTouched(true)}
                  placeholder="98765 43210"
                  maxLength={10}
                  className="pl-16"
                  aria-invalid={showPhoneError}
                />
              </div>
              {showPhoneError && <p className="text-xs text-destructive">{phoneError}</p>}
            </div>
          </div>

          {/* Date */}
          <div className="space-y-1.5">
            <Label htmlFor="bk-date" className="text-xs font-semibold">Date *</Label>
            <Input id="bk-date" type="date" min={today} value={date} onChange={e => setDate(e.target.value)} required className="appearance-none" />
          </div>

          {/* Time — pill selector for mobile */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Time *</Label>
            {cafeClosedToday ? (
              <p className="text-sm text-destructive">Cafe is closed on this day. Pick another date.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {timeSlots.map(t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTime(t)}
                    className={`px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                      time === t
                        ? "bg-accent text-accent-foreground shadow-sm"
                        : "bg-muted text-muted-foreground hover:bg-muted/80"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Party size — stepper */}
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
              <span className="text-xs text-muted-foreground ml-2">{persons === 1 ? "person" : "people"}</span>
            </div>
          </div>

          {/* Table picker — shown only when slot has tables */}
          {time && !cafeClosedToday && !inlineError && (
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
                    {availableTables.map((t) => (
                      <button
                        key={t.table_id}
                        type="button"
                        onClick={() => setSelectedTable(selectedTable === t.table_number ? null : t.table_number)}
                        className={`text-left p-3 rounded-xl border transition-all ${
                          selectedTable === t.table_number
                            ? "border-accent bg-accent/10 ring-2 ring-accent/30"
                            : "border-border bg-card hover:border-accent/40 hover:bg-accent/5"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <p className="font-bold text-sm">Table {t.table_number}</p>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{t.seats} seats</span>
                        </div>
                        {(t.table_name || t.location_description) && (
                          <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                            {t.table_name || t.location_description}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                  {selectedTable && (
                    <button type="button" onClick={() => setSelectedTable(null)}
                      className="text-xs text-muted-foreground hover:text-foreground underline">
                      No preference — let the host choose
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* Notes */}
          <div className="space-y-1.5">
            <Label htmlFor="bk-notes" className="text-xs font-semibold">Special requests</Label>
            <Textarea id="bk-notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Allergies, high chair, window seat…" maxLength={300} rows={2} />
          </div>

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
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><Users className="w-3.5 h-3.5" /> {slotInfo.remaining} seats available</span>
              {selectedTable && <span className="inline-flex items-center gap-1.5 text-accent"><MapPin className="w-3.5 h-3.5" /> Table {selectedTable} held for 90 min</span>}
              <span className="inline-flex items-center gap-1.5 ml-auto"><Clock className="w-3.5 h-3.5" /> 90-min slot</span>
            </div>
          )}

          <Button type="submit" variant="hero" size="lg" className="w-full h-12 text-base"
            disabled={saving || !!inlineError || slotFull || cafeClosedToday || !time || (!!phone && !!phoneError)}>
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : "Book Table"}
          </Button>
        </form>
      </SurfaceCard>
    </>
  );
}

function buildICSLink(done: ConfirmationState, date: string, time: string, persons: number): string {
  // Build a minimal ICS file as a data: URL so the user can save it
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  // Start: yyyy-mm-ddTHH:mm:00
  const start = `${y}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}T${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}00`;
  // End: +90 minutes
  const endDate = new Date(Date.UTC(y, m - 1, d, hh, mm + 90));
  const ey = endDate.getUTCFullYear();
  const em = endDate.getUTCMonth() + 1;
  const ed = endDate.getUTCDate();
  const eh = endDate.getUTCHours();
  const eM = endDate.getUTCMinutes();
  const end = `${ey}${String(em).padStart(2, "0")}${String(ed).padStart(2, "0")}T${String(eh).padStart(2, "0")}${String(eM).padStart(2, "0")}00`;
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CafeBoost//Booking//EN",
    "BEGIN:VEVENT",
    `UID:${done.bookingId}@cafeboost`,
    `DTSTAMP:${start}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:Table booking at ${done.cafeName} (${done.code})`,
    `DESCRIPTION:Booking code: ${done.code}\\nParty size: ${persons}\\nShow this code on arrival.`,
    done.cafeAddress ? `LOCATION:${done.cafeAddress}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}
