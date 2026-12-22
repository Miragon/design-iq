/**
 * designIQ local in the MCP Inspector's web client, for a person: every tool with its form, the
 * messages of the connection, and the modelers in the Apps tab, rendered by an MCP Apps host that is
 * not Claude Desktop.
 *
 *   pnpm --filter @designiq/web build                             # the modeler widget, once
 *   pnpm --filter @miragon/design-iq-local inspect                # a throwaway folder
 *   pnpm --filter @miragon/design-iq-local inspect ~/my-models    # your folder: edits are saved there
 *   pnpm --filter @miragon/design-iq-local inspect --bundle       # the built .mcpb (build:mcpb) instead of the source
 *
 * It prints the address to open (127.0.0.1 alone) and runs until Ctrl+C, which ends the Inspector and
 * the server and removes everything both wrote but for the folder you named (test/inspector.ts says
 * where that lies). The throwaway folder is a copy of process-documentation with the notations'
 * fixtures, a model of every notation a modeler opens.
 *
 * What it does not show is Claude: which tool a model picks, how Claude Desktop places a modeler.
 */
import { existsSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import { SERVER_NAME } from "../src/domain/names.ts";
import { bundledServer, INSPECTOR_VERSION, sourceServer, startWebInspector, widgetBuilt } from "../test/inspector.ts";
import { exampleWithFixtures } from "../test/mcp-session.ts";
import { tempDir } from "../test/temp-dir.ts";
import { MCPB_BUNDLE } from "./build-files.ts";

const stopped = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const { values, positionals } = parseArgs({
  // pnpm hands on the "--" of `pnpm inspect -- --bundle`
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: { bundle: { type: "boolean", default: false } },
  allowPositionals: true,
});
if (positionals.length > 1) stopped("One folder at most: inspect [folder] [--bundle]");

// pnpm --filter runs this in apps/local: a relative folder is meant from where the person typed it
const named = positionals[0] === undefined ? undefined : resolve(process.env.INIT_CWD ?? ".", positionals[0]);
if (named !== undefined && !statSync(named, { throwIfNoEntry: false })?.isDirectory()) stopped(`No folder at ${named}`);
if (values.bundle && !existsSync(MCPB_BUNDLE))
  stopped(`No ${MCPB_BUNDLE}: pnpm --filter @miragon/design-iq-local build:mcpb builds it`);
if (!values.bundle && !widgetBuilt())
  stopped("The modeler widget is not built: pnpm --filter @designiq/web build builds it");

const dir = tempDir("designiq-inspect-");
const content = named ?? exampleWithFixtures();
const server = values.bundle ? await bundledServer(content, dir) : sourceServer(content, dir);
const web = await startWebInspector(server, dir);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    // tempDir removes what it made when this process exits, so the server is gone first
    void web.stop().then(() => process.exit(0));
  });

console.log(`MCP Inspector ${INSPECTOR_VERSION} with designIQ local

  Open     ${web.url}
  Server   ${values.bundle ? relative(process.cwd(), MCPB_BUNDLE) : "from source"} (--kind mcpb, as Claude Desktop runs it)
  Folder   ${content}${named === undefined ? " (a copy, removed at the end)" : " (yours: edits are saved there)"}

  Connect ${SERVER_NAME} with its switch. A modeler: Apps, "Open Context Map modeler", path
  ${named === undefined ? "processes/conference.cm.json" : "of a model (Tools, list_models lists them)"}, "Open App". Ctrl+C ends it.
`);

await web.ended;
if (!stopping) stopped(`The Inspector ended by itself:\n${web.log()}`);
