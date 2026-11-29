/**
 * What is not there, said in the app shell (review M75): a model the address
 * names that was renamed, moved or deleted (or a typo), and an address no
 * route knows. A heading that says what is missing, a sentence on what may
 * have happened, and the way back, instead of a misleading "Access denied" or
 * the router's bare "Not Found".
 */
import { Button } from "@designiq/ui-kit/components/button";
import { Link } from "@tanstack/react-router";
import { FileX, SearchX } from "lucide-react";
import type { ReactNode } from "react";

export function NotFoundNotice({
  icon: Icon = FileX,
  title,
  children,
  action,
}: {
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  title: string;
  children: ReactNode;
  /** the way back */
  action: ReactNode;
}) {
  return (
    <div role="status" className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-24 text-center">
      <Icon className="text-muted-foreground size-6" aria-hidden="true" />
      <h1 className="text-base font-semibold">{title}</h1>
      <p className="text-muted-foreground text-sm">{children}</p>
      {action}
    </div>
  );
}

/** an address no route knows: the router's not-found page, inside the app shell */
export function NotFoundPage() {
  return (
    <NotFoundNotice
      icon={SearchX}
      title="This page does not exist"
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/">All repositories</Link>
        </Button>
      }
    >
      The address may have a typo, or the page it named has moved. Your repositories are one click away.
    </NotFoundNotice>
  );
}
