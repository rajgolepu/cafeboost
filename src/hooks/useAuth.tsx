import { useContext, useEffect, useRef, useState, createContext, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { currentSlotUserId, ownSlotHasSession, mostRecentLiveUserId } from "@/integrations/supabase/sessionSlots";
import { setActiveCafe } from "@/lib/cafeContext";
import { currentWorkspace, workspaceStorage } from "@/lib/workspace";
import { logger } from "@/lib/logger";
import type { Tables } from "@/integrations/supabase/types";

export type AppRole = "owner" | "customer" | "manager" | "cashier" | "chef" | "waiter" | "runner" | "super_admin";

export type Profile = Omit<Tables<"profiles">, "role" | "recent_cafes"> & {
  role: AppRole;
  recent_cafes: Array<{ cafe_id: string; cafe_name: string; last_visited_at: string }> | null;
};

const PROFILE_COLS =
  "id, user_id, role, full_name, email, phone, birthday, cafe_id, favorite_cafes, recent_cafes, is_guest, claimed_at, tags, notes";

function isAppRole(role: string): role is AppRole {
  return role === "owner" || role === "customer" || role === "manager" || role === "cashier" || role === "chef" || role === "waiter" || role === "runner" || role === "super_admin";
}

type AuthState = {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  roles: AppRole[];
  loading: boolean;
  rolesLoaded: boolean;
  isGuest: boolean;
  loginSession: string;
  refreshProfile: () => Promise<void>;
  hasRole: (role: AppRole) => boolean;
};

const AuthContext = createContext<AuthState | null>(null);

/**
 * AuthProvider — single source of truth for session, user, profile, and roles.
 *
 * Sessions use per-identity SLOTS (see sessionSlots.ts): every login gets
 * its own physical storage slot, every tab binds to exactly one, and slot
 * INHERITANCE is side-aware — a new tab on a customer route inherits the
 * most recent CUSTOMER login, a new tab on an operator route the most
 * recent OPERATOR login, and with no live login on its side it starts
 * anonymous. Two different identities in two tabs can never overwrite or
 * silently adopt each other. supabase-js's cross-tab BroadcastChannel
 * carries foreign sessions, so every auth event is identity-checked below
 * before it's allowed to touch this tab's state.
 *
 * Per-tab workflow separation lives in src/lib/workspace.ts (customer vs
 * operator side); UI state like the active cafe is workspace-scoped.
 *
 * Auth state machine:
 *  - loading=true: initial load, no user known yet.
 *  - loading=false, user=null: signed out.
 *  - loading=false, user!=null: signed in. roles may still be loading.
 *  - roles updated async after user is set.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [rolesLoaded, setRolesLoaded] = useState(false);
  const [loginSession] = useState<string>(() => {
    // A visit-id per (workspace, browser): shared by all tabs on the same
    // side so "1 visit per sitting" works, but an operator tab ordering a
    // test meal never lands in the customer's visit. localStorage under
    // the workspace prefix; falls back to a fresh id in private mode.
    try {
      const KEY = "login-session";
      const existing = workspaceStorage.get(KEY);
      if (existing) return existing;
      const fresh = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
      workspaceStorage.set(KEY, fresh);
      return fresh;
    } catch {
      return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    }
  });
  const mounted = useRef(true);
  const rolesSeq = useRef(0);

  useEffect(() => {
    mounted.current = true;

    // A hung or rejected profile fetch must never leave the app on the
    // loading spinner forever: race a timeout and always reset the
    // loading/rolesLoaded flags in `finally`.
    const PROFILE_FETCH_TIMEOUT_MS = 10_000;

    // Async-clobber guard: several fetches race during sign-in flows (auth
    // events + explicit refreshes). Only the most recently ISSUED fetch may
    // write — a stale one resolving late must never overwrite a newer,
    // more-correct result (e.g. the post-promotion owner refresh being
    // clobbered back to pre-promotion roles, which bounced fresh owners
    // to /discover — reproduced + logged 2026-09-08).
    //
    // Zero-row retry: the first fetch after a reload can race the client's
    // session hydration (queries fired from inside onAuthStateChange may go
    // out with anon headers — the documented supabase-js gotcha). Under the
    // Own-roles RLS policy that silently returns NO roles. Every auth user
    // has at least a 'customer' user_roles row (handle_new_user trigger), so
    // a zero-row read for a signed-in user is never legitimate — force
    // hydration (getSession) and retry instead of applying it.
    //
    // Returns TRUE iff this fetch's write was applied. Callers must only
    // flip rolesLoaded on true (or on error) — a superseded fetch resolving
    // early used to set rolesLoaded=true while the winner was still in
    // flight, so RequireRole saw "loaded, no roles" and bounced the owner
    // to /discover on every dashboard reload (reproduced + logged).
    const fetchProfileAndRoles = async (userId: string): Promise<boolean> => {
      const seq = ++rolesSeq.current;
      const attempt = async () => {
        const timeout = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("profile fetch timed out")), PROFILE_FETCH_TIMEOUT_MS),
        );
        const query = (async () => {
          const [{ data: prof }, { data: roleRows }] = await Promise.all([
            supabase.from("profiles").select(PROFILE_COLS).eq("user_id", userId).maybeSingle(),
            supabase.from("user_roles").select("role").eq("user_id", userId),
          ]);
          return { prof, roleRows };
        })();
        return Promise.race([query, timeout]);
      };

      let { prof, roleRows } = await attempt();
      const empty = !prof && (roleRows ?? []).length === 0;
      if (empty) {
        for (let i = 0; i < 2; i++) {
          await supabase.auth.getSession(); // force full session hydration
          await new Promise((r) => setTimeout(r, 150));
          if (!mounted.current || seq !== rolesSeq.current) return false;
          ({ prof, roleRows } = await attempt());
          if (prof || (roleRows ?? []).length > 0) break;
        }
      }
      if (!mounted.current || seq !== rolesSeq.current) return false;
      setProfile((prof as Profile | null) ?? null);
      setRoles((roleRows ?? []).map((r) => r.role).filter(isAppRole));
      return true;
    };

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (!mounted.current) return;

      // ── Foreign-identity event guard (2026-09-07 security fix) ──
      // supabase-js broadcasts every auth event — WITH the sender's session
      // payload — on a channel shared by ALL session slots (it cannot be
      // disabled in this version). Without this guard, a customer signing in
      // on Tab 2 instantly re-authenticates the OWNER's Tab 1 as the
      // customer, and every action afterwards runs as the wrong user.
      //   - A session event for THIS tab's own slot identity (or, on an
      //     anonymous tab, for the most recent live login ON THE SAME SIDE
      //     of the product) is followed.
      //   - Anything else — including an owner's broadcast reaching a fresh
      //     customer tab (the 2026-09-08 leak: "Find cafes" → cafe → greeted
      //     as the owner) — is foreign and ignored. With no same-side
      //     anchor an anonymous tab adopts NOBODY.
      //   - A sign-out/null event only applies if THIS tab's own slot no
      //     longer holds a session (another identity's sign-out must not
      //     kill ours; our own sign-out removed the slot first).
      if (s?.user) {
        const anchorId = currentSlotUserId() ?? mostRecentLiveUserId(currentWorkspace());
        if (!anchorId || s.user.id !== anchorId) return;
      } else if (ownSlotHasSession()) {
        return;
      }

      if (!s?.user) {
        // No session in this event. IMPORTANT: with shared sessions +
        // BroadcastChannel, other tabs may still hold a valid session,
        // and a tab that never signed in fires INITIAL_SESSION null —
        // clearing shared state here is what wiped the user's selected
        // cafe after login. Only an explicit SIGNED_OUT clears it.
        setSession(null);
        setUser(null);
        setProfile(null);
        setRoles([]);
        if (event === "SIGNED_OUT") {
          setActiveCafe(null);
          workspaceStorage.remove("login-session");
        }
        setRolesLoaded(true);
        setLoading(false);
      } else {
        setSession(s);
        setUser(s.user);
        // Drop the PREVIOUS identity's roles immediately. Between this event
        // and the role fetch resolving there is a window in which `roles`
        // still holds the last user's roles; anything gated on `roles`
        // without also gating on `rolesLoaded` renders the previous user's
        // privileges for that window — which is how a customer who had just
        // signed out of an owner session could still be offered the
        // owner-only Dashboard. Clearing here makes the window fail CLOSED
        // (no roles) instead of open.
        setRoles([]);
        setProfile(null);
        setRolesLoaded(false);
        fetchProfileAndRoles(s.user.id)
          .then((applied) => {
            // Only the fetch that actually WROTE its result may declare roles
            // loaded — a superseded fetch resolving early set rolesLoaded=true
            // while the winner was in flight (the reload bounce bug).
            if (mounted.current && applied) {
              setRolesLoaded(true);
              setLoading(false);
            }
          })
          .catch((error) => {
            logger.error("useAuth", "Failed to load profile and roles", error);
            if (mounted.current) {
              setRolesLoaded(true);
              setLoading(false);
            }
          });
      }
    });

    void supabase.auth.getSession().then(async ({ data: { session: s } }) => {
      if (!mounted.current) return;
      setSession(s);
      setUser(s?.user ?? null);
      try {
        if (s?.user) {
          // REVALIDATE against the server (2026-09-10 prod-isolation fix):
          // getSession() returns whatever JWT is in slot storage — including
          // a token for a user that was DELETED (or whose roles changed) on
          // the server. Locally this never surfaced (fresh DB + storage on
          // every test run); on prod, admin deletions/wipes leave zombie
          // tokens that still satisfy RLS-authenticated JWTs, so SECURITY
          // DEFINER RPCs keyed on auth.uid() answer for a ghost user
          // (pending_reacceptance returned "both pending" → legal sheets
          // everywhere) and profile/roles read empty forever. getUser() goes
          // to the network: a deleted/invalid user comes back null.
          //
          // RELOAD PERF (2026-09-26): profile/roles used to WAIT for getUser
          // (two serial round-trips before the app rendered). Fetch them in
          // parallel off the session JWT and VALIDATE after — if getUser
          // rejects the session (zombie/deleted user) or returns a different
          // id, the fetched profile is discarded and the local session is
          // signed out. Same security property, one round-trip less.
          const [verifyRes, profileRes] = await Promise.all([
            supabase.auth.getUser(),
            fetchProfileAndRoles(s.user.id),
          ]);
          const { data: { user: verified }, error: verifyErr } = verifyRes;
          if (verifyErr || !verified || verified.id !== s.user.id) {
            await supabase.auth.signOut({ scope: "local" });
            setSession(null);
            setUser(null);
            setProfile(null);
            setRoles([]);
            setRolesLoaded(true);
            setLoading(false);
            return;
          }
          // Same applied-based rule as the event caller above: a superseded
          // fetch must not flip rolesLoaded while the winner is still in
          // flight — that was the dashboard-reload bounce. The fetch that
          // actually writes owns the flag.
          if (mounted.current && profileRes) {
            setRolesLoaded(true);
            setLoading(false);
          }
        } else {
          // Anonymous tab — nothing to fetch, resolve immediately.
          setRolesLoaded(true);
          setLoading(false);
        }
      } catch (error) {
        logger.error("useAuth", "Failed to load profile and roles", error);
        if (mounted.current) {
          setRolesLoaded(true);
          setLoading(false);
        }
      }
    });

    return () => {
      mounted.current = false;
      // supabase-js v2: onAuthStateChange returns { data: { subscription } }.
      // `sub` IS that wrapper, so sub.unsubscribe() is undefined and throws —
      // the same crash seen in ResetPassword (sweep 2026-09-28).
      sub.subscription.unsubscribe();
    };
  }, []);

  const refreshProfile = async () => {
    // ALWAYS read the live session — never the `user` closure. A fresh tab
    // inherits the most recent live identity (session slots), so the closure
    // captured at render time can be a DIFFERENT user than the one who just
    // signed in. Querying the old user's roles while authenticated as the
    // new one returns zero rows under RLS (Own roles policy), which
    // clobbered the context to roles:[] and bounced brand-new owners to
    // /discover (reproduced 2026-09-08).
    const currentUser = (await supabase.auth.getSession()).data.session?.user ?? null;
    if (!currentUser) return;
    const seq = ++rolesSeq.current;
    try {
      const attempt = async () =>
        Promise.all([
          supabase.from("profiles").select(PROFILE_COLS).eq("user_id", currentUser.id).maybeSingle(),
          supabase.from("user_roles").select("role").eq("user_id", currentUser.id),
        ]) as Promise<[{ data: unknown }, { data: { role: string }[] | null }]>;
      let [{ data: prof }, { data: roleRows }] = await attempt();
      // Zero-row read for a signed-in user = the request went out with anon
      // headers (session hydration race) — retry, never apply it (see the
      // fetchProfileAndRoles note for the full story).
      if (!prof && (roleRows ?? []).length === 0) {
        for (let i = 0; i < 2; i++) {
          await new Promise((r) => setTimeout(r, 150));
          if (!mounted.current || seq !== rolesSeq.current) return;
          [{ data: prof }, { data: roleRows }] = await attempt();
          if (prof || (roleRows ?? []).length > 0) break;
        }
      }
      if (!mounted.current || seq !== rolesSeq.current) return;
      setUser(currentUser);
      setProfile((prof as Profile | null) ?? null);
      setRoles((roleRows ?? []).map((r) => r.role).filter(isAppRole));
      // When this refresh supersedes an event-driven fetch (e.g. OwnerAuth
      // signup: SIGNED_IN fires, then refreshProfile right after the
      // become_cafe_owner grant), the superseded caller's `.then` saw
      // applied=false and flipped nothing — this write OWNS the flags now.
      setRolesLoaded(true);
      setLoading(false);
    } catch (error) {
      logger.error("useAuth", "Failed to refresh profile", error);
      // Only error-out of the flag wait when no newer fetch owns it; a stale
      // failure flipping the flags early would bounce RequireRole mid-load.
      if (mounted.current && seq === rolesSeq.current) {
        setRolesLoaded(true);
        setLoading(false);
      }
    }
  };

  const value: AuthState = {
    session, user, profile, roles, loading, rolesLoaded,
    isGuest: profile?.is_guest ?? false,
    loginSession, refreshProfile,
    hasRole: (role) => roles.includes(role),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

export async function signOut() {
  await supabase.auth.signOut();
  // Sign-out is explicit user intent: clear this workspace's cafe + visit.
  setActiveCafe(null);
  workspaceStorage.remove("login-session");
}
