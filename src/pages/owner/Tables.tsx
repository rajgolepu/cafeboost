/**
 * OwnerTables — manage cafe tables (Phase 1: list view + add/edit/delete)
 *
 * Phase 2 will add a visual floor plan. For now this is a tight, mobile-friendly
 * list that lets the owner create tables, change status, and see which table
 * is currently assigned to a booking.
 */
import { useEffect, useState } from "react";
import { OwnerLayout } from "@/components/OwnerLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Plus, Pencil, Trash2, Utensils, Sparkles, Wrench, CheckCircle2, X, MapPin, Users } from "lucide-react";
import { useOwnerCafe } from "@/hooks/useOwnerCafe";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { toast } from "sonner";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { closeTableSession } from "@/services/tableSessionService";
import { LogOut } from "lucide-react";

type TableRow = Database["public"]["Tables"]["tables"]["Row"];
type TableStatus = Database["public"]["Enums"]["table_status"];
type SessionRow = Database["public"]["Tables"]["table_sessions"]["Row"];

const STATUS_LABEL: Record<TableStatus, string> = {
  available: "Available",
  occupied: "Occupied",
  reserved: "Reserved",
  cleaning: "Cleaning",
  out_of_service: "Out of service",
};

const STATUS_STYLE: Record<TableStatus, string> = {
  available: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  occupied: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
  reserved: "bg-amber-500/15 text-warning dark:text-amber-300 border-amber-500/30",
  cleaning: "bg-accent/10 text-accent border-accent/20",
  out_of_service: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/30",
};

const STATUS_ICON: Record<TableStatus, React.ReactNode> = {
  available: <CheckCircle2 className="w-3.5 h-3.5" />,
  occupied: <Utensils className="w-3.5 h-3.5" />,
  reserved: <Sparkles className="w-3.5 h-3.5" />,
  cleaning: <Sparkles className="w-3.5 h-3.5" />,
  out_of_service: <Wrench className="w-3.5 h-3.5" />,
};

export default function OwnerTables() {
  const { cafe, loading: cafeLoading } = useOwnerCafe();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<TableRow | null>(null);
  const [creating, setCreating] = useState(false);

  const tablesQ = useQuery({
    queryKey: ["tables", cafe?.id],
    queryFn: async () => {
      if (!cafe) return [];
      const { data, error } = await supabase
        .from("tables")
        .select("*")
        .eq("cafe_id", cafe.id)
        .order("table_number");
      if (error) throw error;
      return (data ?? []) as TableRow[];
    },
    enabled: !!cafe,
  });

  // Open dining sessions (who's at each table right now)
  const sessionsQ = useQuery({
    queryKey: ["table-sessions", cafe?.id],
    queryFn: async () => {
      if (!cafe) return [];
      const { data, error } = await supabase
        .from("table_sessions")
        .select("id, table_id, table_no, join_code, opened_at, order_count, state")
        .eq("cafe_id", cafe.id)
        .eq("state", "open");
      if (error) throw error;
      return (data ?? []) as (SessionRow & { join_code: string })[];
    },
    enabled: !!cafe,
  });

  // Real-time updates
  useEffect(() => {
    if (!cafe) return;
    const ch = supabase
      .channel(`tables:${cafe.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tables", filter: `cafe_id=eq.${cafe.id}` },
        () => qc.invalidateQueries({ queryKey: ["tables", cafe.id] }))
      .on("postgres_changes", { event: "*", schema: "public", table: "table_sessions", filter: `cafe_id=eq.${cafe.id}` },
        () => qc.invalidateQueries({ queryKey: ["table-sessions", cafe.id] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [cafe, qc]);

  const closeSession = useMutation({
    mutationFn: async (sessionId: string) => closeTableSession(sessionId, "owner_closed"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["table-sessions", cafe?.id] });
      qc.invalidateQueries({ queryKey: ["tables", cafe?.id] });
      toast.success("Session closed — table freed");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to close session"),
  });

  const upsert = useMutation({
    mutationFn: async (input: { id?: string; table_number: string; table_name: string | null; capacity: number; location_description: string | null; notes: string | null }) => {
      if (!cafe) throw new Error("No cafe");
      if (input.id) {
        const { error } = await supabase.from("tables").update({
          table_number: input.table_number,
          table_name: input.table_name,
          capacity: input.capacity,
          location_description: input.location_description,
          notes: input.notes,
          updated_at: new Date().toISOString(),
        }).eq("id", input.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("tables").insert({
          cafe_id: cafe.id,
          table_number: input.table_number,
          table_name: input.table_name,
          capacity: input.capacity,
          location_description: input.location_description,
          notes: input.notes,
          status: "available",
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tables", cafe?.id] });
      toast.success(editing ? "Table updated" : "Table added");
      setEditing(null);
      setCreating(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to save"),
  });

  const setStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: TableStatus }) => {
      const { error } = await supabase.rpc("update_table_status", {
        _table_id: id,
        _status: status,
        _order_id: null,
        _booking_id: null,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tables", cafe?.id] }),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("tables").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tables", cafe?.id] });
      toast.success("Table deleted");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to delete"),
  });

  if (cafeLoading) {
    return <OwnerLayout title="Tables"><div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div></OwnerLayout>;
  }
  if (!cafe) {
    return <OwnerLayout title="Tables"><p className="text-muted-foreground">No cafe found.</p></OwnerLayout>;
  }

  const tables = tablesQ.data ?? [];
  const openSessions = sessionsQ.data ?? [];
  const sessionFor = (tableId: string) => openSessions.find((s) => s.table_id === tableId);
  const summary: Record<TableStatus, number> = { available: 0, occupied: 0, reserved: 0, cleaning: 0, out_of_service: 0 };
  for (const t of tables) summary[t.status] = (summary[t.status] ?? 0) + 1;
  const totalSeats = tables.reduce((s, t) => s + t.capacity, 0);

  return (
    <OwnerLayout
      title="Tables"
      subtitle={`${tables.length} table${tables.length === 1 ? "" : "s"} · ${totalSeats} seats`}
      action={
        <Button variant="hero" size="sm" onClick={() => setCreating(true)}>
          <Plus className="w-4 h-4 mr-1.5" /> Add table
        </Button>
      }
    >
      {/* Status summary */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-5">
        {(Object.keys(STATUS_LABEL) as TableStatus[]).map((k) => (
          <Card key={k} className={`p-3 border ${STATUS_STYLE[k]}`}>
            <p className="text-[11px] uppercase tracking-wide font-semibold opacity-80">{STATUS_LABEL[k]}</p>
            <p className="text-2xl font-bold tabular-nums">{summary[k]}</p>
          </Card>
        ))}
      </div>

      {tables.length === 0 ? (
        <Card className="p-12 text-center">
          <Utensils className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">No tables yet</p>
          <p className="text-sm text-muted-foreground mt-1">Add your first table so customers can start booking.</p>
          <Button className="mt-4" onClick={() => setCreating(true)}>
            <Plus className="w-4 h-4 mr-1.5" /> Add table
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {tables.map((t) => (
            <Card key={t.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-bold text-lg">
                      {t.table_name ? `${t.table_number} · ${t.table_name}` : `Table ${t.table_number}`}
                    </h3>
                    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${STATUS_STYLE[t.status]}`}>
                      {STATUS_ICON[t.status]} {STATUS_LABEL[t.status]}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground mt-1.5">
                    <span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {t.capacity} seats</span>
                    {t.location_description && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {t.location_description}</span>}
                  </div>
                  {t.notes && <p className="text-xs text-muted-foreground mt-1.5">📝 {t.notes}</p>}
                  {(() => {
                    const s = sessionFor(t.id);
                    if (!s) return null;
                    const mins = Math.max(0, Math.round((Date.now() - new Date(s.opened_at).getTime()) / 60000));
                    return (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-accent/25 bg-accent/[0.07] px-2.5 py-2">
                        <p className="text-[11px] font-semibold text-accent leading-snug">
                          Dining session{typeof s.join_code === "string" && s.join_code ? <> · code <span className="font-mono tracking-widest">{s.join_code}</span></> : null}
                          <span className="text-muted-foreground font-medium"> · {s.order_count} {s.order_count === 1 ? "order" : "orders"} · {mins}m</span>
                        </p>
                        <button
                          type="button"
                          disabled={closeSession.isPending}
                          onClick={() => closeSession.mutate(s.id)}
                          className="text-[11px] font-bold px-2 py-1 rounded-md bg-accent/15 text-accent hover:bg-accent/25 transition-colors inline-flex items-center gap-1 shrink-0"
                        >
                          <LogOut className="w-3 h-3" /> Close
                        </button>
                      </div>
                    );
                  })()}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button type="button" onClick={() => setEditing(t)}
                    className="w-8 h-8 grid place-items-center rounded-md hover:bg-muted text-muted-foreground hover:text-foreground" aria-label="Edit table">
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={() => {
                    if (window.confirm(`Delete Table ${t.table_number}? This cannot be undone.`)) remove.mutate(t.id);
                  }}
                    className="w-8 h-8 grid place-items-center rounded-md hover:bg-destructive/10 text-muted-foreground hover:text-destructive" aria-label="Delete table">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Quick status actions */}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {t.status !== "available" && (
                  <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setStatus.mutate({ id: t.id, status: "available" })}>
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Mark available
                  </Button>
                )}
                {t.status !== "occupied" && (
                  <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setStatus.mutate({ id: t.id, status: "occupied" })}>
                    <Utensils className="w-3.5 h-3.5 mr-1" /> Mark occupied
                  </Button>
                )}
                {t.status !== "cleaning" && (
                  <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setStatus.mutate({ id: t.id, status: "cleaning" })}>
                    <Sparkles className="w-3.5 h-3.5 mr-1" /> Mark cleaning
                  </Button>
                )}
                {t.status !== "out_of_service" && (
                  <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setStatus.mutate({ id: t.id, status: "out_of_service" })}>
                    <Wrench className="w-3.5 h-3.5 mr-1" /> Mark OOS
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Add/Edit drawer */}
      {(creating || editing) && (
        <TableEditDialog
          initial={editing}
          onClose={() => { setCreating(false); setEditing(null); }}
          onSave={(input) => upsert.mutate(input)}
          saving={upsert.isPending}
        />
      )}
    </OwnerLayout>
  );
}

function TableEditDialog({ initial, onClose, onSave, saving }: {
  initial: TableRow | null;
  onClose: () => void;
  onSave: (input: { id?: string; table_number: string; table_name: string | null; capacity: number; location_description: string | null; notes: string | null }) => void;
  saving: boolean;
}) {
  const [tableNumber, setTableNumber] = useState(initial?.table_number ?? "");
  const [tableName, setTableName] = useState(initial?.table_name ?? "");
  const [capacity, setCapacity] = useState(initial?.capacity ?? 2);
  const [location, setLocation] = useState(initial?.location_description ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");

  return (
    <div className="fixed inset-0 z-50 grid place-items-end sm:place-items-center bg-black/40 backdrop-blur-sm p-0 sm:p-4" onClick={onClose}>
      <div className="bg-card w-full sm:max-w-md sm:rounded-2xl rounded-t-2xl border border-border shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-border">
          <h3 className="font-bold text-lg">{initial ? "Edit table" : "Add table"}</h3>
          <button type="button" onClick={onClose} className="w-8 h-8 grid place-items-center rounded-md hover:bg-muted">
            <X className="w-4 h-4" />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!tableNumber.trim()) { toast.error("Table number is required"); return; }
            if (capacity < 1 || capacity > 50) { toast.error("Capacity must be 1–50"); return; }
            onSave({
              id: initial?.id,
              table_number: tableNumber.trim(),
              table_name: tableName.trim() || null,
              capacity: Number(capacity),
              location_description: location.trim() || null,
              notes: notes.trim() || null,
            });
          }}
          className="p-4 space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Number *</Label>
              <Input value={tableNumber} onChange={(e) => setTableNumber(e.target.value)} placeholder="T5" maxLength={20} required />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Capacity *</Label>
              <Input type="number" min={1} max={50} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} required />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Name (optional)</Label>
            <Input value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder="Patio booth" maxLength={50} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Location (optional)</Label>
            <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Near the window" maxLength={100} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Notes (optional)</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="High chair available, etc." maxLength={300} rows={2} />
          </div>
          <div className="flex gap-2 pt-2">
            <Button type="button" variant="outline" className="flex-1" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="hero" className="flex-1" disabled={saving}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : initial ? "Save changes" : "Add table"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
