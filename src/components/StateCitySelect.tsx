import { useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { INDIA_STATE_NAMES, INDIA_STATES, resolveIndiaCity } from "@/lib/indiaCities";

/**
 * State → city picker for cafe onboarding (owner request 2026-09-10).
 *
 * Real Indian states/UTs from the curated dataset in lib/indiaCities, city
 * choices filtered by the selected state. Native <select>s on purpose — zero
 * JS dropdown machinery, native mobile picker UX, accessible by default.
 *
 * The value surfaced to the form is the CITY name (the cafes.city column
 * semantic). The chosen state is LOCAL UI state: it exists only to drive the
 * city list, and is seeded from the resolved city (a previously-typed
 * free-text city preselects its state). Changing state clears the city.
 */
export function StateCitySelect({
  city,
  onCityChange,
  onStateChange,
  cityId = "cafe_city",
}: {
  city: string;
  onCityChange: (city: string) => void;
  /** Optional callback so the parent can persist the chosen state (e.g. to
   *  cafes.state for the GST place-of-supply). v2.27 makes this required by
   *  the owner signup flow — state used to be silently dropped. */
  onStateChange?: (state: string) => void;
  cityId?: string;
}) {
  const resolved = useMemo(() => resolveIndiaCity(city), [city]);
  // Local state (not derived on every render): the owner must be able to
  // pick a state BEFORE any city exists — derived state from `city` alone
  // made the state select reset to "" the moment onChange cleared the
  // city, deadlocking the picker (reproduced live on prod 2026-09-10).
  // Seeded ONCE at mount: a previously-typed known city preselects its
  // state. After that the owner is authoritative; picking a state clears
  // the city through onCityChange.
  const [state, setState] = useState(resolved?.state ?? "");
  const stateCity = resolved?.city ?? "";
  const cities = useMemo(() => INDIA_STATES[state] ?? [], [state]);

  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-2">
        <Label htmlFor={`${cityId}_state`}>State</Label>
        <select
          id={`${cityId}_state`}
          value={state}
          onChange={(e) => {
            const next = e.target.value;
            setState(next);
            // Changing state resets the city — the old city belongs to the
            // old state.
            onCityChange("");
            onStateChange?.(next);
          }}
          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          <option value="">Select state</option>
          {INDIA_STATE_NAMES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={cityId}>City</Label>
        <select
          id={cityId}
          value={stateCity}
          disabled={!state}
          onChange={(e) => onCityChange(e.target.value)}
          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          <option value="">{state ? "Select city" : "Pick a state first"}</option>
          {cities.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
