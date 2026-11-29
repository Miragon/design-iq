/**
 * A load that failed, in place of what it would have shown (review M70, M72):
 * the status as a red left edge AND a Lucide icon (colour is never the only
 * signal), the words of lib/load-error.ts, and Try again. A page shows it
 * instead of its list, a dialog instead of its rows; `compact` is the line
 * above a list that is only partly there.
 */
import { Button } from "@designiq/ui-kit/components/button";
import { cn } from "@designiq/ui-kit/lib/utils";
import { CircleX, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import type { LoadErrorText } from "@/lib/load-error";

export function LoadErrorCard({
  text,
  onRetry,
  retrying = false,
  action,
  compact = false,
  className,
}: {
  text: LoadErrorText;
  /** run the failed load again */
  onRetry?: () => void;
  /** the retry runs: the button spins and waits */
  retrying?: boolean;
  /** another way on, next to Try again (a link back to the repository) */
  action?: ReactNode;
  /** a partial failure: a warning line above a list that is shown anyway */
  compact?: boolean;
  className?: string;
}) {
  const Icon = compact ? TriangleAlert : CircleX;
  return (
    <div
      role="alert"
      className={cn(
        "bg-card text-card-foreground flex gap-3 rounded-md border border-l-4",
        compact ? "border-l-warning px-3 py-2.5 text-sm" : "border-l-destructive px-4 py-4",
        className,
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn("mt-0.5 size-4 shrink-0", compact ? "text-warning" : "text-destructive")}
      />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{text.title}</p>
        {text.reason ? <p className="mt-1 text-sm break-words">{text.reason}</p> : null}
        <p className="text-muted-foreground mt-1 text-sm">{text.hint}</p>
        {onRetry || action ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {onRetry ? (
              <Button type="button" variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
                {retrying ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <RefreshCw aria-hidden="true" />
                )}
                Try again
              </Button>
            ) : null}
            {action}
          </div>
        ) : null}
      </div>
    </div>
  );
}
