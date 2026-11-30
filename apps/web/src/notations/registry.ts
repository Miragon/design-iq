/**
 * The web editor plugin registry (epic #118 step 6): which visual editor,
 * side panels, assist handoff and history diff a notation gets. The shell
 * (live-editor.tsx) looks its plugin up by descriptor id and mounts through
 * this contract — a notation WITHOUT a plugin opens in collaborative Monaco.
 * The "visual editor" may also be a read-only rendering: Markdown mounts a
 * live preview, and its source is edited in the shell's Monaco layer, where
 * a plugin may attach tooling of its own (Markdown: Insert diagram).
 *
 * Boundary rule, mirrored from ADR 0006: a plugin MANIFEST (this module +
 * the per-notation manifests it imports) is light, eager data — the editor
 * ENGINES (bpmn-js, dmn-js, the Miragon renderers, the differ) live behind
 * the manifests' dynamic imports, so the eager bundle never carries an engine
 * and the repo overview loads none of them. The Miragon renderers are not
 * hand-written manifests: ./miragon holds ONE spec per renderer, and
 * miragonPlugin derives the manifest from it.
 */
import type { LiveSession, SyncOptions, UndoOptions } from "@designiq/live-client";
import type * as Monaco from "monaco-editor";
import type { ComponentType, LazyExoticComponent } from "react";
import type * as Y from "yjs";

import type { TodoElementWire } from "@/lib/api";
import type { PresenceSurface } from "@/lib/presence-canvas";
import type { SidePanelRoom } from "@/lib/side-panel-room";
import type { TodoCanvas } from "@/lib/todo-canvas";
import type { ModelerMenu } from "@/mcp-app/core/menu-model";

import { boardPlugin } from "./board/plugin";
import { bpmnPlugin } from "./bpmn";
import { dmnPlugin } from "./dmn";
import { markdownPlugin } from "./markdown/plugin";
import type { RepoWeb } from "./markdown/render";
import { MIRAGON_RENDERERS } from "./miragon";
import { miragonPlugin } from "./miragon/plugin";

export type { RepoWeb };

/** what the shell hands a mounting editor engine */
export interface EditorContext {
  /** the ONE shared live document (text shape) */
  ytext: Y.Text;
  doc: Y.Doc;
  /** repository full name, "owner/name" */
  repo: string;
  /** repo-relative path of the document */
  docPath: string;
  /** a sync round-trip failed mid-session — surfaced, session keeps running */
  onSyncError(message: string): void;
  /** the FIRST import failed — the shell falls back to the text view */
  onImportFailed(message: string): void;
  /** the live session's part of the canvas sync: the room's awareness, so a
   *  repair passes to the next writer when the first one leaves, and the
   *  notice that the shared text stays unrenderable. Optional: an engine
   *  mounted without a session syncs without them */
  sync?: SyncOptions;
  /** element badge clicked (todo anchors) */
  onBadgeClick(elementId: string): void;
  /** canvas selection changed — feeds todo creation and the assist handoff */
  onSelectionChanged(elements: TodoElementWire[]): void;
  /** open another model of the same repository inside designIQ (a link in a
   *  document); `fragment` is a section of it ("" = the top). Optional: an
   *  editor mounted without the shell leaves the navigation to its hrefs */
  onOpenModel?(path: string, fragment: string): void;
  /** the repository's models, for links between them (a document view).
   *  Optional: without it a link to a file with a notation extension counts
   *  as one to a model */
  models?: ModelDirectory;
  /** where the repository lives on GitHub, for links to its models there (a
   *  document view), for a plugin with `githubLinks`. Optional: without it a
   *  GitHub address is a web link */
  repoWeb?: RepoWebSource;
  /** whether the editor's layer is on screen (the shell's view switch shows
   *  it, the Monaco source, or both side by side): a read-only view skips
   *  its renders while hidden and catches up when it shows, and a canvas
   *  leaves the zoom keys to the browser while hidden, since its host keeps
   *  its size behind the source. Optional: absent = always shown */
  visibility?: LayerVisibility;
  /** live presence (#115) — publish the local cursor/selection, subscribe to
   *  remote peers; the additive awareness surface promised on #124. Engines
   *  hand it to attachPresenceCanvas; optional keeps them mountable without
   *  a live session (tests, previews). */
  presence?: PresenceSurface;
  /** the shell's ⋯ menu trigger, where an engine's dialogs give the focus
   *  back when they close (MountedEditor.menu); null while not rendered */
  menuTrigger?(): HTMLElement | null;
  /** brings the editor's layer on screen when the source alone shows, as a
   *  reveal of an element does; never remembered as the person's choice.
   *  `visibility` tells when it shows. Optional: absent = the layer is
   *  always on screen */
  revealCanvas?(): void;
  /** an action of the engine's menu failed (an export): surface it */
  onActionFailed?(message: string): void;
  /** what an open side panel covers of the canvas, which a fit keeps clear
   *  of. Optional: absent = no panel ever covers it */
  sidePanels?: SidePanelRoom;
  /** other files of the same repository as live documents of their own (a
   *  board shows the repository's models in place). Optional: an editor
   *  mounted without the shell links none */
  linkedFiles?: LinkedFiles;
  /** what the person is told about their undo across a peer's change in
   *  another model this editor shows, called `noun` (a model a board shows
   *  binds its own undo: SyncOptions.undo). Optional: absent = such a model
   *  keeps no undo across a peer's change */
  undoNotices?(noun: string): Pick<UndoOptions, "onReset" | "onRefused">;
}

/** the repository's other files, live, for an editor that shows them */
export interface LinkedFiles {
  /** a live session on the room of `path` (repo-relative). All of an
   *  editor's linked sessions share one socket. The session is NOT announced:
   *  the person shows in that room's roster only while `present` says so.
   *  Whoever opens it destroys it. Throws once the shell closed the editor */
  open(path: string): LiveSession;
  /** announce the person in that session's room (they edit the file there),
   *  or take the announcement back (they only look at it) */
  present(session: LiveSession, present: boolean): void;
}

/** the model list as the shell has it: it may arrive after the editor
 *  mounts, and changes when a model is created, renamed or deleted */
export interface ModelDirectory {
  /** the repo-relative paths of the repository's models; undefined while the list loads */
  paths(): ReadonlySet<string> | undefined;
  /** subscribe to list changes; returns the unsubscribe */
  onChange(cb: () => void): () => void;
  /** loads the list anew from the server, whatever its age: settles once
   *  `paths` has it (its listeners were called where it changed). A board
   *  asks before it follows a model its list no longer shows, since a list
   *  loaded before a move would send the node back to the path the move
   *  left, and before it says a model is not there, since the shell is told
   *  of no model created elsewhere. Optional: absent = the list is as fresh
   *  as it gets */
  refresh?(): Promise<void>;
}

/** the repository's GitHub address and default branch as the shell has
 *  them: they may arrive after the editor mounts (the host's configuration
 *  and the repository list load on their own) */
export interface RepoWebSource {
  /** undefined while either is still unknown */
  get(): RepoWeb | undefined;
  /** subscribe to changes; returns the unsubscribe */
  onChange(cb: () => void): () => void;
}

/** the editor layer's visibility as the shell has it */
export interface LayerVisibility {
  visible(): boolean;
  /** subscribe to visibility changes; returns the unsubscribe */
  onChange(cb: () => void): () => void;
}

/** a toolbar action the mounted editor contributes to the SHELL header
 *  (e.g. the t.BPM workshop toggle) — imperative twin of PanelSpec: the
 *  engine owns state and behavior, React only renders the button */
export interface EditorToolbarAction {
  id: string;
  /** button label, e.g. "Workshop" */
  label: string;
  buttonTitle: string;
  /** current on/off state (toggle actions); absent = stateless action */
  isActive?(): boolean;
  /** subscribe to state changes; returns the unsubscribe */
  onChanged?(cb: () => void): () => void;
  run(): void;
}

export interface MountedEditor {
  /** element surface (reveal / badges / one-shot deep-link reveal) — the
   *  todo-canvas contract; absent = the notation has no element identity */
  elements?: TodoCanvas;
  /** header actions this editor contributes (rendered by the shell) */
  actions?: EditorToolbarAction[];
  /** the renderer's own Model, Export and Help entries, which the shell's ⋯
   *  menu lists (a Miragon renderer that ships menu content) */
  menu?: ModelerMenu;
  /** hand the keyboard focus to the canvas, so its keys act at once
   *  (lib/canvas-focus.ts); absent = no canvas keys (the Markdown view) */
  focus?(): void;
  destroy(): void;
  /** settles once the editor let go of everything it was bound to, after
   *  destroy(): a board destroys its embedded editors a microtask (or a
   *  pending mount) later. The shell ends what it lent the editor
   *  (EditorContext.linkedFiles) only after it. Absent: destroy() let go of
   *  everything */
  readonly unmounted?: Promise<void>;
}

/** a side panel the notation contributes (the DecisionChecksPanel pattern,
 *  made declarative) — fed the debounced live text while open */
export interface NotationPanelProps {
  repo: string;
  docPath: string;
  /** the live document text, debounced (~300ms) while the panel is open */
  content: string;
  /** select + scroll a canvas element into view; false when the id is not in
   *  the diagram (absent when no visual editor with element identity is up) */
  onRevealElement?(elementId: string): boolean;
  onClose(): void;
}
export interface PanelSpec {
  /** unique within the shell's panel namespace — "history" and "todos" are
   *  RESERVED by the shell (enforced below at registration time) */
  id: string;
  /** toolbar button label */
  label: string;
  buttonTitle: string;
  icon: ComponentType<{ className?: string }>;
  /** where the toggle lives: its own toolbar button (default) or an entry in
   *  the toolbar's overflow menu — for panels a session needs occasionally,
   *  not constantly (the Notes panel pattern) */
  placement?: "toolbar" | "menu";
  /** the ⋯ menu's Model block repeats the toggle as a checkbox, as the
   *  guide lists the Legend there (§5.4) */
  modelMenu?: boolean;
  /** lazy panel body — only whoever opens the panel pays for its deps */
  component: LazyExoticComponent<ComponentType<NotationPanelProps>>;
}

/** the visual history diff (Compare) — absent = Monaco text diff only */
export interface DiagramDiffProps {
  /** file content at the commit (left, read-only) */
  historical: string;
  /** live document snapshot (right, read-only) */
  current: string;
  /** one side failed to import — the dialog falls back to the text diff */
  onUnavailable(): void;
}
export interface DiffSpec {
  component: LazyExoticComponent<ComponentType<DiagramDiffProps>>;
  legend: ReadonlyArray<{ label: string; color: string }>;
}

/** what the shell hands the tooling it attaches to its Monaco source */
export interface SourceContext {
  /** the Monaco API the editor runs on (Range, Selection, …): handed in, so
   *  the tooling's chunk never imports the editor itself */
  monaco: typeof Monaco;
}

/** an entry of a SourceMenu */
export interface SourceMenuItem {
  id: string;
  label: string;
  /** a line under the label: what the entry does */
  description?: string;
}

/** a menu the source tooling contributes to the SHELL header (Markdown:
 *  Insert diagram), shown while the source is on screen: React renders the
 *  trigger and the entries, the tooling runs them. An entry edits the
 *  source and gives the editor the focus back */
export interface SourceMenu {
  id: string;
  /** the trigger's label, e.g. "Insert diagram" */
  label: string;
  buttonTitle: string;
  icon: ComponentType<{ className?: string }>;
  /** a line over the entries; absent = none */
  heading?: string;
  items: readonly SourceMenuItem[];
  run(itemId: string): void;
}

/** the tooling attached to the shell's Monaco source */
export interface AttachedSource {
  /** header menus it contributes (rendered by the shell) */
  menus?: SourceMenu[];
  /** take back everything it added to the editor (actions, listeners) */
  dispose(): void;
}

/** how the shell's view switch names the canvas layer */
export interface CanvasViewLabel {
  /** the switch's label, e.g. "Preview" */
  label: string;
  buttonTitle: string;
  icon: ComponentType<{ className?: string }>;
}

export interface WebNotationPlugin {
  /** must match a NotationDescriptor.id (@designiq/notations) */
  id: string;
  /** css class of the canvas host (engine styling) */
  canvasClassName: string;
  /** the canvas layer's name in the view switch (absent = "Diagram") */
  canvasView?: CanvasViewLabel;
  /** the view switch gets a third view, Split: the Monaco source on the
   *  left, the canvas layer on the right, a divider between them, for a
   *  canvas that follows the text as it is typed (the Markdown view). The
   *  shell remembers the view per notation (lib/editor-view). The engine
   *  must follow its host's size: the divider and the view switch resize the
   *  mounted canvas layer. No diagram-js engine of the SPA does yet (it
   *  takes a ResizeObserver calling canvas.resized(); without it the view
   *  restored after the next import is a stale viewbox and rescales the
   *  canvas), so the Miragon renderers wait for that. Absent =
   *  the canvas or the source, one at a time; BPMN and DMN never opt in
   *  (their panels dock over the canvas edge) */
  splitView?: boolean;
  /** the editor reads links to the repository on GitHub (the Markdown view):
   *  the shell looks up GitHub's address and the repository's default branch
   *  and hands them in as EditorContext.repoWeb. Absent = no lookup (one
   *  may load the host's whole repository list) */
  githubLinks?: boolean;
  /** mount the visual editor — the engine chunk loads HERE, not before;
   *  absent = collaborative Monaco (a plugin may contribute only panels/diff) */
  mountEditor?(container: HTMLElement, ctx: EditorContext): Promise<MountedEditor>;
  /** tooling for the shell's Monaco source: editor actions, header menus
   *  (SourceMenu). Attached once the editor exists and the session is live,
   *  disposed with the session; its chunk loads HERE, as an engine's does in
   *  mountEditor, so the manifest stays light. Works for a plugin with or
   *  without a visual editor. Absent = the plain editor */
  attachSource?(editor: Monaco.editor.IStandaloneCodeEditor, ctx: SourceContext): Promise<AttachedSource>;
  panels?: PanelSpec[];
  /** notation id of the Analyse-with-AI handoff — absent = no assist menu */
  assistNotation?: string;
  diff?: DiffSpec;
}

// bpmn and dmn are bespoke plugins (stickies, todos, the differ; the Checks
// panel), markdown a read-only preview; every Miragon renderer derives its
// plugin from its spec. The board is a canvas of the repository's own files:
// it mounts each model it shows through this very registry (webPlugin, which
// reads WEB_PLUGINS only when it is called)
const WEB_PLUGINS: Record<string, WebNotationPlugin> = {
  bpmn: bpmnPlugin,
  dmn: dmnPlugin,
  markdown: markdownPlugin,
  board: boardPlugin(webPlugin),
  ...Object.fromEntries(MIRAGON_RENDERERS.map((spec) => [spec.id, miragonPlugin(spec)])),
};

// the shell renders its own panels on these ids — a plugin colliding with them
// would open two panels behind one toolbar button. Fail LOUDLY at module load
// (a registration mistake must never ship as a subtle double-panel).
const RESERVED_PANEL_IDS = new Set(["history", "todos"]);
for (const plugin of Object.values(WEB_PLUGINS)) {
  for (const panel of plugin.panels ?? []) {
    if (RESERVED_PANEL_IDS.has(panel.id)) {
      throw new Error(`notation plugin '${plugin.id}' uses the reserved panel id '${panel.id}'`);
    }
  }
}

/** the plugin of a notation id — undefined = collaborative Monaco fallback */
export function webPlugin(notationId: string | undefined): WebNotationPlugin | undefined {
  return notationId ? WEB_PLUGINS[notationId] : undefined;
}
