import { Component, type ReactNode, type ErrorInfo } from "react";
import * as Sentry from "@sentry/react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertTriangle } from "lucide-react";

type State = { hasError: boolean; error?: Error };

/**
 * Top-level boundary that catches render errors anywhere in the route tree
 * and shows a friendly recovery card instead of a white screen.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, info);
    Sentry.captureException(error, { extra: info });
  }

  reset = () => {
    this.setState({ hasError: false, error: undefined });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen grid place-items-center bg-gradient-hero p-4">
          <Card className="max-w-md w-full p-8 text-center">
            <AlertTriangle className="w-10 h-10 text-destructive mx-auto mb-4" />
            <h1 className="font-display text-2xl font-bold">Something went wrong</h1>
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
