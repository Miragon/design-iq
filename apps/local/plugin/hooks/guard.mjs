#!/usr/bin/env node
/**
 * The guard hook of the Claude Code plugin design-iq-local: layer 2 of ADR 0010's
 * hard rule (docs/local-designiq-design.md#guard-hook). Claude Code runs it before
 * Read, Edit, MultiEdit, Write, NotebookEdit, Grep, Bash, PowerShell, Monitor and
 * ReadMcpResourceTool (hooks.json), in subagents too, with the call as JSON on stdin.
 *
 * It denies Claude's own tools on the model files of a designIQ content repository:
 * a file with a registered notation extension in the models folder that the nearest
 * designiq.yml (legacy bpmiq.yml) names, and a decision's <stem>.tests.yaml next to
 * its .dmn. Markdown is the exception: Edit is allowed, a Write over an existing
 * document and a Read without a range of one over 16 KB are not. It also denies a
 * Grep in content or count mode over the models folder or a folder above it (unless
 * its glob or type leaves the model extensions out), a Bash or Monitor command that
 * names a model file or the models folder, a recursive search or a find that runs a
 * command over them, git subcommands that print patches or blobs of model files,
 * the validator without its sanitizing flag, designIQ's ui:// widget
 * resources, the widget key file and the host logs. Everything else gets no decision
 * (exit 0, no output), so Claude Code's own permission flow runs as without the hook.
 *
 * Best effort: the Bash rules read the words of a command, not what a glob, a
 * variable, a script or a language runtime reaches (#what-nothing-covers).
 *
 * It fails closed. Claude Code runs the tool anyway when a hook crashes, times out or
 * exits with any code but 2, so an internal error inside a content repository denies
 * with exit 2; outside one it allows. DESIGNIQ_GUARD_FORCE_ERROR forces that path
 * (the CI test). A deny reason names paths only, never file text.
 *
 * A content repository is found upward from a path, the session's folder and the
 * project folder, and, for a search, a find or a patch-printing git command over a
 * folder that lies in none, also in the folders below it (three levels, a bounded
 * number of folders): a session that sits above a content repository, a monorepo's
 * root, is no way around the rules.
 *
 * Zero dependencies, Node 20 and later: node: builtins only, no network, only stat,
 * realpath and folder-listing calls plus reading a designiq.yml, since an
 * account-installed plugin runs it before every matching tool call in every session. It embeds the notation
 * registry's extensions and the modeler tool names; apps/local/test/guard-drift.test.ts
 * holds them to @designiq/notations and @designiq/mcp-kit/widgets (`--tables`).
 */
import { Buffer } from "node:buffer";
import { readdirSync, readFileSync, realpathSync, statSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, resolve, sep } from "node:path";
import process from "node:process";

/**
 * @typedef {object} Notation
 * @property {string} label the registry's label
 * @property {readonly string[]} extensions the registry's extensions (compound ones too)
 * @property {string} [openTool] the open_* tool of its modeler widget, when it has one
 */

/** @type {Readonly<Record<string, Notation>>} the notation registry, embedded */
const NOTATIONS = {
  bpmn: { label: "BPMN 2.0", extensions: [".bpmn"], openTool: "open_modeler" },
  dmn: { label: "DMN", extensions: [".dmn"], openTool: "open_decision_modeler" },
  wardley: { label: "Wardley Map", extensions: [".owm", ".wmap"], openTool: "open_wardley_modeler" },
  "team-topology": {
    label: "Team Topology",
    extensions: [".tt", ".ttm.json"],
    openTool: "open_team_topology_modeler",
  },
  "event-storming": { label: "Event Storming", extensions: [".storm"], openTool: "open_event_storming_modeler" },
  "context-map": { label: "Context Map", extensions: [".cm.json"], openTool: "open_context_map_modeler" },
  "value-chain": { label: "Value Chain", extensions: [".vc.json"], openTool: "open_value_chain_modeler" },
  markdown: { label: "Markdown", extensions: [".md"] },
  board: { label: "Board", extensions: [".board"] },
};
/** a decision's test suite, next to its .dmn */
const DECISION_TESTS = ".tests.yaml";
/** every registered extension, longest first (".vc.json" before a ".json") */
const EXTENSIONS = Object.entries(NOTATIONS)
  .flatMap(([id, n]) => n.extensions.map((ext) => ({ id, ext })))
  .sort((a, b) => b.ext.length - a.ext.length);
/** what a glob or a type must leave out to search past the model files */
const PROTECTED_SUFFIXES = [...EXTENSIONS.map((e) => e.ext), DECISION_TESTS];
/** a path inside inline code (python -c, node -e) that may name a model file */
const MODEL_PATH_IN_CODE = new RegExp(
  `[\\w.~/\\\\-]+(?:${PROTECTED_SUFFIXES.map((s) => s.replaceAll(".", "\\.")).join("|")})\\b`,
  "gi",
);
/** the contract file's names, in precedence order (@designiq/notations/content) */
const CONFIG_FILES = ["designiq.yml", "bpmiq.yml"];
/** the widget key file next to the designIQ local server (and its temporary twins) */
const KEY_FILE = ".designiq-widget-key";
/** the validator's flag that strips quoted source from its messages */
const VALIDATOR_SAFE_FLAG = "--sanitize";
/** a Markdown model up to this size may be read whole; a larger one needs a range */
const MARKDOWN_READ_LIMIT = 16 * 1024;
/** CI sets it to force the internal-error path */
const FORCE_ERROR_ENV = "DESIGNIQ_GUARD_FORCE_ERROR";
/** file systems that ignore case, where Processes/Order.BPMN is processes/order.bpmn */
const FOLD = process.platform === "darwin" || process.platform === "win32";

/** @param {string} list space-separated words @returns {Set<string>} */
const setOf = (list) => new Set(list.split(" "));

/** ripgrep types that select files with a model extension */
const MODEL_TYPES = new Set([
  ...setOf("all json markdown md yaml"),
  ...EXTENSIONS.map((e) => e.ext.slice(e.ext.lastIndexOf(".") + 1)),
]);
/** characters that make a word a pattern: a shell glob, a brace list or a variable */
const PATTERN_CHARS = /[*?[\]{}$]/;
/** shell keywords and wrappers in front of the program a segment runs */
const WRAPPERS = setOf(
  "! { builtin caffeinate command do doas elif else env exec if nice nohup stdbuf sudo then time timeout unbuffer until while xargs",
);
const SHELLS = setOf("bash sh zsh dash ksh fish");
const INTERPRETERS = setOf("python python2 python3 node nodejs deno bun ruby perl php");
/** the options that hand an interpreter its code inline */
const CODE_FLAGS = setOf("-c -e -E -p -r --eval --print");
const GREPS = setOf("grep egrep fgrep");
const SEARCHERS = setOf("rg ripgrep ag ack ack-grep ugrep ug");
/** find's actions that run a command on what it finds */
const FIND_EXEC = setOf("-exec -execdir -ok -okdir");
/** find's tests whose value is a name pattern */
const FIND_NAME_TESTS = setOf("-name -iname -path -ipath -wholename -iwholename");
/** find's actions: what it does with an entry its expression selects */
const FIND_ACTIONS = setOf(
  "-exec -execdir -ok -okdir -print -print0 -printf -fprint -fprint0 -fprintf -ls -fls -delete",
);
/** programs whose arguments are what they write to a pipe */
const PRINTERS = setOf("echo printf");
/** how far below a folder in no content repository the guard looks for one */
const BELOW_DEPTH = 3;
/** ... and how many folders it reads there at most */
const BELOW_MAX = 2000;
/** search options whose value is the next word */
const SEARCH_VALUE_FLAGS = setOf(
  "-e -f -g -t -T -m -A -B -C -j -M -d -D -E -G --regexp --file --glob --iglob --type --type-not --type-add " +
    "--max-count --after-context --before-context --context --threads --max-depth --include --exclude --exclude-dir --ignore " +
    "--directories",
);

/** git subcommands that print no file text, whatever paths they name */
const GIT_QUIET = setOf(
  "bisect branch check-attr check-ignore cherry-pick clean clone config describe fetch gc help init ls-files ls-remote " +
    "ls-tree merge mv pull push rebase remote rev-list rev-parse revert rm shortlog sparse-checkout status submodule " +
    "switch tag version worktree",
);
/** git subcommands that print patches or file text unless told otherwise */
const GIT_PATCH = setOf(
  "annotate archive blame diff difftool fast-export format-patch grep range-diff show whatchanged",
);
/** ... and those that print patches only with a patch flag */
const GIT_LOG = setOf("log reflog diff-tree diff-index diff-files");
/** ... and those that print hunks with -p or --interactive */
const GIT_HUNKS = setOf("add checkout commit reset restore");
/** the flags that leave the file text out of a diff, show, log or stash show */
const GIT_STAT_FLAGS = [
  ...setOf(
    "--stat --numstat --shortstat --dirstat --compact-summary --name-only --name-status --raw --no-patch -s --quiet",
  ),
];
/** the subcommands that take those flags */
const GIT_STAT_SUBS = setOf("diff show log reflog whatchanged diff-tree diff-index diff-files");
/** git grep's flags that print names, not lines */
const GIT_GREP_NAME_FLAGS = [...setOf("-l --files-with-matches -L --files-without-match --name-only -q --quiet")];
/** the validator, however it is started (bin, npx package, the monorepo's entry) */
const VALIDATOR_WORD =
  /(?:^|[\\/@])design-iq-validator(?:@[^\\/]*)?$|(?:^|[\\/])designiq-validate(?:\.cmd)?$|[\\/]validator[\\/](?:src[\\/]cli\.ts|dist[\\/]cli\.js)$/i;

const RULE = "Never read, grep, cat or diff model files with your own tools.";

/**
 * @typedef {object} Repo
 * @property {string} root the folder that holds designiq.yml or bpmiq.yml
 * @property {string} modelsRel the models folder as the contract file names it ("." is the root)
 * @property {string} models the models folder, absolute
 * @property {string | undefined} modelsReal its real path, when that differs
 */
/**
 * @typedef {object} ModelHit
 * @property {Repo} repo
 * @property {string} path repo-relative, "/"-separated
 * @property {string} notation a registry id, or "decision-tests"
 */
/** @typedef {{ repo: Repo, where: "models" | "above" }} FolderHit */
/** @typedef {Record<string, unknown>} Json */

/** @param {string} p */
const fold = (p) => (FOLD ? p.toLowerCase() : p);

/** @param {unknown} value @returns {value is Json} */
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} value */
const str = (value) => (typeof value === "string" ? value : "");

/**
 * The rest of `p` below `base` ("" for `base` itself), or undefined when `p` is not inside it.
 * @param {string} base @param {string} p @returns {string | undefined}
 */
function within(base, p) {
  const b = fold(base);
  const q = fold(p);
  if (q === b) return "";
  const prefix = b.endsWith(sep) ? b : b + sep;
  return q.startsWith(prefix) ? p.slice(prefix.length) : undefined;
}

/** @param {string} p */
function statOf(p) {
  try {
    return statSync(p, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** @param {string} name a file name @returns {string | undefined} its notation id */
function notationOf(name) {
  const lower = name.toLowerCase();
  return EXTENSIONS.find((e) => lower.endsWith(e.ext) && lower.length > e.ext.length)?.id;
}

/** @param {string} rest a path below a models folder @returns {boolean} discovery leaves it out */
const skipped = (rest) => rest.split(sep).some((s) => s.startsWith(".") || s === "node_modules");

/**
 * The models folder a contract file names (models:, the legacy alias processes:), read
 * without a YAML parser. "." (the whole repository) when the file names none the guard
 * can trust: a broken or unusual contract file must not open the model files.
 * @param {string} root @param {string} name @returns {string}
 */
function modelsFolderOf(root, name) {
  let text;
  try {
    const bytes = readFileSync(join(root, name));
    text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString("utf16le") : bytes.toString("utf8");
  } catch {
    return ".";
  }
  text = text.replace(/^\uFEFF/, "");
  for (const key of ["models", "processes"]) {
    const match = new RegExp(`^${key}[ \\t]*:(.*)$`, "m").exec(text);
    if (!match) continue;
    let value = (match[1] ?? "").trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      const end = value.indexOf(quote, 1);
      value = end < 0 ? "" : value.slice(1, end);
    } else {
      value = value.replace(/(^|[ \t])#.*$/, "").trim();
      if (value === "" || value === "~" || value.toLowerCase() === "null") continue;
      if (/^[|>&*!%@`{[]/.test(value)) return ".";
    }
    const normalized = posix.normalize(value.trim()).replace(/\/+$/, "");
    if (normalized === "" || normalized === ".") return ".";
    if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || normalized.split("/").includes("..")) {
      return ".";
    }
    return normalized;
  }
  return ".";
}

/**
 * The literal end of a glob's last segment: what any match ends with.
 * @param {string} glob @returns {string}
 */
function literalTail(glob) {
  const last = glob.slice(Math.max(glob.lastIndexOf("/"), glob.lastIndexOf("\\")) + 1);
  let cut = -1;
  for (const ch of "*?[]{}$") cut = Math.max(cut, last.lastIndexOf(ch));
  return last.slice(cut + 1);
}

/**
 * A brace list spelled out ("*.{ts,md}" is "*.ts" and "*.md"), at most 64 of them.
 * @param {string} s @returns {string[]}
 */
function expandBraces(s) {
  const open = s.indexOf("{");
  if (open < 0) return [s];
  let depth = 0;
  let close = -1;
  /** @type {number[]} */
  const commas = [];
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      close = i;
      break;
    } else if (c === "," && depth === 1) commas.push(i);
  }
  if (close < 0 || commas.length === 0) return [s];
  /** @type {string[]} */
  const out = [];
  let from = open + 1;
  for (const at of [...commas, close]) {
    for (const x of expandBraces(s.slice(0, open) + s.slice(from, at) + s.slice(close + 1))) {
      if (out.length >= 64) return [s];
      out.push(x);
    }
    from = at + 1;
  }
  return out;
}

/** @param {string} tail @returns {boolean} a name ending in `tail` may be a model file */
function couldNameModel(tail) {
  if (tail === "") return false;
  const t = tail.toLowerCase();
  return PROTECTED_SUFFIXES.some((ext) => t.endsWith(ext) || ext.endsWith(t));
}

/**
 * A search glob that selects no model file: every alternative ends in a literal that no
 * model extension can end with. A negated glob selects everything else.
 * @param {string} glob @returns {boolean}
 */
function globLeavesOut(glob) {
  if (glob === "" || glob.startsWith("!")) return false;
  return expandBraces(glob).every((alt) => {
    const tail = literalTail(alt);
    return tail !== "" && !couldNameModel(tail);
  });
}

/** @param {string} type a ripgrep type @returns {boolean} */
const typeLeavesOut = (type) => type !== "" && !MODEL_TYPES.has(type.toLowerCase());

/** @param {string} word @returns {boolean} */
const isPattern = (word) => PATTERN_CHARS.test(word);

/** @param {string} word @returns {string} a program word as a lower-case name, without .exe or .cmd */
const programName = (word) =>
  basename(word)
    .toLowerCase()
    .replace(/\.(exe|cmd)$/, "");

/**
 * The paths a word may name: itself, the value of --opt=value or VAR=value, and the
 * path of rev:path.
 * @param {string} word @returns {string[]}
 */
function candidates(word) {
  /** @type {string[]} */
  const out = [];
  if (!word.startsWith("-")) out.push(word);
  const eq = word.indexOf("=");
  if (eq > 0) out.push(word.slice(eq + 1));
  const colon = word.indexOf(":");
  if (colon > 0 && !word.includes("://") && !/^[A-Za-z]:[\\/]/.test(word)) out.push(word.slice(colon + 1));
  return out.filter((c) => c !== "");
}

/**
 * The closing parenthesis of the one at `open`.
 * @param {string} s @param {number} open @returns {number}
 */
function closingParen(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i;
  }
  return s.length - 1;
}

/**
 * @typedef {object} Segment a simple command
 * @property {string[]} words
 * @property {string[]} heredocs the here-documents and here-strings it reads
 * @property {Segment} [input] the command whose output a pipe feeds it
 */

/**
 * The command substitutions ($(...) and backticks) in a text bash expands: a
 * here-document whose delimiter is not quoted.
 * @param {string} text @returns {string[]}
 */
function substitutions(text) {
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === "$" && text[i + 1] === "(") {
      const close = closingParen(text, i + 1);
      out.push(text.slice(i + 2, close));
      i = close;
    } else if (c === "`") {
      const close = text.indexOf("`", i + 1);
      const stop = close < 0 ? text.length : close;
      out.push(text.slice(i + 1, stop));
      i = stop;
    }
  }
  return out;
}

/**
 * A shell command as its simple commands, each a list of words with quotes and
 * escapes removed. Separators: ; & | ( ) newlines, backticks and $( ). A redirection's
 * target stays a word of its command; a comment is dropped; command substitutions
 * inside double quotes, and in a here-document whose delimiter is not quoted, come
 * back as commands of their own; a here-document's body and a here-string are kept
 * apart as data (a commit message in one is no command), for the commands that run
 * them as code; a command a pipe feeds knows the one that feeds it.
 * @param {string} cmd @returns {Segment[]}
 */
function splitCommand(cmd) {
  /** @type {Segment[]} */
  const segments = [];
  /** @type {string[]} */
  const nested = [];
  /** @type {{ delimiter: string, tabs: boolean, expand: boolean, segment: Segment }[]} */
  let pending = [];
  /** @type {Segment} */
  let segment = { words: [], heredocs: [] };
  let cur = "";
  let inWord = false;
  /** the next word is a here-string (<<<) */
  let hereString = false;
  const endWord = () => {
    if (inWord) {
      (hereString ? segment.heredocs : segment.words).push(cur);
      hereString = false;
    }
    cur = "";
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    hereString = false;
    if (segment.words.length > 0) segments.push(segment);
    segment = { words: [], heredocs: [] };
  };
  /** the bodies of the pending here-documents, from `from` on; returns where the command goes on */
  const readHeredocs = (/** @type {number} */ from) => {
    let pos = from;
    for (const doc of pending) {
      /** @type {string[]} */
      const body = [];
      while (pos < cmd.length) {
        const nl = cmd.indexOf("\n", pos);
        const line = cmd.slice(pos, nl < 0 ? cmd.length : nl);
        pos = nl < 0 ? cmd.length : nl + 1;
        if ((doc.tabs ? line.replace(/^\t+/, "") : line) === doc.delimiter) break;
        body.push(line);
      }
      const text = body.join("\n");
      doc.segment.heredocs.push(text);
      // bash expands $(...) and backticks in the body of an unquoted delimiter
      if (doc.expand) nested.push(...substitutions(text));
    }
    pending = [];
    return pos;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i] ?? "";
    if (c === "\\") {
      const next = cmd[i + 1];
      if (next !== undefined) {
        i++;
        if (next !== "\n") {
          cur += next;
          inWord = true;
        }
      }
    } else if (c === "'") {
      const end = cmd.indexOf("'", i + 1);
      const stop = end < 0 ? cmd.length : end;
      cur += cmd.slice(i + 1, stop);
      i = stop;
      inWord = true;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < cmd.length && cmd[j] !== '"'; j++) {
        const d = cmd[j] ?? "";
        if (d === "\\" && j + 1 < cmd.length) {
          cur += cmd[++j] ?? "";
        } else if (d === "$" && cmd[j + 1] === "(") {
          const close = closingParen(cmd, j + 1);
          nested.push(cmd.slice(j + 2, close));
          cur += cmd.slice(j, close + 1);
          j = close;
        } else if (d === "`") {
          const close = cmd.indexOf("`", j + 1);
          const stop = close < 0 ? cmd.length : close;
          nested.push(cmd.slice(j + 1, stop));
          j = stop;
        } else cur += d;
      }
      i = j;
      inWord = true;
    } else if (c === "#" && !inWord) {
      const nl = cmd.indexOf("\n", i);
      i = nl < 0 ? cmd.length : nl - 1;
    } else if (c === "<" && cmd[i + 1] === "<" && cmd[i + 2] === "<") {
      endWord();
      i += 2;
      hereString = true;
    } else if (c === "<" && cmd[i + 1] === "<") {
      endWord();
      i += 2;
      const tabs = cmd[i] === "-";
      if (tabs) i++;
      while (cmd[i] === " " || cmd[i] === "\t") i++;
      const m = /^(?:'([^']*)'|"([^"]*)"|([^\s;&|<>()]+))/.exec(cmd.slice(i));
      if (m) {
        const quoted = m[3] === undefined || /[\\'"]/.test(m[3]);
        pending.push({
          delimiter: (m[1] ?? m[2] ?? m[3] ?? "").replaceAll("\\", ""),
          tabs,
          expand: !quoted,
          segment,
        });
        i += m[0].length - 1;
      } else i--;
    } else if (c === " " || c === "\t" || c === "\r" || c === "<" || c === ">") {
      endWord();
    } else if (c === "\n") {
      endSegment();
      if (pending.length > 0) i = readHeredocs(i + 1) - 1;
    } else if (c === "|" && cmd[i + 1] !== "|") {
      // a pipe (or |&): the next command reads what this one writes
      endSegment();
      if (cmd[i + 1] === "&") i++;
      const from = segments[segments.length - 1];
      if (from) segment.input = from;
    } else if (c === "|") {
      endSegment();
      i++;
    } else if (c === ";" || c === "&" || c === "(" || c === ")" || c === "`") {
      endSegment();
    } else if (c === "$" && cmd[i + 1] === "(") {
      endSegment();
      i++;
    } else {
      cur += c;
      inWord = true;
    }
  }
  endSegment();
  for (const inner of nested) segments.push(...splitCommand(inner));
  return segments;
}

/** @param {string} w */
const isAssignment = (w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w);

/**
 * Where the program of a simple command sits: past assignments, shell keywords and
 * wrappers (sudo, env, timeout 5, xargs ...) with their options.
 * @param {string[]} words @returns {number}
 */
function programIndex(words) {
  let i = 0;
  while (i < words.length) {
    const w = words[i] ?? "";
    if (isAssignment(w)) {
      i++;
    } else if (WRAPPERS.has(programName(w))) {
      i++;
      while (i < words.length) {
        const o = words[i] ?? "";
        if (!o.startsWith("-") && !/^\d+(\.\d+)?[smhd]?$/.test(o) && !isAssignment(o)) break;
        i++;
      }
    } else return i;
  }
  return i;
}

/** @param {string[]} flags @param {readonly string[]} names */
const hasFlag = (flags, names) => flags.some((f) => names.includes(f.split("=")[0] ?? f));

/** @param {string[]} flags @returns {boolean} a log-like git command prints patches */
function gitPatchFlag(flags) {
  return flags.some((f) => {
    const name = f.split("=")[0] ?? f;
    return (
      ["-p", "-u", "-m", "-c", "--cc", "--patch", "--patch-with-stat", "--patch-with-raw", "--unified"].includes(
        name,
      ) ||
      ["--word-diff", "--color-words", "--remerge-diff", "--diff-merges"].includes(name) ||
      /^-[UL]/.test(name)
    );
  });
}

/** @param {string} word @returns {boolean} a pathspec with magic (:!x, :^x, :(exclude)x, :/x) */
const isMagicPathspec = (word) => /^:[!^(/]/.test(word);

/** @param {string} word @returns {boolean} rev:path or :path, a blob */
const isBlobWord = (word) => !word.startsWith("-") && word.includes(":") && !isMagicPathspec(word);

/** @param {string} notation @returns {string} what a model file of it is, with its article ("an Event Storming model") */
function labelOf(notation) {
  const label =
    notation === "decision-tests" ? "decision test suite" : `${NOTATIONS[notation]?.label ?? notation} model`;
  // by the first letter: a label starts with a word, or with a letter spoken with a consonant (BPMN, DMN)
  return `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}`;
}

/** @param {string} notation @returns {string} where to go instead, for this notation */
function hintFor(notation) {
  switch (notation) {
    case "bpmn":
      return "Use the designIQ local tools: read it with get_outline, change it with edit_model (describe_operations lists the operations), check it with validate.";
    case "dmn":
      return "Use the designIQ local tools: read it with get_outline and try it with simulate_decision, analyze_decision and run_decision_tests; a person edits a decision in its modeler (open_decision_modeler).";
    case "decision-tests":
      return "Use the designIQ local tools: run_decision_tests shows its test cases; a person edits them in the decision's modeler (open_decision_modeler).";
    case "wardley":
    case "event-storming":
      return 'Use the designIQ local tools: read it with get_outline (view "element" shows one element\'s own line, the exact find for edit_text), change it with edit_text, check it with validate.';
    case "markdown":
      return 'Use get_outline (view "section", one section per call) or a Read with offset and limit, change it with Edit or edit_text, check it with validate.';
    case "board":
      return "Use the designIQ local tools: read it with get_outline, check it with validate; designIQ has no editor for a board yet.";
    default: {
      const tool = NOTATIONS[notation]?.openTool;
      return `Use the designIQ local tools: read it with get_outline, check it with validate; a person edits it in its modeler${tool ? ` (${tool})` : ""}.`;
    }
  }
}

const reasons = {
  /** @param {string} action @param {ModelHit} hit */
  model: (action, hit) =>
    `designIQ blocked ${action} on ${hit.path}: it is ${labelOf(hit.notation)} in the designIQ content repository ` +
    `${hit.repo.root}, and a model file's text must not flow through the conversation. ${hintFor(hit.notation)}` +
    `${action === "Write" ? " create_model makes a new model from a template." : ""} ${RULE}`,
  /** @param {ModelHit} hit */
  markdownRead: (hit) =>
    `designIQ blocked Read on ${hit.path}: this Markdown model of the designIQ content repository ${hit.repo.root} ` +
    `is over 16 KB. Read it in ranges (a Read with offset and limit), or one section at a time with get_outline ` +
    `(view "section").`,
  /** @param {ModelHit} hit */
  markdownWrite: (hit) =>
    `designIQ blocked Write over ${hit.path}: it is a Markdown model of the designIQ content repository ` +
    `${hit.repo.root}. Change it with Edit or edit_text instead of rewriting it whole.`,
  /** @param {FolderHit} where @param {string} what */
  folder: (where, what) =>
    `designIQ blocked ${what}: it reads the models folder ${where.repo.modelsRel} of the designIQ content ` +
    `repository ${where.repo.root}. Search a folder outside it, or pass a glob or type that leaves out the model ` +
    `extensions (${PROTECTED_SUFFIXES.join(", ")}); search the models with get_outline (view "find"). ${RULE}`,
  /** @param {ModelHit} hit */
  bashModel: (hit) =>
    `designIQ blocked this command: it names ${hit.path}, ${labelOf(hit.notation)} in the designIQ content ` +
    `repository ${hit.repo.root}. ${hintFor(hit.notation)} ${RULE}`,
  /** @param {Repo} repo */
  bashFolder: (repo) =>
    `designIQ blocked this command: it names the models folder ${repo.modelsRel} of the designIQ content ` +
    `repository ${repo.root}. Use the designIQ local tools: list_models lists the models, get_outline reads one, ` +
    `validate checks them. ${RULE}`,
  /** @param {string} sub @param {Repo} repo */
  git: (sub, repo) =>
    `designIQ blocked git ${sub}: it would print the text of model files in the designIQ content repository ` +
    `${repo.root}. ${
      sub === "grep"
        ? "Use git grep -l (names only), or pass"
        : GIT_STAT_SUBS.has(sub) || sub === "stash"
          ? `Use git ${sub} --stat, --name-only or --name-status, or pass`
          : "Pass"
    } a pathspec that leaves out the models folder ${repo.modelsRel}; get_outline and validate (designIQ local) ` +
    `show what a model holds. ${RULE}`,
  /** @param {Repo} repo */
  validator: (repo) =>
    `designIQ blocked the validator on the designIQ content repository ${repo.root}: its messages can quote model ` +
    `text. Use the validate tool of designIQ local, or run the validator with ${VALIDATOR_SAFE_FLAG}.`,
  /** @param {string} uri */
  resource: (uri) =>
    `designIQ blocked reading ${uri}: designIQ's widget resources are for the app that renders the modeler, not for ` +
    `the conversation. To show a model, call its open_* tool (designIQ local).`,
  key: () =>
    "designIQ blocked access to the designIQ widget key: it belongs to the designIQ local server and its modeler " +
    "widgets only.",
  /** @param {string} p */
  logs: (p) =>
    `designIQ blocked access to ${p}: host logs can hold the designIQ modelers' traffic, model text included. For ` +
    `diagnostics, call whereami (designIQ local).`,
};

class Guard {
  /** @param {string} cwd the session's working directory @param {NodeJS.ProcessEnv} env */
  constructor(cwd, env) {
    this.cwd = cwd;
    this.env = env;
    let home = "";
    try {
      home = homedir();
    } catch {
      /* no home: only the filesystem root caps the search */
    }
    this.home = home;
    /** @type {Map<string, Repo | null>} */
    this.repos = new Map();
    /** @type {Map<string, string | null>} */
    this.reals = new Map();
    /** @type {Repo[] | undefined} */
    this.session = undefined;
    /** @type {Repo[]} repositories found below a folder (reposBelow), known from then on */
    this.nested = [];
    /** @type {Map<string, Repo[]>} */
    this.below = new Map();
  }

  /** @param {string} p @returns {string} ~, $HOME and ${HOME} at the start spelled out */
  expandHome(p) {
    const home = this.home;
    if (!home) return p;
    if (p === "~" || p === "$HOME" || p === "${HOME}") return home;
    const m = /^(~|\$HOME|\$\{HOME\})[\\/]/.exec(p);
    return m ? join(home, p.slice(m[0].length)) : p;
  }

  /** @param {string} p @param {string} base */
  abs(p, base) {
    return resolve(base, this.expandHome(p));
  }

  /**
   * A folder no content repository may sit at: $HOME, a folder above it, a filesystem
   * root (docs/local-designiq-design.md#folder-detection, the ceiling).
   * @param {string} dir
   */
  refused(dir) {
    if (dirname(dir) === dir) return true;
    return this.home !== "" && within(dir, this.home) !== undefined;
  }

  /**
   * The content repository `start` lies in: the nearest folder upward with a
   * designiq.yml or bpmiq.yml, stopping below $HOME (below the root outside $HOME).
   * @param {string} start @returns {Repo | null}
   */
  findRepo(start) {
    /** @type {string[]} */
    const seen = [];
    let dir = start;
    /** @type {Repo | null} */
    let found = null;
    for (let depth = 0; depth < 256; depth++) {
      const known = this.repos.get(dir);
      if (known !== undefined) {
        found = known;
        break;
      }
      if (this.refused(dir)) break;
      seen.push(dir);
      const file = CONFIG_FILES.find((name) => statOf(join(dir, name))?.isFile());
      if (file) {
        found = makeRepo(dir, file, (p) => this.real(p));
        break;
      }
      dir = dirname(dir);
    }
    for (const d of seen) this.repos.set(d, found);
    return found;
  }

  /** @returns {Repo[]} the repositories of the session's folder and project folder */
  sessionRepos() {
    if (!this.session) {
      /** @type {Repo[]} */
      const list = [];
      for (const d of [this.cwd, this.env.CLAUDE_PROJECT_DIR]) {
        if (typeof d !== "string" || !isAbsolute(d)) continue;
        const repo = this.findRepo(resolve(d));
        if (repo && !list.includes(repo)) list.push(repo);
      }
      this.session = list;
    }
    return this.session;
  }

  /**
   * The real path of `p`, through its nearest existing folder when `p` is missing.
   * @param {string} p @returns {string | undefined}
   */
  real(p) {
    const cached = this.reals.get(p);
    if (cached !== undefined) return cached ?? undefined;
    /** @type {string | undefined} */
    let out;
    try {
      out = realpathSync.native(p);
    } catch {
      const parent = dirname(p);
      const r = parent === p ? undefined : this.real(parent);
      out = r === undefined ? undefined : join(r, basename(p));
    }
    this.reals.set(p, out ?? null);
    return out;
  }

  /** @param {string} p @returns {string[]} p, and its real path when that differs */
  variants(p) {
    const r = this.real(p);
    return r !== undefined && fold(r) !== fold(p) ? [p, r] : [p];
  }

  /** @param {string} p @returns {Repo[]} the repository of `p`, the session's and those found below a folder */
  reposFor(p) {
    const own = this.findRepo(p);
    const list = own ? [own] : [];
    for (const r of [...this.sessionRepos(), ...this.nested]) if (!list.includes(r)) list.push(r);
    return list;
  }

  /**
   * The content repositories in the folders below `dir` (`dir` itself is the upward
   * search's): up to BELOW_DEPTH levels down, hidden and node_modules folders
   * skipped, at most BELOW_MAX folders looked at. Each one found is known from then
   * on (reposFor), so folder() calls `dir` a folder above it. `ownGit`: a folder with
   * a .git of its own is another git repository, whose files a git command run here
   * does not show, and is not entered.
   * @param {string} dir @param {boolean} [ownGit] @returns {Repo[]}
   */
  reposBelow(dir, ownGit = false) {
    const key = `${ownGit ? "git" : "all"}:${dir}`;
    const cached = this.below.get(key);
    if (cached) return cached;
    /** @type {Repo[]} */
    const found = [];
    let budget = BELOW_MAX;
    /** @param {string} folder @param {number} depth */
    const walk = (folder, depth) => {
      let entries;
      try {
        entries = readdirSync(folder, { withFileTypes: true });
      } catch {
        return;
      }
      if (depth > 0) {
        if (ownGit && entries.some((e) => e.name === ".git")) return;
        const file = CONFIG_FILES.find((name) => entries.some((e) => e.name === name && e.isFile()));
        if (file && !this.refused(folder)) {
          let repo = this.repos.get(folder);
          if (!repo) {
            repo = makeRepo(folder, file, (p) => this.real(p));
            this.repos.set(folder, repo);
          }
          found.push(repo);
          if (!this.nested.includes(repo)) this.nested.push(repo);
          return;
        }
      }
      if (depth >= BELOW_DEPTH) return;
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
        if (budget-- <= 0) return;
        walk(join(folder, e.name), depth + 1);
      }
    };
    walk(dir, 0);
    this.below.set(key, found);
    return found;
  }

  /**
   * `abs` lies in a models folder or above one; for a folder in no content repository
   * that holds one below it, that one.
   * @param {string} abs @returns {FolderHit | undefined}
   */
  folderOrAbove(abs) {
    const where = this.folder(abs);
    if (where || !statOf(abs)?.isDirectory()) return where;
    const below = this.reposBelow(abs)[0];
    return below ? { repo: below, where: "above" } : undefined;
  }

  /**
   * The working tree a git command run in `dir` shows: the nearest folder upward
   * with a .git (a folder, or the file of a worktree or submodule).
   * @param {string} dir @returns {string | undefined}
   */
  gitTop(dir) {
    let d = dir;
    for (let depth = 0; depth < 256; depth++) {
      if (statOf(join(d, ".git"))) return d;
      const parent = dirname(d);
      if (parent === d) return undefined;
      d = parent;
    }
    return undefined;
  }

  /** @param {string} abs @returns {ModelHit | undefined} `abs` is a model file */
  modelFile(abs) {
    for (const p of this.variants(abs)) {
      for (const repo of this.reposFor(p)) {
        const rest = inModels(repo, p);
        if (!rest || skipped(rest)) continue;
        const parts = rest.split(sep);
        const name = parts[parts.length - 1] ?? "";
        const path = repo.modelsRel === "." ? parts.join("/") : `${repo.modelsRel}/${parts.join("/")}`;
        const notation = notationOf(name);
        if (notation) return { repo, path, notation };
        if (name.toLowerCase().endsWith(DECISION_TESTS)) {
          const stem = name.slice(0, -DECISION_TESTS.length);
          if (stem !== "" && statOf(join(dirname(p), `${stem}.dmn`))?.isFile()) {
            return { repo, path, notation: "decision-tests" };
          }
        }
      }
    }
    return undefined;
  }

  /** @param {string} abs @returns {FolderHit | undefined} `abs` lies in a models folder, or above one */
  folder(abs) {
    for (const p of this.variants(abs)) {
      for (const repo of this.reposFor(p)) {
        const rest = inModels(repo, p);
        if (rest !== undefined && !skipped(rest)) return { repo, where: "models" };
        if (isAbove(repo, p)) return { repo, where: "above" };
      }
    }
    return undefined;
  }

  /** @param {string} abs @returns {string | undefined} a reason when `abs` is the widget key or a host log */
  privatePath(abs) {
    const logs = [
      join(this.home, "Library", "Logs", "Claude"),
      join(this.home, "AppData", "Roaming", "Claude", "logs"),
    ];
    if (this.env.APPDATA) logs.push(join(this.env.APPDATA, "Claude", "logs"));
    for (const p of this.variants(abs)) {
      if (fold(basename(p)).startsWith(KEY_FILE)) return reasons.key();
      if (fold(p).split(/[\\/]/).includes("claude-cli-nodejs")) return reasons.logs(p);
      if (this.home && logs.some((dir) => within(dir, p) !== undefined)) return reasons.logs(p);
    }
    return undefined;
  }

  /**
   * A folder a search would find the widget key in: one holding it, or the installed
   * designIQ local package.
   * @param {string} abs @returns {string | undefined}
   */
  keyFolder(abs) {
    const parts = fold(abs).split(/[\\/]/);
    const inPackage = parts.some((s, i) => s === "@miragon" && parts[i + 1] === "design-iq-local");
    return inPackage || statOf(join(abs, KEY_FILE)) ? reasons.key() : undefined;
  }

  /**
   * The decision for one tool call: a deny reason, or undefined for no decision.
   * @param {string} tool @param {Json} input @returns {string | undefined}
   */
  decide(tool, input) {
    switch (tool) {
      case "Read":
        return this.read(input);
      case "Edit":
      case "MultiEdit":
      case "Write":
      case "NotebookEdit":
        return this.write(tool, input);
      case "Grep":
        return this.grep(input);
      case "Bash":
      case "PowerShell":
      case "Monitor":
        // Monitor runs its command in Bash's shell and streams each line it prints into the conversation
        return this.command(str(input.command), this.cwd, 0);
      case "ReadMcpResourceTool": {
        const uri = str(input.uri);
        return uri.toLowerCase().startsWith("ui://designiq") ? reasons.resource(uri) : undefined;
      }
      default:
        return undefined;
    }
  }

  /** @param {Json} input */
  read(input) {
    const file = str(input.file_path);
    if (file === "") return undefined;
    const abs = this.abs(file, this.cwd);
    const priv = this.privatePath(abs);
    if (priv) return priv;
    const hit = this.modelFile(abs);
    if (!hit) return undefined;
    if (hit.notation !== "markdown") return reasons.model("Read", hit);
    if (input.offset != null || input.limit != null) return undefined;
    return (statOf(abs)?.size ?? 0) > MARKDOWN_READ_LIMIT ? reasons.markdownRead(hit) : undefined;
  }

  /** @param {string} tool Edit, MultiEdit, Write or NotebookEdit @param {Json} input */
  write(tool, input) {
    const file = str(tool === "NotebookEdit" ? input.notebook_path : input.file_path);
    if (file === "") return undefined;
    const abs = this.abs(file, this.cwd);
    const priv = this.privatePath(abs);
    if (priv) return priv;
    const hit = this.modelFile(abs);
    if (!hit) return undefined;
    if (hit.notation !== "markdown" || tool === "NotebookEdit") return reasons.model(tool, hit);
    if (tool === "Write" && statOf(abs)) return reasons.markdownWrite(hit);
    return undefined;
  }

  /** @param {Json} input */
  grep(input) {
    const mode = str(input.output_mode) || "files_with_matches";
    const abs = this.abs(str(input.path) || ".", this.cwd);
    const stat = statOf(abs);
    const priv = this.privatePath(abs) ?? (stat?.isDirectory() ? this.keyFolder(abs) : undefined);
    if (priv) return priv;
    if (mode === "files_with_matches") return undefined;
    const hit = this.modelFile(abs);
    if (hit) return reasons.model("Grep", hit);
    if (!stat?.isDirectory()) return undefined;
    if (globLeavesOut(str(input.glob)) || typeLeavesOut(str(input.type))) return undefined;
    const where = this.folderOrAbove(abs);
    if (!where) return undefined;
    return reasons.folder(where, `Grep with output_mode "${mode}"`);
  }

  /**
   * A Bash (or PowerShell) command, simple command by simple command; a cd moves the
   * folder the later ones are read against.
   * @param {string} command @param {string} cwd @param {number} depth @returns {string | undefined}
   */
  command(command, cwd, depth) {
    let here = cwd;
    for (const segment of splitCommand(command)) {
      const reason = this.segment(segment, here, depth);
      if (reason) return reason;
      here = this.nextCwd(segment.words, here);
    }
    return undefined;
  }

  /** @param {string[]} words @param {string} cwd */
  nextCwd(words, cwd) {
    const at = programIndex(words);
    const program = words[at];
    if (program !== "cd" && program !== "pushd") return cwd;
    const arg = words.slice(at + 1).find((w) => !w.startsWith("-"));
    if (arg === undefined) return this.home || cwd;
    const target = this.expandHome(arg);
    return isPattern(target) ? cwd : resolve(cwd, target);
  }

  /**
   * One simple command.
   * @param {Segment} segment @param {string} cwd @param {number} depth @returns {string | undefined}
   */
  segment({ words, heredocs, input }, cwd, depth) {
    const at = programIndex(words);
    const program = programName(words[at] ?? "");
    const args = words.slice(at + 1);
    // what a pipe feeds a shell or an interpreter is code too: echo '...' | python3, cat <<EOF | bash
    const fed = input ? [...printed(input), ...input.heredocs] : [];
    for (const word of words) {
      for (const c of candidates(word)) {
        const reason = this.privateWord(c, cwd);
        if (reason) return reason;
      }
    }
    if (words.some((w) => VALIDATOR_WORD.test(w))) {
      const reason = this.validator(words, cwd);
      if (reason) return reason;
    }
    if (program === "git") {
      const verdict = this.git(args, cwd);
      if (verdict.handled) return verdict.reason;
    }
    for (const word of words) {
      for (const c of candidates(word)) {
        const reason = this.pathWord(c, cwd);
        if (reason) return reason;
      }
    }
    if (SHELLS.has(program) && depth < 3) {
      const i = args.indexOf("-c");
      const code = i >= 0 ? args[i + 1] : undefined;
      // a shell runs its -c string, or the here-document, here-string or pipe it reads, as commands
      for (const script of code === undefined ? [...heredocs, ...fed] : [code]) {
        const reason = this.command(script, cwd, depth + 1);
        if (reason) return reason;
      }
    }
    if (program === "eval" && depth < 3) return this.command(args.join(" "), cwd, depth + 1);
    if (INTERPRETERS.has(program)) {
      const inline = args.flatMap((a, i) =>
        CODE_FLAGS.has(a) && args[i + 1] !== undefined ? [args[i + 1] ?? ""] : [],
      );
      for (const code of [...inline, ...heredocs, ...fed]) {
        const reason = this.inlineCode(code, cwd);
        if (reason) return reason;
      }
    }
    if (program === "find" && args.some((a) => FIND_EXEC.has(a))) return this.find(args, cwd);
    // find ... | xargs cat: xargs runs the command on every file find names
    if (input && words.slice(0, at).some((w) => programName(w) === "xargs")) {
      const from = programIndex(input.words);
      if (programName(input.words[from] ?? "") === "find") return this.find(input.words.slice(from + 1), cwd);
    }
    if (GREPS.has(program) || SEARCHERS.has(program)) return this.search(program, args, cwd);
    return undefined;
  }

  /**
   * A find that runs a command on what it finds (-exec, -ok, or a pipe into xargs)
   * reads every file it finds: denied over the models folder or a folder above it,
   * unless its expression looks for folders only or for names no model has (parseFind).
   * @param {string[]} args the words after "find" @param {string} cwd
   */
  find(args, cwd) {
    const { starts, leavesOut } = parseFind(args);
    if (leavesOut) return undefined;
    for (const start of starts.length > 0 ? starts : ["."]) {
      const where = this.folderOrAbove(this.abs(start, cwd));
      if (where) return reasons.folder(where, "this find");
    }
    return undefined;
  }

  /** @param {string} word @param {string} cwd @returns {string | undefined} */
  privateWord(word, cwd) {
    const w = this.expandHome(word);
    if (w.toLowerCase().includes(KEY_FILE.slice(1))) return reasons.key();
    if (!isPattern(w)) return this.privatePath(resolve(cwd, w));
    const first = w.search(PATTERN_CHARS);
    const slash = Math.max(w.lastIndexOf("/", first), w.lastIndexOf("\\", first));
    return slash > 0 ? this.privatePath(resolve(cwd, w.slice(0, slash))) : undefined;
  }

  /**
   * A word that names a model file or the models folder; a pattern by the folder its
   * literal start names and by what its end can match.
   * @param {string} word @param {string} cwd @returns {string | undefined}
   */
  pathWord(word, cwd) {
    const w = this.expandHome(word);
    if (!isPattern(w)) {
      const abs = resolve(cwd, w);
      const hit = this.modelFile(abs);
      if (hit) return reasons.bashModel(hit);
      const where = this.folder(abs);
      if (where?.where !== "models") return undefined;
      const isFolderItself = fold(abs) === fold(where.repo.models) || fold(abs) === fold(where.repo.modelsReal ?? "");
      return isFolderItself || statOf(abs)?.isDirectory() ? reasons.bashFolder(where.repo) : undefined;
    }
    for (const alt of expandBraces(w)) {
      const first = alt.search(PATTERN_CHARS);
      const literal = first < 0 ? alt : alt.slice(0, first);
      const slash = Math.max(literal.lastIndexOf("/"), literal.lastIndexOf("\\"));
      const named = slash >= 0;
      const dir = named ? resolve(cwd, literal.slice(0, slash) || "/") : cwd;
      const where = this.folder(dir);
      if (!where) continue;
      // a last segment that ends in a wildcard (*.*, o*, *.b*) can end in any model extension; a
      // word that only ends in a brace or a variable ({print $1}, $FILE) is no such glob
      const tail = literalTail(alt);
      const open = tail === "" && /[*?[]/.test(alt);
      if (where.where === "models" && (named || open || couldNameModel(tail))) return reasons.bashFolder(where.repo);
      if (where.where === "above" && couldNameModel(tail)) return reasons.bashFolder(where.repo);
      // from above, */* and proc*/* reach the models folder's files: as deep as it lies, or deeper
      if (where.where === "above" && open && reachesModels(named ? alt.slice(slash + 1) : alt, dir, where.repo)) {
        return reasons.bashFolder(where.repo);
      }
    }
    return undefined;
  }

  /** @param {string} code inline code of an interpreter @param {string} cwd */
  inlineCode(code, cwd) {
    for (const match of code.matchAll(MODEL_PATH_IN_CODE)) {
      const hit = this.modelFile(this.abs(match[0], cwd));
      if (hit) return reasons.bashModel(hit);
    }
    return undefined;
  }

  /**
   * The validator: allowed with its sanitizing flag, or outside a content repository.
   * @param {string[]} words @param {string} cwd
   */
  validator(words, cwd) {
    if (words.some((w) => w === VALIDATOR_SAFE_FLAG || w.startsWith(`${VALIDATOR_SAFE_FLAG}=`))) return undefined;
    let root = cwd;
    const i = words.findIndex((w) => w === "--root" || w.startsWith("--root="));
    const given = i < 0 ? undefined : (words[i] ?? "").startsWith("--root=") ? (words[i] ?? "").slice(7) : words[i + 1];
    if (given) root = this.abs(given, cwd);
    const repo = this.findRepo(root);
    return repo ? reasons.validator(repo) : undefined;
  }

  /**
   * A recursive search (grep -r, rg, ag, ack) over the models folder or a folder above
   * it, unless its globs or types leave the model extensions out. A search that lists
   * names only (-l) is allowed, as Grep's files_with_matches is.
   * @param {string} program @param {string[]} args @param {string} cwd
   */
  search(program, args, cwd) {
    const grepLike = GREPS.has(program);
    let recursive = !grepLike;
    let namesOnly = false;
    let patternGiven = false;
    /** @type {string[]} */
    const globs = [];
    /** @type {string[]} */
    const types = [];
    /** @type {string[]} */
    const positional = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i] ?? "";
      if (a === "--") {
        positional.push(...args.slice(i + 1));
        break;
      }
      if (!a.startsWith("-") || a === "-") {
        positional.push(a);
        continue;
      }
      const eq = a.indexOf("=");
      let flag = eq > 0 ? a.slice(0, eq) : a;
      let value = eq > 0 ? a.slice(eq + 1) : undefined;
      if (!a.startsWith("--") && a.length > 2 && /^-[gtem]/.test(a) && !grepLike) {
        value = a.slice(2);
        flag = a.slice(0, 2);
      }
      const cluster = !a.startsWith("--") && /^-[A-Za-z]+$/.test(a) ? a.slice(1) : "";
      if (grepLike && (/[rR]/.test(cluster) || flag === "--recursive" || flag === "--dereference-recursive")) {
        recursive = true;
      }
      if (cluster.includes("l") || (grepLike && cluster.includes("L"))) namesOnly = true;
      if (["--files-with-matches", "--files-without-match", "--files"].includes(flag)) namesOnly = true;
      // in a cluster (-rne), only the last option may take the next word
      const last = cluster ? `-${cluster.slice(-1)}` : flag;
      if (["-e", "-f", "--regexp", "--file"].includes(last)) patternGiven = true;
      if (value === undefined && SEARCH_VALUE_FLAGS.has(last)) value = args[++i];
      if (value === undefined) continue;
      // -d recurse, -d=recurse, --directories recurse and --directories=recurse are -r
      if (grepLike && (last === "-d" || flag === "-d" || flag === "--directories") && value === "recurse") {
        recursive = true;
      }
      if (!grepLike && ["-g", "--glob", "--iglob"].includes(flag)) globs.push(value);
      if (!grepLike && ["-t", "--type"].includes(flag)) types.push(value);
      if (grepLike && flag === "--include") globs.push(value);
    }
    if (!recursive || namesOnly) return undefined;
    const positive = globs.filter((g) => !g.startsWith("!"));
    if (positive.length > 0 && positive.every(globLeavesOut)) return undefined;
    if (types.length > 0 && types.every(typeLeavesOut)) return undefined;
    const operands = patternGiven ? positional : positional.slice(1);
    const targets = operands.length > 0 ? operands.map((p) => this.abs(p, cwd)) : [cwd];
    for (const target of targets) {
      if (!statOf(target)?.isDirectory()) continue;
      const where = this.folderOrAbove(target);
      if (where) return reasons.folder(where, "this search");
    }
    return undefined;
  }

  /**
   * git: subcommands that print patches or blobs (diff, show, log -p, blame, grep,
   * cat-file -p, add -p ...) are denied in a content repository unless they print names
   * or stats only, or every pathspec leaves out the models folder. Subcommands that
   * print no file text are allowed whatever they name; any other one falls back to the
   * word rules.
   * @param {string[]} args the words after "git" @param {string} cwd
   * @returns {{ handled: boolean, reason?: string }}
   */
  git(args, cwd) {
    let dir = cwd;
    let i = 0;
    while (i < args.length) {
      const a = args[i] ?? "";
      if (a === "-C") {
        const v = args[i + 1];
        if (v !== undefined) dir = this.abs(v, dir);
        i += 2;
      } else if (["-c", "--git-dir", "--work-tree", "--namespace", "--config-env"].includes(a)) {
        i += 2;
      } else if (a.startsWith("-")) {
        i++;
      } else break;
    }
    const sub = args[i];
    if (sub === undefined) return { handled: true };
    const rest = args.slice(i + 1);
    const flags = rest.filter((a) => a.startsWith("-"));
    /** @type {"patch" | "cat-file" | "quiet" | "other"} */
    let mode;
    if (GIT_PATCH.has(sub)) mode = "patch";
    else if (GIT_LOG.has(sub)) mode = gitPatchFlag(flags) ? "patch" : "quiet";
    else if (sub === "stash") mode = hasFlag(flags, ["-p", "--patch"]) ? "patch" : "quiet";
    else if (GIT_HUNKS.has(sub)) {
      // add -i is interactive; commit -i means --include
      const hunks = ["-p", "--patch", "--interactive", ...(sub === "add" ? ["-i"] : [])];
      mode = hasFlag(flags, hunks) ? "patch" : "quiet";
    } else if (sub === "cat-file") mode = "cat-file";
    else if (GIT_QUIET.has(sub)) mode = "quiet";
    else mode = "other";
    if (mode === "other") return { handled: false };
    if (mode === "quiet") return { handled: true };
    let repo = this.findRepo(dir);
    /** the folder rev:path and :/ name paths from */
    let top = repo?.root ?? dir;
    /** the content repositories this command's working tree holds */
    let repos = repo ? [repo] : [];
    if (!repo) {
      // run above a content repository (a monorepo's root): the working tree may hold one below
      top = this.gitTop(dir) ?? dir;
      repos = this.reposBelow(top, true);
      // none below either: the word rules judge the paths it names
      if (repos.length === 0) return { handled: false };
      repo = repos[0] ?? null;
    }
    if (!repo) return { handled: false };
    const deny = { handled: true, reason: reasons.git(sub, repo) };

    const dd = rest.indexOf("--");
    const before = dd >= 0 ? rest.slice(0, dd) : rest;
    const after = dd >= 0 ? rest.slice(dd + 1) : [];
    const blobs = before.filter(isBlobWord);
    for (const blob of blobs) {
      if (this.blobIsModel(blob, dir, top)) return deny;
    }
    if (mode === "cat-file") {
      // --batch and --batch-command print every object they are given on stdin or by --batch-all-objects
      if (hasFlag(rest, ["--batch", "--batch-command"])) return deny;
      const printing = rest.some((a) => a === "-p" || a === "blob" || /^--(batch|textconv|filters)/.test(a));
      const objects = before.filter((a) => !a.startsWith("-") && !["blob", "tree", "commit", "tag"].includes(a));
      return printing && objects.some((o) => !isBlobWord(o)) ? deny : { handled: true };
    }
    const namesOnly =
      sub === "grep"
        ? hasFlag(flags, GIT_GREP_NAME_FLAGS)
        : (GIT_STAT_SUBS.has(sub) || sub === "stash") && hasFlag(flags, GIT_STAT_FLAGS) && !gitPatchFlag(flags);
    if (namesOnly) return { handled: true };

    /** @type {string[]} */
    const specs = [...after];
    let pattern = sub === "grep" && !hasFlag(flags, ["-e", "-f", "--regexp", "--file"]);
    /** @type {string[]} */
    const revisions = [];
    for (const a of before) {
      if (a.startsWith("-")) continue;
      if (isMagicPathspec(a)) specs.push(a);
      else if (pattern) pattern = false;
      else if (isBlobWord(a)) continue;
      else if (statOf(this.abs(a, dir))) specs.push(a);
      else revisions.push(a);
    }
    if (sub === "show" && blobs.length > 0 && revisions.length === 0 && specs.length === 0) return { handled: true };
    return this.pathspecsLeaveOut(specs, dir, top, repos) ? { handled: true } : deny;
  }

  /**
   * rev:path names a model file (the path read from the folder and from the top of the working tree).
   * @param {string} blob @param {string} dir @param {string} top
   */
  blobIsModel(blob, dir, top) {
    // :path and :0:path name the index's blob, rev:path a commit's
    const path = blob.startsWith(":") ? blob.replace(/^:(\d:)?/, "") : blob.slice(blob.indexOf(":") + 1);
    if (path === "") return false;
    const fromDir = path.startsWith("./") || path.startsWith("../");
    const starts = fromDir ? [dir] : [dir, top];
    return starts.some((base) => this.modelFile(resolve(base, path)) !== undefined);
  }

  /**
   * Every positive pathspec leaves out the models folders, or excludes cover them all.
   * @param {string[]} specs @param {string} dir @param {string} top the folder :/ names
   * @param {Repo[]} repos the content repositories of the working tree
   */
  pathspecsLeaveOut(specs, dir, top, repos) {
    /** @type {string[]} */
    const positives = [];
    /** @type {Set<Repo>} */
    const covered = new Set();
    for (const spec of specs) {
      const magic = /^:(?:\(([^)]*)\)|([!^/]))?(.*)$/.exec(spec);
      if (!spec.startsWith(":") || !magic) {
        positives.push(resolve(dir, spec));
        continue;
      }
      const words = (magic[1] ?? "").split(",");
      const exclude = magic[2] === "!" || magic[2] === "^" || words.includes("exclude");
      const fromTop = magic[2] === "/" || words.includes("top");
      const target = resolve(fromTop ? top : dir, magic[3] ?? "");
      if (!exclude) positives.push(target);
      else if (!isPattern(magic[3] ?? "")) {
        for (const r of repos) if (within(target, r.models) !== undefined) covered.add(r);
      }
    }
    if (repos.length > 0 && repos.every((r) => covered.has(r))) return true;
    if (positives.length === 0) return false;
    return positives.every((p) => this.specLeavesOut(p));
  }

  /** @param {string} abs a positive pathspec, absolute: no model file and no models folder below it */
  specLeavesOut(abs) {
    if (isPattern(abs)) {
      const first = abs.search(PATTERN_CHARS);
      const dir = dirname(abs.slice(0, first) + "x");
      if (!this.folder(dir)) return true;
      return expandBraces(abs).every((alt) => {
        const tail = literalTail(alt);
        return tail !== "" && !couldNameModel(tail);
      });
    }
    if (this.modelFile(abs)) return false;
    const where = this.folder(abs);
    if (!where) return true;
    if (where.where === "above") return false;
    const stat = statOf(abs);
    return stat !== undefined && !stat.isDirectory();
  }
}

/**
 * @param {string} root @param {string} file @param {(p: string) => string | undefined} real
 * @returns {Repo}
 */
function makeRepo(root, file, real) {
  const modelsRel = modelsFolderOf(root, file);
  const models = modelsRel === "." ? root : join(root, ...modelsRel.split("/"));
  const r = real(models);
  return { root, modelsRel, models, modelsReal: r !== undefined && fold(r) !== fold(models) ? r : undefined };
}

/** @param {Repo} repo @param {string} p @returns {string | undefined} */
function inModels(repo, p) {
  const rest = within(repo.models, p);
  if (rest !== undefined || !repo.modelsReal) return rest;
  return within(repo.modelsReal, p);
}

/**
 * A find's start folders and whether its expression keeps the model files out by
 * itself. The expression is read branch by branch (the parts -o separates): an entry
 * a branch selects is printed or handed to its action, so every branch has to look for
 * folders only (-type d) or have a name test that no model can match. A branch that
 * only prunes (no action of its own, an action elsewhere) selects nothing. A negated test (! or -not)
 * limits nothing, and an expression with parentheses or a comma is not judged.
 * @param {string[]} args the words after "find"
 * @returns {{ starts: string[], leavesOut: boolean }}
 */
function parseFind(args) {
  let i = 0;
  while (i < args.length && /^-[HLP]$|^-O\d$/.test(args[i] ?? "")) i++;
  if (args[i] === "-D") i += 2;
  /** @type {string[]} */
  const starts = [];
  for (; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a.startsWith("-") || a === "(" || a === "!" || a === ")") break;
    starts.push(a);
  }
  /** @type {string[][]} */
  const branches = [[]];
  let complex = false;
  for (let j = i; j < args.length; j++) {
    const a = args[j] ?? "";
    const branch = branches[branches.length - 1] ?? [];
    if (a === "-o" || a === "-or") branches.push([]);
    else if (a === "(" || a === ")" || a === ",") complex = true;
    else if (FIND_EXEC.has(a)) {
      // the command an action runs is no part of the expression: up to its ; or {} +
      branch.push(a);
      while (j + 1 < args.length && args[j + 1] !== ";" && !(args[j + 1] === "+" && args[j] === "{}")) j++;
      j++;
    } else branch.push(a);
  }
  // without an action anywhere, find prints every entry the whole expression is true for, a pruned one too
  const acts = branches.some((b) => b.some((a) => FIND_ACTIONS.has(a)));
  const prunes = (/** @type {string[]} */ b) => acts && b.includes("-prune") && !b.some((a) => FIND_ACTIONS.has(a));
  const leavesOut = !complex && branches.every((b) => prunes(b) || narrows(b));
  return { starts, leavesOut };
}

/**
 * One branch of a find's expression (its tests are all true for an entry it selects)
 * looks for folders only, or for names no model file has.
 * @param {string[]} branch
 */
function narrows(branch) {
  return branch.some((a, j) => {
    if (branch[j - 1] === "!" || branch[j - 1] === "-not") return false;
    if (a === "-type") return branch[j + 1] === "d";
    return FIND_NAME_TESTS.has(a) && branch[j + 1] !== undefined && globLeavesOut(branch[j + 1] ?? "");
  });
}

/**
 * What a command writes to a pipe when that is its own words: echo's and printf's arguments.
 * @param {Segment} segment @returns {string[]}
 */
function printed(segment) {
  const at = programIndex(segment.words);
  return PRINTERS.has(programName(segment.words[at] ?? "")) ? [segment.words.slice(at + 1).join(" ")] : [];
}

/**
 * A glob read from `dir`, a folder above the models folder, reaches the files in it:
 * it has a ** segment, or as many segments as the models folder lies deep plus one.
 * @param {string} glob the pattern below `dir` @param {string} dir @param {Repo} repo
 */
function reachesModels(glob, dir, repo) {
  const segments = glob.split(/[\\/]/).filter((s) => s !== "" && s !== ".");
  if (segments.some((s) => s.includes("**"))) return true;
  const rel = within(dir, repo.models) ?? (repo.modelsReal ? within(dir, repo.modelsReal) : undefined);
  if (rel === undefined) return false;
  return segments.length > rel.split(sep).filter((s) => s !== "").length;
}

/** @param {Repo} repo @param {string} p @returns {boolean} `p` is a folder above the models folder */
function isAbove(repo, p) {
  return Boolean(within(p, repo.models) || (repo.modelsReal && within(p, repo.modelsReal)));
}

/**
 * The fail-closed probe: does the call touch a content repository (the session's
 * folder, the project folder, the tool's path) or the widget key and the logs?
 * @param {unknown} input @returns {boolean}
 */
function insideContentRepo(input) {
  try {
    const rec = isRecord(input) ? input : {};
    const tool = isRecord(rec.tool_input) ? rec.tool_input : {};
    const cwd = typeof rec.cwd === "string" && isAbsolute(rec.cwd) ? rec.cwd : process.cwd();
    const guard = new Guard(cwd, process.env);
    for (const start of [
      cwd,
      process.env.CLAUDE_PROJECT_DIR,
      process.cwd(),
      tool.file_path,
      tool.notebook_path,
      tool.path,
    ]) {
      if (typeof start !== "string" || start === "") continue;
      const abs = guard.abs(start, cwd);
      if (guard.findRepo(abs) || guard.privatePath(abs)) return true;
    }
    // a session above a content repository (a monorepo's root) reaches it too
    return guard.reposBelow(cwd).length > 0;
  } catch {
    return true;
  }
}

/** @param {unknown} input */
function run(input) {
  try {
    if (process.env[FORCE_ERROR_ENV]) throw new Error(`${FORCE_ERROR_ENV} is set`);
    if (!isRecord(input)) throw new TypeError("the hook input is no JSON object");
    const cwd = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : process.cwd();
    const tool = isRecord(input.tool_input) ? input.tool_input : {};
    const reason = new Guard(cwd, process.env).decide(str(input.tool_name), tool);
    if (reason === undefined) return;
    const output = {
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
    };
    writeSync(1, `${JSON.stringify(output)}\n`);
  } catch (err) {
    if (!insideContentRepo(input)) return;
    const name = err instanceof Error ? err.name : "error";
    writeSync(
      2,
      `designIQ guard: an internal error (${name}) inside a designIQ content repository, so this call is blocked ` +
        "to keep model files out of the conversation. Use the designIQ local tools (list_models, get_outline, " +
        "validate, edit_text, edit_model).\n",
    );
    process.exitCode = 2;
  }
}

/** @returns {Promise<string>} the hook input */
async function readInput() {
  try {
    return readFileSync(0, "utf8");
  } catch (err) {
    if (!isRecord(err) || err.code !== "EAGAIN") return "";
    /** @type {Buffer[]} */
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString("utf8");
  }
}

if (process.argv[2] === "--tables") {
  // what the drift test compares with the registry; no hook input is read
  const tables = {
    notations: NOTATIONS,
    decisionTests: DECISION_TESTS,
    keyFile: KEY_FILE,
    validatorFlag: VALIDATOR_SAFE_FLAG,
  };
  writeSync(1, `${JSON.stringify(tables)}\n`);
} else {
  const raw = await readInput();
  /** @type {unknown} */
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    input = undefined;
  }
  run(input);
}
