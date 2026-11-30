/**
 * A GitLab project's issue templates as todo types: the Markdown files of
 * `.gitlab/issue_templates/` (GitLab's project templates API lists them, with any
 * templates of the instance or group), each one a prefilled description named after
 * its file, as GitLab's own issue form offers them. Pure: the tracker (issues.ts)
 * fetches the templates.
 *
 * Quick actions: GitLab runs a description's quick actions (`/label ~bug`, `/close`,
 * `/move other/project`) when an issue is created or edited, through the API too, and
 * with the rights of the token's bot user, never the person's. So a todo's text
 * (the person's, and the anchor block's paths and ids) never runs one: every line of
 * it that starts with `/` is escaped (`\/`, shown as `/`), wherever it stands, and
 * unescaped again when the todo is read back. GitLab looks for them in the
 * paragraphs of its own Markdown reading (code blocks, HTML blocks and quotes left
 * out), and no guess at that reading is safe: a fence closed by a longer or indented
 * line, a ``` inside an HTML block or a `~~~` block, a carriage return each fooled one.
 * The price is a `\/` GitLab shows inside a code block. A template's own quick actions
 * that set the issue's fields (labels, confidential, milestone, …) are applied on
 * filing, as GitLab's form applies them, as the text's first paragraph, where nothing
 * after them (an unclosed code block or HTML comment in the person's text) can hide
 * them; the others (closing, moving, relabelling the todo away) and those naming `me`
 * (the bot here, not the person) are left out. They never reach the dialog's text.
 */
import { fieldValue, type TodoFieldValues, type TodoType } from "@designiq/contracts/todo-types";

export interface GitLabIssueTemplate {
  type: TodoType;
  /** the template's quick-action lines applied on filing, as written */
  quickActions: string[];
}

export interface GitLabTemplateSet {
  templates: GitLabIssueTemplate[];
  /** GitLab always files an issue without a template too */
  blankAllowed: true;
}

/** one template as GitLab's templates API returns it */
export interface GitLabTemplateFile {
  /** the file name without `.md`, the template's name in GitLab's form */
  key: string;
  content: string;
}

/** the label todos carry (issues.ts); a template that adds it is the repo's manual todo form */
const TODO_LABEL = "todo";

/** the quick actions of a template that set the new issue's fields (GitLab's names) */
const FIELD_ACTIONS = new Set([
  "label",
  "labels",
  "assign",
  "confidential",
  "milestone",
  "due",
  "weight",
  "epic",
  "set_parent",
  "iteration",
  "health_status",
  "estimate",
  "estimate_time",
]);

const COMMAND_NAME = /^[a-z_]+$/i;

/** `text` with GitLab's line ends: it drops every carriage return before it looks for
 *  quick actions, so a lone `\r` ends no line here and starts one there */
const lineFeeds = (text: string): string => text.replace(/\r\n?/g, "\n");

/** a fence line of CommonMark: up to three spaces, then three or more ` or ~ */
function fenceOf(line: string): { char: string; length: number; rest: string } | null {
  let start = 0;
  while (start < 3 && line[start] === " ") start++;
  const char = line[start];
  if (char !== "`" && char !== "~") return null;
  let end = start;
  while (line[end] === char) end++;
  return end - start >= 3 ? { char, length: end - start, rest: line.slice(end) } : null;
}

const BLANK = /^[ \t]*$/;

/**
 * The indexes of a template's lines inside a fenced code block, by CommonMark's rules
 * (the closing fence the same character, at least as long, nothing after it; a
 * backtick fence's info string without a backtick). An unclosed fence hides nothing:
 * a field action after it applies. Only a template's own text is read this way, to
 * tell its quick actions from its examples, as GitLab's form would (HTML blocks,
 * lists and quotes aside); the person's text is never read by a guess (escapeQuickActions).
 */
function fencedLines(lines: string[]): Set<number> {
  // per character, the longest closing fence after each line, in one pass from the end:
  // anyone who writes the repository writes its templates, and a search per opening
  // line took quadratic time on many unclosed ones
  const longestAfter = { "`": new Array<number>(lines.length), "~": new Array<number>(lines.length) };
  for (let i = lines.length - 1, backtick = 0, tilde = 0; i >= 0; i--) {
    longestAfter["`"][i] = backtick;
    longestAfter["~"][i] = tilde;
    const fence = fenceOf(lines[i]!);
    if (fence && BLANK.test(fence.rest)) {
      if (fence.char === "`") backtick = Math.max(backtick, fence.length);
      else tilde = Math.max(tilde, fence.length);
    }
  }
  const code = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const open = fenceOf(lines[i]!);
    if (!open || (open.char === "`" && open.rest.includes("`"))) continue;
    if (longestAfter[open.char as "`" | "~"][i]! < open.length) continue;
    code.add(i);
    for (i++; i < lines.length; i++) {
      code.add(i);
      const close = fenceOf(lines[i]!);
      if (close && close.char === open.char && close.length >= open.length && BLANK.test(close.rest)) break;
    }
  }
  return code;
}

/** `text` with no line GitLab could run as a quick action: every line that starts with
 *  `/` is escaped, `\/`, which reads as `/`, inside a code block too (see above) */
export function escapeQuickActions(text: string): string {
  return lineFeeds(text)
    .split("\n")
    .map((line) => (line.startsWith("/") ? `\\${line}` : line))
    .join("\n");
}

/** what escapeQuickActions escaped, as the person wrote it (a line of their own that
 *  started with `\/` comes back as `/`, as Markdown showed it) */
export function unescapeQuickActions(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.startsWith("\\/") ? line.slice(1) : line))
    .join("\n");
}

/** one quick-action line split into its command and its arguments; null when it is none */
function commandOf(line: string): { name: string; args: string[] } | null {
  const body = line.slice(1).trim();
  const space = body.search(/\s/);
  const name = space === -1 ? body : body.slice(0, space);
  if (!COMMAND_NAME.test(name)) return null;
  const args = space === -1 ? [] : body.slice(space).trim().split(/\s+/).filter(Boolean);
  return { name: name.toLowerCase(), args };
}

/** whether a label action adds the `todo` label (`~todo`, `~"todo"`, `todo`) */
const addsTodoLabel = (args: string[]): boolean =>
  args.some(
    (arg) =>
      arg
        .replace(/^~/, "")
        .replace(/^"(.*)"$/, "$1")
        .toLowerCase() === TODO_LABEL,
  );

export function parseGitLabTemplate(file: GitLabTemplateFile): GitLabIssueTemplate & { filesTodo: boolean } {
  const lines = lineFeeds(file.content).split("\n");
  const quickActions: string[] = [];
  const drop = new Set<number>();
  const code = fencedLines(lines);
  let filesTodo = false;
  for (let i = 0; i < lines.length; i++) {
    const command = !code.has(i) && lines[i]!.startsWith("/") ? commandOf(lines[i]!) : null;
    if (!command) continue;
    drop.add(i);
    if (!FIELD_ACTIONS.has(command.name)) continue;
    if (command.args.some((arg) => arg.toLowerCase() === "me" || arg.toLowerCase() === "@me")) continue;
    if ((command.name === "label" || command.name === "labels") && addsTodoLabel(command.args)) filesTodo = true;
    quickActions.push(lines[i]!.trimEnd());
  }
  const prose = lines
    .filter((_, i) => !drop.has(i))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    type: {
      id: `${file.key}.md`,
      name: file.key,
      description: "",
      titlePrefix: null,
      fields: [
        {
          id: "description",
          kind: "textarea",
          label: "Description",
          description: null,
          placeholder: null,
          value: prose || null,
          options: [],
          multiple: false,
          required: false,
        },
      ],
    },
    quickActions,
    filesTodo,
  };
}

/** the templates a todo can be filed with: the first of a name (the project's own,
 *  GitLab lists the closest first), the manual todo form hidden (the platform fills
 *  its anchor itself) */
export function gitlabTemplateSet(files: GitLabTemplateFile[]): GitLabTemplateSet {
  const seen = new Set<string>();
  const templates: GitLabIssueTemplate[] = [];
  for (const file of files) {
    if (seen.has(file.key)) continue;
    seen.add(file.key);
    const { filesTodo, ...template } = parseGitLabTemplate(file);
    if (!filesTodo) templates.push(template);
  }
  return { templates, blankAllowed: true };
}

/** the person's text of a todo filed with a template: its one description */
export function templateDescription(values: TodoFieldValues): string {
  const description = fieldValue(values, "description");
  return typeof description === "string" ? description : "";
}

/** an issue text that runs no quick action of its own (escaped, all of it: a model
 *  path or an element id in the anchor block is a person's text too), after the
 *  template's field actions, the only ones GitLab runs: they go first, a paragraph of
 *  their own, which nothing the person writes after it can turn into code or a comment */
export function issueDescription(text: string, template: GitLabIssueTemplate | undefined): string {
  const escaped = escapeQuickActions(text);
  return template && template.quickActions.length > 0 ? `${template.quickActions.join("\n")}\n\n${escaped}` : escaped;
}
