type Result = { data: unknown; error: unknown };
interface Query extends PromiseLike<Result> {
  select(columns: string): Query;
  eq(column: string, value: string): Query;
  in(column: string, values: string[]): Query;
  limit(count: number): Query;
  maybeSingle(): PromiseLike<Result>;
}
interface RecipientClient {
  from(table: string): { select(columns: string): Query };
  rpc(name: string, args: Record<string, string | undefined>): PromiseLike<Result>;
}

type Audience = { audience: "user" | "cafe"; user_id?: string; cafe_id?: string };
type PushSub = { id: string; endpoint: string; p256dh: string; auth: string };

export async function resolveSubscriptions(admin: RecipientClient, p: Audience): Promise<PushSub[]> {
  if (p.audience === "user") {
    if (!p.user_id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.user_id)) {
      throw new Error("user_id must be a uuid");
    }
    const { data, error } = await admin.from("push_subscriptions")
      .select("id, endpoint, p256dh, auth").eq("user_id", p.user_id);
    if (error) throw error;
    return (data ?? []) as PushSub[];
  }

  if (p.audience !== "cafe") throw new Error(`unknown audience: ${p.audience}`);
  if (!p.cafe_id) throw new Error("cafe_id required for audience=cafe");
  const [cafeResult, staffResult, historyResult] = await Promise.all([
    admin.from("cafes").select("owner_user_id").eq("id", p.cafe_id).maybeSingle(),
    admin.from("cafe_staff").select("user_id").eq("cafe_id", p.cafe_id).eq("status", "active"),
    admin.from("staff_shifts").select("id").eq("cafe_id", p.cafe_id).limit(1),
  ]);
  for (const result of [cafeResult, staffResult, historyResult]) {
    if (result.error) throw result.error;
  }

  const staffIds = ((staffResult.data ?? []) as { user_id: string }[]).map((s) => s.user_id);
  // No shift history means this cafe has not adopted clock-in. Query errors
  // must never be mistaken for that fallback, which expands the audience.
  const usesShifts = ((historyResult.data ?? []) as { id: string }[]).length > 0;
  const staffRecipients = usesShifts ? await Promise.all(staffIds.map(async (id) => {
    const { data, error } = await admin.rpc("is_on_shift", { _user_id: id, _cafe_id: p.cafe_id });
    if (error) throw error;
    return data === true ? id : null;
  })) : staffIds;

  const userIds = new Set<string>();
  const cafe = cafeResult.data as { owner_user_id: string } | null;
  if (cafe?.owner_user_id) userIds.add(cafe.owner_user_id);
  for (const id of staffRecipients) if (id) userIds.add(id);
  if (userIds.size === 0) return [];
  const { data, error } = await admin.from("push_subscriptions")
    .select("id, endpoint, p256dh, auth").in("user_id", Array.from(userIds));
  if (error) throw error;
  return (data ?? []) as PushSub[];
}
