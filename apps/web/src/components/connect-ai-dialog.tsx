/**
 * "Connect an AI client" (review L96): what the start page's button hands an
 * AI client, and how. The MCP server URL alone said neither what it is for
 * nor how a client signs in, so the dialog names both: the URL, the command
 * that connects Claude Code to it, and what signing in takes on this host
 * (nothing on a LIVE_AUTH=none host; the organization's sign-in in the
 * browser otherwise), with the setup guide for every other client. An IdP
 * that registers no clients itself (Keycloak, Entra ID behind a broker) needs
 * the client the administrator registered: the host names it
 * (AppConfig.mcpClient), and the command carries it (finding 21). Each
 * snippet is selected whole by a click and copied by its button; a browser
 * that keeps the clipboard from the page (no secure context) says so.
 */
import type { AppConfig } from "@designiq/contracts/live-host";
import { Button } from "@designiq/ui-kit/components/button";
import { cn } from "@designiq/ui-kit/lib/utils";
import { BookOpen, Check, Copy } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";

import { setupUrl } from "@/components/assist-menu";
import { dialogPanel, ModalDialog } from "@/components/dialog-shell";

/** the command that connects Claude Code to `mcpUrl` under the name the docs use, with
 *  the pre-registered OAuth client and its callback port when the host names them */
export const claudeCodeCommand = (mcpUrl: string, client?: AppConfig["mcpClient"]): string =>
  [
    `claude mcp add --transport http designiq ${mcpUrl}`,
    ...(client?.clientId ? [`--client-id ${client.clientId}`] : []),
    ...(client?.callbackPort ? [`--callback-port ${client.callbackPort}`] : []),
  ].join(" ");

/** a snippet to copy: selected whole by a click, copied by its button */
function Snippet({ label, value }: { label: string; value: string }) {
  const id = useId();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // the clipboard needs a secure context (https or localhost)
      toast.info("This browser keeps the clipboard from the page", {
        description: "Select the text and copy it by hand.",
      });
    }
  };
  return (
    <div className="mt-4">
      <p id={id} className="text-xs font-medium">
        {label}
      </p>
      <div className="mt-1 flex items-start gap-2">
        <code
          aria-labelledby={id}
          className="bg-muted min-w-0 flex-1 rounded-md px-3 py-2 font-mono text-xs break-all select-all"
        >
          {value}
        </code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          aria-label={copied ? `${label} copied` : `Copy the ${label.toLowerCase()}`}
          onClick={() => void copy()}
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

export function ConnectAiDialog({
  mcpUrl,
  auth,
  client,
  guideUrl,
  onClose,
}: {
  mcpUrl: string;
  auth: AppConfig["auth"];
  /** the OAuth client the administrator registered for AI clients (AppConfig.mcpClient) */
  client?: AppConfig["mcpClient"];
  /** the guide to other clients (setupUrl): null, none (a closed network) */
  guideUrl?: string | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const guide = guideUrl === undefined ? setupUrl(undefined) : guideUrl;
  return (
    <ModalDialog labelledBy={titleId} onDismiss={onClose}>
      <div className={cn(dialogPanel, "flex max-h-[85vh] max-w-lg flex-col overflow-y-auto")}>
        <h2 id={titleId} className="text-base font-semibold">
          Connect an AI client
        </h2>
        <p className="text-muted-foreground mt-1.5 text-sm">
          An AI client such as Claude Code, Claude Desktop or ChatGPT reads, checks and edits the live models of your
          repositories through designIQ&apos;s MCP server (the designIQ connector), with your access rights. What it
          changes shows up in every open editor at once.
        </p>
        <Snippet label="MCP server URL" value={mcpUrl} />
        <Snippet label="Claude Code command" value={claudeCodeCommand(mcpUrl, auth === "none" ? undefined : client)} />
        {auth !== "none" && client?.clientId && <Snippet label="OAuth client ID" value={client.clientId} />}
        <p className="text-muted-foreground mt-4 text-sm">
          {auth === "none" ? (
            <>This Live Host signs nobody in, so the client needs no token. Keep it on a network you trust.</>
          ) : client?.clientId ? (
            <>
              The first time the client connects, it opens your organization&apos;s sign-in in the browser, and it signs
              in again by itself when its access runs out. Other clients take the client ID in their connector settings,
              once your administrator has allowed their sign-in address for it: the setup guide says where.
            </>
          ) : (
            <>
              The first time the client connects, it opens your organization&apos;s sign-in in the browser. If your
              administrator gave you a client ID for designIQ, add{" "}
              <code className="bg-muted rounded-sm px-1 font-mono text-xs">
                --client-id &lt;id&gt; --callback-port &lt;port&gt;
              </code>{" "}
              to the command.
            </>
          )}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
          {guide !== null ? (
            <Button asChild variant="link" size="sm" className="px-0">
              <a href={guide} target="_blank" rel="noreferrer">
                <BookOpen aria-hidden="true" />
                Setup guide for other clients
              </a>
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" size="sm" onClick={onClose} data-autofocus>
            Done
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}
