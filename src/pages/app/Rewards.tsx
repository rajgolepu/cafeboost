import { trackAsUser } from "@/lib/analytics";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Gift, CheckCircle2, Clock, History, Loader2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { PageHeader } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/PageSkeleton";
import { useActiveCafe } from "@/lib/cafeContext";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fmtDate, fmtDateTime } from "@/lib/datetime";

type Reward = { id: string; title: string; description: string | null; required_points: number };
type Redemption = { id: string; reward_title: string; code: string; status: "pending" | "redeemed" | "cancelled"; points_spent: number; created_at: string; redeemed_at: string | null };

export default function CustomerRewards() {
  const cafe = useActiveCafe();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirmReward, setConfirmReward] = useState<Reward | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [success, setSuccess] = useState<{ code: string; title: string } | null>(null);

  const { data: rewards = [], isLoading: rewardsLoading } = useQuery({
    queryKey: ["loyalty-rewards", cafe?.id],
    queryFn: async () => {
      if (!cafe) return [];
      const { data } = await supabase.from("loyalty_rewards")
        .select("id, title, description, required_points")
        .eq("cafe_id", cafe.id).eq("active", true);
      return (data as Reward[]) ?? [];
    },
    enabled: !!cafe,
    staleTime: 1000 * 60 * 5, // 5 min — rewards rarely change
  });

  const { data: membership } = useQuery({
    queryKey: ["loyalty-membership", cafe?.id, user?.id],
    queryFn: async () => {
      if (!cafe || !user) return null;
      const { data } = await supabase.from("loyalty_memberships")
        .select("loyalty_points")
        .eq("cafe_id", cafe.id).eq("customer_user_id", user.id).maybeSingle();
      return data;
    },
    enabled: !!cafe && !!user,
    staleTime: 1000 * 60 * 1, // 1 min — points update after orders
  });

  const { data: history = [], isLoading: historyLoading } = useQuery({
    queryKey: ["reward-redemptions", cafe?.id, user?.id],
    queryFn: async () => {
      if (!cafe || !user) return [];
      const { data } = await supabase.from("reward_redemptions")
        .select("id, reward_title, code, status, points_spent, created_at, redeemed_at")
        .eq("cafe_id", cafe.id).eq("customer_user_id", user.id)
        .order("created_at", { ascending: false }).limit(20);
      return (data as Redemption[]) ?? [];
    },
    enabled: !!cafe && !!user,
    staleTime: 1000 * 60 * 2,
  });

  const points = membership?.loyalty_points ?? 0;
  const loading = rewardsLoading || historyLoading;

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["loyalty-rewards", cafe?.id] });
    void queryClient.invalidateQueries({ queryKey: ["loyalty-membership", cafe?.id, user?.id] });
    void queryClient.invalidateQueries({ queryKey: ["reward-redemptions", cafe?.id, user?.id] });
  };

  const onRedeem = async () => {
    if (!confirmReward) return;
    setRedeeming(true);
    const { data, error } = await supabase.rpc("redeem_reward", { _reward_id: confirmReward.id });
    setRedeeming(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    const result = data as { id: string; code: string; points_spent: number };
    if (user) trackAsUser(user.id, "reward_redeemed", { cafeId: cafe?.id ?? null, props: { points: result.points_spent, reward: confirmReward.title } });
    setSuccess({ code: result.code, title: confirmReward.title });
    setConfirmReward(null);
    invalidate();
  };

  if (loading) return <>
<PageHeader title="Rewards" /><PageSkeleton variant="list" rows={3} /></>;

  // Guest: show prompt to sign in
  if (!user) {
    return (
      <>
<PageHeader title="Rewards" />
        <div className="text-center py-20 bg-muted/30 rounded-3xl border border-dashed border-border px-6">
          <Gift className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-xl font-bold">Sign in to view rewards</p>
          <p className="text-sm text-muted-foreground mt-2 mb-6">Earn points and redeem free items.</p>
          <Button onClick={() => navigate("/auth?mode=signin&returnTo=/app/rewards")}>Sign in</Button>
        </div>
      </>
    );
  }

  return (
    <>
<PageHeader title="Rewards" subtitle={`You have ${points} points`} />
      {rewards.length === 0 ? (
        <Card className="p-10 text-center"><Gift className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" /><p className="text-xl font-bold">No rewards available</p></Card>
      ) : (
        <div className="space-y-3">{rewards.map(r => {
          const eligible = points >= r.required_points;
          return (
            <Card key={r.id} className={`p-4 flex items-center justify-between gap-3 ${eligible ? "border-accent" : ""}`}>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-sm">{r.title}</p>
                {r.description && <p className="text-xs text-muted-foreground">{r.description}</p>}
                <p className="text-xs text-muted-foreground mt-1">{r.required_points} pts</p>
              </div>
              {eligible ? (
                <Button size="sm" variant="hero" onClick={() => setConfirmReward(r)}>Redeem</Button>
              ) : (
                <p className="text-xs text-muted-foreground whitespace-nowrap">{r.required_points - points} more</p>
              )}
            </Card>
          );
        })}</div>
      )}

      {history.length > 0 && (
        <div className="mt-8">
          <div className="flex items-center gap-2 mb-3">
            <History className="w-4 h-4 text-muted-foreground" />
            <h2 className="text-lg font-bold">Redemption history</h2>
          </div>
          <div className="space-y-2">
            {history.map((h) => {
              const pending = h.status === "pending";
              const redeemed = h.status === "redeemed";
              return (
                <Card key={h.id} className="p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{h.reward_title}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {fmtDate(h.created_at)} · -{h.points_spent} pts
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-sm font-bold tracking-widest">{h.code}</p>
                    <span className={`inline-flex items-center gap-1 text-xs uppercase tracking-wider font-semibold mt-0.5 px-1.5 py-0.5 rounded ${
                      redeemed ? "bg-success/15 text-success" :
                      pending ? "bg-accent-soft text-accent-foreground" :
                      "bg-muted text-muted-foreground"
                    }`}>
                      {pending ? <Clock className="w-2.5 h-2.5" /> : <CheckCircle2 className="w-2.5 h-2.5" />}
                      {h.status}
                    </span>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      <AlertDialog open={!!confirmReward} onOpenChange={(o) => !o && setConfirmReward(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Redeem {confirmReward?.title}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will use {confirmReward?.required_points} points from your balance.
              You'll get a code to show at the counter.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={redeeming}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void onRedeem(); }} disabled={redeeming}>
              {redeeming ? <Loader2 className="w-4 h-4 animate-spin" /> : "Confirm"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!success} onOpenChange={(o) => !o && setSuccess(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-success" /> Reward redeemed!
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>Show this code at the counter to claim your <strong>{success?.title}</strong>.</p>
                <div className="rounded-lg bg-accent-soft p-4 text-center">
                  <p className="text-xs text-muted-foreground uppercase tracking-wider">Reference</p>
                  <p className="text-3xl font-bold tracking-widest mt-1">{success?.code}</p>
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setSuccess(null)}>Done</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
