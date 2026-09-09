import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { LegalPageShell, LegalSection, LegalList } from "@/components/LegalPageShell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Loader2, Download, ShieldQuestion, MessageSquareWarning } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

/**
 * Public privacy notice + self-service data tools.
 *
 * Why this page exists: DPDP Act 2023 s.5 requires notice to Data Principals
 * (what data, what purposes) and s.6(6) requires withdrawal as easy as
 * consent. The Act sections are in force (phased commencement began
 * 13 Nov 2025); the operational Rules 2025 detail (e.g. Rule 3 itemized
 * description) commences ~13 May 2027 — the copy below already meets the
 * Rule 3 shape so no rewrite is needed then.
 *
 * The request form writes a privacy_requests row (super-admin queue) so
 * withdrawal/grievance promises are trackable, not just an email address.
 */
const SUPPORT_EMAIL = "hello@cafeboost.app";

type RequestType = "withdraw_consent" | "erasure" | "correction" | "export" | "grievance";

const REQUEST_LABELS: Record<RequestType, string> = {
  withdraw_consent: "Withdraw consent / stop using my data",
  erasure: "Erase my data",
  correction: "Correct my data",
  export: "Export my data",
  grievance: "File a grievance",
};

export default function PrivacyPage() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const [exporting, setExporting] = useState(false);
  const [submitting, setSubmitting] = useState<RequestType | null>(null);

  const downloadExport = async () => {
    if (!user) { navigate("/auth?mode=signin&returnTo=/privacy"); return; }
    setExporting(true);
    const { data, error } = await supabase.rpc("export_my_data");
    setExporting(false);
    if (error || (data as { error?: string } | null)?.error) {
      toast.error("Could not export your data — please try again or contact us.");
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

  const submitRequest = async (type: RequestType) => {
    if (!user) { navigate("/auth?mode=signin&returnTo=/privacy"); return; }
    if (type === "export") { await downloadExport(); return; }
    setSubmitting(type);
    const { error } = await supabase.from("privacy_requests").insert({
      user_id: user.id,
      request_type: type,
      customer_name: profile?.full_name ?? null,
      customer_phone: profile?.phone ?? null,
    });
    setSubmitting(null);
    if (error) { toast.error("Could not submit your request — please email us instead."); return; }
    toast.success("Request received — we'll respond by email.", { duration: 6000 });
  };

  return (
    <LegalPageShell title="Privacy" updated="10 September 2026">
      <p>
        CafeBoost is an ordering, booking and loyalty app for cafes. This page explains,
        in plain language, what personal data we collect when you use it, why we collect
        it, and how you stay in control of it. It applies to customers using the CafeBoost
        app at a participating cafe. When you create an account we record which version
        of this policy and our terms you accepted, and when.
      </p>

      <LegalSection heading="Data we collect and why">
        <LegalList
          items={[
            <>
              <strong>Phone number</strong> — to sign you in with a one-time SMS code and
              to identify your orders and loyalty across visits.
            </>,
            <>
              <strong>Name, email (optional), birthday (optional)</strong> — provided by
              you, used to personalise your account, send order and booking confirmations,
              and (with your consent) loyalty rewards on your birthday.
            </>,
            <>
              <strong>Order, booking and loyalty history</strong> — created when you order
              or book, needed to run the service (kitchen tickets, order tracking,
              invoices, loyalty points).
            </>,
            <>
              <strong>Push notification settings</strong> — the browser subscription used
              to deliver order updates you asked for. You can turn these off at any time
              in your profile.
            </>,
            <>
              <strong>Sign-in security logs</strong> — records needed to rate-limit one-time
              code requests and prevent abuse. Kept for one day.
            </>,
            <>
              We do <strong>not</strong> use your data for advertising or profiling, and we
              do not sell it to anyone.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection heading="Sharing">
        <p>
          Your order details (items, table, name) are visible to the cafe you ordered
          from, so they can prepare and serve your order — that is the service you asked
          for. Loyalty points are shared with that cafe. When you pay online, the payment
          is processed by the <strong>cafe's own payment provider account</strong> —
          your card/UPI details go directly from you to that provider (Razorpay), never
          to CafeBoost. We share data with a provider only where necessary to deliver
          the service you requested.
        </p>
      </LegalSection>

      <LegalSection heading="Your controls">
        <p>
          You can review and correct your details (name, email, birthday) anytime in your{" "}
          <Link to="/app/profile" className="text-accent font-semibold hover:underline">profile</Link>.
          Consent is never locked in: you can withdraw it, ask for corrections, get a copy
          of your data, or ask us to erase it — using the buttons below or by emailing us.
          Withdrawing consent is as easy as giving it.
        </p>

        <Card className="p-5 space-y-4 mt-4">
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" size="sm" onClick={downloadExport} disabled={exporting}>
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Get a copy of my data
            </Button>
            <Button variant="outline" size="sm" onClick={() => submitRequest("erasure")} disabled={submitting === "erasure"}>
              {submitting === "erasure" ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Erase my data
            </Button>
            <Button variant="outline" size="sm" onClick={() => submitRequest("withdraw_consent")} disabled={submitting === "withdraw_consent"}>
              {submitting === "withdraw_consent" ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Withdraw consent
            </Button>
            <Button variant="outline" size="sm" onClick={() => submitRequest("correction")} disabled={submitting === "correction"}>
              {submitting === "correction" ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Request a correction
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Erasing your account data also closes your account — completed orders and
            invoices may need to be retained for tax purposes, and we will tell you
            exactly what we keep and why. We may confirm your identity by replying to
            your registered phone number.
          </p>
        </Card>
      </LegalSection>

      <LegalSection heading="How long we keep data">
        <LegalList
          items={[
            "Sign-in security logs: 1 day.",
            "Account, order, booking and loyalty data: as long as your account is open or as needed to serve you; after account closure, order and invoice records may be retained where tax law requires it.",
            "Push notification subscriptions: until you sign out or remove them from your profile.",
          ]}
        />
      </LegalSection>

      <LegalSection heading="Children">
        <p>
          CafeBoost is not directed at children under 18, and we do not knowingly collect
          their personal data. If you believe a child has created an account, contact us
          and we will erase it.
        </p>
      </LegalSection>

      <LegalSection heading="Contact and grievances">
        <LegalList
          items={[
            <>
              Questions or data requests: email{" "}
              <a className="text-accent font-semibold hover:underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>{" "}
              or use the buttons above.
            </>,
            "Grievances: you can also file a grievance using the button below or by email. We acknowledge complaints quickly and aim to resolve them within 30 days; if you are not satisfied with our response you may escalate it to the Data Protection Board of India.",
          ]}
        />
        <Card className="p-5 mt-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <MessageSquareWarning className="w-5 h-5 text-accent shrink-0" />
            <p className="text-sm font-semibold">Not happy with how your data was handled?</p>
          </div>
          <Button variant="hero" size="sm" onClick={() => submitRequest("grievance")} disabled={submitting === "grievance"}>
            {submitting === "grievance" ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldQuestion className="w-4 h-4" />}
            File a grievance
          </Button>
        </Card>
        <p className="text-xs text-muted-foreground pt-1">
          Data controller contact (published per DPDP Rules 2025 Rule 9 shape): {SUPPORT_EMAIL} — Data Fiduciary: CafeBoost.
        </p>
      </LegalSection>

      <LegalSection heading="Security">
        <p>
          Data is stored encrypted in transit and at rest, access is restricted by role,
          and every cafe's data is isolated. If a data breach occurs that is likely to
          harm you, we will notify you without delay.
        </p>
      </LegalSection>
    </LegalPageShell>
  );
}
