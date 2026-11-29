import { isSignedOut } from "@designiq/api-client";
import { Button } from "@designiq/ui-kit/components/button";
import { Outlet, useRouter } from "@tanstack/react-router";
import { CircleCheck, CircleX, ExternalLink, Info, Loader2, LogIn, TriangleAlert } from "lucide-react";
import { type CSSProperties, useEffect, useState, useSyncExternalStore } from "react";
import { Toaster } from "sonner";

import { AppHeader } from "@/components/app-header";
import { LeaveGuard } from "@/components/leave-guard";
import { useConfig, useMe } from "@/lib/queries";
import { takeReturnTo } from "@/lib/return-to";
import { editorChanges, guardUnload } from "@/lib/unconfirmed-changes";
import { Login } from "@/routes/login";

/**
 * CI toasts (§8, §9): a popover surface, the status colour as a left edge AND
 * as a Lucide icon, the message in plain text — colour is never the only
 * signal. sonner injects its sheet UNLAYERED, so it outranks every Tailwind
 * utility (those live in @layer utilities): the surface goes through sonner's
 * own variables, and a utility that overrides one of its declarations is `!`.
 */
const TOASTER_STYLE = {
  fontFamily: "var(--designiq-font-sans)",
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "var(--cd-radius-md)",
} as CSSProperties;

const TOAST_ICONS = {
  success: <CircleCheck className="text-success size-4" />,
  error: <CircleX className="text-destructive size-4" />,
  warning: <TriangleAlert className="text-warning size-4" />,
  info: <Info className="text-info size-4" />,
  loading: <Loader2 className="text-muted-foreground size-4 animate-spin motion-reduce:animate-none" />,
};

const TOAST_CLASSES = {
  toast: "border-l-4! shadow-lg! focus-visible:ring-2 focus-visible:ring-ring",
  // a plain toast() is a hint, a loading one progress — both read as info
  default: "border-l-info!",
  loading: "border-l-info!",
  success: "border-l-success!",
  error: "border-l-destructive!",
  warning: "border-l-warning!",
  info: "border-l-info!",
  description: "text-muted-foreground!",
  actionButton:
    "bg-primary! text-primary-foreground! rounded-sm! font-semibold! hover:bg-primary-hover! focus-visible:ring-2! focus-visible:ring-ring focus-visible:ring-offset-2",
};

const holdsChanges = (): boolean => editorChanges.state() !== "none";

export function RootLayout() {
  const me = useMe();
  const router = useRouter();
  // closing or reloading the tab while an editor holds changes the Live Host has
  // not confirmed asks first (lib/unconfirmed-changes); leaving its route: LeaveGuard
  useEffect(() => guardUnload(window, editorChanges), []);
  // signed out (a 401) while an editor holds such changes: the editor stays, under
  // a banner to sign in again, instead of the login taking its place and its
  // changes with it. Once kept, it stays while it is mounted: its count can drop to
  // 0 between two edits over a socket that still lives, and the page must not
  // swap under the person typing
  const signedOut = isSignedOut(me.error);
  const holding = useSyncExternalStore(editorChanges.subscribe, holdsChanges);
  const editorMounted = useSyncExternalStore(editorChanges.subscribe, editorChanges.mounted);
  const [kept, setKept] = useState(false);
  useEffect(() => {
    if (!signedOut || !editorMounted) setKept(false);
    else if (holding) setKept(true);
  }, [signedOut, editorMounted, holding]);
  const keepEditor = signedOut && editorMounted && (holding || kept);
  // back from signing in in another tab: the session is read again, the editor
  // signs its room in with it and sends what it kept
  const { refetch } = me;
  useEffect(() => {
    if (!keepEditor) return undefined;
    const again = (): void => void refetch();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [keepEditor, refetch]);
  // the login callbacks land on "/" — pick the stashed deep link back up once
  // the session is real. Only on "/", so an explicit navigation never gets
  // hijacked; replace, so Back skips the intermediate overview.
  const restorable = Boolean(me.data) && window.location.pathname === "/";
  useEffect(() => {
    if (!restorable) return;
    const target = takeReturnTo();
    if (target) void router.history.replace(target);
  }, [restorable, router]);
  return (
    <div className="flex h-full flex-col">
      {/* signed out, the login in the page's place: nobody's avatar (a 401 keeps the last data) */}
      <AppHeader me={signedOut && !keepEditor ? undefined : me.data} />
      <main className="min-h-0 flex-1">
        {me.isLoading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="text-muted-foreground size-6 animate-spin" />
          </div>
        ) : me.data && (keepEditor || !signedOut) ? (
          // signed in: a failed refetch (a host restarting, the network changing)
          // keeps the page; only a 401 is a sign-out. The page sits at ONE place
          // of the tree whether the banner shows or not: an element of another
          // type there would make React unmount the editor and mount it anew, a
          // new live session without the changes the banner says this tab keeps
          <div className="flex h-full flex-col">
            {keepEditor ? <SessionEnded /> : null}
            <div className="min-h-0 flex-1">
              <Outlet />
            </div>
          </div>
        ) : me.data ? (
          <Login />
        ) : me.isError && !signedOut ? (
          <Unreachable retry={() => void me.refetch()} retrying={me.isFetching} />
        ) : (
          <Login />
        )}
      </main>
      <LeaveGuard />
      <Toaster
        position="bottom-center"
        style={TOASTER_STYLE}
        icons={TOAST_ICONS}
        toastOptions={{ classNames: TOAST_CLASSES }}
      />
    </div>
  );
}

/**
 * The session ended while an editor holds changes the Live Host has not
 * confirmed. Signing in here would leave the page and drop them: the sign-in
 * opens in a new tab, and this one reads the session again when it gets the
 * focus back (RootLayout), so the editor signs its room in again and sends
 * what it kept.
 */
function SessionEnded() {
  const providers = useConfig().data?.providers ?? [];
  return (
    <div
      role="alert"
      className="bg-warning-soft text-foreground flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2 text-sm"
    >
      <LogIn className="text-warning size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">Your session ended.</span> Sign in again in a new tab: this tab keeps your
        changes and sends them once you are signed in and come back.
      </p>
      {providers.map((p) => (
        <Button key={p.id} asChild size="sm" variant="outline">
          <a href={`/auth/${p.id}`} target="_blank" rel="noopener">
            Sign in with {p.label}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </Button>
      ))}
    </div>
  );
}

/** the Live Host did not answer (no 401: a restart, a proxy, the network) */
function Unreachable({ retry, retrying }: { retry: () => void; retrying: boolean }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-24 text-center">
      <CircleX className="text-muted-foreground size-6" aria-hidden="true" />
      <h1 className="text-base font-semibold">The Live Host does not answer</h1>
      <p className="text-muted-foreground text-sm">
        It may be restarting, or the network is down. Nothing you have open is lost by waiting.
      </p>
      <Button variant="outline" onClick={retry} disabled={retrying}>
        {retrying ? <Loader2 className="size-4 animate-spin" /> : null}
        Try again
      </Button>
    </div>
  );
}
