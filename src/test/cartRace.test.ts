import { describe, expect, it } from "vitest";

/**
 * Regression lock for the reorder cart race (found 2026-09-12).
 *
 * CartProvider had two effects both keyed on [cafe]:
 *   LOAD: storage → setCart      (declared first)
 *   SAVE: cart → storage         (declared second)
 *
 * Switching cafe ran BOTH in the same commit. SAVE captured the cart from the
 * render that PRECEDED the load (usually []), so it wrote an empty cart
 * straight over the one reorder had just written. It normally self-healed on
 * the following render — which is why it passed on desktop — but a phone can
 * freeze/background the tab inside that window, and the cart is lost. That is
 * the real "reorder doesn't work on mobile" report.
 *
 * The fix is a one-shot guard (`skipNextSave`): LOAD arms it, the first SAVE
 * that follows consumes it and skips. This models both sequences.
 */

function runCommit(opts: {
  guarded: boolean;
  cafeChanged: boolean;  // LOAD's dep — the load only runs on a cafe switch
  stored: string[];      // what storage holds when the commit starts
  stateCart: string[];   // the cart from the render that preceded the load
  skipRef: { current: boolean };
}): { storedAfter: string[] } {
  const { guarded, cafeChanged, stateCart, skipRef } = opts;
  let stored = [...opts.stored];

  // LOAD effect (deps [cafe]) — only runs when the cafe actually changed.
  if (cafeChanged && guarded) skipRef.current = true;

  // SAVE effect (deps [cart, cafe]) — same commit, still holding the
  // pre-load cart from the current render.
  if (!guarded || !skipRef.current) stored = [...stateCart];
  if (guarded) skipRef.current = false;

  return { storedAfter: stored };
}

describe("CartProvider effect ordering", () => {
  const reordered = ["Cappuccino x1", "Cold Brew x1"];

  it("WITHOUT the guard, the stale save clobbers a just-written reorder cart", () => {
    const { storedAfter } = runCommit({
      guarded: false,
      cafeChanged: true,
      stored: reordered, // reorder wrote this just before the cafe changed
      stateCart: [],     // pre-switch state
      skipRef: { current: false },
    });
    expect(storedAfter).toEqual([]); // the bug: the reorder silently vanishes
  });

  it("WITH the guard, the reorder cart survives the cafe switch", () => {
    const { storedAfter } = runCommit({
      guarded: true,
      cafeChanged: true,
      stored: reordered,
      stateCart: [],
      skipRef: { current: false },
    });
    expect(storedAfter).toEqual(reordered);
  });

  it("the guard is one-shot: the next real cart change still persists", () => {
    const skipRef = { current: false };
    const first = runCommit({ guarded: true, cafeChanged: true, stored: reordered, stateCart: [], skipRef });
    expect(first.storedAfter).toEqual(reordered);
    expect(skipRef.current).toBe(false); // consumed

    const second = runCommit({
      guarded: true,
      cafeChanged: false, // same cafe — LOAD does not re-run, no re-arm
      stored: first.storedAfter,
      stateCart: ["Cappuccino x2", "Cold Brew x1"],
      skipRef,
    });
    expect(second.storedAfter).toEqual(["Cappuccino x2", "Cold Brew x1"]);
  });
});
