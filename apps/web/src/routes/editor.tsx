import { repoParams } from "@designiq/contracts/deep-link";
import { movedModelPath } from "@designiq/notations";
import { Button } from "@designiq/ui-kit/components/button";
import { getRouteApi, Link, useLocation } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";

import { LiveEditor } from "@/components/live-editor";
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

function NotFound({ repo, msg }: { repo: string; msg: string }) {
  const { owner, name } = repoParams(repo);
  return (
    <div className="mx-auto max-w-2xl px-6 py-16 text-center">
      <p className="text-muted-foreground text-sm">{msg}</p>
      <Button asChild variant="outline" size="sm" className="mt-4">
        <Link to="/r/$owner/$repo" params={{ owner, repo: name }}>
          Back to {repo}
        </Link>
      </Button>
    </div>
  );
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
  if (me.isLoading || processes.isLoading) return <Loading />;
  if (!me.data) return null;
  // distinguish a fetch failure from a real "no BPMN model" — with retry:false,
  // data is also undefined when the query errored (don't mislabel a 500/network error)
  // a failed REFETCH keeps the editor (the list it found stays valid)
  if (processes.isLoadingError) return <NotFound repo={repo} msg={(processes.error as Error).message} />;
  const proc = processes.data?.find((p) => p.id === processId);
  if (!proc) return <NotFound repo={repo} msg={`Process '${processId}' has no BPMN model.`} />;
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
  if (me.isLoading) return <Loading />;
  if (!me.data) return null;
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
