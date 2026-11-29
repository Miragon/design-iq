import { repoParams } from "@designiq/contracts/deep-link";
import { byExtension, movedModelPath } from "@designiq/notations";
import { Button } from "@designiq/ui-kit/components/button";
import { getRouteApi, Link, useLocation } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";

import { LiveEditor } from "@/components/live-editor";
import { LoadErrorCard } from "@/components/load-error";
import { NotFoundNotice } from "@/components/not-found";
import { loadErrorText } from "@/lib/load-error";
import { useOpenModel } from "@/lib/model-target";
import { useDecisions, useMe, useModels, useProcesses, useRecordVisit } from "@/lib/queries";

const processRoute = getRouteApi("/r/$owner/$repo/p/$processId");
const fileRoute = getRouteApi("/r/$owner/$repo/f/$");

function Loading() {
  return (
    <div className="flex items-center justify-center py-24">
      <Loader2 className="text-muted-foreground size-6 animate-spin" />
    </div>
  );
}

/** the way back to the repository a missing model was looked for in */
function BackToRepo({ repo }: { repo: string }) {
  const { owner, name } = repoParams(repo);
  return (
    <Button asChild variant="outline" size="sm">
      <Link to="/r/$owner/$repo" params={{ owner, repo: name }}>
        Back to {repo}
      </Link>
    </Button>
  );
}

/**
 * A model the address names that the repository's list does not hold (review
 * M75, L102): renamed or deleted (a move is followed), or a typo. Said as
 * such, with the way to the repository, instead of opening an editor whose
 * room the Live Host refuses.
 */
function ModelNotFound({ repo, what }: { repo: string; what: string }) {
  return (
    <NotFoundNotice title={`This model is not in ${repo}`} action={<BackToRepo repo={repo} />}>
      <span className="font-mono">{what}</span> was renamed or deleted, or the address has a typo. The repository lists
      every model under its current name.
    </NotFoundNotice>
  );
}

/** the repository's list failed to load: why, and Try again (review M70) */
function ListFailed({
  repo,
  query,
}: {
  repo: string;
  query: { error: Error | null; refetch: () => unknown; isFetching: boolean };
}) {
  return (
    <div className="mx-auto max-w-2xl px-6 py-16">
      <LoadErrorCard
        text={loadErrorText(query.error, { what: `The models of ${repo}`, repo })}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        action={<BackToRepo repo={repo} />}
      />
    </div>
  );
}

/**
 * A list read before this page opened may be older than the model its address
 * names (created a moment ago by a colleague or an assistant, whose create this
 * tab was not told of). Where `missing`, the list loads anew once before the
 * page says the model is not there; true while that is under way.
 */
function useRecheck(
  query: { dataUpdatedAt: number; isFetching: boolean; refetch: (options?: { cancelRefetch?: boolean }) => unknown },
  key: string,
  missing: boolean,
): boolean {
  const opened = useRef({ key, at: Date.now(), asked: false });
  if (opened.current.key !== key) opened.current = { key, at: Date.now(), asked: false };
  const older = missing && query.dataUpdatedAt < opened.current.at;
  const { refetch } = query;
  useEffect(() => {
    if (!older || opened.current.asked) return;
    opened.current.asked = true;
    // a load under way (the page's own, on mount) is the one to wait for
    void refetch({ cancelRefetch: false });
  }, [older, refetch]);
  return (older && !opened.current.asked) || (missing && query.isFetching);
}

export function ProcessEditorScreen() {
  const { owner, repo: name, processId } = processRoute.useParams();
  // deep-link target (?element=<id>) — revealed once after the first diagram import
  const { element } = processRoute.useSearch();
  const repo = `${owner}/${name}`;
  const me = useMe();
  const processes = useProcesses(repo);
  // an editor opened — also from a deep link — is a visit of its repository (#213)
  useRecordVisit(repo);
  const proc = processes.data?.find((p) => p.id === processId);
  const rechecking = useRecheck(processes, `${repo}/${processId}`, processes.isSuccess && !proc);
  if (me.isLoading || processes.isLoading || rechecking) return <Loading />;
  if (!me.data) return null;
  // distinguish a fetch failure from a real "no BPMN model" — with retry:false,
  // data is also undefined when the query errored (don't mislabel a 500/network error)
  // a failed REFETCH keeps the editor (the list it found stays valid)
  if (processes.isLoadingError) return <ListFailed repo={repo} query={processes} />;
  if (!proc) return <ModelNotFound repo={repo} what={`The process ${processId}`} />;
  return (
    <LiveEditor
      key={`${repo}/${proc.bpmn}`}
      repo={repo}
      processId={processId}
      docPath={proc.bpmn}
      backDir={proc.folder}
      revealElementId={element}
      me={me.data}
    />
  );
}

export function FileEditorScreen() {
  const { owner, repo: name, _splat } = fileRoute.useParams();
  // deep-link target (?element=<id>) — revealed once after the first import
  const { element } = fileRoute.useSearch();
  const repo = `${owner}/${name}`;
  const path = _splat ?? "";
  const me = useMe();
  useRecordVisit(repo);
  // a process is a file — resolve the id (for todos/release) from the listing
  const processes = useProcesses(repo);
  const proc = processes.data?.find((p) => p.models.some((m) => m.path === path));
  // a decision is a file too — its row carries the folder the Back arrow returns to
  const decisions = useDecisions(repo);
  const decision = decisions.data?.find((d) => d.path === path);
  // …and so is any other-notation model (wardley, team-topology, …)
  const models = useModels(repo);
  const model = models.data?.find((m) => m.path === path);
  // a link from before a move (a todo in the tracker, a widget's link, a
  // bookmark) follows the model to its folder: the move kept its id. So does
  // an open editor whose socket was down when its model moved (no notice
  // reached it): it stays until the model's new path is open, and what it held
  // goes on there (its teardown keeps it, lib/carry-over.ts), instead of
  // giving way to a spinner that took its session, and what was typed
  // meanwhile, along without a word
  const moved = models.data ? movedModelPath(path, models.data) : undefined;
  const hash = useLocation({ select: (l) => l.hash });
  const openModel = useOpenModel(repo);
  const followed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!moved || followed.current === moved) return;
    followed.current = moved;
    // nothing is left behind here: the route blocker need not ask
    void openModel(moved, { replace: true, hash: hash || undefined, element, ignoreBlocker: true });
  }, [moved, hash, element, openModel]);
  // a model file the list does not hold, nor a move explains: renamed, deleted or a
  // typo (review M75). Only a model's path: another file the editor opens (a
  // decision's tests) is in no list, and its room says itself whether it is there
  const missing = byExtension(path) !== undefined && models.isSuccess && !model && !moved;
  const rechecking = useRecheck(models, `${repo}/${path}`, missing);
  if (me.isLoading || models.isLoading || rechecking) return <Loading />;
  if (!me.data) return null;
  if (models.isLoadingError) return <ListFailed repo={repo} query={models} />;
  if (missing) return <ModelNotFound repo={repo} what={path} />;
  return (
    <LiveEditor
      key={`${repo}/${path}`}
      repo={repo}
      processId={proc?.id ?? ""}
      docPath={path}
      backDir={proc?.folder ?? decision?.folder ?? model?.folder}
      revealElementId={element}
      me={me.data}
    />
  );
}
