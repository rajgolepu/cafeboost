import { useEffect, useState } from "react";
import { Loader2, Plus, Pencil, Save, X, Package } from "lucide-react";
import { toast } from "sonner";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";

type Plan = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  price_monthly_inr: number;
  price_yearly_inr: number | null;
  features: string[];
  max_locations: number;
  max_customers: number | null;
  is_active: boolean;
  display_order: number;
};

const fmtINR = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

export default function AdminPlans() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { document.title = "Plans — CafeBoost Admin"; }, []);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("subscription_plans")
      .select("*")
      .order("display_order", { ascending: true });
    if (error) toast.error(error.message);
    else setPlans((data as Plan[]) ?? []);
    setLoading(false);
  };

  useEffect(() => { void load(); }, []);

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    const payload = {
      code: editing.code,
      name: editing.name,
      description: editing.description,
      price_monthly_inr: editing.price_monthly_inr,
      price_yearly_inr: editing.price_yearly_inr,
      features: editing.features,
      max_locations: editing.max_locations,
      max_customers: editing.max_customers,
      is_active: editing.is_active,
      display_order: editing.display_order,
    };
    const { error } = editing.id
      ? await supabase.from("subscription_plans").update(payload).eq("id", editing.id)
      : await supabase.from("subscription_plans").insert(payload);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(editing.id ? "Plan updated" : "Plan created");
    setEditing(null);
    void load();
  };

  const newPlan = (): Plan => ({
    id: "",
    code: "",
    name: "",
    description: "",
    price_monthly_inr: 0,
    price_yearly_inr: null,
    features: [],
    max_locations: 1,
    max_customers: null,
    is_active: true,
    display_order: plans.length + 1,
  });

  return (
    <SuperAdminLayout
      title="Subscription plans"
      subtitle="Pricing tiers offered to cafe owners"
      action={<Button variant="hero" size="sm" onClick={() => setEditing(newPlan())}><Plus className="w-4 h-4 mr-1" /> New plan</Button>}
    >
      {loading ? (
        <Card className="p-10 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></Card>
      ) : editing ? (
        <Card className="p-6 max-w-2xl">
          <h2 className="font-display text-lg font-bold mb-4">{editing.id ? "Edit plan" : "New plan"}</h2>
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Code <span className="text-destructive">*</span></Label>
                <Input value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value.toLowerCase().replace(/\s+/g, "-") })} placeholder="growth" disabled={!!editing.id} />
                <p className="text-[11px] text-muted-foreground">Slug used in code &amp; URLs. Cannot change after create.</p>
              </div>
              <div className="space-y-1.5">
                <Label>Name <span className="text-destructive">*</span></Label>
                <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Growth" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input value={editing.description ?? ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} maxLength={200} />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Monthly price (₹) <span className="text-destructive">*</span></Label>
                <Input type="number" min={0} value={editing.price_monthly_inr} onChange={(e) => setEditing({ ...editing, price_monthly_inr: parseInt(e.target.value) || 0 })} />
              </div>
              <div className="space-y-1.5">
                <Label>Yearly price (₹)</Label>
                <Input type="number" min={0} value={editing.price_yearly_inr ?? ""} onChange={(e) => setEditing({ ...editing, price_yearly_inr: e.target.value ? parseInt(e.target.value) : null })} />
              </div>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label>Max locations</Label>
                <Input type="number" min={1} value={editing.max_locations} onChange={(e) => setEditing({ ...editing, max_locations: parseInt(e.target.value) || 1 })} />
              </div>
              <div className="space-y-1.5">
                <Label>Max customers (blank = ∞)</Label>
                <Input type="number" min={0} value={editing.max_customers ?? ""} onChange={(e) => setEditing({ ...editing, max_customers: e.target.value ? parseInt(e.target.value) : null })} />
              </div>
              <div className="space-y-1.5">
                <Label>Display order</Label>
                <Input type="number" value={editing.display_order} onChange={(e) => setEditing({ ...editing, display_order: parseInt(e.target.value) || 0 })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Features (one per line)</Label>
              <textarea
                className="w-full min-h-[120px] p-3 border border-input rounded-md text-sm font-mono"
                value={(editing.features ?? []).join("\n")}
                onChange={(e) => setEditing({ ...editing, features: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })}
                placeholder={"Up to 500 customers\nLoyalty rewards"}
              />
            </div>
            <div className="flex items-center justify-between border-t border-border pt-4">
              <div className="flex items-center gap-3">
                <Switch checked={editing.is_active} onCheckedChange={(v) => setEditing({ ...editing, is_active: v })} />
                <Label className="cursor-pointer">Active (shown publicly)</Label>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setEditing(null)}><X className="w-4 h-4 mr-1" /> Cancel</Button>
                <Button variant="hero" onClick={save} disabled={saving || !editing.code || !editing.name}>
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Save className="w-4 h-4 mr-1" /> Save</>}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      ) : plans.length === 0 ? (
        <Card className="p-10 text-center">
          <Package className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="font-display text-xl font-bold">No plans yet</p>
          <Button variant="hero" className="mt-4" onClick={() => setEditing(newPlan())}><Plus className="w-4 h-4 mr-1" /> Create first plan</Button>
        </Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {plans.map((p) => (
            <Card key={p.id} className={`p-5 ${!p.is_active ? "opacity-60" : ""}`}>
              <div className="flex items-start justify-between mb-3">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground font-bold">{p.code}</p>
                  <h3 className="font-display text-2xl font-bold">{p.name}</h3>
                  {!p.is_active && <span className="text-[10px] text-destructive font-bold uppercase">Hidden</span>}
                </div>
                <Button variant="ghost" size="icon" onClick={() => setEditing(p)}><Pencil className="w-4 h-4" /></Button>
              </div>
              <p className="text-3xl font-display font-bold">{fmtINR(p.price_monthly_inr)}<span className="text-sm font-normal text-muted-foreground">/mo</span></p>
              {/* BUG-ADM-7 FIX: surface the yearly price — it's the bigger revenue lever for SaaS and was hidden in the DB. */}
              {p.price_yearly_inr != null && (
                <p className="text-xs text-muted-foreground mt-1 font-semibold">
                  or {fmtINR(p.price_yearly_inr)}/yr
                </p>
              )}
              {p.description && <p className="text-xs text-muted-foreground mt-2">{p.description}</p>}
              <ul className="mt-4 space-y-1.5">
                {(p.features ?? []).map((f, i) => (
                  <li key={i} className="text-xs flex items-start gap-2">
                    <span className="text-success mt-0.5">✓</span> {f}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </SuperAdminLayout>
  );
}
