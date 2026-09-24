import React, { Suspense, lazy, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RequireRole } from "@/components/RequireRole";
import { RequireStaff } from "@/components/RequireStaff";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { ConnectivityBanner } from "@/components/ConnectivityBanner";
import { AuthProvider } from "@/hooks/useAuth";
import { GuestSessionGuard } from "@/components/GuestSessionGuard";
import { WorkspaceRouter } from "@/components/WorkspaceRouter";
import { PolicyReacceptance } from "@/components/PolicyReacceptance";
import { CartProvider } from "@/lib/cartContext";
import { FloatingCart } from "@/components/FloatingCart";
import { PageShell } from "@/components/PageShell";
import { PageSkeleton } from "@/components/PageSkeleton";
import { PageTransition } from "@/components/PageTransition";
import { CustomerLayout } from "@/components/CustomerLayout";
import { preloadAllCustomerChunks } from "@/lib/prefetchers";
import { installPushKeepAlive } from "@/lib/push";

// Entry routes stay LAZY chunks (Landing pages pull heavy design-system
// deps — GSAP etc. — that PWA-only users shouldn't download), but their
// imports are kicked off in main.tsx the moment the bundle executes, in
// parallel with React bootstrap — so the first paint of "/" or "/for-cafes"
// doesn't wait a serial round-trip after the shell renders.
const CustomerLanding = lazy(() => import("./pages/CustomerLanding"));
const Landing = lazy(() => import("./pages/Landing")); // SaaS landing for cafe owners
const Auth = lazy(() => import("./pages/Auth")); // customer auth
const OwnerAuth = lazy(() => import("./pages/OwnerAuth"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Discover = lazy(() => import("./pages/Discover"));
const CafePublic = lazy(() => import("./pages/CafePublic"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const OwnerOrders = lazy(() => import("./pages/owner/Orders"));
const OwnerBookings = lazy(() => import("./pages/owner/Bookings"));
const OwnerCustomers = lazy(() => import("./pages/owner/Customers"));
const OwnerLoyalty = lazy(() => import("./pages/owner/Loyalty"));
const OwnerMenu = lazy(() => import("./pages/owner/Menu"));
const OwnerQR = lazy(() => import("./pages/owner/QR"));
const OwnerTables = lazy(() => import("./pages/owner/Tables"));
const OwnerStaff = lazy(() => import("./pages/owner/Staff"));
const OwnerSettings = lazy(() => import("./pages/owner/Settings"));
const OwnerPayments = lazy(() => import("./pages/owner/Payments"));
const OwnerBilling = lazy(() => import("./pages/owner/Billing"));
const KDSPage = lazy(() => import("./pages/KDS"));
const StaffJoin = lazy(() => import("./pages/staff/Join"));
const StaffDashboard = lazy(() => import("./pages/staff/Dashboard"));
const StaffHistory = lazy(() => import("./pages/staff/History"));
const StaffMe = lazy(() => import("./pages/staff/Me"));
const StaffShift = lazy(() => import("./pages/staff/Shift"));
const AdminDashboard = lazy(() => import("./pages/admin/Dashboard"));
const AdminCafes = lazy(() => import("./pages/admin/Cafes"));
const AdminSubscriptions = lazy(() => import("./pages/admin/Subscriptions"));
const AdminPlans = lazy(() => import("./pages/admin/Plans"));
const AdminBilling = lazy(() => import("./pages/admin/Billing"));
const AdminSettings = lazy(() => import("./pages/admin/Settings"));
const AdminUsers = lazy(() => import("./pages/admin/Users"));
const AdminPrivacy = lazy(() => import("./pages/admin/Privacy"));
const CustomerHome = lazy(() => import("./pages/app/Home"));
const CustomerMenu = lazy(() => import("./pages/app/Menu"));
const CustomerOrders = lazy(() => import("./pages/app/Orders"));
const CustomerProfile = lazy(() => import("./pages/app/Profile"));
const CustomerRewards = lazy(() => import("./pages/app/Rewards"));
const CustomerBook = lazy(() => import("./pages/app/Book"));
const CustomerBookings = lazy(() => import("./pages/app/Bookings"));
const CustomerInvoice = lazy(() => import("./pages/app/Invoice"));
const CustomerCart = lazy(() => import("./pages/app/Cart"));
const CustomerFavorites = lazy(() => import("./pages/app/Favorites"));
const PrivacyPage = lazy(() => import("./pages/Privacy"));
const TermsPage = lazy(() => import("./pages/Terms"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 300_000,
      gcTime: 600_000,
      refetchOnWindowFocus: false,
      retry: 1,
    }
  },
});

const App = () => {
  // LAG FIX: idle-preload all customer chunks after the main bundle is
  // interactive. By the time the user taps the bottom nav, all chunks
  // are already in browser cache — first click is instant, no chunk
  // download, no Suspense fallback flash.
  useEffect(() => {
    preloadAllCustomerChunks();
  }, []);

  // Push keep-alive: heals endpoint/DB drift on load and answers the
  // service worker's PUSH_RESYNC (fires after pushsubscriptionchange —
  // the silent push killer when the push service rotates subscriptions).
  useEffect(() => installPushKeepAlive(), []);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Sonner position="top-right" richColors closeButton />
        <ConnectivityBanner />
        <HashRouter>
          <AuthProvider>
            <GuestSessionGuard />
            <WorkspaceRouter />
            {/* Materially-updated policies gate: app-shell level so it
                follows the signed-in CUSTOMER session on ANY route
                (discover, cafe public page, app), not just /app/*.
                Renders nothing unless a flagged version is unaccepted. */}
            <PolicyReacceptance surface="customer" />
            <ErrorBoundary>
              <Suspense fallback={<PageShell />}>
                <Routes>
                  {/* Public — customer-first */}
                  <Route path="/" element={<CustomerLanding />} />
                  <Route path="/for-cafes" element={<Landing />} />
                  <Route path="/for-cafes/auth" element={<OwnerAuth />} />
                  <Route path="/auth" element={<Auth />} />
                  <Route path="/staff/join" element={<StaffJoin />} />
                  <Route path="/reset-password" element={<ResetPassword />} />
                  <Route path="/privacy" element={<PrivacyPage />} />
                  <Route path="/terms" element={<TermsPage />} />
                  <Route path="/discover" element={<Discover />} />
                  <Route path="/cafe/:slug" element={<CafePublic />} />
                  <Route path="/cafe/:slug/table/:tableNo" element={<CafePublic />} />

                  {/* Owner */}
                                  <Route path="/dashboard" element={<RequireRole role="owner"><Dashboard /></RequireRole>} />
                  <Route path="/owner/orders" element={<RequireRole role="owner"><OwnerOrders /></RequireRole>} />
                  <Route path="/owner/bookings" element={<RequireRole role="owner"><OwnerBookings /></RequireRole>} />
                  <Route path="/owner/customers" element={<RequireRole role="owner"><OwnerCustomers /></RequireRole>} />
                  <Route path="/owner/loyalty" element={<RequireRole role="owner"><OwnerLoyalty /></RequireRole>} />
                  <Route path="/owner/menu" element={<RequireRole role="owner"><OwnerMenu /></RequireRole>} />
                  <Route path="/owner/qr" element={<RequireRole role="owner"><OwnerQR /></RequireRole>} />
                  <Route path="/owner/tables" element={<RequireRole role="owner"><OwnerTables /></RequireRole>} />
                  <Route path="/owner/table-qr" element={<Navigate to="/owner/qr" replace />} />
                  <Route path="/owner/staff" element={<RequireRole role="owner"><OwnerStaff /></RequireRole>} />
                  <Route path="/owner/payments" element={<RequireRole role="owner"><OwnerPayments /></RequireRole>} />
                  <Route path="/owner/billing" element={<RequireRole role="owner"><OwnerBilling /></RequireRole>} />
                  <Route path="/owner/live" element={<Navigate to="/owner/orders" replace />} />
                  <Route path="/owner/settings" element={<RequireRole role="owner"><OwnerSettings /></RequireRole>} />

                  {/* Staff */}
                  <Route path="/staff" element={<RequireStaff><StaffDashboard /></RequireStaff>} />
                  <Route path="/staff/history" element={<RequireStaff><StaffHistory /></RequireStaff>} />
                  <Route path="/staff/me" element={<RequireStaff><StaffMe /></RequireStaff>} />
                  <Route path="/staff/shift" element={<RequireStaff><StaffShift /></RequireStaff>} />

                  {/* Super admin */}
                  <Route path="/admin" element={<RequireRole role="super_admin"><AdminDashboard /></RequireRole>} />
                  <Route path="/admin/cafes" element={<RequireRole role="super_admin"><AdminCafes /></RequireRole>} />
                  <Route path="/admin/users" element={<RequireRole role="super_admin"><AdminUsers /></RequireRole>} />
                  <Route path="/admin/privacy" element={<RequireRole role="super_admin"><AdminPrivacy /></RequireRole>} />
                  <Route path="/admin/subscriptions" element={<RequireRole role="super_admin"><AdminSubscriptions /></RequireRole>} />
                  <Route path="/admin/plans" element={<RequireRole role="super_admin"><AdminPlans /></RequireRole>} />
                  <Route path="/admin/billing" element={<RequireRole role="super_admin"><AdminBilling /></RequireRole>} />
                  <Route path="/admin/settings" element={<RequireRole role="super_admin"><AdminSettings /></RequireRole>} />

                  {/* KDS — paired kitchen device, no login */}
                  <Route path="/kds" element={<KDSPage />} />

                  {/* Customer app — persistent shell with bottom nav.
                      LAG FIX: the inner <Suspense> wraps ONLY the <Outlet>
                      so the CustomerLayout (header + bottom nav + cart) stays
                      mounted during page navigation. Previously the outer
                      <Suspense> at the top of <Routes> would unmount the
                      entire layout on every navigation, showing a full-screen
                      <PageShell> spinner for the duration of the lazy chunk
                      download. Now only the inner content shows a content-
                      shaped <PageSkeleton> placeholder — header, bottom nav,
                      and floating cart stay visible. The idle-preload in the
                      useEffect above means chunks are usually already cached
                      so even the skeleton rarely shows. */}
                  <Route
                    element={
                      <RequireRole role="customer">
                        <CartProvider>
                          <CustomerLayout />
                          <FloatingCart />
                        </CartProvider>
                      </RequireRole>
                    }
                  >
                    <Route path="/app" element={<CustomerHome />} />
                    <Route path="/app/menu" element={<CustomerMenu />} />
                    <Route path="/app/orders" element={<CustomerOrders />} />
                    <Route path="/app/orders/:id/invoice" element={<CustomerInvoice />} />
                    <Route path="/app/profile" element={<CustomerProfile />} />
                    <Route path="/app/rewards" element={<CustomerRewards />} />
                    <Route path="/app/book" element={<CustomerBook />} />
                    <Route path="/app/bookings" element={<CustomerBookings />} />
                    <Route path="/app/cart" element={<CustomerCart />} />
                    <Route path="/app/favorites" element={<CustomerFavorites />} />
                  </Route>

                  {/* NotFound must be the last catch-all — handles unknown routes */}
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </ErrorBoundary>
          </AuthProvider>
        </HashRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
