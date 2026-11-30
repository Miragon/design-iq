/**
 * "Analyse with AI" — the doorway from a model into an AI chat whose prefilled
 * first move is this connector's modeler widget. @designiq/contracts/assist
 * builds the work order and the deep link; this menu only picks the
 * destination: Claude Desktop, ChatGPT, or the clipboard. Two shapes: the
 * editor-toolbar button (the canvas selection rides along) and the compact
 * per-row trigger on the repo overview. The icon is the chat it opens, not a
 * sparkle (CI anti-slop U4: the concrete function, never "AI magic").
 *
 * The handover is a PREFILL on every target — the chat opens with the prompt
 * prepared, the user reviews and sends. Whether claude:// is handled cannot be
 * read from a page (by design): fire it and, if the page never lost focus,
 * softly offer the copy fallback — the browser's own "Open …?" consent dialog
 * blurs the page too, so a quiet miss is a hint, never proof of a missing
 * install.
 */
import { ASSIST_TARGETS, type AssistTargetId, buildAssistPrompt, buildAssistUrl } from "@designiq/contracts/assist";
import { Button } from "@designiq/ui-kit/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@designiq/ui-kit/components/dropdown-menu";
import { BookOpen, MessageSquareText } from "lucide-react";
import { toast } from "sonner";

import type { AppConfig, TodoElementWire } from "@/lib/api";
import { useConfig } from "@/lib/queries";

/**
 * How an AI client connects to designIQ: the guide the Live Host names
 * (AppConfig.mcpGuideUrl: this release's, or a copy its people can reach),
 * null where it names none (a closed network). A Live Host older than the
 * field: main's guide. The start page's Connect an AI client links it too
 */
export function setupUrl(config: Pick<AppConfig, "mcpGuideUrl"> | undefined): string | null {
  if (config?.mcpGuideUrl === undefined)
    return "https://github.com/Miragon/design-iq/blob/main/docs/mcp-integration.md";
  return config.mcpGuideUrl;
}

const copyPrompt = async (prompt: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(prompt);
    toast.success("Prompt copied", { description: "Paste it into a chat connected to the designIQ connector." });
  } catch {
    // clipboard needs a secure context (https/localhost) — surface it to copy by hand
    toast.info("Copy the prompt by hand", { description: prompt, duration: 15_000 });
  }
};

/** fire the claude:// scheme; still visible+focused after the grace period →
 *  probably unhandled (or consented away) — offer the way out, softly */
const openClaude = (url: string, prompt: string): void => {
  let left = false;
  const onLeave = (): void => {
    left = true;
  };
  window.addEventListener("blur", onLeave);
  document.addEventListener("visibilitychange", onLeave);
  window.location.href = url;
  window.setTimeout(() => {
    window.removeEventListener("blur", onLeave);
    document.removeEventListener("visibilitychange", onLeave);
    if (left) return;
    toast("Claude Desktop didn't open?", {
      description: "It may not be installed — copy the prompt for any chat with the designIQ connector instead.",
      action: { label: "Copy prompt", onClick: () => void copyPrompt(prompt) },
      duration: 10_000,
    });
  }, 1_500);
};

export function AssistMenu({
  repo,
  path,
  notation,
  selection,
  variant = "toolbar",
  rowName,
}: {
  /** repository full name, "owner/name" */
  repo: string;
  /** repo-relative model path */
  path: string;
  notation: string;
  /** current canvas selection — rides along as data (an editor with element identity) */
  selection?: TodoElementWire[];
  /** "row" = compact icon trigger for an overview table row */
  variant?: "toolbar" | "row";
  /** the row's model as its trigger's name says it: every row has one (review L100) */
  rowName?: string;
}) {
  const cfg = useConfig();
  const guide = setupUrl(cfg.data);
  // same-origin by construction — the config round trip only makes it explicit
  const mcpUrl = cfg.data?.mcpUrl ?? `${location.origin}/mcp`;

  const fire = (target: AssistTargetId): void => {
    const prompt = buildAssistPrompt({ repo, path, notation, mcpUrl, selection });
    const url = buildAssistUrl(target, prompt);
    if (url === null) return void copyPrompt(prompt);
    if (target === "claude-desktop") return openClaude(url, prompt);
    window.open(url, "_blank", "noopener");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === "toolbar" ? (
          <Button
            variant="outline"
            size="sm"
            aria-label="Analyse with AI"
            title="Open this model in an AI chat — the modeler widget renders in the conversation, live-synced with this editor"
          >
            <MessageSquareText />
            {/* the editor toolbar collapses its tool labels as the bar narrows
                (components/editor-toolbar.tsx) — this trigger travels with them */}
            <span className="@max-7xl:hidden">Analyse with AI</span>
          </Button>
        ) : (
          // rows navigate on click — the trigger must not (same rule as the row's links)
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            title="Analyse with AI"
            aria-label={rowName ? `Analyse ${rowName} with AI` : "Analyse with AI"}
            onClick={(e) => e.stopPropagation()}
          >
            <MessageSquareText />
          </Button>
        )}
      </DropdownMenuTrigger>
      {/* the content PORTALS out of the DOM but not out of the React tree: item
          clicks (incl. Radix's synthesized Enter/Space click) bubble into the
          clickable overview row and would navigate — stop them here */}
      <DropdownMenuContent align="end" className="max-w-72" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
          Opens a chat whose prefilled first move brings this model up as a live widget, synced with this editor — you
          review and send.
          {selection && selection.length > 0
            ? ` Your ${selection.length} selected element${selection.length === 1 ? "" : "s"} ride along.`
            : ""}
        </DropdownMenuLabel>
        {ASSIST_TARGETS.map((t) => (
          <DropdownMenuItem key={t.id} onSelect={() => fire(t.id)}>
            {t.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {/* the hard prerequisite, stated where the feature lives: no connector, no widget */}
        {guide !== null ? (
          <DropdownMenuItem asChild>
            <a href={guide} target="_blank" rel="noreferrer">
              <BookOpen />
              Requires the designIQ connector: setup
            </a>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
            Requires the designIQ connector: ask your administrator how to connect it
          </DropdownMenuLabel>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
