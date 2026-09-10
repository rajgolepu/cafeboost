import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StateCitySelect } from "@/components/StateCitySelect";

/**
 * Regression lock for the onboarding city picker (2026-09-10).
 *
 * The first cut derived the STATE select's value from the resolved CITY —
 * so picking a state (whose onChange clears the city) instantly reset the
 * state select to "" and the city list never populated: the picker
 * deadlocked on the live site while local typecheck stayed green. These
 * tests exercise the actual interactions so that class of bug cannot ship
 * silently again.
 */
describe("StateCitySelect", () => {
  it("starts with city disabled and 'Pick a state first' until a state is chosen", () => {
    render(<StateCitySelect city="" onCityChange={() => {}} />);
    const city = screen.getByLabelText("City") as HTMLSelectElement;
    expect(city.disabled).toBe(true);
    expect(city.options[0].text).toBe("Pick a state first");
  });

  it("selecting a state enables the city select and lists that state's cities", async () => {
    const onCityChange = vi.fn();
    render(<StateCitySelect city="" onCityChange={onCityChange} />);

    const state = screen.getByLabelText("State") as HTMLSelectElement;
    fireEvent.change(state, { target: { value: "Maharashtra" } });

    const city = screen.getByLabelText("City") as HTMLSelectElement;
    await waitFor(() => expect(city.disabled).toBe(false));
    const texts = Array.from(city.options).map((o) => o.text);
    expect(texts).toContain("Mumbai");
    expect(texts).toContain("Pune");
    expect(texts).not.toContain("Bengaluru");
    // switching state clears the old city value
    expect(onCityChange).toHaveBeenCalledWith("");
  });

  it("choosing a city surfaces it through onCityChange", () => {
    const onCityChange = vi.fn();
    render(<StateCitySelect city="" onCityChange={onCityChange} />);
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "Maharashtra" } });
    fireEvent.change(screen.getByLabelText("City"), { target: { value: "Mumbai" } });
    expect(onCityChange).toHaveBeenCalledWith("Mumbai");
  });

  it("a previously-typed known city preselects its state and city", () => {
    render(<StateCitySelect city="Bengaluru" onCityChange={() => {}} />);
    const state = screen.getByLabelText("State") as HTMLSelectElement;
    const city = screen.getByLabelText("City") as HTMLSelectElement;
    expect(state.value).toBe("Karnataka");
    expect(city.value).toBe("Bengaluru");
    expect(city.disabled).toBe(false);
  });

  it("switching to another state drops the previous city", async () => {
    const onCityChange = vi.fn();
    const { rerender } = render(<StateCitySelect city="Bengaluru" onCityChange={onCityChange} />);
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "Goa" } });
    expect(onCityChange).toHaveBeenCalledWith(""); // parent is expected to clear
    rerender(<StateCitySelect city="" onCityChange={onCityChange} />);
    const city = screen.getByLabelText("City") as HTMLSelectElement;
    await waitFor(() => {
      const texts = Array.from(city.options).map((o) => o.text);
      expect(texts).toContain("Panaji");
      expect(texts).not.toContain("Bengaluru");
    });
  });
});
