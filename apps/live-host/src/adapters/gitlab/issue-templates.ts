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
 * (the person's, and the anchor block's paths and ids) never runs one: every line
 * GitLab would read as a quick action is escaped (`\/`, shown as `/`), and unescaped
 * again when the todo is read back. A template's own
 * quick actions that set the issue's fields (labels, confidential, milestone, …) are
 * applied on filing, as GitLab's form applies them; the others (closing, moving,
 * relabelling the todo away) and those naming `me` (the bot here, not the person)
 * are left out. They never reach the dialog's text.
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

const FENCE = "```";
const COMMAND_NAME = /^[a-z_]+$/i;

/**
 * The indexes of the lines outside a code block, where GitLab reads a line that
 * starts with `/` as a quick action. A code block is GitLab's own: a line opening
 * with ``` up to the next line that is exactly ```; an unclosed one hides nothing.
 */
function outsideCode(lines: string[]): number[] {
  // the closing line after each line, in one pass from the end: an issue text is
  // anyone's, and a search per opening line took quadratic time on many unclosed ones
  const closeAfter = new Array<number>(lines.length);
  for (let i = lines.length - 1, next = -1; i >= 0; i--) {
    closeAfter[i] = next;
    if (lines[i] === FENCE) next = i;
  }
  const found: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.startsWith(FENCE) && closeAfter[i]! !== -1) {
      i = closeAfter[i]!;
      continue;
    }
    found.push(i);
  }
  return found;
}

/** `text` with no line GitLab would run as a quick action: each is escaped, `\/`, which reads as `/` */
export function escapeQuickActions(text: string): string {
  const lines = text.split("\n");
  for (const i of outsideCode(lines)) if (lines[i]!.startsWith("/")) lines[i] = `\\${lines[i]}`;
  return lines.join("\n");
}

/** what escapeQuickActions escaped, as the person wrote it */
export function unescapeQuickActions(text: string): string {
  const lines = text.split("\n");
  for (const i of outsideCode(lines)) if (lines[i]!.startsWith("\\/")) lines[i] = lines[i]!.slice(1);
  return lines.join("\n");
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
  const lines = file.content.replace(/\r\n/g, "\n").split("\n");
  const quickActions: string[] = [];
  const drop = new Set<number>();
  let filesTodo = false;
  for (const i of outsideCode(lines)) {
    const command = lines[i]!.startsWith("/") ? commandOf(lines[i]!) : null;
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
 *  path or an element id in the anchor block is a person's text too), then the
 *  template's field actions, the only ones GitLab runs */
export function issueDescription(text: string, template: GitLabIssueTemplate | undefined): string {
  const escaped = escapeQuickActions(text);
  return template && template.quickActions.length > 0 ? `${escaped}\n\n${template.quickActions.join("\n")}` : escaped;
}
