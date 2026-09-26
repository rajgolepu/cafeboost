import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card } from "@/components/ui/card";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, LogIn, Download, ShieldCheck, Trash2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { PushNotificationToggle } from "@/components/PushNotificationToggle";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { realName, displayEmail } from "@/lib/profileDisplay";

export default function CustomerProfile() {
  const { user, profile, loading, refreshProfile } = useAuth();
  const [name, setName] = useState(""); const [phone, setPhone] = useState(""); const [birthday, setBirthday] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const [exporting, setExporting] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [signingOutOthers, setSigningOutOthers] = useState(false);

  const deleteMyAccount = async () => {
    setDeleting(true);
    const { data, error } = await supabase.rpc("delete_my_account", { p_confirm: deleteConfirm.trim() });
    const r = data as { error?: string } | null;
    setDeleting(false);
    if (error || r?.error) { toast.error(r?.error ?? error?.message ?? "Deletion failed"); return; }
    await supabase.auth.signOut();
    navigate("/", { replace: true });
  };

  // DPDP self-service: one-tap copy of everything we hold about this
  // customer (see export_my_data SQL + /privacy).
  const downloadMyData = async () => {
    if (!user) return;
    setExporting(true);
    const { data, error } = await supabase.rpc("export_my_data");
    setExporting(false);
    if (error || (data as { error?: string } | null)?.error) {
      toast.error("Could not export your data — please try again.");
      return;
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cafeboost-my-data-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Your data has been downloaded");
  };

  // The stored email, with the synthetic OTP login address treated as
  // "not set" — it's auth plumbing, not something the customer gave us.
  const savedEmail = displayEmail(profile?.email);
  // Phone-OTP customers can add/edit an email here; legacy email-signup
  // customers keep a disabled field (their email is the login credential).
  const emailEditable = !savedEmail;

  useEffect(() => {
    setName(realName(profile?.full_name, profile?.phone) ?? "");
    setPhone(profile?.phone ?? ""); setBirthday(profile?.birthday ?? "");
    setEmail(savedEmail ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const save = async () => {
    if (!user) return;
    setSaving(true);
    const updates: Record<string, string | null> = {
      full_name: name || null, phone: phone || null, birthday: birthday || null,
    };
    // Only the editable (synthetic/empty) email case can be written from
    // here; never clobber a legacy real login email.
    if (emailEditable) updates.email = email.trim() || null;
    const { error } = await supabase.from("profiles").update(updates).eq("user_id", user.id);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Profile updated");
    void refreshProfile();
  };

  if (loading) return (
    <>
      <PageHeader title="Profile" />
      <PageSkeleton variant="list" rows={3} />
    </>
  );

  // Not signed in — show sign-in prompt instead of empty form.
  if (!user) {
    return (
      <>
<PageHeader title="Profile" />
        <Card className="p-8 text-center">
          <div className="w-14 h-14 rounded-full bg-accent-soft grid place-items-center mx-auto mb-4">
            <LogIn className="w-7 h-7 text-accent" />
          </div>
          <p className="text-xl font-bold">Sign in to view your profile</p>
          <p className="text-sm text-muted-foreground mt-2">Create a free account to save your details, track orders, and earn rewards.</p>
          <div className="flex flex-col gap-2 mt-6">
            <Button variant="hero" onClick={() => navigate("/auth?mode=signup")}>
              Create free account
            </Button>
            <Button variant="outline" onClick={() => navigate("/auth?mode=signin")}>
              Sign in with existing account
            </Button>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
<PageHeader title="Profile" />
      <Card className="p-6 space-y-4">
        {emailEditable ? (
          <div className="space-y-2">
            <Label>Email <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" autoComplete="email" />
          </div>
        ) : (
          <div className="space-y-2"><Label>Email</Label><Input value={savedEmail ?? ""} disabled /></div>
        )}
        <div className="space-y-2"><Label>Full name</Label><Input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Add your name" /></div>
        <div className="space-y-2"><Label>Phone</Label><Input type="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={40} /></div>
        <div className="space-y-2"><Label>Birthday</Label><Input type="date" value={birthday} onChange={e => setBirthday(e.target.value)} /></div>
        <Button variant="hero" onClick={save} disabled={saving}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}</Button>
      </Card>

      <div className="mt-4">
        <PushNotificationToggle label="Order updates" />
      </div>

      <Card className="p-5 mt-4 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-accent" />
          <h3 className="text-sm font-bold">Privacy &amp; your data</h3>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Get a copy of everything we hold about you — anytime, in one file.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={downloadMyData} disabled={exporting}>
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Download my data
          </Button>
        </div>
      </Card>

      <Card className="p-5 mt-4 space-y-3">
        <h3 className="text-sm font-bold">Devices & sessions</h3>
        <p className="text-xs text-muted-foreground leading-relaxed">
          You stay signed in on this device. Signed in somewhere else too?
          Sign those sessions out — this device stays signed in.
        </p>
        <Button
          variant="outline"
          size="sm"
          disabled={signingOutOthers}
          onClick={async () => {
            setSigningOutOthers(true);
            const { error } = await supabase.auth.signOut({ scope: "others" });
            setSigningOutOthers(false);
            if (error) toast.error(error.message);
            else toast.success("Signed out on all other devices");
          }}
        >
          {signingOutOthers ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Sign out of other devices
        </Button>
      </Card>

      <Card className="p-5 mt-4 space-y-3 border-destructive/40">
        <div className="flex items-center gap-2">
          <Trash2 className="w-4 h-4 text-destructive" />
          <h3 className="text-sm font-bold text-destructive">Delete account</h3>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Erases your account and personal data — orders stay with the cafe but
          no longer carry your name or number. This cannot be undone.
        </p>
        <AlertDialog open={showDelete} onOpenChange={setShowDelete}>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" size="sm">Delete my account</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your account?</AlertDialogTitle>
              <AlertDialogDescription>
                This erases your profile, loyalty data and login. Orders stay
                with the cafe but lose your name and number. Type DELETE to
                confirm — this cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <Input
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder="Type DELETE to confirm"
            />
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setDeleteConfirm("")}>Cancel</AlertDialogCancel>
              <Button
                variant="destructive"
                disabled={deleteConfirm.trim() !== "DELETE" || deleting}
                onClick={deleteMyAccount}
              >
                {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : "Permanently delete"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Card>
    </>
  );
}
