import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CustomerOrders from "@/pages/app/Orders";

const state = vi.hoisted(() => ({
  cafe: { id: "cafe-a" } as { id: string } | null,
  fetchOrders: vi.fn(),
  onUpdate: undefined as undefined | ((payload: unknown) => void),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "customer-1" } }) }));
vi.mock("@/lib/cafeContext", () => ({ useActiveCafe: () => state.cafe, setActiveCafe: vi.fn() }));
vi.mock("@/lib/cartContext", () => ({ useCart: vi.fn(() => ({ clear: vi.fn() })) }));
vi.mock("@/components/PushEnablePrompt", () => ({ PushEnablePrompt: () => null }));
vi.mock("@/components/PaymentDialog", () => ({ PaymentDialog: () => null }));
vi.mock("@/lib/systemNotifications", () => ({ showSystemNotification: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      let cafeId: string | null = null;
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          if (column === "cafe_id") cafeId = value;
          return query;
        },
        order: () => query,
        limit: () => state.fetchOrders(cafeId),
      };
      return query;
    },
    rpc: vi.fn().mockResolvedValue({ data: { online_payments: false }, error: null }),
    channel: () => {
      const channel = {
        on: (_event: string, _filter: unknown, callback: (payload: unknown) => void) => {
          state.onUpdate = callback;
          return channel;
        },
        subscribe: () => channel,
      };
      return channel;
    },
    removeChannel: vi.fn(),
  },
}));

function order(id: string, cafeId: string) {
  return {
    id, cafe_id: cafeId, status: "completed", payment_status: "paid",
    total_amount: 100, created_at: "2026-09-17T12:00:00Z", order_items: [],
  };
}

afterEach(cleanup);
beforeEach(() => {
  state.cafe = { id: "cafe-a" };
  state.fetchOrders.mockReset();
});

describe("customer orders cafe cache isolation", () => {
  it("fetches the new cafe without showing the previous cafe's fresh cached orders", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let finishB!: (result: { data: ReturnType<typeof order>[]; error: null }) => void;
    state.fetchOrders.mockImplementation((cafeId) => cafeId === "cafe-a"
      ? Promise.resolve({ data: [order("aaaaaa-1", "cafe-a")], error: null })
      : new Promise((resolve) => { finishB = resolve; }));
    const page = () => <QueryClientProvider client={client}><MemoryRouter><CustomerOrders /></MemoryRouter></QueryClientProvider>;
    const view = render(page());
    await screen.findByText("Order #AAAAAA");

    state.cafe = { id: "cafe-b" };
    view.rerender(page());
    await waitFor(() => expect(state.fetchOrders).toHaveBeenCalledWith("cafe-b"));
    expect(screen.queryByText("Order #AAAAAA")).toBeNull();
    await act(async () => finishB({ data: [order("bbbbbb-1", "cafe-b")], error: null }));
    await screen.findByText("Order #BBBBBB");
    expect(screen.queryByText("Order #AAAAAA")).toBeNull();

    act(() => state.onUpdate?.({ eventType: "UPDATE", old: {}, new: { id: "aaaaaa-1", status: "cancelled" } }));
    expect(client.getQueryData<ReturnType<typeof order>[]>(["customer-orders", "customer-1", "cafe-a"])?.[0].status).toBe("cancelled");
    expect(client.getQueryData<ReturnType<typeof order>[]>(["customer-orders", "customer-1", "cafe-b"])?.[0].status).toBe("completed");
    expect(screen.queryByText("Order #AAAAAA")).toBeNull();
    view.unmount();
    client.clear();
  });
});
