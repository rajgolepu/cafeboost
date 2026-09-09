import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";

/**
 * Minimal Terms/Privacy acceptance checkbox for signup surfaces.
 *
 * Design constraints (owner spec 2026-09-10):
 *  - small, clean checkbox section — NOT a wall of legal text
 *  - "I agree to the Terms & Conditions and Privacy Policy" with both as
 *    clickable links opening the full documents
 *  - acceptance must be an explicit user action (cannot submit without it)
 *
 * The parent records the acceptance (record_consent RPC) using the CURRENT
 * policy versions resolved here from policy_documents.
 */
export function ConsentCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const [versions, setVersions] = useState<{ terms: number; privacy: number } | null>(null);

  useEffect(() => {
    let cancel = false;
    void import("@/integrations/supabase/client").then(({ supabase }) =>
      supabase
        .from("policy_documents")
        .select("policy_type, version")
        .in("policy_type", ["terms", "privacy"])
        .order("version", { ascending: false })
        .then(({ data }) => {
          if (cancel || !data) return;
          const v = { terms: 1, privacy: 1 };
          for (const row of data as { policy_type: string; version: number }[]) {
            if (row.policy_type === "terms" && row.version > v.terms) v.terms = row.version;
            if (row.policy_type === "privacy" && row.version > v.privacy) v.privacy = row.version;
          }
          setVersions(v);
        }),
    );
    return () => { cancel = true; };
  }, []);

  return (
    <label
      htmlFor="policy-consent"
      className="flex items-start gap-2.5 cursor-pointer select-none rounded-lg p-2 -m-2 hover:bg-muted/40 transition-smooth"
      data-testid="consent-checkbox"
    >
      <span className="relative flex h-5 w-5 shrink-0 mt-0.5 items-center justify-center">
        <input
          id="policy-consent"
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
          data-testid="consent-input"
        />
        <span
          className={`h-5 w-5 rounded-md border-2 transition-smooth flex items-center justify-center
            ${checked ? "bg-accent border-accent" : "border-muted-foreground/40 bg-background"}`}
        >
          {checked && <CheckCircle2 className="w-3.5 h-3.5 text-white" />}
        </span>
      </span>
      <span className="text-xs leading-relaxed text-muted-foreground">
        I agree to the{" "}
        <Link
          to="/terms"
          target="_blank"
          rel="noreferrer"
          className="text-accent font-semibold hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          Terms &amp; Conditions
        </Link>{" "}
        and{" "}
        <Link
          to="/privacy"
          target="_blank"
          rel="noreferrer"
          className="text-accent font-semibold hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          Privacy Policy
        </Link>
        {versions && (
          <span className="text-muted-foreground/70"> (v{versions.terms} / v{versions.privacy})</span>
        )}
        .
      </span>
    </label>
  );
}

/** Record acceptance of both current policy versions for the signed-in user. */
export async function recordConsent(surface: "signup" | "owner_signup" | "reaccept"): Promise<void> {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data: docs } = await supabase
    .from("policy_documents")
    .select("policy_type, version")
    .in("policy_type", ["terms", "privacy"]);
  for (const d of (docs ?? []) as { policy_type: string; version: number }[]) {
    const { error } = await supabase.rpc("record_consent", {
      _policy_type: d.policy_type,
      _policy_version: d.version,
      _surface: surface,
    });
    if (error) throw error; // surface real errors; consent must actually persist
  }
}
