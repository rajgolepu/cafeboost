import { Bell, Check, ShoppingBag, CalendarCheck, UserPlus, Gift, Info, BellRing, CreditCard } from "lucide-react";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useAuth } from "@/hooks/useAuth";
import { useNotifications } from "@/hooks/useNotifications";
import type { Database } from "@/integrations/supabase/types";
import { formatDistanceToNow } from "date-fns";
import { canRequestNotificationPermission, requestNotificationPermission } from "@/lib/systemNotifications";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

type Kind = Database["public"]["Enums"]["notification_kind"];

const ICONS: Record<Kind, typeof Bell> = {
  new_order: ShoppingBag,
  new_booking: CalendarCheck,
  new_customer: UserPlus,
  reward_redeemed: Gift,
  order_update: ShoppingBag,
  info: Info,
  billing: CreditCard,
};

const KIND_ROUTES: Partial<Record<Kind, string>> = {
  new_order: "/owner/orders",
  order_update: "/owner/orders",
  new_booking: "/owner/bookings",
  new_customer: "/owner/customers",
  reward_redeemed: "/owner/loyalty",
  billing: "/owner/billing",
};

export function NotificationsBell() {
  const { user, hasRole } = useAuth();
  const navigate = useNavigate();
  // user_roles is the multi-role source of truth — profiles.role stays
  // 'customer' for staff-promoted owners and the seeded demo owner
  // (the trigger defaults it at signup), so don't gate on profile.role.
  const ownerId = hasRole("owner") ? user?.id : undefined;
  const { items, unreadCount, markRead, markAll } = useNotifications(ownerId);
  const [canAskPerm, setCanAskPerm] = useState(canRequestNotificationPermission());

  if (!ownerId) return null;

  const onEnableAlerts = async () => {
    await requestNotificationPermission();
    setCanAskPerm(false);
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Notifications">
          <Bell className="w-5 h-5" />
          {unreadCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[11px] font-bold flex items-center justify-center">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <p className="font-semibold text-sm">Notifications</p>
          {unreadCount > 0 && (
            <button onClick={() => void markAll()} className="text-xs text-accent hover:underline inline-flex items-center gap-1">
              <Check className="w-3 h-3" /> Mark all read
            </button>
          )}
        </div>
        {canAskPerm && (
          <button
            onClick={() => void onEnableAlerts()}
            className="w-full flex items-center gap-3 px-4 py-3 border-b border-border bg-accent-soft/40 hover:bg-accent-soft/70 text-left"
          >
            <span className="shrink-0 w-9 h-9 rounded-xl bg-accent text-accent-foreground flex items-center justify-center">
              <BellRing className="w-4 h-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Turn on browser alerts</span>
              <span className="block text-xs text-muted-foreground">Get system notifications for new orders &amp; bookings — even when this tab is closed.</span>
            </span>
          </button>
        )}
        <div className="max-h-96 overflow-y-auto">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 px-4 gap-2">
              <Bell className="w-8 h-8 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">No notifications yet.</p>
            </div>
          ) : (
            items.map((n) => {
              const Icon = ICONS[n.kind] ?? Bell;
              const route = KIND_ROUTES[n.kind];
              return (
                <button
                  key={n.id}
                  onClick={() => {
                    void markRead(n.id);
                    if (route) navigate(route);
                  }}
                  className="w-full text-left px-4 py-3 border-b border-border last:border-0 transition-smooth hover:bg-muted"
                >
                  <div className="flex gap-3">
                    <div className={`shrink-0 w-9 h-9 rounded-xl flex items-center justify-center ${
                      !n.read ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"
                    }`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm truncate ${!n.read ? "font-semibold" : "font-medium"}`}>{n.title}</p>
                      {n.body && <p className="text-xs text-muted-foreground line-clamp-2">{n.body}</p>}
                      <p className="text-[11px] text-muted-foreground mt-1">
                        {formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}
                      </p>
                    </div>
                    {!n.read && <span className="shrink-0 w-2 h-2 rounded-full bg-accent mt-2" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
