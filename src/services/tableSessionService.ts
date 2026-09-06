/**
 * tableSessionService — customer-side table-session flows.
 *
 * A table "session" is opened by the first table-QR order and represents
 * the group of people dining at that physical table. Friends who scan
 * the same QR are told the table is occupied; they join via a 6-digit
 * code shared by whoever started the session (the DB validates and
 * tracks membership — see migration 20260906120000).
 */
import { supabase } from "@/integrations/supabase/client";

export type TableSessionState = {
  exists: boolean;
  table_no?: string;
  status?: "available" | "occupied" | "reserved" | "cleaning" | "out_of_service";
  capacity?: number;
  session_open?: boolean;
  members_count?: number;
  live_orders?: number;
  /** Present only when the caller is a session member or cafe staff. */
  join_code?: string;
  session_id?: string;
};

export async function getTableSessionState(cafeId: string, tableNo: string): Promise<TableSessionState> {
  const { data, error } = await supabase.rpc("get_table_session_state", {
    _cafe_id: cafeId,
    _table_no: tableNo,
  });
  if (error) throw error;
  return data as TableSessionState;
}

/** Join the open session at this cafe with the code the table opener shared. */
export async function joinTableSession(cafeId: string, joinCode: string): Promise<string> {
  const { data, error } = await supabase.rpc("join_table_session", {
    _cafe_id: cafeId,
    _join_code: joinCode.trim(),
  });
  if (error) throw new Error(error.message);
  return data as string;
}

/** Owner/staff: force-close a session (frees the table). */
export async function closeTableSession(sessionId: string, reason = "owner_closed"): Promise<boolean> {
  const { data, error } = await supabase.rpc("close_table_session", {
    _session_id: sessionId,
    _reason: reason,
  });
  if (error) throw new Error(error.message);
  return data === true;
}

/** The tables of a cafe that actually exist (for validating QR table numbers). */
export async function cafeTableNumbers(cafeId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("tables")
    .select("table_number")
    .eq("cafe_id", cafeId)
    .order("table_number");
  if (error) throw error;
  return (data ?? []).map((t) => t.table_number);
}
