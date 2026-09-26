import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import Cart from "@/pages/app/Cart";

const state = vi.hoisted(() => ({
  table: "T4" as string | null,
  placeOrder: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/cartContext", () => ({ useCart: () => ({
  cart: [{ id: "coffee", name: "Coffee", price: 100, qty: 1 }], total: 100, count: 1,
  inc: vi.fn(), dec: vi.fn(), remove: vi.fn(), clear: vi.fn(),
}) }));
vi.mock("@/lib/cafeContext", () => ({ useActiveCafe: () => ({ id: "cafe-a", name: "Cafe A", currency: "INR", table: state.table }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "customer" }, profile: { full_name: "Test Customer", phone: null }, loginSession: "visit-session" }) }));
vi.mock("@/hooks/useCafePaymentOptions", () => ({ useCafePaymentOptions: () => ({ data: { online_payments: false } }) }));
vi.mock("@/services/orderService", () => ({ placeOrder: state.placeOrder }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/components/PaymentDialog", () => ({ PaymentDialog: () => null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("full-page checkout context", () => {
  it.each([
    { table: "T4", source: "table" },
    { table: null, source: "app" },
  ])("preserves table $table and source $source with the visit session", async ({ table, source }) => {
    state.table = table;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><Cart /></MemoryRouter>
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /^Pay / }));
    await waitFor(() => expect(state.placeOrder).toHaveBeenCalledWith(expect.objectContaining({
      cafeId: "cafe-a", customerUserId: "customer", tableNo: table, source, loginSession: "visit-session",
    })));
  });
});
