/**
 * The editor's Problems indicator (review M20): what the platform validator
 * finds in the model as the room holds it. A save over REST or MCP passes
 * the same check and is refused on an ERROR; an edit in the editor never is,
 * so the editor says what the check would say. Quiet while there is nothing
 * to say; a chip in the bar's identity group otherwise, its menu the list of
 * findings and the way to the source. The findings come from the Live Host
 * (GET …/problems): the validator reads the repository and runs there.
 */
import type { ModelProblemsWire } from "@designiq/contracts/live-host";
import { Button } from "@designiq/ui-kit/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@designiq/ui-kit/components/dropdown-menu";
import { cn } from "@designiq/ui-kit/lib/utils";
import { CircleX, Code, TriangleAlert } from "lucide-react";

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "1 error, 2 warnings": the counts a chip and a row say */
export function problemCounts(problems: Pick<ModelProblemsWire, "errors" | "warnings">): string {
  return [
    ...(problems.errors > 0 ? [plural(problems.errors, "error")] : []),
    ...(problems.warnings > 0 ? [plural(problems.warnings, "warning")] : []),
  ].join(", ");
}

export function ProblemsIndicator({
  problems,
  sourceLabel,
  onShowSource,
}: {
  problems: ModelProblemsWire | undefined;
  /** the source view's name (XML, JSON, Text, Markdown) */
  sourceLabel: string;
  /** switch to the source view; absent while the source shows already */
  onShowSource?: () => void;
}) {
  if (!problems || problems.errors + problems.warnings === 0) return null;
  const counts = problemCounts(problems);
  const hasErrors = problems.errors > 0;
  const Icon = hasErrors ? CircleX : TriangleAlert;
  const more = problems.errors + problems.warnings - problems.findings.length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn("h-7 shrink-0 gap-1.5 px-2 text-xs", hasErrors ? "text-destructive" : "text-warning")}
          title={`The validator finds ${counts} in this model. Edits here are saved anyway: fix them before you release.`}
          aria-label={`Problems: ${counts}`}
        >
          <Icon aria-hidden="true" />
          <span className="@max-4xl:hidden">{counts}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[min(32rem,90vw)]">
        <DropdownMenuLabel className="text-xs">
          Problems: {counts}
          <span className="text-muted-foreground block font-normal">
            What a save over the API would refuse. Edits here are saved anyway.
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <ul className="max-h-80 overflow-y-auto px-2 py-1 text-xs" aria-label="Validator findings">
          {problems.findings.map((finding, i) => {
            const RowIcon = finding.severity === "ERROR" ? CircleX : TriangleAlert;
            return (
              <li key={i} className="flex gap-2 py-1">
                <RowIcon
                  aria-label={finding.severity === "ERROR" ? "Error" : "Warning"}
                  className={cn(
                    "mt-px size-3.5 shrink-0",
                    finding.severity === "ERROR" ? "text-destructive" : "text-warning",
                  )}
                />
                <span className="min-w-0 break-words">
                  {finding.message}
                  <span className="text-muted-foreground ml-1.5 font-mono">{finding.ruleId}</span>
                </span>
              </li>
            );
          })}
          {more > 0 && <li className="text-muted-foreground py-1">and {plural(more, "more finding")}</li>}
        </ul>
        {onShowSource && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onShowSource}>
              <Code />
              Show {sourceLabel}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
