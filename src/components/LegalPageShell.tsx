import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/Logo";

/**
 * Shared layout for the public legal pages (/privacy, /terms).
 * Plain, readable prose — no dashboard chrome. The content itself lives
 * in the page components so each page stays diff-able as one document.
 *
 * Legal note: the copy on these pages is written to be honest and
 * accurate about what CafeBoost actually does (see
 * docs/LEGAL_COMPLIANCE_2026-09.md for the applicability analysis).
 * It is intentionally not legalese — plain language is itself a DPDP
 * requirement (Act s.5(1), Rules 2025 Rule 3 notice standards).
 */
export function LegalPageShell({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/40">
        <div className="max-w-2xl mx-auto px-6 py-5 flex items-center justify-between">
          <Link to="/" aria-label="CafeBoost home"><Logo /></Link>
          <Link
            to="/"
            className="text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" /> Back to home
          </Link>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-6 py-10 pb-20">
        <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground mt-2">Last updated: {updated}</p>
        <div className="mt-8 space-y-8 text-[15px] leading-relaxed text-foreground/90">
          {children}
        </div>
      </main>
    </div>
  );
}

export function LegalSection({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-bold tracking-tight">{heading}</h2>
      {children}
    </section>
  );
}

export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2.5 list-disc pl-5 marker:text-accent">
      {items.map((item, i) => (
        <li key={i} className="pl-1">{item}</li>
      ))}
    </ul>
  );
}
