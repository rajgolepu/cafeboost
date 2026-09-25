import { Component, type ReactNode, type ErrorInfo } from "react";
import * as Sentry from "@sentry/react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertTriangle } from "lucide-react";

type State = { hasError: boolean; error?: Error };

type Props = { children: ReactNode; variant?: "page" | "inline" };

/**
 * Error boundary that catches render errors and shows a friendly recovery
 * card instead of a white screen.
 *
 * - variant="page" (default): full-screen recovery card, used as the
 *   app-wide last-resort boundary in App.tsx. Resets via a page reload.
 * - variant="inline": compact card rendered in place of the failed content,
 *   used INSIDE layouts (owner/staff/customer) so a crash in one page
 *   degrades only that page — the shell (nav, cart, header) stays usable.
 *   Reset clears the error state and re-renders the children without a
 *   reload, so a transient failure can recover in place.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, info);
    Sentry.captureException(error, { extra: info });
    // Auto-recover ONCE per page load from the stale-service-worker race:
    // after a deploy the cached SW can serve old HTML that imports chunk
    // filenames which no longer exist ("Failed to fetch dynamically
    // imported module") — a single reload fetches the fresh shell and
    // everything works. Guarded by a sessionStorage flag so a genuinely
    // broken page still shows the error card instead of reload-looping.
    const flag = "cafeboost:error-autoreload";
    if (!this.props.variant && !sessionStorage.getItem(flag)) {
      sessionStorage.setItem(flag, "1");
      window.location.reload();
    }
  }

  reset = () => {
    if (this.props.variant === "inline") {
      this.setState({ hasError: false, error: undefined });
    } else {
      this.setState({ hasError: false, error: undefined });
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      if (this.props.variant === "inline") {
        return (
          <Card className="p-6 text-center">
            <AlertTriangle className="w-8 h-8 text-destructive mx-auto mb-3" />
            <h2 className="text-lg font-bold">This section hit a snag</h2>
            <p className="text-sm text-muted-foreground mt-1">
              The rest of the app is still working. Try this page again.
            </p>
            {import.meta.env.VITE_ENVIRONMENT !== "production" && this.state.error && (
              <pre className="mt-3 text-left text-xs bg-muted/60 border border-border rounded-lg p-3 overflow-auto max-h-40 whitespace-pre-wrap">
                {this.state.error.name}: {this.state.error.message}
              </pre>
            )}
            <Button variant="outline" className="mt-4" onClick={this.reset}>
              Try again
            </Button>
          </Card>
        );
      }

      return (
        <div className="min-h-screen grid place-items-center bg-gradient-hero p-4">
          <Card className="max-w-md w-full p-8 text-center">
            <AlertTriangle className="w-10 h-10 text-destructive mx-auto mb-4" />
            <h1 className="text-2xl font-bold">Something went wrong</h1>
            <p className="text-sm text-muted-foreground mt-2">
              An unexpected error broke this page. Reload to try again.
            </p>
            {/* In dev (and any non-production build), show the actual error so
                it can be reported/fixed instead of silently swallowed. */}
            {import.meta.env.VITE_ENVIRONMENT !== "production" && this.state.error && (
              <pre className="mt-4 text-left text-xs bg-muted/60 border border-border rounded-lg p-3 overflow-auto max-h-48 whitespace-pre-wrap">
                {this.state.error.name}: {this.state.error.message}
              </pre>
            )}
            <Button variant="hero" className="mt-6 w-full" onClick={this.reset}>
              Reload page
            </Button>
          </Card>
        </div>
      );
    }

    return this.props.children;
  }
}
