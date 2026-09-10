import { useMemo } from "react";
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
 * semantic); the state is picker scaffolding. If the caller passes a
 * previously-typed free-text city that resolves to a known city, the
 * selects preselect it (no data loss when the picker replaces an input).
 */
export function StateCitySelect({
  city,
  onCityChange,
  cityId = "cafe_city",
}: {
  city: string;
  onCityChange: (city: string) => void;
  cityId?: string;
}) {
  const resolved = useMemo(() => resolveIndiaCity(city), [city]);
  const state = resolved?.state ?? "";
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
            // Changing state resets the city — the old city belongs to the
            // old state.
            onCityChange("");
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
