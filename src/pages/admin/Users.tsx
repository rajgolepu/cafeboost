import { useCallback, useEffect, useRef, useState } from "react";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fmtDate } from "@/lib/datetime";

/**
 * Admin → Users. Account visibility the platform never had: search every
 * registered account, see who owns cafes and who has a deletion tombstone,
 * and hard-delete accounts (GDPR/DPDP erasure + abuse handling).
 */
interface AdminUser {
  id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  role: string;
  created_at: string;
  cafes_owned: number;
  previously_deleted: boolean;
  banned?: boolean;
}

export default function AdminUsers() {
  const [rows, setRows] = useState<AdminUser[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [confirmUser, setConfirmUser] = useState<AdminUser | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [banBusy, setBanBusy] = useState<string | null>(null);

  // Tier-1 admin: ban/unban via the admin-user-control edge function
  // (GoTrue banned_until; super_admin-guarded server-side, audited).
  // Ban = reversible lockout for abuse; delete (below) stays the erasure path.
  const setBan = async (u: AdminUser, action: "ban" | "unban") => {
    setBanBusy(u.id);
    try {
      const { data, error } = await supabase.functions.invoke("admin-user-control", {
        body: { user_id: u.id, action },
      });
      const resp = data as { error?: string } | null;
      if (error || resp?.error) throw new Error(resp?.error ?? error?.message ?? "Ban failed");
      toast.success(action === "ban" ? "User banned" : "User unbanned");
      setRows((rs) => rs.map((r) => (r.id === u.id ? { ...r, banned: action === "ban" } : r)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ban failed");
    } finally {
      setBanBusy(null);
    }
  };

  const qRef = useRef("");
  const load = useCallback(async (needle: string) => {
    setLoading(true);
    const { data, error } = await supabase.rpc("admin_list_users", { p_search: needle.trim() || null });
    // Stale-response guard: a slow search for "a" must not overwrite the
    // table after a faster "abc" resolved (2026-09-26 review).
    if (needle.trim() !== qRef.current) return;
    setLoading(false);
    if (error) { setRows([]); return; }
    setRows((data as unknown as AdminUser[]) ?? []);
  }, []);

  useEffect(() => { void load(""); }, [load]);
  // Debounce per-keystroke searches (2026-09-26 review).
  useEffect(() => {
    if (q === "") {
      // Clearing the search must restore the full list (2026-09-26 review).
      qRef.current = "";
      void load("");
      return;
    }
    const t = setTimeout(() => { qRef.current = q; void load(q); }, 300);
    return () => clearTimeout(t);
  }, [q, load]);

  const removeUser = async () => {
    if (!confirmUser) return;
    if (confirmText.trim() !== "DELETE") { return; }
    setBusy(true);
    const { data, error } = await supabase.rpc("admin_delete_user", {
      p_user_id: confirmUser.id, p_confirm: confirmText.trim(),
    });
    setBusy(false);
    const r = data as { error?: string } | null;
    if (error || r?.error) {
      // A failed deletion must not look like a success no-op (2026-09-26).
      toast.error(error?.message ?? r?.error ?? "Delete failed");
      setConfirmUser(null);
      return;
    }
    setConfirmUser(null); setConfirmText("");
    void load(q);
  };

  return (
    <SuperAdminLayout title="Users">
      <div className="relative mb-4 max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          placeholder="Search name, email, phone…"
          value={q}
          onChange={(e) => { qRef.current = e.target.value; setQ(e.target.value); }}
        />
      </div>

      {loading ? (
        <div className="grid place-items-center py-20"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground uppercase border-b border-border">
              <tr>
                <th className="px-4 py-3">User</th><th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Phone</th><th className="px-4 py-3">Cafes</th>
                <th className="px-4 py-3">Joined</th><th className="px-4 py-3">Flags</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-4 py-3">
                    <p className="font-medium">{u.full_name ?? "—"}</p>
                    <p className="text-xs text-muted-foreground">{u.email ?? "—"}</p>
                  </td>
                  <td className="px-4 py-3">{u.role}</td>
                  <td className="px-4 py-3 text-muted-foreground">{u.phone ?? "—"}</td>
                  <td className="px-4 py-3">{u.cafes_owned}</td>
                  <td className="px-4 py-3 text-muted-foreground">{fmtDate(u.created_at)}</td>
                  <td className="px-4 py-3">
                    {u.banned && (
                      <span className="text-[11px] rounded bg-destructive/15 text-destructive px-2 py-0.5 font-semibold mr-1">banned</span>
                    )}
                    {u.previously_deleted && (
                      <span className="text-[11px] rounded bg-destructive/15 text-destructive px-2 py-0.5 font-semibold">
                        prior deletion — no trial
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      className="mr-2"
                      disabled={banBusy === u.id}
                      onClick={() => void setBan(u, u.banned ? "unban" : "ban")}
                    >
                      {banBusy === u.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : u.banned ? "Unban" : "Ban"}
                    </Button>
                    <Button variant="destructive" size="sm" onClick={() => setConfirmUser(u)}>
                      Delete account
                    </Button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">No users match.</td></tr>
              )}
            </tbody>
          </table>
        </Card>
      )}

      {confirmUser && (
        <div className="fixed inset-0 z-50 bg-black/60 grid place-items-center p-4" onClick={() => setConfirmUser(null)}>
          <Card className="w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold">Delete {confirmUser.email ?? "this user"}?</h2>
            <p className="text-sm text-muted-foreground">
              Erases the account and personal data now; keeps a tombstone of the
              login identity so the email/phone can never claim a free trial
              again. Type DELETE to confirm — this cannot be undone.
            </p>
            <Input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="DELETE"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmUser(null)}>Cancel</Button>
              <Button
                variant="destructive"
                disabled={busy || confirmText.trim() !== "DELETE"}
                onClick={removeUser}
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Delete permanently"}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </SuperAdminLayout>
  );
}
