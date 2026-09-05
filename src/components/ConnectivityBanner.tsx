import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

/**
 * Global connectivity banner + PWA install prompt.
 *
 * - Offline banner (audit P2.11): the app previously showed the browser's
 *   own error page when a customer's connection dropped mid-order. This
 *   listens to navigator.onLine + online/offline events and shows a slim
 *   non-blocking banner while offline, so the user knows the app (not the
 *   cafe) is waiting on their network.
 * - Install prompt: captures beforeinstallprompt and offers a one-tap
 *   install of the customer PWA; dismissed state persists for the session
 *   so it never nags.
 */
export function ConnectivityBanner() {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [deferredPrompt, setDeferredPrompt] = useState<{ prompt: () => Promise<void>; userChoice?: Promise<{ outcome: string }> } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      // Chrome/Android only; iOS uses Share > Add to Home Screen.
      e.preventDefault();
      setDeferredPrompt(e as unknown as { prompt: () => Promise<void> });
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall);
  }, []);

  const install = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    setDeferredPrompt(null);
  };

  return (
    <>
      {!online && (
        <div
          role="status"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-[60] bg-destructive text-destructive-foreground text-xs font-bold px-4 py-2 rounded-full shadow-elegant flex items-center gap-2"
        >
          <WifiOff className="w-3.5 h-3.5" />
          You're offline — reconnecting…
        </div>
      )}
      {deferredPrompt && !dismissed && (
        <div className="fixed bottom-24 left-4 right-4 z-[60] max-w-md mx-auto bg-card border border-border shadow-elegant rounded-2xl p-4 flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold">Install CafeBoost</p>
            <p className="text-xs text-muted-foreground">Faster orders, works from your home screen.</p>
          </div>
          <button
            onClick={install}
            className="text-xs font-bold px-3 py-2 rounded-xl bg-foreground text-background active:scale-95 transition-transform"
          >
            Install
          </button>
          <button
            onClick={() => setDismissed(true)}
            aria-label="Dismiss install prompt"
            className="text-xs font-bold px-3 py-2 rounded-xl border border-border active:scale-95 transition-transform"
          >
            Later
          </button>
        </div>
      )}
    </>
  );
}
