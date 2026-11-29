/**
 * Following a background todo job (#208, #210) — a renamed process's todos
 * moving to its new id, a deleted one's closing. The tracker takes one change
 * at a time, so a job over many todos runs for a while; the user keeps
 * working and a toast carries the progress (Nielsen: past ~1 s show that it
 * works, past ~10 s show how far along it is). Module-level on purpose: the
 * rename sends its editor to a new route and the dialog is gone — the toast
 * must outlive both.
 *
 * It asks through the query cache (the Todos panel's ["todo-jobs", repo]), so
 * the two share one request. It stops when the Live Host refuses to answer
 * (review L27): a 401 (the session ended: the cache's onError hands the page
 * to the sign-in), a 403 (the access is gone) or a 404; on a sign-out
 * (stopTodoJobs); and after MAX_FAILURES failures in a row, asking again
 * after a pause that doubles up to MAX_DELAY_MS meanwhile, so a host that is
 * down is not asked every two seconds for good. A 403 or 404 after its
 * progress was shown says so in the toast's place.
 *
 * The Todos panel's own asks follow the same rules (todoJobsInterval).
 */
import { ApiError } from "@designiq/api-client";
import type { QueryClient, QueryState } from "@tanstack/react-query";
import { toast } from "sonner";

import { fetchTodoJobs, retryTodoJob, type TodoJobWire } from "@/lib/api";

/** how often a running job is asked about */
export const POLL_MS = 1000;
/** the first pause after a failed ask; it doubles with every failure in a row… */
export const FIRST_DELAY_MS = 2000;
/** …up to this */
export const MAX_DELAY_MS = 30_000;
/** failures in a row after which the follower gives up (about two and a half minutes) */
export const MAX_FAILURES = 8;

/** the pause before the next ask after `failures` failures in a row */
export const retryDelay = (failures: number): number => Math.min(FIRST_DELAY_MS * 2 ** (failures - 1), MAX_DELAY_MS);

/** an answer, not a failure: asking again changes nothing */
export const refused = (e: unknown): boolean => e instanceof ApiError && [401, 403, 404].includes(e.status);

const runs = (job: TodoJobWire): boolean => job.state === "queued" || job.state === "running";

/**
 * How often the Todos panel asks for the jobs (lib/queries.ts todoJobsQuery,
 * review L27): every POLL_MS while the last answer has a job that runs; never
 * after a refusal; after a failure only once it has failed for as long again,
 * at least FIRST_DELAY_MS and at most MAX_DELAY_MS, so the pause doubles with
 * every failure in a row like the follower's. The query keeps the last answer
 * through a failure, which alone would keep asking every second for good.
 */
export function todoJobsInterval(query: {
  state: Pick<QueryState<TodoJobWire[]>, "data" | "error" | "status" | "dataUpdatedAt" | "errorUpdatedAt">;
}): number | false {
  const { data, error, status, dataUpdatedAt, errorUpdatedAt } = query.state;
  if (!data?.some(runs)) return false;
  if (status !== "error") return POLL_MS;
  if (refused(error)) return false;
  return Math.min(Math.max(errorUpdatedAt - dataUpdatedAt, FIRST_DELAY_MS), MAX_DELAY_MS);
}

/** the words of a toast whose job can no longer be followed: the host's refusal, as a sentence */
const lostWords = (e: ApiError, repo: string): string =>
  e.code === "repo/no-write-access"
    ? `You no longer have write access to ${repo}, so this page cannot show how the job goes on.`
    : `${e.message}${e.message.endsWith(".") ? "" : "."} This page cannot show how the job goes on.`;

/** rough seconds per todo: a move is one tracker write, a close two — plus
 *  GitHub's second between writes (REST best practices) */
const SECONDS_PER_TODO = { move: 1.5, close: 2.5 } as const;

/** "about 20 s" / "about 2 min" — "" while it stays below a few seconds */
export function todoJobEstimate(count: number, kind: TodoJobWire["kind"]): string {
  const seconds = count * SECONDS_PER_TODO[kind];
  if (seconds < 5) return "";
  if (seconds < 90) return `about ${Math.ceil(seconds / 5) * 5} s`;
  return `about ${Math.round(seconds / 60)} min`;
}

export const todoCount = (n: number): string => `${n} todo${n === 1 ? "" : "s"}`;

/** why it takes a while — one line, next to the progress */
const WHY = "The tracker takes one change at a time. Keep working: this runs in the background.";

/** the jobs followed now, by repo and job id; the value dismisses its toast */
const following = new Map<string, () => void>();
/** a sign-out ends every follower, also one whose ask is under way */
let generation = 0;

/** stop every follower and take its progress toast away (the header's Logout) */
export function stopTodoJobs(): void {
  generation += 1;
  const dismissals = [...following.values()];
  following.clear();
  for (const dismiss of dismissals) dismiss();
}

/** the jobs followed now (test/todo-jobs.test.ts) */
export const followedTodoJobs = (): number => following.size;

/** poll the job and mirror it into ONE toast until it is done or failed.
 *  `expected` = the todo count the caller already knows (the rename dialog
 *  showed it) — lets the toast say so while the job still waits its turn */
export function followTodoJob(repo: string, job: TodoJobWire, qc: QueryClient, expected = 0): void {
  const key = `${repo}|${job.id}`;
  if (following.has(key)) return;
  const toastId = `todo-job:${key}`;
  const doing = job.kind === "move" ? `Moving todos to '${job.to}'` : `Closing the todos of '${job.from}'`;
  let shown = false;
  following.set(key, () => {
    if (shown) toast.dismiss(toastId);
  });
  const mine = generation;
  let failures = 0;
  const stop = (): void => {
    const dismiss = following.get(key);
    following.delete(key);
    dismiss?.();
  };

  const tick = async (): Promise<void> => {
    if (mine !== generation) return;
    let current: TodoJobWire | undefined;
    try {
      // the Todos panel's query: one request for both while it is open
      const jobs = await qc.fetchQuery({
        queryKey: ["todo-jobs", repo],
        queryFn: () => fetchTodoJobs(repo),
        staleTime: POLL_MS / 2,
        retry: false,
      });
      current = jobs.find((j) => j.id === job.id);
    } catch (e) {
      if (mine !== generation) return;
      failures += 1;
      // a 401 hands the page to the sign-in; a 403 or 404 after the progress
      // was shown says why it stops, in the progress toast's place
      if (refused(e) && shown && e instanceof ApiError && e.status !== 401) {
        following.delete(key);
        toast.error(`Lost track of the todos of '${job.from}'`, {
          id: toastId,
          description: lostWords(e, repo),
          duration: 8000,
        });
        return;
      }
      if (refused(e)) return stop();
      if (failures >= MAX_FAILURES) {
        following.delete(key);
        if (shown) {
          toast.error(`Lost track of the todos of '${job.from}'`, {
            id: toastId,
            description: "The Live Host does not answer. The Todos panel shows how the job ends.",
            duration: 8000,
          });
        }
        return;
      }
      // the host is briefly unreachable: keep following, a little later each time
      setTimeout(() => void tick(), retryDelay(failures));
      return;
    }
    if (mine !== generation) return;
    failures = 0;
    if (!current) return stop();
    if (current.state === "queued" || current.state === "running") {
      // nothing to announce for a process without todos (total 0) or before
      // the job has looked (-1): a toast would flash for nothing
      if (current.total > 0 || (current.total === -1 && expected > 0)) {
        shown = true;
        toast.loading(
          current.total > 0 ? `${doing} · ${current.done} of ${current.total}` : `${doing} · ${todoCount(expected)}`,
          { id: toastId, description: WHY, duration: Number.POSITIVE_INFINITY },
        );
      }
      setTimeout(() => void tick(), POLL_MS);
      return;
    }
    following.delete(key);
    void qc.invalidateQueries({ queryKey: ["todos", repo] });
    void qc.invalidateQueries({ queryKey: ["todo-jobs", repo] });
    if (current.state === "done") {
      if (current.total > 0) {
        toast.success(
          job.kind === "move"
            ? `${todoCount(current.done)} moved to '${job.to}'`
            : `${todoCount(current.done)} of '${job.from}' closed`,
          { id: toastId, description: undefined, duration: 4000 },
        );
      } else if (shown) toast.dismiss(toastId);
      return;
    }
    // failed: the todos it could not handle stay where they are — say which,
    // and offer the retry right here (the Todos panel offers it too)
    toast.error(
      current.total <= 0
        ? `The tracker could not be reached: the todos of '${job.from}' were not ${job.kind === "move" ? "moved" : "closed"}`
        : `${todoCount(current.failed)} could not be ${job.kind === "move" ? "moved" : "closed"}`,
      {
        id: toastId,
        description:
          job.kind === "move" ? `They stay filed under '${job.from}' until a retry moves them.` : "They stay open.",
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: "Retry",
          onClick: () =>
            void retryTodoJob(repo, job.id)
              .then((again) => followTodoJob(repo, again, qc))
              .catch((e: Error) => toast.error(e.message)),
        },
      },
    );
  };
  void tick();
}
