import { describe, it, expect } from "vitest";
import { isSyntheticEmail, isPlaceholderName, realName, displayEmail } from "@/lib/profileDisplay";

/**
 * Phone-OTP accounts carry stand-in identity data (full_name = the phone,
 * email = <digits>@otp.cafeboost.app) until the first-login details step
 * runs. Every customer-facing render must go through these helpers so the
 * placeholders never surface. otp-verify also uses `full_name === phone` as
 * its needs_details marker — keep that contract in mind when editing.
 */
describe("profileDisplay helpers", () => {
  it("recognizes synthetic OTP emails only", () => {
    expect(isSyntheticEmail("919876543210@otp.cafeboost.app")).toBe(true);
    expect(isSyntheticEmail("riya@example.com")).toBe(false);
    expect(isSyntheticEmail(null)).toBe(false);
    expect(isSyntheticEmail(undefined)).toBe(false);
    expect(isSyntheticEmail("")).toBe(false);
  });

  it("treats the phone-as-name placeholder as not-a-name", () => {
    expect(isPlaceholderName("+919876543210", "+919876543210")).toBe(true);
    // spaced / dashed phone shapes too (metadata or seed artifacts)
    expect(isPlaceholderName("98765 43210", "+919876543210")).toBe(true);
    expect(isPlaceholderName("+91 98765-43210", null)).toBe(true);
    // empty
    expect(isPlaceholderName("", "+919876543210")).toBe(true);
    expect(isPlaceholderName(null, "+919876543210")).toBe(true);
    // real names stay real
    expect(isPlaceholderName("Riya Sharma", "+919876543210")).toBe(false);
    expect(isPlaceholderName("Raj", "+918686688346")).toBe(false);
  });

  it("realName returns null for placeholders and trims real names", () => {
    expect(realName("+919876543210", "+919876543210")).toBeNull();
    expect(realName("  Riya Sharma  ", "+919876543210")).toBe("Riya Sharma");
    expect(realName(null, null)).toBeNull();
  });

  it("displayEmail hides synthetic OTP emails", () => {
    expect(displayEmail("919876543210@otp.cafeboost.app")).toBeNull();
    expect(displayEmail("riya@example.com")).toBe("riya@example.com");
    expect(displayEmail(null)).toBeNull();
  });
});
