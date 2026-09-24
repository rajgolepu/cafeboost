import { useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fmtDate } from "@/lib/datetime";
import { supabase } from "@/integrations/supabase/client";

type Setting = {
  key: string;
  value: unknown;
  description: string | null;
};

type PrivacyRequest = {
  id: string;
  request_type: "withdraw_consent" | "erasure" | "correction" | "export" | "grievance";
  status: "received" | "in_progress" | "completed" | "rejected";
  details: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  created_at: string;
  handled_at: string | null;
};

const REQUEST_LABELS: Record<PrivacyRequest["request_type"], string> = {
  withdraw_consent: "Withdraw consent",
  erasure: "Erase data",
  correction: "Correction",
  export: "Data export",
  grievance: "Grievance",
};

const STATUS_LABELS: Record<PrivacyRequest["status"], string> = {
  received: "Received",
  in_progress: "In progress",
  completed: "Completed",
  rejected: "Rejected",
};

type FieldType = "number" | "email" | "text" | "select";

/**
 * BUG-ADM-8 FIX: typed inputs per setting so super admins no longer have
 * to know the JSON shape of every value. The save() method re-wraps the
 * raw input back into the JSON shape the existing RPCs/RLS expect.
 */
const FIELD_CONFIG: Record<string, { type: FieldType; label: string; options?: string[]; placeholder?: string; hint?: string }> = {
  trial_days: {
    type: "number",
    label: "Trial days",
    placeholder: "14",
    hint: "Number of days new cafes get free before billing starts.",
  },
  support_email: {
    type: "email",
    label: "Support email",
    placeholder: "support@cafeboost.app",
    hint: "Shown to cafe owners in subscription banners and invoices.",
  },
  default_plan_code: {
    type: "select",
    label: "Default plan code",
    options: ["starter", "growth", "roastery"],
    hint: "Plan new cafes are placed on after their trial ends.",
  },
  platform_currency: {
    type: "text",
    label: "Platform currency",
    placeholder: "INR",
    hint: "ISO 4217 code used as the default currency across the platform.",
  },
  past_due_grace_days: {
    type: "number",
    label: "Past-due grace days",
    placeholder: "7",
    hint: "Days a cafe can keep accepting orders after a payment fails.",
  },
};

function getFieldConfig(key: string) {
  if (FIELD_CONFIG[key]) return FIELD_CONFIG[key];
  // Generic fallback for unknown keys — show as text so we never silently
  // mangle a value the super admin typed.
  return { type: "text" as const, label: key, hint: "Stored as JSON" };
}

/** Extract a raw primitive from a JSONB value the DB returned. */
function jsonbToRaw(v: unknown, type: FieldType): string {
  if (v == null) return "";
  // Numbers stored as { days: N } (e.g. trial_days, past_due_grace_days) — show just the number.
  if (type === "number" && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    if (typeof obj.days === "number") return String(obj.days);
  }
  if (type === "number" && typeof v === "number") return String(v);
  if (type === "number" && typeof v === "string") return v;
  // For string-ish types just return the primitive.
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return String(v);
  // Fallback: stringify.
  return JSON.stringify(v);
}

/** Re-wrap a raw primitive back into the JSONB shape the DB expects. */
function rawToJsonb(raw: string, type: FieldType): unknown {
  if (raw.trim() === "") return null;
  if (type === "number") {
    const n = parseInt(raw, 10);
    if (isNaN(n)) throw new Error("Value must be a whole number");
    return { days: n };
  }
  if (type === "email" || type === "text" || type === "select") {
    return raw.trim();
  }
  return raw;
}

export default function AdminSettings() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  // DPDP request queue — withdrawal/erasure/correction/grievance requests
  // submitted from /privacy land here (see privacy_requests migration).
  const [requests, setRequests] = useState<PrivacyRequest[]>([]);
  const [working, setWorking] = useState<string | null>(null);

  const loadRequests = async () => {
    const { data, error } = await supabase
      .from("privacy_requests")
      .select("id, request_type, status, details, customer_name, customer_phone, created_at, handled_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (!error && data) setRequests(data as PrivacyRequest[]);
  };

  useEffect(() => {
    document.title = "Platform settings — CafeBoost Admin";
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase
        .from("platform_settings")
        .select("key, value, description")
        .order("key", { ascending: true });
      if (cancelled) return;
      if (error) toast.error(error.message);
      else {
        const list = (data as Setting[]) ?? [];
        setSettings(list);
        const d: Record<string, string> = {};
        list.forEach((s) => {
          const cfg = getFieldConfig(s.key);
          d[s.key] = jsonbToRaw(s.value, cfg.type);
        });
        setDraft(d);
      }
      setLoading(false);
    })();
    void loadRequests();
    return () => { cancelled = true; };
  }, []);

  const save = async (key: string) => {
    const cfg = getFieldConfig(key);
    setSaving(key);
    let value: unknown;
    try {
      value = rawToJsonb(draft[key] ?? "", cfg.type);
    } catch (e) {
      toast.error((e as Error).message);
      setSaving(null);
      return;
    }
    const { error } = await supabase.from("platform_settings").update({ value }).eq("key", key);
    setSaving(null);
    if (error) { toast.error(error.message); return; }
    toast.success(`${cfg.label} saved`);
    setSettings((prev) => prev.map((s) => (s.key === key ? { ...s, value } : s)));
  };

  const resolveRequest = async (id: string, status: "completed" | "rejected" | "in_progress") => {
    setWorking(id);
    const { error } = await supabase
      .from("privacy_requests")
      .update({ status, handled_at: status === "in_progress" ? null : new Date().toISOString() })
      .eq("id", id);
    setWorking(null);
    if (error) { toast.error(error.message); return; }
    setRequests((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
    toast.success(`Request marked ${STATUS_LABELS[status].toLowerCase()}`);
  };

  if (loading) {
    return (
      <SuperAdminLayout title="Platform settings">
        <Card className="p-10 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></Card>
      </SuperAdminLayout>
    );
  }

  return (
    <SuperAdminLayout title="Platform settings" subtitle="Global configuration values used by the platform">
      <Card className="p-6 max-w-3xl">
        <div className="space-y-5">
          {settings.map((s) => {
            const cfg = getFieldConfig(s.key);
            return (
              <div key={s.key} className="space-y-1.5">
                <Label>{cfg.label}</Label>
                {s.description && <p className="text-[11px] text-muted-foreground">{s.description}</p>}
                {cfg.hint && <p className="text-[11px] text-muted-foreground/80 italic">{cfg.hint}</p>}
                <div className="flex gap-2">
                  {cfg.type === "select" ? (
                    <select
                      className="h-10 rounded-md border border-input bg-background px-3 text-sm flex-1"
                      value={draft[s.key] ?? ""}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [s.key]: e.target.value }))}
                    >
                      <option value="" disabled>Select…</option>
                      {cfg.options?.map((o) => (
                        <option key={o} value={o}>{o}</option>
                      ))}
                    </select>
                  ) : (
                    <Input
                      type={cfg.type === "text" ? "text" : cfg.type}
                      placeholder={cfg.placeholder}
                      value={draft[s.key] ?? ""}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [s.key]: e.target.value }))}
                      className="flex-1"
                    />
                  )}
                  <Button variant="outline" onClick={() => void save(s.key)} disabled={saving === s.key}>
                    {saving === s.key ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Save className="w-4 h-4 mr-1" /> Save</>}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="p-6 max-w-3xl mt-6">
        <h3 className="text-base font-bold mb-1">Privacy &amp; data requests</h3>
        <p className="text-xs text-muted-foreground mb-4">
          Withdrawal, erasure, correction and grievance requests from the customer
          privacy page. Aim to acknowledge quickly and resolve within 30 days (per our
          published promise; DPDP Rules 2025 caps grievance response at 90 days from
          ~May 2027 commencement).
        </p>
        {requests.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">No privacy requests yet.</p>
        ) : (
          <div className="space-y-3">
            {requests.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 flex-wrap">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    {REQUEST_LABELS[r.request_type]}
                    <span className="text-muted-foreground font-normal"> — {r.customer_name ?? "Customer"}</span>
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {r.customer_phone ?? ""} · {fmtDate(r.created_at)} ·{" "}
                    <span className={r.status === "completed" ? "text-accent" : r.status === "rejected" ? "text-destructive" : ""}>
                      {STATUS_LABELS[r.status]}
                    </span>
                  </p>
                </div>
                {r.status === "received" || r.status === "in_progress" ? (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => void resolveRequest(r.id, "in_progress")} disabled={working === r.id}>
                      Start
                    </Button>
                    <Button variant="hero" size="sm" onClick={() => void resolveRequest(r.id, "completed")} disabled={working === r.id}>
                      Resolve
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => void resolveRequest(r.id, "rejected")} disabled={working === r.id}>
                      Reject
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Card>
    </SuperAdminLayout>
  );
}
