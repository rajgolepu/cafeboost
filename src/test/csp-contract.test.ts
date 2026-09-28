/**
 * Content-Security-Policy contract (2026-09-28).
 *
 * Production reported "The page blocks an inline script under the current
 * directive" with a browser-suggested hash that CHANGED between deployments
 * (`sha256-95Lh1…` in one build, `sha256-nc2M24…` in another).
 *
 * What this test establishes, so the cause can never be ambiguous again:
 *
 *  1. CafeBoost ships ZERO inline scripts. The only inline <script> CafeBoost
 *     ever shipped was the pre-paint theme hook and the hand-rolled service
 *     worker registration, both externalised (index.html now loads
 *     /theme-init.js and vite-plugin-pwa injects /registerSW.js). Because
 *     there is no inline script of ours, a changing third-party hash cannot be
 *     "fixed" by adding hashes to our policy — that is unmaintainable cargo
 *     cult. A regression here is what would make CSP strictness impossible,
 *     so it is asserted, not assumed.
 *
 *  2. The strict directives stay strict. No 'unsafe-inline' in script-src, and
 *     no wildcard host in script-src — third-party checkout gets explicit
 *     hosts, not a blanket origin grant.
 *
 *  3. The Razorpay checkout actually works under the policy. Razorpay's
 *     checkout.js does not render the modal itself: it loads the UI bundle
 *     from checkout-static-next.razorpay.com and renders it into an iframe
 *     (`iframeReference` / "checkout-frame" in checkout.js). Before this fix
 *     that host was absent from script-src, so the checkout UI was blocked —
 *     a real payment-path defect, not console noise. connect-src already
 *     covers the API/analytics hosts via https://*.razorpay.com.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "../..");

function readJson(rel: string) {
  return JSON.parse(readFileSync(resolve(ROOT, rel), "utf8")) as {
    headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
  };
}

function cspValue(): string {
  const cfg = readJson("vercel.json");
  const block = cfg.headers
    .find((h) => h.source === "/(.*)")
    ?.headers.find((h) => h.key === "Content-Security-Policy");
  if (!block) throw new Error("vercel.json has no Content-Security-Policy header");
  return block.value;
}

function directive(name: string): string[] {
  const raw = cspValue()
    .split(";")
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `) || d === name);
  if (!raw) return [];
  return raw.split(/\s+/).slice(1);
}

describe("CSP: no inline scripts of our own", () => {
  const html = readFileSync(resolve(ROOT, "index.html"), "utf8");

  it("index.html contains no inline <script> (only src= scripts)", () => {
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
    expect(
      inline.map((m) => m[1].trim()),
      "index.html must not contain inline scripts — strict script-src depends on it",
    ).toEqual([]);
  });

  it("index.html has no inline event-handler attributes", () => {
    const handlers = [...html.matchAll(/\son[a-z]+\s*=\s*"/gi)].map((m) => m[0]);
    expect(handlers, "inline handlers need 'unsafe-inline' and are forbidden").toEqual([]);
  });

  it("loads the theme hook and SW registration as external files", () => {
    // These were the two inline scripts that used to exist; they must stay
    // external or script-src can never be strict again.
    expect(html).toContain('src="/theme-init.js"');
    expect(html).not.toContain("navigator.serviceWorker.register");
  });
});

describe("CSP: policy stays strict", () => {
  it("script-src does not allow unsafe-inline or unsafe-eval", () => {
    const src = directive("script-src");
    expect(src).not.toContain("'unsafe-inline'");
    expect(src).not.toContain("'unsafe-eval'");
  });

  it("script-src grants no wildcard host", () => {
    const wildcards = directive("script-src").filter((s) => s.includes("*"));
    expect(wildcards, "script-src must name explicit origins").toEqual([]);
  });

  it("keeps the rest of the hardening intact", () => {
    expect(directive("object-src")).toEqual(["'none'"]);
    expect(directive("base-uri")).toEqual(["'self'"]);
    expect(directive("form-action")).toEqual(["'self'"]);
    expect(directive("frame-ancestors")).toEqual(["'none'"]);
  });
});

describe("CSP: Razorpay checkout is reachable", () => {
  it("script-src allows the checkout loader, the CDN and the checkout UI build host", () => {
    const src = directive("script-src");
    expect(src).toContain("https://checkout.razorpay.com");
    expect(src).toContain("https://cdn.razorpay.com");
    // checkout.js loads the modal UI from here; without it the payment modal
    // is blocked and checkout cannot render.
    expect(src).toContain("https://checkout-static-next.razorpay.com");
  });

  it("frame-src allows the checkout iframe", () => {
    expect(directive("frame-src")).toContain("https://checkout-static-next.razorpay.com");
  });

  it("connect-src covers Razorpay API + analytics and Sentry ingest", () => {
    const c = directive("connect-src");
    expect(c).toContain("https://*.razorpay.com");
    for (const region of ["sentry.io", "us.sentry.io", "de.sentry.io", "eu.sentry.io"]) {
      expect(c, `Sentry ${region} ingest must be reachable`).toContain(`https://*.ingest.${region}`);
    }
    expect(c).toContain("wss://*.supabase.co");
  });
});
