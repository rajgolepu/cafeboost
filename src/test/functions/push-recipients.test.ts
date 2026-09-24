import { describe, expect, it, vi } from "vitest";
import { resolveSubscriptions } from "../../../supabase/functions/_shared/pushRecipients";

type Client = Parameters<typeof resolveSubscriptions>[0];

function fixture({ usesShifts = true, onDuty = false, historyError = false, dutyError = false } = {}) {
  const recipients: string[][] = [];
  const filters: unknown[][] = [];
  const rpc = vi.fn().mockResolvedValue({ data: onDuty, error: dutyError ? new Error("duty unavailable") : null });
  const from = vi.fn((table: string) => {
    const result = table === "cafes" ? { data: { owner_user_id: "owner" }, error: null }
      : table === "cafe_staff" ? { data: [{ user_id: "staff" }], error: null }
      : { data: usesShifts ? [{ id: "shift" }] : [], error: historyError ? new Error("history unavailable") : null };
    const query = {
      select: () => query,
      eq: (column: string, value: string) => { filters.push([table, column, value]); return query; },
      maybeSingle: () => Promise.resolve(result),
      limit: () => Promise.resolve(result),
      in: (_column: string, ids: string[]) => {
        recipients.push(ids);
        return Promise.resolve({ data: ids.map((id) => ({ id, endpoint: "mock", auth: "mock", p256dh: "mock" })), error: null });
      },
      then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
    };
    return query;
  });
  return { admin: { from, rpc } as unknown as Client, recipients, filters, from, rpc };
}

describe("push recipient resolution", () => {
  it("targets only the named user's devices, then only the cafe owner and active on-duty staff", async () => {
    const customer = "11111111-1111-4111-8111-111111111111";
    const subscriptions = [
      { id: "customer-phone", user_id: customer },
      { id: "customer-tablet", user_id: customer },
      { id: "other-customer-phone", user_id: "other-customer" },
      { id: "owner-phone", user_id: "owner" },
      { id: "working-phone", user_id: "working" },
      { id: "break-phone", user_id: "on-break" },
      { id: "off-duty-phone", user_id: "off-duty" },
      { id: "removed-phone", user_id: "removed" },
      { id: "other-cafe-phone", user_id: "other-cafe-worker" },
    ].map((s) => ({ ...s, endpoint: `https://push.invalid/${s.id}`, p256dh: "mock", auth: "mock" }));
    const tables: Record<string, Record<string, unknown>[]> = {
      cafes: [{ id: "cafe-a", owner_user_id: "owner" }],
      cafe_staff: [
        { cafe_id: "cafe-a", user_id: "working", status: "active" },
        { cafe_id: "cafe-a", user_id: "on-break", status: "active" },
        { cafe_id: "cafe-a", user_id: "off-duty", status: "active" },
        { cafe_id: "cafe-a", user_id: "removed", status: "inactive" },
        { cafe_id: "cafe-b", user_id: "other-cafe-worker", status: "active" },
      ],
      staff_shifts: [{ id: "shift-a", cafe_id: "cafe-a" }],
      push_subscriptions: subscriptions,
    };
    const rpc = vi.fn(async (name: string, args: { _user_id: string; _cafe_id: string }) => {
      expect(name).toBe("is_on_shift");
      expect(args._cafe_id).toBe("cafe-a");
      return { data: args._user_id === "working", error: null };
    });
    const admin = {
      rpc,
      from: (table: string) => {
        if (!(table in tables)) throw new Error(`Unexpected table: ${table}`);
        let rows = [...tables[table]];
        const query = {
          select: () => query,
          eq: (column: string, value: string) => { rows = rows.filter((r) => r[column] === value); return query; },
          in: (column: string, values: string[]) => { rows = rows.filter((r) => values.includes(r[column] as string)); return query; },
          limit: (count: number) => { rows = rows.slice(0, count); return query; },
          maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
          then: (resolve: (result: { data: Record<string, unknown>[]; error: null }) => unknown) =>
            Promise.resolve({ data: rows, error: null }).then(resolve),
        };
        return query;
      },
    } as unknown as Client;

    const personal = await resolveSubscriptions(admin, { audience: "user", user_id: customer });
    expect(personal.map((s) => s.id).sort()).toEqual(["customer-phone", "customer-tablet"]);
    expect(rpc).not.toHaveBeenCalled();

    const cafe = await resolveSubscriptions(admin, { audience: "cafe", cafe_id: "cafe-a" });
    expect(cafe.map((s) => s.id).sort()).toEqual(["owner-phone", "working-phone"]);
    expect(rpc.mock.calls.map(([, args]) => args._user_id).sort()).toEqual(["off-duty", "on-break", "working"]);
  });

  it("excludes on-break staff using the canonical duty predicate while retaining the owner", async () => {
    const f = fixture();
    await resolveSubscriptions(f.admin, { audience: "cafe", cafe_id: "cafe-a" });
    expect(f.rpc).toHaveBeenCalledWith("is_on_shift", { _user_id: "staff", _cafe_id: "cafe-a" });
    expect(f.recipients).toEqual([["owner"]]);
    expect(f.filters).toContainEqual(["cafe_staff", "status", "active"]);
  });

  it("includes active staff when the canonical predicate confirms duty after a break ends", async () => {
    const f = fixture({ onDuty: true });
    await resolveSubscriptions(f.admin, { audience: "cafe", cafe_id: "cafe-a" });
    expect(f.recipients).toEqual([["owner", "staff"]]);
  });

  it("retains active-staff fallback only when there is no shift history", async () => {
    const f = fixture({ usesShifts: false });
    await resolveSubscriptions(f.admin, { audience: "cafe", cafe_id: "cafe-a" });
    expect(f.rpc).not.toHaveBeenCalled();
    expect(f.recipients).toEqual([["owner", "staff"]]);
  });

  it.each([{ historyError: true }, { dutyError: true }])("does not broaden recipients after a lookup failure: %j", async (options) => {
    const f = fixture(options);
    await expect(resolveSubscriptions(f.admin, { audience: "cafe", cafe_id: "cafe-a" })).rejects.toThrow("unavailable");
    expect(f.recipients).toEqual([]);
  });

  it("rejects a missing user target before querying subscriptions", async () => {
    const f = fixture();
    await expect(resolveSubscriptions(f.admin, { audience: "user" })).rejects.toThrow("uuid");
    expect(f.from).not.toHaveBeenCalled();
  });
});
