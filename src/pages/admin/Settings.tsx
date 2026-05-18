import { useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

type Setting = {
  key: string;
  value: unknown;
  description: string | null;
};

export default function AdminSettings() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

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
        list.forEach((s) => { d[s.key] = JSON.stringify(s.value); });
        setDraft(d);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const save = async (key: string) => {
    setSaving(key);
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft[key]);
    } catch {
      toast.error("Value must be valid JSON. Wrap strings in quotes.");
      setSaving(null);
      return;
    }
    const { error } = await supabase.from("platform_settings").update({ value: parsed }).eq("key", key);
    setSaving(null);
    if (error) { toast.error(error.message); return; }
    toast.success(`${key} saved`);
    setSettings((prev) => prev.map((s) => (s.key === key ? { ...s, value: parsed } : s)));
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
        <p className="text-xs text-muted-foreground mb-4">
          Each value is stored as JSON. For numbers like trial days, use <code>{`{"days": 14}`}</code>.
          For strings, wrap in double quotes: <code>"hello@cafeboost.app"</code>.
        </p>
        <div className="space-y-5">
          {settings.map((s) => (
            <div key={s.key} className="space-y-1.5">
              <Label className="font-mono text-xs">{s.key}</Label>
              {s.description && <p className="text-[11px] text-muted-foreground">{s.description}</p>}
              <div className="flex gap-2">
                <Input
                  className="font-mono text-sm"
                  value={draft[s.key] ?? ""}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [s.key]: e.target.value }))}
                />
                <Button variant="outline" onClick={() => void save(s.key)} disabled={saving === s.key}>
                  {saving === s.key ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Save className="w-4 h-4 mr-1" /> Save</>}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </SuperAdminLayout>
  );
}
