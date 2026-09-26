// Lazy-loads Razorpay Checkout JS and opens the UPI/cards modal.
let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.Razorpay) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { loading = null; reject(new Error("Failed to load Razorpay")); };
    document.head.appendChild(s);
  });
  return loading;
}

type RzpOpts = {
  key_id?: string;
  amount: number;
  order_id: string;
  name: string;
  description?: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  onSuccess: (resp: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => void;
  onDismiss?: () => void;
};

export async function openRazorpayCheckout(opts: RzpOpts) {
  await loadScript();
  if (!window.Razorpay) throw new Error("Razorpay failed to initialize");
  // The edge function returns the authoritative per-cafe key id. Never a
  // client-side platform key — a VITE_ fallback here used to bake the
  // platform LIVE key id into every visitor's bundle (removed 2026-09-26).
  const key = opts.key_id;
  if (!key) throw new Error("Razorpay key not configured");

  const rzp = new window.Razorpay({
    key: key,
    amount: opts.amount,
    currency: "INR",
    order_id: opts.order_id,
    name: opts.name,
    description: opts.description ?? "Order payment",
    prefill: opts.prefill ?? {},
    theme: opts.theme ?? { color: "#0f172a" },
    method: { upi: true, card: true, netbanking: true, wallet: true },
    handler: opts.onSuccess,
    modal: { ondismiss: opts.onDismiss ?? (() => undefined) },
  });
  rzp.open();
}
