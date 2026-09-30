// ═══════════════════════════════════════════════════════════════════════
// Edge Function: admin-user-control
//
// Purpose:
//   Tier-1 platform-admin power: ban / unban an account (GoTrue
//   banned_until). Banned users cannot sign in; existing JWTs die at the
//   next auth check.
//
// Auth:
//   - Caller JWT required (verify_jwt default) AND the caller must hold a
//     `super_admin` row in user_roles (canonical authorization model).
//   - Cannot ban yourself.
//
// Body (JSON):
//   { "user_id": uuid, "action": "ban" | "unban" }
// ═══════════════════════════════════════════════════════════════════════
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json, isUuid } from "../_shared/http.ts";

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userRes } = await supabase.auth.getUser();
    const caller = userRes?.user;
    if (!caller) return json({ error: "Not signed in" }, 401, origin);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const { data: roleRow } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", caller.id)
      .eq("role", "super_admin")
      .maybeSingle();
    if (!roleRow) return json({ error: "Not authorised" }, 403, origin);

    const body = await req.json().catch(() => null);
    const { user_id, action } = body ?? {};
    if (!isUuid(user_id) || !["ban", "unban"].includes(action)) {
      return json({ error: "user_id and action (ban|unban) required" }, 400, origin);
    }
    if (user_id === caller.id) return json({ error: "You cannot ban yourself" }, 400, origin);

    // Guardrail: never ban another super_admin from the UI (role removal is
    // a deliberate, audited DB operation instead).
    const { data: targetRole } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", user_id)
      .eq("role", "super_admin")
      .maybeSingle();
    if (targetRole) return json({ error: "Refusing to ban a super_admin" }, 400, origin);

    // GoTrue: ban_duration 'none' clears a ban. A century-long ban is the
    // practical "indefinite" (GoTrue requires a duration string). The admin
    // API needs the service-role client.
    const ban_duration = action === "ban" ? "876000h" : "none";
    const { error } = await Promise.resolve(
      admin.auth.admin.updateUserById(user_id, { ban_duration }),
    );
    if (error) throw new Error(error.message);

    await admin.from("security_audit_log").insert({
      event_type: action === "ban" ? "admin.user_banned" : "admin.user_unbanned",
      user_id: caller.id,
      details: { target_user: user_id },
    });

    return json({ ok: true, action }, 200, origin);
  } catch (e) {
    console.error("admin-user-control error:", e);
    return json({ error: "Could not update user" }, 500, origin);
  }
});
