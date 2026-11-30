/**
 * The editor routes' error view (router.tsx). The editor comes with its own
 * chunk; when that cannot load even after the one reload lazyRouteComponent
 * makes (a deploy since this tab opened that the reload did not reach, the
 * network), the page says so and offers the reload, instead of an error trace.
 * Every other error shows as the router shows errors anywhere else.
 */
import { Button } from "@designiq/ui-kit/components/button";
import { ErrorComponent, type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { CircleX, RefreshCw } from "lucide-react";

import { isChunkLoadError } from "@/lib/app-version";

export function EditorLoadError(props: ErrorComponentProps) {
  const router = useRouter();
  if (!isChunkLoadError(props.error)) {
    const Fallback = router.options.defaultErrorComponent ?? ErrorComponent;
    return <Fallback {...props} />;
  }
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-24 text-center">
      <CircleX className="text-muted-foreground size-6" aria-hidden="true" />
      <h1 className="text-base font-semibold">The editor could not load</h1>
      <p className="text-muted-foreground text-sm">
        designIQ may have been updated since this tab opened, or the connection dropped. Reload the page to load the
        current version.
      </p>
      <Button onClick={() => window.location.reload()}>
        <RefreshCw className="size-4" aria-hidden="true" />
        Reload
      </Button>
    </div>
  );
}
