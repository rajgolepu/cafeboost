/**
 * Active-cafe context — the customer's currently selected cafe.
 *
 * Stored in localStorage (workspace-scoped via src/lib/workspace.ts)
 * so it survives reloads AND is shared by every tab on the same side
 * of the product — while an operator tab (owner dashboards) never
 * touches it. Exposed via useSyncExternalStore so tabs/components
 * stay in sync.
 *
 * `table` is set when the customer arrived via a table-specific QR
 * (`/cafe/:slug/table/:tableNo`) and locks the table # at checkout.
 */
import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { workspaceStorage } from "@/lib/workspace";

const STORAGE_KEY = "active-cafe";

export type ActiveCafe = { id: string; slug: string; name: string; table?: string | null; currency?: string | null; prepMinutes?: number | null } | null;

let active: ActiveCafe = (() => {
  if (typeof window === "undefined") return null;
  try {
    const raw = workspaceStorage.get(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ActiveCafe) : null;
  } catch {
    return null;
  }
})();

const listeners = new Set<() => void>();

function emit() {
  try {
    if (active) workspaceStorage.set(STORAGE_KEY, JSON.stringify(active));
    else workspaceStorage.remove(STORAGE_KEY);
  } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function setActiveCafe(c: ActiveCafe) {
  active = c;
  emit();
}

/** Update only the active table number (preserves the rest of the cafe). */
export function setActiveTable(tableNo: string | null) {
  if (!active) return;
  active = { ...active, table: tableNo || null };
  emit();
}

export function getActiveCafe() {
  return active;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useActiveCafe(): ActiveCafe {
  return useSyncExternalStore(subscribe, getActiveCafe, () => null);
}

/**
 * Validate the stored active-cafe id still exists in the DB.
 * Runs once on app mount (and again whenever the stored cafe changes).
 * Clears the active cafe if the row is gone — preventing customers from
 * being stuck in a stale or spoofed cafe context.
 */
export function useValidateActiveCafe() {
  const cafe = useActiveCafe();
  useEffect(() => {
    if (!cafe) return;
    let cancel = false;
    void supabase
      .from("cafes_safe")
      .select("id")
      .eq("id", cafe.id)
      .maybeSingle()
      .then(({ data }) => {
        if (cancel) return;
        if (!data) setActiveCafe(null);
      });
    return () => { cancel = true; };
  }, [cafe?.id]); // eslint-disable-line react-hooks/exhaustive-deps
}
