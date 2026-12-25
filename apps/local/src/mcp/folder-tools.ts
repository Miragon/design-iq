/**
 * The folder tools (docs/local-designiq-design.md#folder-detection, #content-contract):
 *   whereami           diagnostics: what the server sees and which folder it uses, and
 *                      which build it is (the commit of a bundle); paths and names only,
 *                      never file text or the widget key
 *   use_folder         pins a content repository for this process
 *   init_content_repo  writes a designiq.yml, only after the user agreed; makes the
 *                      designIQ workspace's folder when it is missing
 */
import { isAbsolute, resolve } from "node:path";

import { LOCAL_WIDGET } from "@designiq/mcp-kit/widgets";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { buildWords } from "../domain/build.ts";
import { noWords, unseenWords } from "../domain/confirmation.ts";
import { modelsFolderOf } from "../domain/content-config.ts";
import {
  type FolderAnswer,
  type FolderReport,
  pastedPath,
  PATH_HINT,
  refusedRoot,
  RULE_NAMES,
  ruleLine,
  type WorkspaceFacts,
} from "../domain/folder.ts";
import { SERVER_NAME, SERVER_TITLE } from "../domain/names.ts";
import { Refusal } from "../domain/refusal.ts";
import { refusalFacts, type ToolContext } from "./context.ts";
import { guarded } from "./errors.ts";
import { count, modelResult } from "./results.ts";

export const rootArg = z
  .string()
  .optional()
  .describe(
    "absolute path of the folder this conversation works in (the content repository or a folder inside it; " +
      'designiq.yml is searched upward; "~/" stands for the home folder). Omit to use the folder use_folder ' +
      "pinned or the server detected.",
  );

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export function registerFolderTools(server: McpServer, tc: ToolContext): void {
  const { deps, folders } = tc;
  const guard = <A>(
    tool: string,
    fn: (args: A) => ReturnType<typeof modelResult> | Promise<ReturnType<typeof modelResult>>,
  ) => guarded<A>(tool, deps.log, async (args) => fn(args), { debug: deps.debug });

  server.registerTool(
    "whereami",
    {
      title: "Where designIQ looks",
      description:
        `designIQ diagnostics: what this ${SERVER_TITLE} server sees (its version and the commit it was built from, ` +
        "its kind, runtime, the MCP client and its declared capabilities, the client's roots and their history, the " +
        "environment variable names it reads) and which folder it uses as the content repository, with the rule " +
        "that chose it. Paths and names only, never file contents.",
      inputSchema: z.object({ root: rootArg }),
      annotations: READ,
    },
    guard("whereami", async ({ root }: { root?: string }) => {
      const current = await folders.resolve({ root, trigger: "whereami" });
      const report = await folders.report(current.ok ? current.root : undefined);
      return whereamiResult(tc, current, report);
    }),
  );

  server.registerTool(
    "use_folder",
    {
      title: "Use a designIQ folder",
      description:
        "designIQ: use a content repository for this designIQ process: an absolute path to a folder with a " +
        "designiq.yml, to a folder inside one (designiq.yml is searched upward, like git), or to the designiq.yml " +
        "itself. Call it when no folder was found, with the path the user names or the folder attached to this " +
        "conversation, or when a tool listed several candidate folders and the user picked one. A folder without " +
        'a designiq.yml is refused. "~/" stands for the home folder. The folder stays in use until the next ' +
        "use_folder.",
      inputSchema: z.object({
        path: z.string().describe('absolute folder path ("~/" for the home folder), e.g. one from a candidate list'),
      }),
      // writes no file; it changes which folder later calls use, for every conversation of this process
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    guard("use_folder", async ({ path }: { path: string }) => {
      // the repository must open before it is pinned: a pin on a broken designiq.yml would steer every call
      const found = await folders.resolve({ root: path, trigger: "use_folder" });
      if (!found.ok) {
        throw new Refusal(found.code, found.message.replace(/^`root`/, "use_folder"), undefined, refusalFacts(found));
      }
      const repo = deps.store.open(found.root);
      const pinned = folders.pin(path);
      if (!pinned.ok) throw new Refusal(pinned.code, pinned.message);
      const listing = await deps.store.list(repo);
      const n = listing.models.length;
      const writes =
        deps.kind === "mcpb"
          ? " This designIQ process may serve other conversations, so pass this folder as `root` with every write."
          : "";
      const text = `Using ${repo.root} (models folder "${repo.models}", ${count(n, "model")}). list_models shows them.${writes}`;
      return modelResult(text, { root: repo.root, repo: pinned.id, models: repo.models, count: n });
    }),
  );

  server.registerTool(
    "init_content_repo",
    {
      title: "Create a designIQ content repository",
      description:
        "designIQ: make a folder a designIQ content repository by writing its designiq.yml (models folder " +
        '`models`, default "processes") and adding designIQ\'s lock and temporary files to .gitignore. Never over ' +
        "an existing designiq.yml. The designIQ workspace (~/designIQ) is made when it is missing, with models " +
        'folder "."; no other folder is. Only after the user agreed: ask the user in the chat first and pass ' +
        "`confirmed: true` once they said yes to this folder. Where this client shows confirmation forms, designIQ " +
        "asks in one as well, and the user's answer there decides.",
      inputSchema: z.object({
        path: z
          .string()
          .describe(
            "absolute path of the folder (the user's project folder, a root of this conversation, the designIQ " +
              'workspace; "~/" for the home folder)',
          ),
        models: z
          .string()
          .optional()
          .describe(
            'the models folder, relative to `path` (default "processes", in the designIQ workspace "."; "." is the ' +
              "folder itself)",
          ),
        confirmed: z
          .boolean()
          .optional()
          .describe("true only after the user said yes to creating designiq.yml in this folder"),
      }),
      // it writes to the user's disk (destructive, as a connector directory reads it), never over a designiq.yml, so a
      // repeat changes nothing
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    guard(
      "init_content_repo",
      async ({ path, models, confirmed }: { path: string; models?: string; confirmed?: boolean }) => {
        const raw = pastedPath(path, deps.env.home);
        if (raw === "" || raw.includes("\0") || !isAbsolute(raw)) {
          throw new Refusal(
            "init/invalid-path",
            `init_content_repo: ${raw || "the path"} is not an absolute folder path. ${PATH_HINT}`,
          );
        }
        const abs = resolve(raw);
        const workspace = folders.workspace();
        const offered = workspace !== undefined && !("refused" in workspace) ? workspace : undefined;
        let dir: string;
        // the one folder init_content_repo makes: the designIQ workspace, after the user's yes below
        let createFolder = false;
        if (deps.probe.isDirectory(abs)) dir = deps.probe.canonical(abs);
        else if (offered !== undefined && folders.namesWorkspace(abs)) {
          dir = offered.path;
          createFolder = true;
        } else {
          const why =
            workspace !== undefined && "refused" in workspace && folders.namesWorkspace(abs)
              ? `, and designIQ sets up no workspace there: it ${workspace.refused}.`
              : offered !== undefined
                ? `; init_content_repo creates no folder but the designIQ workspace ${offered.path}.`
                : ".";
          throw new Refusal("init/not-found", `The folder ${abs} does not exist${why}`, undefined, {
            folder: abs,
            workspace: workspace ?? null,
          });
        }
        const refused = refusedRoot(dir, deps.probe.canonical(resolve(deps.env.home)));
        if (refused !== undefined) {
          throw new Refusal("init/refused-folder", `${abs} ${refused}, which is never a designIQ content repository.`);
        }
        const isWorkspace = offered !== undefined && folders.namesWorkspace(dir);
        // the workspace's models are the folder itself: a file dropped there is a model at once
        const folder = modelsFolderOf(models ?? (isWorkspace ? "." : undefined));
        if (!folder.ok) throw new Refusal("init/models-folder", folder.message);
        const existing = createFolder ? undefined : deps.probe.configFileAt(dir);
        if (existing !== undefined) {
          throw new Refusal("init/exists", `${dir} is a designIQ content repository already (${existing}).`);
        }

        // the form where the client shows one; where nobody saw it, the yes the user gave in the chat
        // (docs/local-designiq-design.md#confirmation-forms)
        const what = createFolder ? `the folder ${dir} with designiq.yml` : `designiq.yml in ${dir}`;
        const label = "Create designiq.yml";
        const subject = `init_content_repo ${dir}`;
        const form = await tc.askUser({
          subject,
          message: createFolder
            ? `Create the folder ${dir} as a designIQ content repository? designIQ creates it, writes designiq.yml ` +
              `there (models folder "${folder.folder}") and adds its lock and temporary files to .gitignore.`
            : `Create a designIQ content repository in ${dir}? designIQ writes designiq.yml there (models folder ` +
              `"${folder.folder}") and adds its lock and temporary files to .gitignore.`,
          label,
        });
        if (form.outcome === "no") {
          // only a decline is a no to the question; a closed form or an unticked box may be a slip
          const next =
            form.action === "decline"
              ? "Do not ask again unless the user brings it up; then call init_content_repo again, and they can " +
                "agree in the form: a yes in the chat does not override a no there."
              : `If they still want ${what}, call init_content_repo again: the form shows again, and ` +
                "only a yes there counts.";
          throw new Refusal("init/declined", `${noWords(form, { label })}; nothing was written. ${next}`, undefined, {
            form,
          });
        }
        if (form.outcome === "unseen") {
          // a person's no to this folder earlier: a form that went unseen now does not reopen the chat's route
          const earlier = tc.declinedBefore(subject);
          if (earlier !== undefined) {
            throw new Refusal(
              "init/declined",
              `${noWords(earlier, { about: `for ${what} earlier`, label })}, and no answer to this ` +
                "call's form counts as theirs. A yes in the chat does not override a no in the form, so nothing was " +
                `written. If the user wants ${what}, call init_content_repo again: only a yes in the ` +
                "form counts now.",
              undefined,
              { form, declinedBefore: earlier },
            );
          }
          if (confirmed !== true) {
            throw new Refusal(
              "init/unconfirmed",
              `${unseenWords(form)} Ask the user in the chat whether designIQ may create ${what} ` +
                `(models folder "${folder.folder}"); call init_content_repo again with confirmed: true only after ` +
                "they said yes.",
              undefined,
              { form },
            );
          }
          const named = await folders.namedFolders();
          if (!folders.chatYesCounts(dir, named)) {
            const paths = named.map((o) => o.path);
            throw new Refusal(
              "init/not-named",
              `${dir} is not a folder this client named (its roots, the project folder, the working directory, the ` +
                "designIQ workspace: " +
                `${paths.length > 0 ? paths.join(", ") : "none"}), and a yes in the chat counts only there. Ask the ` +
                "user for the folder of this conversation.",
              undefined,
              { form, named: paths },
            );
          }
        }

        const out = deps.repoInit.create(dir, folder.folder, { createFolder });
        folders.created(out.root);
        deps.log(
          `created ${out.createdFolder ? "the folder with " : ""}${out.configFile} in ${out.root} (models folder "${out.models}")`,
        );
        const modelsNote = out.modelsExists
          ? ""
          : `, which does not exist yet: create_model makes it with the first model`;
        const gitignore =
          out.gitignore === "skipped"
            ? " .gitignore was left alone (it is not a plain file, or it could not be written): add .*.designiq-lock and .designiq-*.tmp to it."
            : out.gitignore === "unchanged"
              ? ""
              : ` .gitignore ${out.gitignore === "created" ? "created" : "updated"} with designIQ's lock and temporary files.`;
        const confirmedBy = form.outcome === "yes" ? "form" : "chat";
        const how =
          form.outcome === "yes"
            ? " The user agreed in designIQ's confirmation form."
            : ` The user's yes in the chat counted: ${form.why}.`;
        const where = isWorkspace ? `the designIQ workspace ${out.root}` : out.root;
        const made = out.createdFolder
          ? `Created ${where} with ${out.configFile}`
          : `Created ${out.configFile} in ${where}`;
        const text =
          `${made} (models folder "${out.models}"${modelsNote}).${gitignore}${how} ` +
          `Pass root "${out.root}" to work on it.`;
        return modelResult(text, {
          root: out.root,
          repo: folders.idOf(out.root),
          configFile: out.configFile,
          models: out.models,
          modelsExists: out.modelsExists,
          createdFolder: out.createdFolder,
          workspace: isWorkspace,
          gitignore: out.gitignore,
          confirmedBy,
          form,
          text,
        });
      },
    ),
  );
}

/**
 * whereami's answer: the report as lines, and the same facts as structured content.
 * Claude Code shows the model the structured content instead of the text
 * (docs/local-designiq-design.md#structured-content), so every fact a line states has
 * its field, the sentences of the MCP Apps and widget lines included.
 */
function whereamiResult(tc: ToolContext, current: FolderAnswer, report: FolderReport): ReturnType<typeof modelResult> {
  const { deps, server } = tc;
  const r = deps.runtime;
  const client = server.server.getClientVersion();
  const protocol = server.server.getNegotiatedProtocolVersion() ?? null;
  const capabilities = server.server.getClientCapabilities() ?? {};
  const ui = tc.uiDeclared();
  const widgets = deps.widgets;
  // designIQ local's one widget file: its size as found on disk, every modeler in it
  const html = widgets?.html.get(LOCAL_WIDGET.file);
  const bytes = html !== undefined ? Buffer.byteLength(html) : null;
  const served = bytes !== null ? 1 : 0;
  // the plugin kind registers no widget, so no modeler shows whatever the client declares (Claude Code declares
  // the UI extension with CLAUDE_CODE_MCP_APPS_HOST=1)
  const mcpApps = !ui
    ? "the client does not declare io.modelcontextprotocol/ui"
    : deps.kind === "mcpb"
      ? "the client declares io.modelcontextprotocol/ui, so a modeler can show where the app renders MCP Apps"
      : "the client declares io.modelcontextprotocol/ui, but the plugin kind registers no modeler widgets";
  const modelerWidget =
    deps.kind === "mcpb"
      ? `${bytes !== null ? `${LOCAL_WIDGET.file} (every modeler, ${bytes} bytes) from ${widgets?.dir}` : "none found"}; ` +
        `widget key ${widgets?.keyKept ? `kept in a file next to the server${widgets.keyGuard ? `; ${widgets.keyGuard}` : ""}` : "for this process only"}`
      : `none in the plugin kind; the ${SERVER_TITLE} desktop extension has it`;
  const lines: string[] = [
    `${SERVER_TITLE} ${deps.version}, kind ${deps.kind} (${r.kindSource}), pid ${r.pid}, node ${r.node}, ${r.platform}, started ${r.startedAt}`,
    // test builds of one version differ only in their commit
    `build: ${buildWords(r.build)}`,
    `client: ${client ? `${client.name} ${client.version}` : "unknown"}, protocol ${protocol ?? "unknown"}`,
    `client capabilities (declared): ${JSON.stringify(capabilities)}`,
    `MCP Apps: ${mcpApps}`,
    `modeler widget: ${modelerWidget}`,
    `working directory: ${deps.env.cwd}${tc.folders.fixedStart ? " (the desktop app's fixed start folder)" : ""}`,
    `environment variables set (names only): ${r.envNames.length > 0 ? r.envNames.join(", ") : "none"}`,
    current.ok
      ? `folder of this call: ${current.root} (${current.id}, via ${current.via})${current.outsideRoots ? ", outside the client's roots" : ""}`
      : `folder of this call: none (${current.code})`,
    `use_folder pin: ${report.pin ?? "none"}`,
    report.detected
      ? `detection: rule ${report.detected.rule} chose ${report.detected.root}`
      : report.unreadable !== undefined
        ? `detection: none chosen, rule ${report.unreadable.rule} could not read designiq.yml at ` +
          `${report.unreadable.dir} (${report.unreadable.code})`
        : report.candidates.length > 1
          ? `detection: none chosen, ${report.candidates.length} candidates: ${report.candidates.join(", ")}`
          : "detection: no content repository found",
    "rules (the first that finds one, or a designiq.yml it cannot read, decides):",
    ...report.rules.map((rule) => `  ${ruleLine(rule)}`),
    `roots history (last ${report.rootsHistory.length}; ${report.listChanged} list_changed notifications):`,
    ...(report.rootsHistory.length > 0
      ? report.rootsHistory.map((h) => `  ${h.at} [${h.trigger}] ${h.result}`)
      : ["  (roots/list never answered)"]),
    typeof report.otherRoots === "number"
      ? `other folders this process used: ${report.otherRoots}`
      : `other folders this process used: ${report.otherRoots.length > 0 ? report.otherRoots.join(", ") : "none"}`,
    `designIQ workspace: ${workspaceWords(report.workspace)}`,
    // by path in both kinds, as every start answer lists them; which of them this process serves stays a count above
    `recent folders: ${report.recents.length}` +
      (report.stateFile !== undefined ? ` (state file ${report.stateFile})` : " (none kept)") +
      (report.recents.length > 0 ? `: ${report.recents.join(", ")}` : ""),
  ];
  // the mcpb kind's modelers remember what they show: where, and how many records; paths only, no record's content
  const modelers = deps.modelers ? { dir: deps.modelers.dir, count: deps.modelers.count() } : null;
  if (modelers !== null) lines.push(`modeler records: ${modelers.dir} (${modelers.count})`);
  // where an editor reads what this conversation's agent works on, and whether the last write worked
  const records = deps.agentRecords;
  const lastWrite = records?.lastWrite();
  const agentRecords = records
    ? {
        dir: records.dir,
        lastWrite: lastWrite === undefined ? "none yet" : lastWrite.ok ? "ok" : `failed (${lastWrite.code})`,
      }
    : null;
  lines.push(
    `agent records (editors that support it show the agent from them): ` +
      (agentRecords ? `${agentRecords.dir}, last write: ${agentRecords.lastWrite}` : "none, no folder for them"),
  );
  if (!current.ok) lines.push("", current.message);
  const text = lines.join("\n");
  return modelResult(text, {
    server: {
      name: SERVER_NAME,
      title: SERVER_TITLE,
      version: deps.version,
      kind: deps.kind,
      kindSource: r.kindSource,
      pid: r.pid,
      node: r.node,
      platform: r.platform,
      startedAt: r.startedAt,
      build: r.build,
    },
    client: client ? { name: client.name, version: client.version } : null,
    protocol,
    capabilities,
    uiDeclared: ui,
    mcpApps,
    widgets:
      deps.kind === "mcpb"
        ? {
            served,
            bytes,
            dir: widgets?.dir ?? null,
            keyKept: widgets?.keyKept ?? false,
            ...(widgets?.keyGuard !== undefined ? { keyGuard: widgets.keyGuard } : {}),
          }
        : null,
    modelerWidget,
    cwd: deps.env.cwd,
    cwdFixedStart: tc.folders.fixedStart,
    envNames: r.envNames,
    current: current.ok
      ? { root: current.root, repo: current.id, via: current.via, outsideRoots: current.outsideRoots }
      : { code: current.code, message: current.message, ...refusalFacts(current) },
    folder: {
      ...report,
      pin: report.pin ?? null,
      detected: report.detected ?? null,
      workspace: report.workspace ?? null,
      stateFile: report.stateFile ?? null,
      rules: report.rules.map((rule) => ({ ...rule, name: RULE_NAMES[rule.id] })),
    },
    modelers,
    agentRecords,
  });
}

/** whereami's words for the designIQ workspace */
function workspaceWords(w: WorkspaceFacts | undefined): string {
  if (w === undefined) return "none";
  if ("refused" in w) return `${w.path} (not offered: it ${w.refused})`;
  const state = w.exists ? (w.hasConfig ? "exists, with designiq.yml" : "exists, without designiq.yml") : "not created";
  return `${w.path} (${state})`;
}
