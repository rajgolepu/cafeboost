import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CustomerLayout } from "@/components/CustomerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, CalendarCheck, Users, Minus, Plus, AlertCircle } from "lucide-react";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

type AvailableTable = { table_id: string; table_number: string; table_name: string; seats: number };

export default function CustomerBook() {
  const cafe = useActiveCafe();
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const today = new Date().toISOString().slice(0, 10);

  const [step, setStep] = useState<1 | 2 | 3>(1); // 1=date/time/size, 2=pick table, 3=confirm
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("");
  const [persons, setPersons] = useState(2);
  const [name, setName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [notes, setNotes] = useState("");
  const [selectedTable, setSelectedTable] = useState<AvailableTable | null>(null);
  const [tables, setTables] = useState<AvailableTable[]>([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [acceptsReservations, setAcceptsReservations] = useState<boolean | null>(null);
  const [duration, setDuration] = useState(90);

  // Check if cafe accepts reservations
  useEffect(() => {
    if (!cafe) return;
    void supabase.from("cafes").select("accept_reservations, booking_duration_minutes").eq("id", cafe.id).maybeSingle()
      .then(({ data }) => {
        setAcceptsReservations(data?.accept_reservations ?? false);
        setDuration(data?.booking_duration_minutes ?? 90);
      });
  }, [cafe]);

  // Time slots: 1-hour intervals from 9am to 10pm
  const timeSlots = useMemo(() => {
    const slots: string[] = [];
    for (let h = 9; h <= 21; h++) slots.push(`${String(h).padStart(2, "0")}:00`);
    return slots;
  }, []);

  // Auto-select evening time
  useEffect(() => {
    if (!time && timeSlots.length) setTime(timeSlots.find(t => t >= "19:00") ?? timeSlots[6]);
  }, [timeSlots, time]);

  // Fetch available tables when moving to step 2
  const loadTables = async () => {
    if (!cafe || !date || !time) return;
    setTablesLoading(true);
    const { data } = await supabase.rpc("get_available_tables_for_booking", {
      _cafe_id: cafe.id, _persons: persons, _booking_date: date, _booking_time: time,
    });
    setTables((data as AvailableTable[]) ?? []);
    setTablesLoading(false);
  };

  const goToStep2 = () => {
    if (!time) { toast.error("Pick a time"); return; }
    void loadTables();
    setStep(2);
    setSelectedTable(null);
  };

  const goToStep3 = () => {
    if (!selectedTable) { toast.error("Pick a table"); return; }
    setStep(3);
  };

  const submit = async () => {
    if (!cafe || !user || !selectedTable) return;
    const customerName = (name || profile?.full_name || user.email || "Customer").trim();
    if (!customerName) { toast.error("Enter your name"); return; }
    setSaving(true);
    try {
      const { data: bookingId, error } = await supabase.rpc("create_booking_atomic", {
        _cafe_id: cafe.id,
        _customer_user_id: user.id,
        _customer_name: customerName,
        _customer_phone: (phone || profile?.phone || "").trim() || null,
        _booking_date: date,
        _booking_time: time,
        _persons: persons,
        _notes: notes.trim() || null,
        _table_no: selectedTable.table_number,
      });
      if (error) throw new Error(error.message.includes("already booked") ? "This table was just booked by someone else. Please pick another." : error.message);
      toast.success("Table booked!");
      setDone(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not book");
    } finally {
      setSaving(false);
    }
  };

  if (!cafe) { navigate("/discover"); return null; }

  // Cafe doesn't accept reservations
  if (acceptsReservations === false) {
    return (
      <CustomerLayout title="Book a Table" subtitle={cafe.name}>
        <Card className="p-8 text-center">
          <AlertCircle className="w-12 h-12 text-muted-foreground/40 mx-auto mb-4" />
          <p className="font-display text-xl font-bold">Reservations are closed</p>
          <p className="text-sm text-muted-foreground mt-2">This cafe is not accepting table reservations right now. You can still walk in and order.</p>
          <Button variant="outline" className="mt-6" onClick={() => navigate("/app/menu")}>Browse Menu</Button>
        </Card>
      </CustomerLayout>
    );
  }

  if (acceptsReservations === null) {
    return <CustomerLayout title="Book a Table"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin" /></div></CustomerLayout>;
  }

  if (done) {
    return (
      <CustomerLayout title="Book a Table" subtitle={cafe.name}>
        <Card className="p-8 text-center">
          <CalendarCheck className="w-14 h-14 text-success mx-auto mb-4" />
          <p className="font-display text-2xl font-bold">Booked!</p>
          <p className="text-sm text-muted-foreground mt-2">
            Table {selectedTable?.table_number} · {date} at {time} · {persons} {persons === 1 ? "person" : "people"}
          </p>
          <p className="text-xs text-muted-foreground mt-1">Duration: {duration} minutes. Please arrive on time.</p>
          <div className="flex gap-2 justify-center mt-6">
            <Button variant="outline" onClick={() => { setDone(false); setStep(1); setSelectedTable(null); }}>Book another</Button>
            <Button variant="hero" onClick={() => navigate("/app/bookings")}>My Bookings</Button>
          </div>
        </Card>
      </CustomerLayout>
    );
  }

  return (
    <CustomerLayout title="Book a Table" subtitle={cafe.name}>
      {/* Progress indicator */}
      <div className="flex items-center gap-2 mb-6">
        {[1, 2, 3].map(s => (
          <div key={s} className="flex items-center gap-2 flex-1">
            <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${step >= s ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>{s}</div>
            {s < 3 && <div className={`flex-1 h-0.5 ${step > s ? "bg-accent" : "bg-muted"}`} />}
          </div>
        ))}
      </div>

      {/* Step 1: Date, Time, Party Size */}
      {step === 1 && (
        <Card className="p-5 space-y-5">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Date</Label>
            <Input type="date" min={today} value={date} onChange={e => setDate(e.target.value)} />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Time</Label>
            <div className="grid grid-cols-4 gap-1.5">
              {timeSlots.map(t => (
                <button key={t} type="button" onClick={() => setTime(t)}
                  className={`py-2 rounded-lg text-sm font-medium transition-all ${time === t ? "bg-accent text-accent-foreground" : "bg-muted/60 text-muted-foreground hover:bg-muted"}`}>
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Party Size</Label>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setPersons(Math.max(1, persons - 1))} className="w-9 h-9 rounded-full bg-muted grid place-items-center"><Minus className="w-4 h-4" /></button>
              <span className="text-lg font-bold w-6 text-center">{persons}</span>
              <button type="button" onClick={() => setPersons(Math.min(20, persons + 1))} className="w-9 h-9 rounded-full bg-muted grid place-items-center"><Plus className="w-4 h-4" /></button>
              <span className="text-xs text-muted-foreground ml-1">{persons === 1 ? "person" : "people"}</span>
            </div>
          </div>

          <Button variant="hero" size="lg" className="w-full" onClick={goToStep2}>
            Find Available Tables →
          </Button>
        </Card>
      )}

      {/* Step 2: Pick a Table */}
      {step === 2 && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold">{date} · {time} · {persons} pax</p>
              <p className="text-xs text-muted-foreground">Each booking is {duration} minutes</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setStep(1)}>← Change</Button>
          </div>

          {tablesLoading ? (
            <div className="grid place-items-center py-10"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
          ) : tables.length === 0 ? (
            <div className="text-center py-8">
              <Users className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" />
              <p className="font-semibold">No tables available</p>
              <p className="text-sm text-muted-foreground mt-1">All tables are booked for this time. Try a different time or date.</p>
              <Button variant="outline" size="sm" className="mt-4" onClick={() => setStep(1)}>Pick another time</Button>
            </div>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{tables.length} table{tables.length > 1 ? "s" : ""} available. Tap to select:</p>
              <div className="grid grid-cols-2 gap-3">
                {tables.map(t => (
                  <button key={t.table_id} type="button" onClick={() => setSelectedTable(t)}
                    className={`p-4 rounded-xl border-2 text-left transition-all ${
                      selectedTable?.table_id === t.table_id
                        ? "border-accent bg-accent/10 shadow-sm"
                        : "border-border hover:border-accent/40"
                    }`}>
                    <p className="font-bold">Table {t.table_number}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      <Users className="w-3 h-3 inline mr-1" />{t.seats} seats
                      {t.table_name && <span className="ml-1">· {t.table_name}</span>}
                    </p>
                  </button>
                ))}
              </div>
              <Button variant="hero" size="lg" className="w-full" onClick={goToStep3} disabled={!selectedTable}>
                Continue with Table {selectedTable?.table_number ?? "..."} →
              </Button>
            </>
          )}
        </Card>
      )}

      {/* Step 3: Confirm details */}
      {step === 3 && (
        <Card className="p-5 space-y-4">
          <div className="bg-accent/5 border border-accent/20 rounded-xl p-4">
            <p className="font-bold text-lg">Table {selectedTable?.table_number}</p>
            <p className="text-sm text-muted-foreground">{date} · {time} – {(() => { const [h] = time.split(":").map(Number); const end = h + Math.floor(duration / 60); return `${String(end).padStart(2, "0")}:${String(duration % 60).padStart(2, "0")}`; })()} · {persons} pax</p>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Your Name *</Label>
              <Input value={name} onChange={e => setName(e.target.value)} placeholder="Full name" required />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Phone</Label>
              <Input type="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+91 98765 43210" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Special requests</Label>
              <Input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Allergies, birthday, window seat…" />
            </div>
          </div>

          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setStep(2)}>← Back</Button>
            <Button variant="hero" className="flex-1" onClick={submit} disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Confirm Booking"}
            </Button>
          </div>
        </Card>
      )}
    </CustomerLayout>
  );
}
