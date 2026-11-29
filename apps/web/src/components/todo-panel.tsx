/**
 * Compact side panel listing the OPEN todos of the current model (a process,
 * a Wardley Map, a document, …). Element chips reveal (select + scroll) their
 * element on the canvas; badge clicks on the canvas open this panel
 * pre-filtered to that element. Todos whose anchor
 * elements no longer exist stay listed — only the reveal is unavailable.
 * "Done" closes the todo in the tracker (confirm-less): the row dims while
 * the POST is pending, disappears on success (badges/counts follow via the
 * shared query cache), and close errors surface inline above the list.
 *
 * After a rename (#208) the model's todos move to its new id in the
 * background, one tracker change at a time: the panel lists them all along
 * (the server merges the ones still under the old id) and says how far the
 * move is — or, when the tracker refused some, which old id still holds
 * them, with a Retry. When the progress cannot be loaded (review L27), the
 * panel says why instead of the last progress it had.
 */
import { Badge } from "@designiq/ui-kit/components/badge";
import { Button } from "@designiq/ui-kit/components/button";
import { cn } from "@designiq/ui-kit/lib/utils";
import { Check, CircleAlert, ExternalLink, ListTodo, Loader2 } from "lucide-react";

import { SidePanel } from "@/components/side-panel";
import type { TodoModelRef, TodoWire } from "@/lib/api";
import { useCloseTodo, useRetryTodoJob, useTodoJobs } from "@/lib/queries";
import { refused, todoCount } from "@/lib/todo-jobs";
import {
  closeInTrackerTitle,
  elementLabel,
  emptyTodoMessage,
  openInTrackerTitle,
  todosForElement,
  todoTypeLabel,
} from "@/lib/todo-view";

function TodoItem({
  todo,
  closing,
  onRevealElement,
  onCloseTodo,
}: {
  todo: TodoWire;
  /** true while this row's close POST is pending — row dims, button disables */
  closing: boolean;
  /** absent: the model has no canvas elements to reveal */
  onRevealElement?: (elementId: string) => void;
  onCloseTodo: () => void;
}) {
  const typeLabel = todoTypeLabel(todo);
  return (
    <div className={cn("rounded-md border p-2.5", closing && "pointer-events-none opacity-50")}>
      <div className="flex items-start gap-2">
        <p className="flex-1 text-sm leading-snug font-medium">{todo.title}</p>
        <a
          href={todo.url}
          target="_blank"
          rel="noreferrer"
          title={openInTrackerTitle(todo.id)}
          className="text-muted-foreground hover:text-link mt-0.5 shrink-0 rounded-sm transition-colors"
        >
          <ExternalLink className="size-3.5" />
        </a>
      </div>
      {todo.anchor && todo.anchor.elements.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {todo.anchor.elements.map((el) => (
            <button
              key={el.id}
              type="button"
              title={el.id}
              disabled={!onRevealElement}
              onClick={() => onRevealElement?.(el.id)}
            >
              <Badge variant="outline" className="hover:bg-accent max-w-48 cursor-pointer">
                <span className="truncate">{el.name ?? el.id}</span>
              </Badge>
            </button>
          ))}
        </div>
      )}
      <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-2 text-xs">
        {typeLabel && (
          <Badge variant="secondary" className="max-w-32" title={`Filed as ${typeLabel}`}>
            <span className="truncate">{typeLabel}</span>
          </Badge>
        )}
        <span>#{todo.id}</span>
        {todo.assignees.length > 0 && <span>{todo.assignees.map((a) => `@${a}`).join(", ")}</span>}
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground ml-auto h-6 gap-1 px-1.5 text-xs font-normal"
          title={closeInTrackerTitle(todo.id)}
          disabled={closing}
          onClick={onCloseTodo}
        >
          <Check className="size-3.5" />
          {closing ? "Closing…" : "Done"}
        </Button>
      </div>
    </div>
  );
}

/** the move of a renamed model's todos INTO this model — running or failed */
function IncomingTodos({ repo, model }: { repo: string; model: TodoModelRef }) {
  const jobs = useTodoJobs(repo);
  const retry = useRetryTodoJob(repo);
  const incoming = (jobs.data ?? []).filter(
    (j) => j.kind === "move" && j.notation === model.notation && j.to === model.id && j.state !== "done",
  );
  if (incoming.length === 0) return null;
  // the last answer stays in the cache through a failure: the progress it
  // shows has stopped being true, so the panel says why instead
  if (jobs.isError) {
    const from = [...new Set(incoming.map((j) => `'${j.from}'`))].join(", ");
    return (
      <div className="flex items-start gap-2 border-b px-3 py-2 text-xs" role="status">
        <CircleAlert className="text-warning mt-px size-3.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p>How far the todos of {from} have moved here could not be loaded.</p>
          <p className="text-muted-foreground break-words">{jobs.error.message}</p>
          {!refused(jobs.error) && <p className="text-muted-foreground">It is asked again in a moment.</p>}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-1.5 border-b px-3 py-2 text-xs" role="status">
      {incoming.map((j) =>
        j.state === "failed" ? (
          <div key={j.id} className="flex items-start gap-2">
            <CircleAlert className="text-warning mt-px size-3.5 shrink-0" />
            <p className="min-w-0 flex-1">
              {j.total <= 0
                ? `The tracker could not be reached — the todos of '${j.from}' are not moved yet.`
                : `${todoCount(j.failed)} could not be moved and ${j.failed === 1 ? "is" : "are"} still filed under '${j.from}'.`}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="h-6 shrink-0 px-2 text-xs"
              disabled={retry.isPending}
              onClick={() => retry.mutate(j.id)}
            >
              Retry
            </Button>
          </div>
        ) : (
          <div key={j.id} className="text-muted-foreground flex items-start gap-2">
            <Loader2 className="mt-px size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
            <p className="min-w-0 flex-1">
              {j.total > 0
                ? `Moving the todos of '${j.from}' here — ${j.done} of ${j.total}.`
                : `Moving the todos of '${j.from}' here…`}{" "}
              They are listed already.
            </p>
          </div>
        ),
      )}
    </div>
  );
}

export function TodoPanel({
  repo,
  model,
  noun,
  todos,
  off = false,
  isLoading,
  error,
  filterElementId,
  filterAnchorIds,
  onClearFilter,
  onRevealElement,
  onClose,
}: {
  repo: string;
  /** the model the panel lists — a rename's todo move INTO it shows here */
  model: TodoModelRef;
  /** how the model is called ("process", "Wardley Map", "document", …) */
  noun: string;
  todos: TodoWire[] | undefined;
  /** the Live Host has no issue tracker (AppConfig.todos): the panel says so instead of a list */
  off?: boolean;
  isLoading: boolean;
  error: Error | null;
  /** element id a canvas badge was clicked on — narrows the list to its todos */
  filterElementId: string | null;
  /** the anchor ids that land on that element (TodoCanvas.anchorIds); absent = its id alone */
  filterAnchorIds?: readonly string[];
  onClearFilter: () => void;
  /** absent: the model has no canvas elements to reveal (a document) */
  onRevealElement?: (elementId: string) => void;
  onClose: () => void;
}) {
  const closeTodo = useCloseTodo(repo);
  const all = todos ?? [];
  const list = filterElementId ? todosForElement(all, filterAnchorIds ?? filterElementId) : all;
  // creation-time name snapshot of the filtered element, if any todo carries one
  const filterName = filterElementId ? elementLabel(all, filterElementId) : null;

  return (
    <SidePanel
      icon={ListTodo}
      title="Open todos"
      badge={!off && !isLoading && !error && <Badge variant="secondary">{list.length}</Badge>}
      onClose={onClose}
    >
      {filterElementId && (
        <div className="flex items-center gap-2 border-b px-3 py-1.5">
          <span className="text-muted-foreground shrink-0 text-xs">Element:</span>
          <Badge variant="outline" className="max-w-40" title={filterElementId}>
            <span className="truncate">{filterName}</span>
          </Badge>
          <Button variant="ghost" size="sm" className="ml-auto h-6 px-2 text-xs" onClick={onClearFilter}>
            Show all
          </Button>
        </div>
      )}
      {!off && <IncomingTodos repo={repo} model={model} />}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        {closeTodo.error && (
          <p className="text-destructive text-sm">
            Could not close todo #{closeTodo.variables}: {closeTodo.error.message}
          </p>
        )}
        {off ? (
          <p role="status" className="text-muted-foreground text-sm">
            Todos are off on this Live Host. They live in the repository&apos;s issue tracker, and this Live Host has no
            git connection (a GitHub App or a GitLab) to reach one. Ask your administrator to connect one.
          </p>
        ) : error ? (
          <p className="text-destructive text-sm">{error.message}</p>
        ) : isLoading ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : list.length === 0 ? (
          <p className="text-muted-foreground text-sm">{emptyTodoMessage(filterElementId !== null, noun)}</p>
        ) : (
          list.map((t) => (
            <TodoItem
              key={t.id}
              todo={t}
              closing={closeTodo.isPending && closeTodo.variables === t.id}
              onRevealElement={onRevealElement}
              onCloseTodo={() => closeTodo.mutate(t.id)}
            />
          ))
        )}
      </div>
    </SidePanel>
  );
}
