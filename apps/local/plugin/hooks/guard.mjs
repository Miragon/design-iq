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
 * command over them, a program that reads, archives or copies every file below the
 * models folder or a folder above it (diff -r, tar, zip, rsync, cp -r, git clone ...)
 * unless its own exclude options leave the models folder out, git subcommands that
 * print patches or blobs of model files, the validator without its sanitizing flag,
 * designIQ's ui:// widget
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
 * project folder, and, for a search, a find, a recursive reader or a patch-printing git
 * command over a folder that lies in none, also in the folders below it (three levels, a bounded
 * number of folders): a session that sits above a content repository, a monorepo's
 * root, is no way around the rules.
 *
 * Zero dependencies, Node 20 and later: node: builtins only, no network, only stat,
 * realpath and folder-listing calls plus reading a designiq.yml, since an
 * account-installed plugin runs it before every matching tool call in every session. It embeds the notation
 * registry's extensions, the modeler tool names, the notations edit_model changes and the
 * name the user sees for the server; apps/local/test/guard-drift.test.ts holds them to
 * @designiq/notations, @designiq/mcp-kit/widgets, @designiq/model-engines/engines and
 * apps/local/src/domain/names.ts (`--tables`, which also prints the deny hint of every notation).
 * For the same reason it requires its builtins rather than importing them: an import of a
 * builtin builds that module's ES module facade at every start, and the facades of
 * node:process, node:fs and node:path took about 6 ms of each run (guard-latency.test.ts).
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Buffer } = /** @type {typeof import("node:buffer")} */ (require("node:buffer"));
const { readdirSync, readFileSync, realpathSync, statSync, writeSync } = /** @type {typeof import("node:fs")} */ (
  require("node:fs")
);
const { homedir } = /** @type {typeof import("node:os")} */ (require("node:os"));
const { basename, dirname, isAbsolute, join, posix, resolve, sep } = /** @type {typeof import("node:path")} */ (
  require("node:path")
);
const process = /** @type {typeof import("node:process")} */ (require("node:process"));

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
/**
 * @type {readonly string[]} the notations edit_model changes, embedded: BPMN and every
 * notation @designiq/model-engines/engines registers an engine for (EDIT_NOTATIONS)
 */
const EDIT_NOTATIONS = ["bpmn", "context-map", "board", "team-topology", "value-chain", "dmn"];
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
/** the name the user sees for the server, embedded: its serverInfo.title (apps/local/src/domain/names.ts) */
const SERVER_TITLE = "Miragon Design";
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
/**
 * @typedef {object} Wrapper a shell keyword or a program that runs the program after it
 * @property {string} [values] the letters of its options that take a value
 * @property {string} [longs] its long options that take a value
 * @property {number} [operands] the words it takes before the program (timeout's duration)
 * @property {boolean} [keyword] a shell keyword: no options
 */
/** @type {Readonly<Record<string, Wrapper>>} shell keywords and wrappers in front of the program a segment runs */
const WRAPPERS = {
  ...Object.fromEntries([..."! { do elif else if then until while".split(" ")].map((k) => [k, { keyword: true }])),
  builtin: {},
  busybox: {},
  caffeinate: { values: "tw" },
  chrt: { operands: 1 },
  command: {},
  doas: { values: "uC" },
  env: { values: "uCSP", longs: "--unset --chdir --split-string" },
  exec: { values: "a" },
  ionice: { values: "cnpPu", longs: "--class --classdata --pid --pgid --uid" },
  nice: { values: "n", longs: "--adjustment" },
  nohup: {},
  setsid: {},
  stdbuf: { values: "ioe", longs: "--input --output --error" },
  sudo: {
    values: "uUgCDhprtTR",
    longs: "--user --other-user --group --close-from --chdir --host --prompt --role --type --command-timeout --chroot",
  },
  taskset: { operands: 1 },
  time: { values: "fo", longs: "--format --output" },
  timeout: { values: "sk", longs: "--signal --kill-after", operands: 1 },
  unbuffer: {},
  xargs: {
    values: "aEIdLnPs",
    longs: "--arg-file --eof --delimiter --max-lines --max-args --max-procs --max-chars --process-slot-var",
  },
};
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

/** programs that read every file below a folder they are given (readerPlan) */
const DIFFS = setOf("diff colordiff");
const TARS = setOf("tar bsdtar gtar");
const SEVEN_ZIPS = setOf("7z 7za 7zr 7zz");
const COMPRESSORS = setOf("gzip pigz bzip2 xz zstd lz4");
/** the variables whose options a reader takes before its own words */
const ENV_OPTIONS = /** @type {Record<string, string[]>} */ ({
  tar: ["TAR_OPTIONS"],
  gtar: ["TAR_OPTIONS"],
  zip: ["ZIPOPT", "ZIP"],
  gzip: ["GZIP"],
  pigz: ["GZIP", "PIGZ"],
});
const READERS = new Set([
  ...DIFFS,
  ...TARS,
  ...SEVEN_ZIPS,
  ...COMPRESSORS,
  ...setOf("zip pax cpio rsync cp scp ditto"),
]);
/** diff's options whose value is the next word, and tar's, rsync's, zip's, git clone's */
const DIFF_VALUE_FLAGS = setOf(
  "--exclude --exclude-from --ignore-matching-lines --show-function-line --label --starting-file --from-file " +
    "--to-file --width --ifdef --line-format --old-line-format --new-line-format --unchanged-line-format " +
    "--old-group-format --new-group-format --unchanged-group-format --changed-group-format --tabsize --horizon-lines",
);
const TAR_VALUE_LETTERS = "fCTXbKLNgVHIF";
const TAR_VALUE_FLAGS = setOf(
  "--file --directory --files-from --exclude --exclude-from --exclude-tag --exclude-tag-under --exclude-tag-all " +
    "--exclude-ignore --exclude-ignore-recursive --transform --xform --use-compress-program --format --owner --group " +
    "--mode --mtime --newer --after-date --newer-mtime --label --blocking-factor --record-size --tape-length " +
    "--starting-file --info-script --new-volume-script --volno-file --rsh-command --index-file --listed-incremental " +
    "--checkpoint-action --suffix --to-command --strip-components --hole-detection --sparse-version --level " +
    "--pax-option --quoting-style --owner-map --group-map --warning --gid --uid --options --include --add-file",
);
const RSYNC_VALUE_FLAGS = setOf(
  "--rsh --rsync-path --filter --exclude --exclude-from --include --include-from --files-from --temp-dir " +
    "--partial-dir --backup-dir --suffix --chmod --chown --usermap --groupmap --block-size --compare-dest --copy-dest " +
    "--link-dest --log-file --log-file-format --out-format --password-file --bwlimit --max-size --min-size " +
    "--max-delete --max-alloc --timeout --contimeout --port --sockopts --protocol --iconv --checksum-choice " +
    "--compress-choice --compress-level --skip-compress --info --debug --remote-option --modify-window --address " +
    "--stop-after --stop-at --write-batch --only-write-batch --read-batch --outbuf --copy-as",
);
const ZIP_VALUE_FLAGS = setOf(
  "-b -n -t -tt -O -P -Z -s -lf -ds -I --temp-path --suffixes --from-date --before-date --output-file --out " +
    "--password --compression-method --split-size --logfile-path --dot-size",
);
const GIT_CLONE_VALUE_FLAGS = setOf(
  "--branch --origin --config --upload-pack --jobs --depth --reference --reference-if-able --separate-git-dir " +
    "--template --filter --shallow-since --shallow-exclude --server-option --bundle-uri --revision --ref-format",
);

/** GNU tar's long options: argp, like getopt_long, takes an unambiguous prefix of one (longName) */
const TAR_LONGS = setOf(
  "--absolute-names --acls --add-file --after-date --anchored --append --atime-preserve --auto-compress " +
    "--backup --blocking-factor --block-number --bzip2 --catenate --check-device --check-links --checkpoint " +
    "--checkpoint-action --clamp-mtime --compare --compress --concatenate --confirmation --create " +
    "--delay-directory-restore --delete --dereference --diff --directory --exclude --exclude-backups " +
    "--exclude-caches --exclude-caches-all --exclude-caches-under --exclude-from --exclude-ignore " +
    "--exclude-ignore-recursive --exclude-tag --exclude-tag-all --exclude-tag-under --exclude-vcs " +
    "--exclude-vcs-ignores --extract --file --files-from --force-local --format --full-time --get --group " +
    "--group-map --gunzip --gzip --hard-dereference --help --hole-detection --ignore-case " +
    "--ignore-command-error --ignore-failed-read --ignore-zeros --incremental --index-file --info-script " +
    "--interactive --keep-directory-symlink --keep-newer-files --keep-old-files --label --level --list " +
    "--listed-incremental --lzip --lzma --lzop --mode --mtime --multi-volume --newer --newer-mtime " +
    "--new-volume-script --no-acls --no-anchored --no-auto-compress --no-check-device " +
    "--no-delay-directory-restore --no-ignore-case --no-ignore-command-error --no-null --no-overwrite-dir " +
    "--no-quote-chars --no-recursion --no-same-owner --no-same-permissions --no-seek --no-selinux " +
    "--no-unquote --no-verbatim-files-from --no-wildcards --no-wildcards-match-slash --no-xattrs --null " +
    "--numeric-owner --occurrence --old-archive --one-file-system --one-top-level --overwrite --overwrite-dir " +
    "--owner --owner-map --pax-option --portability --posix --preserve-order --preserve-permissions " +
    "--quote-chars --quoting-style --read-full-records --record-size --recursion --recursive-unlink " +
    "--remove-files --restrict --rmt-command --rsh-command --same-order --same-owner --same-permissions " +
    "--seek --selinux --show-defaults --show-omitted-dirs --show-snapshot-field-ranges --show-stored-names " +
    "--show-transformed-names --skip-old-files --sort --sparse --sparse-version --starting-file " +
    "--strip-components --suffix --tape-length --test-label --to-command --to-stdout --totals --touch " +
    "--transform --uncompress --ungzip --unlink-first --unquote --update --usage --use-compress-program --utc " +
    "--verbatim-files-from --verbose --verify --version --volno-file --warning --wildcards " +
    "--wildcards-match-slash --xattrs --xattrs-exclude --xattrs-include --xform --xz --zstd",
);
/** ... and GNU cp's, diff's and gzip's */
const CP_LONGS = setOf(
  "--archive --attributes-only --backup --context --copy-contents --debug --dereference --force --help " +
    "--interactive --keep-directory-symlink --link --no-clobber --no-dereference --no-preserve " +
    "--no-target-directory --one-file-system --parents --preserve --recursive --reflink --remove-destination " +
    "--sparse --strip-trailing-slashes --suffix --symbolic-link --target-directory --update --verbose " +
    "--version",
);
/** ln's long options, which it takes by any unique prefix (getopt_long) */
const LN_LONGS = setOf(
  "--backup --directory --force --help --interactive --logical --no-dereference --no-target-directory --physical " +
    "--relative --suffix --symbolic --target-directory --verbose --version",
);
const DIFF_LONGS = setOf(
  "--brief --color --context --ed --exclude --exclude-from --expand-tabs --from-file --help --horizon-lines " +
    "--ifdef --ignore-all-space --ignore-blank-lines --ignore-case --ignore-file-name-case " +
    "--ignore-matching-lines --ignore-space-change --ignore-tab-expansion --ignore-trailing-space " +
    "--initial-tab --label --left-column --line-format --minimal --new-file --new-group-format " +
    "--new-line-format --no-dereference --no-ignore-file-name-case --normal --old-group-format " +
    "--old-line-format --paginate --palette --rcs --recursive --report-identical-files --show-c-function " +
    "--show-function-line --side-by-side --speed-large-files --starting-file --strip-trailing-cr " +
    "--suppress-blank-empty --suppress-common-lines --tabsize --text --to-file --unchanged-group-format " +
    "--unchanged-line-format --changed-group-format --unidirectional-new-file --unified --version --width",
);
const GZIP_LONGS = setOf(
  "--ascii --best --decompress --fast --force --help --keep --license --list --name --no-name --quiet " +
    "--recursive --rsyncable --silent --stdout --suffix --synchronous --test --to-stdout --uncompress " +
    "--verbose --version",
);

/** Info-ZIP zip's long options: it too takes an unambiguous prefix of one */
const ZIP_LONGS = setOf(
  "--adjust-sfx --archive-comment --before-date --compress-1 --compress-2 --compress-3 --compress-4 " +
    "--compress-5 --compress-6 --compress-7 --compress-8 --compress-9 --compression-method --copy " +
    "--copy-entries --delete --dif --difference-archive --display-bytes --display-counts --display-dots " +
    "--display-globaldots --display-usize --display-volume --dos-names --dot-size --encrypt --entry-comments " +
    "--exclude --fifo --filesync --fix --fixfix --force-descriptors --force-zip64 --freshen --from-crlf " +
    "--from-date --grow --help --include --junk-paths --junk-sfx --latest-time --license --log-append " +
    "--log-info --logfile-path --longopt --longoption --more-help --move --must-match --names-stdin " +
    "--no-dir-entries --no-wild --out --output-file --password --paths --quiet --recurse-paths " +
    "--recurse-patterns --regex --show-command --show-debug --show-files --show-just-unicode --show-options " +
    "--show-unicode --split-bell --split-pause --split-size --split-verbose --store --strip-extra --suffixes " +
    "--symlinks --temp-dir --temp-path --test --to-crlf --unicode --unzip-command --update --verbose " +
    "--version --wild-stop-dirs",
);

/** git fetch's, pull's and push's options whose value is the next word */
const GIT_TRANSFER_VALUE_FLAGS = setOf(
  "--depth --deepen --shallow-since --shallow-exclude --refmap --server-option --upload-pack --jobs " +
    "--negotiation-tip --filter --strategy --strategy-option --receive-pack --exec --push-option --repo",
);
/** git subcommands that print no file text, whatever paths they name */
const GIT_QUIET = setOf(
  "bisect branch check-attr check-ignore cherry-pick clean config describe fetch gc help init ls-files ls-remote " +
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
/**
 * @typedef {object} SourceHit a recursive reader's source that reaches a models folder
 * @property {Repo} repo
 * @property {string} source the folder it reads, absolute
 * @property {string} spelled the source as the command spells it
 * @property {string} rel the models folder below it, "/"-separated ("" when it lies in it)
 */
/** @typedef {Record<string, unknown>} Json */
/**
 * @typedef {{ cwd: string, old: string, stack: string[], env: Vars }} Shell where the shell is, was before,
 *   pushd's stack, and the variables the command set for what runs after
 * @typedef {Record<string, string | null>} Vars variables by name (null: unset)
 */

/** how many folders the shell may be in that the guard follows at once */
const MAX_SHELLS = 8;

/**
 * The variables after a simple command: an assignment alone, export, declare, typeset,
 * local and readonly set them (for the commands after it, a shell they run too); unset
 * and export -n take them back.
 * @param {string[]} words @param {Vars} env @returns {Vars}
 */
function setVars(words, env) {
  const at = words.findIndex((w) => !isAssignment(w));
  const program = at < 0 ? "" : words[at];
  if (at >= 0 && !["export", "declare", "typeset", "local", "readonly", "unset"].includes(program ?? "")) return env;
  const args = at < 0 ? words : words.slice(at + 1);
  const drop = program === "unset" || args.includes("-n");
  /** @type {Vars} */
  const out = { ...env };
  for (const a of args) {
    if (a.startsWith("-")) continue;
    const eq = a.indexOf("=");
    if (drop) out[eq < 0 ? a : a.slice(0, eq)] = null;
    else if (eq > 0) out[a.slice(0, eq)] = a.slice(eq + 1);
  }
  return out;
}

/** @param {string} word @returns {string} the word as the shell reads it back: plain, or in single quotes */
const shellQuote = (word) => (/^[\w./~@%+=:,-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

/**
 * The shell functions a command defines (name() { ... }, function name { ... }, a body in
 * parentheses too), by name: their bodies.
 * @param {string} cmd @returns {Map<string, string>}
 */
function functionsIn(cmd) {
  /** @type {Map<string, string>} */
  const out = new Map();
  const header =
    /(?:^|[\s;&|(){}])(?:function\s+([A-Za-z_][\w.:-]*)\s*(?:\(\s*\))?|([A-Za-z_][\w.:-]*)\s*\(\s*\))\s*([{(])/g;
  for (const m of cmd.matchAll(header)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = cmd[open] === "{" ? "}" : ")";
    let level = 0;
    let quote = "";
    let end = cmd.length;
    for (let i = open; i < cmd.length; i++) {
      const c = cmd[i];
      if (quote !== "") {
        if (c === quote) quote = "";
        else if (c === "\\" && quote === '"') i++;
      } else if (c === "'" || c === '"') quote = c;
      else if (c === "\\") i++;
      else if (c === cmd[open]) level++;
      else if (c === close && --level === 0) {
        end = i;
        break;
      }
    }
    out.set(m[1] ?? m[2] ?? "", cmd.slice(open + 1, end));
  }
  return out;
}

/**
 * A function's body with the words it is called with in place of "$@", $*, $1 and ${1}.
 * @param {string} body @param {string[]} args @returns {string}
 */
function withPositional(body, args) {
  const all = args.map(shellQuote).join(" ");
  return body.replace(/"\$[@*]"/g, all).replace(/\$(?:\{([1-9])\}|([1-9])|[@*])/g, (_m, a, b) => {
    const n = a ?? b;
    return n === undefined ? all : shellQuote(args[Number(n) - 1] ?? "");
  });
}

/** @param {Shell[]} states @returns {Shell[]} each one once, at most MAX_SHELLS */
function distinct(states) {
  /** @type {Map<string, Shell>} */
  const seen = new Map();
  for (const s of states) seen.set(JSON.stringify([s.cwd, s.old, s.stack, s.env]), s);
  return [...seen.values()].slice(0, MAX_SHELLS);
}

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
 * @property {number} [opens] the subshells ("(", "$(") that open right before it
 * @property {number} [closes] the subshells that close right after it
 * @property {boolean} [and] "&&" follows it: the next command runs only when it succeeds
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
  /** @type {Segment[][]} the commands of the process substitutions */
  const subs = [];
  /** @type {{ delimiter: string, tabs: boolean, expand: boolean, segment: Segment }[]} */
  let pending = [];
  /** @type {Segment} */
  let segment = { words: [], heredocs: [] };
  let cur = "";
  let inWord = false;
  /** subshells opened since the last command: the next one starts inside them */
  let opens = 0;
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
    if (segment.words.length > 0) {
      if (opens > 0) segment.opens = opens;
      opens = 0;
      segments.push(segment);
    }
    segment = { words: [], heredocs: [] };
  };
  const open = () => {
    endSegment();
    opens++;
  };
  const close = () => {
    endSegment();
    const last = segments[segments.length - 1];
    if (opens > 0) opens--;
    else if (last) last.closes = (last.closes ?? 0) + 1;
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
    } else if (c === "$" && cmd[i + 1] === "'") {
      // $'...': ANSI-C quoting, its escapes decoded
      const [text, end] = ansiC(cmd, i + 2);
      cur += text;
      i = end;
      inWord = true;
    } else if (c === "$" && cmd[i + 1] === '"') {
      // $"...": a translated string, read as "..."; the next character opens it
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
    } else if ((c === "<" || c === ">") && cmd[i + 1] === "(") {
      // <(cmd) and >(cmd): a file the command reads or writes (/dev/fd/63); what <(cmd) prints feeds it
      const close = closingParen(cmd, i + 1);
      const inner = splitCommand(cmd.slice(i + 2, close));
      subs.push(inner);
      const last = inner[inner.length - 1];
      if (c === "<" && last && !segment.input) segment.input = last;
      cur += "/dev/fd/63";
      inWord = true;
      i = close;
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
    } else if (c === "&" && cmd[i + 1] === "&") {
      const before = segments.length;
      endSegment();
      const last = segments[segments.length - 1];
      if (last && segments.length > before) last.and = true;
      i++;
    } else if (c === "(") {
      open();
    } else if (c === ")") {
      close();
    } else if (c === ";" || c === "&" || c === "`") {
      endSegment();
    } else if (c === "$" && cmd[i + 1] === "(") {
      open();
      i++;
    } else {
      cur += c;
      inWord = true;
    }
  }
  endSegment();
  for (const parsed of [...nested.map((inner) => splitCommand(inner)), ...subs]) {
    // a command substitution, and a process substitution, runs in a subshell of its own
    const first = parsed[0];
    const last = parsed[parsed.length - 1];
    if (first && last) {
      first.opens = (first.opens ?? 0) + 1;
      last.closes = (last.closes ?? 0) + 1;
    }
    segments.push(...parsed);
  }
  return segments;
}

/** the characters ANSI-C quoting ($'...') writes for an escaped letter */
const ANSI_ESCAPES = /** @type {Record<string, string>} */ ({
  a: "\x07",
  b: "\b",
  e: "\x1b",
  E: "\x1b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
});

/**
 * The text of a $'...' string from `from` (after its quote) and where its closing quote is.
 * @param {string} cmd @param {number} from @returns {[string, number]}
 */
function ansiC(cmd, from) {
  let out = "";
  let i = from;
  for (; i < cmd.length && cmd[i] !== "'"; i++) {
    const c = cmd[i] ?? "";
    if (c !== "\\" || i + 1 >= cmd.length) {
      out += c;
      continue;
    }
    const d = cmd[++i] ?? "";
    const code = /^(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/.exec(cmd.slice(i));
    if (code && (d === "x" || d === "u" || d === "U" || /[0-7]/.test(d))) {
      const n = Number.parseInt(code[1] ?? code[2] ?? code[3] ?? "", 16);
      out += String.fromCodePoint(code[4] === undefined ? Math.min(n, 0x10ffff) : Number.parseInt(code[4], 8));
      i += code[0].length - 1;
    } else if (d === "c" && i + 1 < cmd.length) {
      out += String.fromCharCode(cmd.charCodeAt(++i) & 0x1f);
    } else out += ANSI_ESCAPES[d] ?? d;
  }
  return [out, i];
}

/**
 * The code a shell runs from its arguments: with -c (alone or in a cluster: -lc, -ec), the first
 * word after its options (-o NAME, --rcfile FILE, a "--" that ends them); undefined without -c.
 * @param {string[]} args @returns {string | undefined}
 */
function shellCode(args) {
  let c = false;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === "--" || a === "-") {
      i++;
      break;
    }
    if (a === "--rcfile" || a === "--init-file") i++;
    else if (/^[-+][A-Za-z]+$/.test(a)) {
      if (a.startsWith("-") && a.includes("c")) c = true;
      // -o and -O (also last in a cluster) take the option's name as the next word
      if (/[oO]$/.test(a)) i++;
    } else if (!a.startsWith("--")) break;
  }
  return c ? args[i] : undefined;
}

/**
 * The simple commands a command runs: itself, or for a shell with -c the commands of its
 * code, with the words after it in place of $0, "$@", $1 ... ({} where find or xargs puts
 * the names it hands it).
 * @param {string[]} words @returns {string[][]}
 */
function shellRuns(words) {
  const at = programIndex(words);
  if (!SHELLS.has(programName(words[at] ?? ""))) return [words];
  const args = words.slice(at + 1);
  const code = shellCode(args);
  if (code === undefined) return [words];
  const rest = args.slice(args.indexOf(code) + 2);
  return splitCommand(withPositional(code, rest)).map((s) => s.words);
}

/** @param {string} w @returns {boolean} a file that is a pipe's or a here-document's text: -, /dev/stdin, /dev/fd/N */
const isStdin = (w) => w === "-" || /^\/dev\/(?:stdin|fd\/\d+)$/.test(w) || /^\/proc\/(?:self|\d+)\/fd\/\d+$/.test(w);

/** @param {string} w */
const isAssignment = (w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w);

/**
 * @typedef {object} Wrapping what runs in front of the program of a simple command
 * @property {number} at where the program sits
 * @property {string[]} chdir the folders env -C and sudo -D run it in, one after the other
 * @property {{ from: number, to: number, value: string }} [split] the string env -S splits into the program
 *   and its first words, and the words it takes up
 * @property {{ replace?: string }} [xargs] xargs runs it, with the string -I or -i replaces by each name
 */

/**
 * Where the program of a simple command sits: past assignments, shell keywords and
 * wrappers (sudo -u root, env -C dir, timeout -s KILL 5, xargs -I {} ...) with their options,
 * their values and the words they take before it.
 * @param {string[]} words @returns {Wrapping}
 */
function wrapping(words) {
  /** @type {Wrapping} */
  const out = { at: 0, chdir: [] };
  let i = 0;
  /** @param {string} name @param {string} flag @param {string | undefined} value @param {number} from */
  const note = (name, flag, value, from) => {
    if (name === "xargs" && /^(-I|-i|--replace)$/.test(flag)) (out.xargs ??= {}).replace = value || "{}";
    if (value === undefined) return;
    if ((name === "env" && (flag === "-C" || flag === "--chdir")) || (name === "sudo" && /^(-D|--chdir)$/.test(flag))) {
      out.chdir.push(value);
    }
    if (name === "env" && (flag === "-S" || flag === "--split-string")) out.split ??= { from, to: i + 1, value };
  };
  while (i < words.length) {
    const w = words[i] ?? "";
    if (isAssignment(w)) {
      i++;
      continue;
    }
    const name = programName(w);
    const spec = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined;
    if (!spec) break;
    if (name === "xargs") out.xargs ??= {};
    i++;
    let operands = spec.operands ?? 0;
    while (i < words.length && !spec.keyword) {
      const o = words[i] ?? "";
      const from = i;
      if (o === "--") {
        i++;
        break;
      }
      if (o.startsWith("--")) {
        const eq = o.indexOf("=");
        const flag = eq > 0 ? o.slice(0, eq) : o;
        const takes = eq < 0 && (spec.longs ?? "").split(" ").includes(flag);
        if (takes) i++;
        note(name, flag, eq > 0 ? o.slice(eq + 1) : takes ? words[i] : undefined, from);
        i++;
      } else if (o.startsWith("-") && o.length > 1) {
        // a cluster: its first letter that takes a value takes the rest of the word, or the next word
        const letters = o.slice(1);
        // xargs -i takes its replace string glued only (-i@), "{}" without one
        const optional = name === "xargs" ? letters.indexOf("i") : -1;
        if (optional >= 0) note(name, "-i", letters.slice(optional + 1), from);
        const k = [...letters].findIndex((l) => (spec.values ?? "").includes(l));
        if (k >= 0) {
          const glued = letters.slice(k + 1);
          if (glued === "") i++;
          note(name, `-${letters[k]}`, glued === "" ? words[i] : glued, from);
        }
        i++;
      } else if (isAssignment(o)) i++;
      else if (operands > 0) {
        operands--;
        i++;
      } else break;
    }
  }
  out.at = i;
  return out;
}

/** @param {string[]} words @returns {number} where the program of a simple command sits (wrapping) */
const programIndex = (words) => wrapping(words).at;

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
  // a decision also has its own tools to try a change with
  if (notation === "dmn" && EDIT_NOTATIONS.includes(notation)) {
    return `Use the ${SERVER_TITLE} tools: read it with get_outline, change it with edit_model (describe_operations lists the operations), try it with simulate_decision, analyze_decision and run_decision_tests, check it with validate.`;
  }
  if (EDIT_NOTATIONS.includes(notation)) {
    return `Use the ${SERVER_TITLE} tools: read it with get_outline, change it with edit_model (describe_operations lists the operations), check it with validate.`;
  }
  switch (notation) {
    case "dmn":
      return `Use the ${SERVER_TITLE} tools: read it with get_outline and try it with simulate_decision, analyze_decision and run_decision_tests; a person edits a decision in its modeler (open_decision_modeler).`;
    case "decision-tests":
      return `Use the ${SERVER_TITLE} tools: run_decision_tests shows its test cases; a person edits them in the decision's modeler (open_decision_modeler).`;
    case "wardley":
    case "event-storming":
      return `Use the ${SERVER_TITLE} tools: read it with get_outline (view "element" shows one element's own line, the exact find for edit_text), change it with edit_text, check it with validate.`;
    case "markdown":
      return 'Use get_outline (view "section", one section per call) or a Read with offset and limit, change it with Edit or edit_text, check it with validate.';
    default: {
      const tool = NOTATIONS[notation]?.openTool;
      return `Use the ${SERVER_TITLE} tools: read it with get_outline, check it with validate; a person edits it in its modeler${tool ? ` (${tool})` : ""}.`;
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
    `repository ${repo.root}. Use the ${SERVER_TITLE} tools: list_models lists the models, get_outline reads one, ` +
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
    } a pathspec that leaves out the models folder ${repo.modelsRel}; get_outline and validate (${SERVER_TITLE}) ` +
    `show what a model holds. ${RULE}`,
  /**
   * @param {ReaderPlan} plan @param {SourceHit} hit
   * @param {string | undefined} option how its own options leave the models folder out
   */
  reader: (plan, hit, option) =>
    `designIQ blocked this command: it ${plan.verb} every file below ${hit.source}, the model files in the models ` +
    `folder ${hit.repo.modelsRel} of the designIQ content repository ${hit.repo.root} included. ${
      option
        ? `Leave the models folder out ${option}, or name a folder that does not hold it.`
        : plan.verb === "copies" || plan.verb === "archives"
          ? "Name only folders that do not hold the models folder: a copy or an archive of a model file is read " +
            "past the guard."
          : "Name only folders that do not hold the models folder."
    }${plan.note ? ` ${plan.note}` : ""} list_models, get_outline and validate (${SERVER_TITLE}) show what the ` +
    `models hold. ${RULE}`,
  /** @param {ReaderPlan} plan @param {string} link @param {Repo} repo */
  link: (plan, link, repo) =>
    `designIQ blocked this command: it follows the symbolic link ${link}, which leads to the models folder ` +
    `${repo.modelsRel} of the designIQ content repository ${repo.root} or a folder above it, and so ${plan.verb} ` +
    `model files. Keep links as links (tar without -h, cp -P, rsync without -L, -k or --copy-unsafe-links, zip ` +
    `-y, 7z -snl, diff --no-dereference), or name a folder without such a link. list_models, get_outline and ` +
    `validate (${SERVER_TITLE}) show what the models hold. ${RULE}`,
  /** @param {ReaderPlan} plan @param {string} gitDir @param {Repo} repo */
  gitFolder: (plan, gitDir, repo) =>
    `designIQ blocked this command: it ${plan.verb} ${gitDir}, the git folder of the designIQ content repository ` +
    `${repo.root}. Its objects hold every model file ever committed, and git show in a copy prints them past the ` +
    `guard. Work in the repository itself: list_models, get_outline and validate (${SERVER_TITLE}) show what the ` +
    `models hold. ${RULE}`,
  /** @param {string} what @param {Repo} repo */
  gitCopy: (what, repo) =>
    `designIQ blocked ${what}: it copies the model files in the models folder ${repo.modelsRel} of the designIQ ` +
    `content repository ${repo.root} to where the guard does not know them, and a copy of a model file is read ` +
    `past the guard. Work in the repository itself: list_models, get_outline and validate (${SERVER_TITLE}) show ` +
    `what the models hold. ${RULE}`,
  /** @param {Repo} repo */
  validator: (repo) =>
    `designIQ blocked the validator on the designIQ content repository ${repo.root}: its messages can quote model ` +
    `text. Use the validate tool of ${SERVER_TITLE}, or run the validator with ${VALIDATOR_SAFE_FLAG}.`,
  /** @param {string} uri */
  resource: (uri) =>
    `designIQ blocked reading ${uri}: designIQ's widget resources are for the app that renders the modeler, not for ` +
    `the conversation. To show a model, call its open_* tool (${SERVER_TITLE}).`,
  key: () =>
    `designIQ blocked access to the designIQ widget key: it belongs to the ${SERVER_TITLE} server and its modeler ` +
    "widgets only.",
  /** @param {string} p */
  logs: (p) =>
    `designIQ blocked access to ${p}: host logs can hold the designIQ modelers' traffic, model text included. For ` +
    `diagnostics, call whereami (${SERVER_TITLE}).`,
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
    /** @type {Map<string, string>} the git remotes a command adds, by name, for a push or fetch later in it */
    this.remotes = new Map();
    /** @type {Map<string, { link: string, repo: Repo } | null>} the first link below a folder that leads to models */
    this.links = new Map();
    /** @type {Map<string, string>} the shell functions a command defines, by name: their bodies */
    this.functions = new Map();
    /** @type {Map<string, string>} the aliases a command defines, by name: what they stand for */
    this.aliases = new Map();
    /**
     * the folder the shell was in before (~-, $OLDPWD): the one a cd left, else the session's,
     * the likeliest guess for a shell the hook cannot see
     * @type {string}
     */
    this.oldpwd = cwd;
  }

  /**
   * A word's start as bash expands it: ~, $HOME and ${HOME}; ~+, $PWD and ${PWD} (the folder the
   * shell is in); ~-, $OLDPWD and ${OLDPWD} (the one it was in before, this.oldpwd).
   * @param {string} p @param {string} cwd the shell's folder @returns {string}
   */
  expand(p, cwd) {
    const m = /^(?:~[+-]?|\$(?:HOME|PWD|OLDPWD)|\$\{(?:HOME|PWD|OLDPWD)\})(?=$|[\\/])/.exec(p);
    if (!m) return p;
    const key = m[0].replace(/[${}]/g, "");
    const to = key === "~" || key === "HOME" ? this.home : key === "~+" || key === "PWD" ? cwd : this.oldpwd;
    return to ? to + p.slice(m[0].length) : p;
  }

  /** @param {string} p @param {string} base the folder it is read from @param {string} [cwd] the shell's folder */
  abs(p, base, cwd = base) {
    return resolve(base, this.expand(p, cwd));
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
   * ln -s: a relative target is read from the folder the link is made in (without -r), a
   * model file or a models folder there is denied as the word itself is.
   * @param {string[]} args the words after "ln" @param {string} cwd @returns {string | undefined}
   */
  lnTargets(args, cwd) {
    const p = parseOptions(args, "tS", setOf("--target-directory --suffix"), 0, LN_LONGS);
    if (!hasOption(p, ["-s", "--symbolic"]) || hasOption(p, ["-r", "--relative"])) return undefined;
    const words = p.operands.map((o) => o.word);
    const into = optionValues(p, ["-t", "--target-directory"]).at(-1)?.value;
    /** @type {string} the folder the links are made in */
    let dir = cwd;
    let targets = words;
    if (into !== undefined) dir = this.abs(into, cwd, cwd);
    else if (words.length >= 3) {
      dir = this.abs(words[words.length - 1] ?? ".", cwd, cwd);
      targets = words.slice(0, -1);
    } else if (words.length === 2) {
      const link = this.abs(words[1] ?? ".", cwd, cwd);
      const folder = !hasOption(p, ["-T", "--no-target-directory"]) && statOf(link)?.isDirectory();
      dir = folder ? link : dirname(link);
      targets = words.slice(0, 1);
    }
    for (const target of targets) {
      const reason = this.pathWord(target, dir);
      if (reason) return reason;
    }
    return undefined;
  }

  /**
   * The aliases an alias command defines and an unalias takes back, for the commands after it.
   * @param {string[]} words
   */
  noteAliases(words) {
    const at = programIndex(words);
    if (words[at] === "unalias") for (const name of words.slice(at + 1)) this.aliases.delete(name);
    if (words[at] !== "alias") return;
    for (const a of words.slice(at + 1)) {
      const eq = a.indexOf("=");
      if (eq > 0) this.aliases.set(a.slice(0, eq), a.slice(eq + 1));
    }
  }

  /**
   * The variables a program sees: the session's, those the command set before it, and the
   * assignments in front of it (env's too); env -i starts from none, env -u drops one.
   * @param {string[]} front the words in front of the program @param {Vars} shellEnv @returns {Vars}
   */
  varsOf(front, shellEnv) {
    /** @type {Vars} */
    let vars = {};
    for (const name of Object.values(ENV_OPTIONS).flat()) vars[name] = this.env[name] ?? null;
    vars = { ...vars, ...shellEnv };
    for (let k = 0; k < front.length; k++) {
      const w = front[k] ?? "";
      if (isAssignment(w)) vars[w.slice(0, w.indexOf("="))] = w.slice(w.indexOf("=") + 1);
      else if (w === "-i" || w === "--ignore-environment" || w === "-") vars = {};
      else if ((w === "-u" || w === "--unset") && front[k + 1] !== undefined) vars[front[++k] ?? ""] = null;
      else if (/^(?:-u|--unset=)./.test(w)) vars[w.replace(/^(?:-u|--unset=)/, "")] = null;
    }
    return vars;
  }

  /**
   * A Bash (or PowerShell) command, simple command by simple command, each read against
   * every folder the shell may be in by then: a cd moves it, one that may fail (its folder
   * is not there yet) leaves it where it was too, except for the commands an && after the cd
   * runs, a subshell's cd ends with the subshell, cd - and popd go back. The variables it
   * sets (export, an assignment alone) count for the commands after it, as cd does.
   * @param {string} command @param {string} cwd @param {number} depth
   * @param {Vars} [env] the variables the shell that runs it was handed
   * @returns {string | undefined}
   */
  command(command, cwd, depth, env = {}) {
    const before = this.oldpwd;
    /** @type {Shell[]} */
    let states = [{ cwd, old: this.oldpwd, stack: [], env }];
    /** @type {Shell[][]} the states at each open subshell */
    const saved = [];
    /** @type {Shell[]} where the shell stays when a cd fails, for after the && chain that follows it */
    let held = [];
    for (const [name, body] of functionsIn(command)) this.functions.set(name, body);
    try {
      for (const segment of splitCommand(command)) {
        for (let k = 0; k < (segment.opens ?? 0); k++) saved.push(states);
        for (const state of states) {
          this.oldpwd = state.old;
          const reason = this.segment(segment, state.cwd, depth, state.env);
          if (reason) return reason;
        }
        this.noteAliases(segment.words);
        /** @type {Shell[]} */
        const next = [];
        for (const state of states) {
          const { moved, failed } = this.cd(segment.words, { ...state, env: setVars(segment.words, state.env) });
          next.push(moved);
          if (failed) (segment.and ? held : next).push(failed);
        }
        states = distinct(segment.and ? next : [...next, ...held]);
        if (!segment.and) held = [];
        for (let k = 0; k < (segment.closes ?? 0); k++) states = saved.pop() ?? states;
      }
      return undefined;
    } finally {
      this.oldpwd = before;
    }
  }

  /**
   * Where a cd, pushd or popd takes the shell, and where it stays when that fails (its folder
   * is not there when the hook looks, maybe made by an earlier command).
   * @param {string[]} words @param {Shell} state @returns {{ moved: Shell, failed?: Shell }}
   */
  cd(words, state) {
    const at = programIndex(words);
    const program = words[at];
    if (program !== "cd" && program !== "pushd" && program !== "popd") return { moved: state };
    const args = words.slice(at + 1);
    let i = 0;
    while (i < args.length && /^-[LPe@n]+$/.test(args[i] ?? "")) i++;
    if (args[i] === "--") i++;
    const arg = args[i];
    if (program === "popd" || (program === "pushd" && arg === undefined)) {
      const top = state.stack[state.stack.length - 1];
      if (top === undefined || (arg !== undefined && program === "popd")) return { moved: state };
      const rest = state.stack.slice(0, -1);
      return {
        moved: { ...state, cwd: top, old: state.cwd, stack: program === "pushd" ? [...rest, state.cwd] : rest },
      };
    }
    if (program === "pushd" && /^[+-]\d+$/.test(arg ?? "")) return { moved: state };
    const target = arg === undefined ? this.home || state.cwd : arg === "-" ? state.old : this.expand(arg, state.cwd);
    if (isPattern(target)) return { moved: state };
    const dir = resolve(state.cwd, target);
    const stack = program === "pushd" ? [...state.stack, state.cwd] : state.stack;
    const moved = { ...state, cwd: dir, old: state.cwd, stack };
    return statOf(dir)?.isDirectory() ? { moved } : { moved, failed: state };
  }

  /**
   * One simple command.
   * @param {Segment} segment @param {string} shellCwd the folder the shell is in @param {number} depth
   * @param {Vars} [shellEnv] the variables the command set before it
   * @returns {string | undefined}
   */
  segment({ words: spelled, heredocs, input }, shellCwd, depth, shellEnv = {}) {
    let words = spelled;
    let wrap = wrapping(words);
    if (wrap.split) {
      // env -S 'tar czf x .': the string is the program and its first words
      const { from, to, value } = wrap.split;
      words = [...words.slice(0, from), ...(splitCommand(value)[0]?.words ?? []), ...words.slice(to)];
      wrap = wrapping(words);
    }
    const { at } = wrap;
    const program = programName(words[at] ?? "");
    const args = words.slice(at + 1);
    // env -C and sudo -D run the program in another folder; the wrapper's own words are read from the shell's
    const cwd = wrap.chdir.reduce((dir, d) => this.abs(d, dir, shellCwd), shellCwd);
    const baseOf = (/** @type {number} */ k) => (k > at ? cwd : shellCwd);
    // the variables the program sees: the session's, what the command set before, its own assignments (env's)
    const env = this.varsOf(words.slice(0, at), shellEnv);
    // a function or an alias the command defines runs what it names, with the words it is called with
    const name = words[at] ?? "";
    const defined = this.functions.get(name) ?? this.aliases.get(name);
    if (defined !== undefined && depth < 3) {
      const code = this.functions.has(name)
        ? withPositional(defined, args)
        : [defined, ...args.map(shellQuote)].join(" ");
      const reason = this.command(code, cwd, depth + 1, env);
      if (reason) return reason;
    }
    // what a pipe feeds a shell or an interpreter is code too: echo '...' | python3, cat <<EOF | bash
    const fed = input ? [...printed(input), ...input.heredocs] : [];
    for (const [k, word] of words.entries()) {
      for (const c of candidates(word)) {
        const reason = this.privateWord(c, baseOf(k));
        if (reason) return reason;
      }
    }
    if (words.some((w) => VALIDATOR_WORD.test(w))) {
      const reason = this.validator(words, cwd);
      if (reason) return reason;
    }
    if (program === "git") {
      // GIT_DIR=... and GIT_WORK_TREE=... in front of it (env's too) name the repository it reads
      const env = Object.fromEntries(
        words
          .slice(0, at)
          .flatMap((w) => (isAssignment(w) ? [[w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)]] : [])),
      );
      const verdict = this.git(args, cwd, env);
      if (verdict.handled) return verdict.reason;
    }
    const plan = READERS.has(program) ? readerPlan(program, args, env) : undefined;
    const patterns = plan?.patterns ?? (program === "find" ? findPatterns(args) : undefined);
    for (const [k, word] of words.entries()) {
      // an exclude option's pattern, or a find's name test, names what the program matches, not a path it reads
      if (patterns?.has(k - at - 1)) continue;
      for (const c of candidates(word)) {
        const reason = this.pathWord(c, baseOf(k));
        if (reason) return reason;
      }
    }
    for (const file of plan?.reads ?? []) {
      const reason = this.pathWord(file, cwd);
      if (reason) return reason;
    }
    if (program === "ln") {
      const reason = this.lnTargets(args, cwd);
      if (reason) return reason;
    }
    if ((SHELLS.has(program) || program === "." || program === "source") && depth < 3) {
      // a shell runs its -c string, or the here-document, here-string or pipe it reads, as commands;
      // . and source run a file, and the one that is the standard input reads them too
      const sourced = program === "." || program === "source";
      const code = sourced ? undefined : shellCode(args);
      const scripts = code !== undefined ? [code] : !sourced || isStdin(args[0] ?? "") ? [...heredocs, ...fed] : [];
      for (const script of scripts) {
        const reason = this.command(script, cwd, depth + 1, env);
        if (reason) return reason;
      }
    }
    if (program === "eval" && depth < 3) return this.command(args.join(" "), cwd, depth + 1, env);
    if (INTERPRETERS.has(program)) {
      const inline = args.flatMap((a, i) =>
        CODE_FLAGS.has(a) && args[i + 1] !== undefined ? [args[i + 1] ?? ""] : [],
      );
      for (const code of [...inline, ...heredocs, ...fed]) {
        const reason = this.inlineCode(code, cwd);
        if (reason) return reason;
      }
    }
    if (program === "find" && args.some((a) => FIND_EXEC.has(a))) return this.find(args, cwd, env);
    // find ... | xargs cat: xargs runs the command on every file find names
    if (input && words.slice(0, at).some((w) => programName(w) === "xargs")) {
      const from = programIndex(input.words);
      // the program gets the names find prints (a folder read whole by a recursive reader); a folder
      // it names itself is still read whole
      if (programName(input.words[from] ?? "") === "find") {
        const findArgs = input.words.slice(from + 1);
        // a shell's code gets the names as "$@" (the first as $0 when no word stands for it)
        const shell = plan ? [] : shellRuns([...words.slice(at), "{}", "{}"]).filter((r) => r[0] !== words[at]);
        return (
          this.find(findArgs, cwd, env) ??
          (plan ? (this.fedFolder(plan, findArgs, cwd) ?? this.reader(plan, cwd, undefined)) : undefined) ??
          this.findReaders(shell, findArgs, cwd, env)
        );
      }
    }
    // echo . | xargs tar czf x, xargs -I {} cp -r {} x <<< .: the names it hands the program are its words
    const names = stdinNames(heredocs, input);
    if (wrap.xargs && names) {
      const { replace } = wrap.xargs;
      const runs =
        replace === undefined ? [[...args, ...names]] : names.map((n) => args.map((a) => a.replaceAll(replace, n)));
      for (const name of names) {
        const reason = this.pathWord(name, cwd);
        if (reason) return reason;
      }
      for (const run of runs) {
        const each = READERS.has(program) ? readerPlan(program, run, env) : undefined;
        const reason = each && this.reader(each, cwd, undefined);
        if (reason) return reason;
      }
    }
    if (GREPS.has(program) || SEARCHERS.has(program)) return this.search(program, args, cwd);
    if (plan) return this.reader(plan, cwd, input, wrap.xargs ? undefined : names);
    return undefined;
  }

  /**
   * A find that runs a command on what it finds (-exec, -ok, or a pipe into xargs)
   * reads every file it finds: denied over the models folder or a folder above it,
   * unless its expression looks for folders only or for names no model has (parseFind).
   * @param {string[]} args the words after "find" @param {string} cwd
   * @param {Vars} [env] the variables the command it runs sees
   */
  find(args, cwd, env = {}) {
    const hit = this.findHit(args, cwd);
    if (hit) return reasons.folder({ repo: hit.repo, where: "above" }, "this find");
    return this.findReaders(findCommands(args).flatMap(shellRuns), args, cwd, env);
  }

  /**
   * The readers among the commands a find runs (-exec, xargs, a shell's code either runs) read
   * the words they are given, and each entry the find hands them ({}) whole.
   * @param {string[][]} commands @param {string[]} args the words after "find" @param {string} cwd
   * @param {Vars} env @returns {string | undefined}
   */
  findReaders(commands, args, cwd, env) {
    for (const command of commands) {
      const at = programIndex(command);
      const program = programName(command[at] ?? "");
      const plan = READERS.has(program) ? readerPlan(program, command.slice(at + 1), env) : undefined;
      if (!plan) continue;
      const own = { ...plan, sources: plan.sources.filter((s) => !s.word.includes("{}")) };
      const reason =
        this.reader(own, cwd, undefined) ??
        (plan.sources.length > own.sources.length ? this.fedFolder(plan, args, cwd) : undefined);
      if (reason) return reason;
    }
    return undefined;
  }

  /**
   * The start of a find that reaches the model files of a models folder its expression does not
   * leave out (within its -maxdepth), or a symbolic link below a start that leads to one, when
   * the find (-L) or the reader it feeds (`follows`) follows links.
   * @param {string[]} args the words after "find" @param {string} cwd @param {boolean} [follows]
   * @returns {SourceHit | undefined}
   */
  findHit(args, cwd, follows = false) {
    const { starts, leavesOut, excludes, maxdepth, follow } = parseFind(args);
    if (leavesOut) return undefined;
    for (const start of starts.length > 0 ? starts : ["."]) {
      const hit = this.sourceHit(start, cwd, excludes);
      // the files directly in the models folder lie one level below it
      const depth = hit && hit.rel !== "" ? hit.rel.split("/").length + 1 : 1;
      if (hit && depth <= maxdepth) return hit;
      // find -L walks on through a link, and a reader that follows links reads what one it is handed leads to
      const link = follow || follows ? this.linkFrom(start, cwd, cwd) : undefined;
      if (link) return { repo: link.repo, source: link.link, spelled: link.link, rel: "" };
    }
    return undefined;
  }

  /**
   * A folder a find prints (or hands its -exec) that a recursive reader reads whole with the
   * model files in it: its start or a folder on the way down to the models folder, the models
   * folder or one in it, unless the find prunes it first, every branch of its expression is
   * false for it (-type f, a name or path test, -maxdepth, -mindepth), or the reader's own
   * exclude options leave the models folder out.
   * @param {string[]} args the words after "find" @param {string} cwd @param {Exclusion[]} excludes
   * @returns {SourceHit | undefined}
   */
  findFolderHit(args, cwd, excludes) {
    const find = parseFind(args);
    const prints = (/** @type {{ path?: string, name?: string }} */ folder, /** @type {number} */ depth) =>
      depth >= find.mindepth &&
      depth <= find.maxdepth &&
      (find.complex || find.selecting.some((b) => selectsFolder(b, folder)));
    for (const start of find.starts.length > 0 ? find.starts : ["."]) {
      const reached = this.sourceHit(start, cwd, []);
      if (!reached) continue;
      if (isPattern(this.expand(start, cwd))) {
        // a glob's starts are folders the shell names on the way to the models folder, whatever their names
        if (find.maxdepth >= 0 && (find.complex || find.selecting.some((b) => selectsFolder(b, {})))) return reached;
        continue;
      }
      const top = start.replace(/(?<=.)\/+$/, "");
      const parts = reached.rel === "" ? [] : reached.rel.split("/");
      const models = join(reached.source, ...parts);
      // the folders on the way down from the start to the models folder, that folder and those in it
      const way = [
        ...parts.map((_, d) => parts.slice(0, d).join("/")),
        reached.rel,
        ...foldersIn(models, BELOW_DEPTH).map((f) => joinRel(reached.rel, f)),
      ];
      const prunedAt = (/** @type {string} */ rel) =>
        rel
          .split("/")
          .some((_, k, all) =>
            find.excludes.some((e) => e.subtree && excludedBy(e, top, all.slice(0, k + 1).join("/"))),
          );
      for (const rel of way) {
        const depth = rel === "" ? 0 : rel.split("/").length;
        if (depth > 0 && prunedAt(rel)) continue;
        const path = depth === 0 ? start : joinRel(top, rel);
        if (!prints({ path, name: depth === 0 ? posix.basename(top) || top : posix.basename(rel) }, depth)) continue;
        // what of the models folder lies below this folder ("" when it lies in it)
        const below = depth < parts.length ? parts.slice(depth).join("/") : "";
        if (excludesLeaveOut(excludes, path, below)) continue;
        return { ...reached, spelled: path, source: resolve(cwd, this.expand(path, cwd)), rel: below };
      }
    }
    return undefined;
  }

  /**
   * A recursive reader the find in front of it hands folders (a pipe, -exec ... {}, xargs): the
   * folders it prints that hold model files (findFolderHit).
   * @param {ReaderPlan} plan @param {string[]} args the words after "find" @param {string} cwd
   * @returns {string | undefined}
   */
  fedFolder(plan, args, cwd) {
    if (plan.recurses === false) return undefined;
    const hit = this.findFolderHit(args, cwd, plan.excludes);
    if (!hit) return undefined;
    const path = joinRel(hit.spelled.replace(/(?<=.)\/+$/, "") || ".", hit.rel);
    return reasons.reader(
      plan,
      hit,
      hit.rel === ""
        ? undefined
        : `in the find that hands it folders, printing files only (-path ${path} -prune -o -type f -print)`,
    );
  }

  /**
   * A program that reads every file below the folders it is given (readerPlan) is held
   * to the models folder the way a recursive search is: denied when one of them is the
   * models folder, the repository's root or a folder above a content repository, unless
   * its own exclude options leave the models folder (or every model extension) out. A
   * copy is denied too: it is read past the guard, in the same command or later. Names
   * a pipe hands it are judged by the find that prints them.
   * @param {ReaderPlan} plan @param {string} cwd @param {Segment | undefined} input
   * @param {string[]} [names] the names an echo or a here-string hands it on its standard input
   * @returns {string | undefined}
   */
  reader(plan, cwd, input, names) {
    const from = input ? programIndex(input.words) : -1;
    if (plan.fed && input && programName(input.words[from] ?? "") === "find") {
      const args = input.words.slice(from + 1);
      const hit = this.findHit(args, cwd, plan.follows);
      if (hit) {
        const path = hit.rel === "" ? "" : joinRel(hit.spelled.replace(/(?<=.)\/+$/, "") || ".", hit.rel);
        // a reader that reads a folder whole needs a find that prints no folder that holds the models
        const print = plan.recurses === false ? "-print" : "-type f -print";
        return reasons.reader(plan, hit, path && `in the find that feeds it (-path ${path} -prune -o ${print})`);
      }
      const reason = this.fedFolder(plan, args, cwd);
      if (reason) return reason;
    }
    if (plan.fed && names) {
      // names it reads from where its own options say (tar -C, rsync's source)
      const base = (plan.namesDirs ?? []).reduce((dir, d) => this.abs(d, dir, cwd), cwd);
      for (const name of names) {
        const reason = this.pathWord(name, base);
        if (reason) return reason;
        const hit = plan.recurses === false ? undefined : this.sourceHit(name, base, plan.excludes, cwd);
        if (hit) return reasons.reader(plan, hit, undefined);
      }
    }
    for (const { word, dirs, excludes, anyDepth, top } of plan.sources) {
      if (isRemote(word)) continue;
      let base = cwd;
      for (const dir of dirs) base = this.abs(dir, base, cwd);
      const hit = anyDepth
        ? this.patternHit(word, base, excludes ?? plan.excludes, cwd, anyDepth)
        : this.sourceHit(word, base, excludes ?? plan.excludes, cwd);
      if (top && hit && hit.rel !== "") continue;
      if (!hit) {
        // a copy or an archive of a content repository's .git: its objects hold every committed model
        const git = plan.verb === "compares" ? undefined : this.gitSourceHit(word, base, cwd);
        if (git) return reasons.gitFolder(plan, git.gitDir, git.repo);
        // a link below it that leads to a models folder, for a reader that follows links
        const link = plan.follows ? this.linkFrom(word, base, cwd) : undefined;
        if (link) return reasons.link(plan, link.link, link.repo);
        continue;
      }
      const stored = joinRel(
        hit.spelled
          .replace(/^(?:\.\/)+|^\/+/, "")
          .replace(/\/+$/, "")
          .replace(/^\.$/, ""),
        hit.rel,
      );
      const option = hit.rel === "" ? undefined : plan.option?.(posix.basename(hit.rel), stored, hit.spelled || ".");
      return reasons.reader(plan, hit, option);
    }
    return undefined;
  }

  /**
   * A pattern a recursive reader matches at every depth below the folder its literal start
   * names: zip -R matches it against each path below that folder, its * across "/"; 7z -r
   * matches its last part against each name there, a folder's too, and adds a folder whole.
   * It reaches a models folder when it can match a model file in it or a folder on the way.
   * @param {string} word @param {string} base the folder the word is read from
   * @param {Exclusion[]} excludes @param {string} cwd the shell's folder @param {"zip" | "7z"} style
   * @returns {SourceHit | undefined}
   */
  patternHit(word, base, excludes, cwd, style) {
    const w = this.expand(word, cwd).replace(/(?<=.)[\\/]+$/, "");
    for (const alt of expandBraces(w)) {
      const first = alt.search(PATTERN_CHARS);
      const head = first < 0 ? alt : alt.slice(0, first);
      const slash = Math.max(head.lastIndexOf("/"), head.lastIndexOf("\\"));
      const spelled = slash >= 0 ? alt.slice(0, slash) || "/" : "";
      // zip: the literal start of the path below that folder; 7z: the name it matches at any depth
      const start = first < 0 ? alt.slice(slash + 1) : alt.slice(slash + 1, first);
      const name = alt.slice(Math.max(alt.lastIndexOf("/"), alt.lastIndexOf("\\")) + 1);
      const tail = literalTail(alt);
      const fileHit = tail === "" || couldNameModel(tail);
      const named = globRegExp(name, false, false);
      const source = resolve(base, spelled || ".");
      for (const { repo, from } of this.reposReached(source)) {
        const rel = modelsBelow(repo, from);
        if (excludesLeaveOut(excludes, spelled, rel)) continue;
        const prefix = rel === "" ? "" : `${rel}/`;
        const reaches =
          style === "zip"
            ? (prefix.startsWith(start) || start.startsWith(prefix)) && fileHit
            : fileHit ||
              [...(rel === "" ? [] : rel.split("/")), ...foldersIn(resolve(from, rel), 3)].some(
                (part) => named?.test(posix.basename(part)) ?? false,
              );
        if (reaches) return { repo, source, spelled, rel };
      }
    }
    return undefined;
  }

  /**
   * The first symbolic link below the folder a reader's word names (a glob's literal start)
   * that leads to a model file, into a models folder or to a folder above one.
   * @param {string} word @param {string} base the folder the word is read from @param {string} cwd
   * @returns {{ link: string, repo: Repo } | undefined}
   */
  linkFrom(word, base, cwd) {
    const w = this.expand(word, cwd);
    const first = w.search(PATTERN_CHARS);
    const literal = first < 0 ? w : w.slice(0, first);
    const slash = Math.max(literal.lastIndexOf("/"), literal.lastIndexOf("\\"));
    const folder = resolve(base, first < 0 ? w : slash >= 0 ? literal.slice(0, slash) || "/" : ".");
    return statOf(folder)?.isDirectory() ? this.linkBelow(folder) : undefined;
  }

  /**
   * The first symbolic link in `dir` or the folders below it, up to BELOW_DEPTH levels down
   * (hidden and node_modules folders not entered, at most BELOW_MAX folders looked at),
   * whose real path reaches a content repository's models folder (reposReached).
   * @param {string} dir @returns {{ link: string, repo: Repo } | undefined}
   */
  linkBelow(dir) {
    const cached = this.links.get(dir);
    if (cached !== undefined) return cached ?? undefined;
    let budget = BELOW_MAX;
    /** @param {string} folder @param {number} depth @returns {{ link: string, repo: Repo } | undefined} */
    const walk = (folder, depth) => {
      let entries;
      try {
        entries = readdirSync(folder, { withFileTypes: true });
      } catch {
        return undefined;
      }
      for (const e of entries) {
        if (!e.isSymbolicLink()) continue;
        const link = join(folder, e.name);
        let real;
        try {
          real = realpathSync.native(link);
        } catch {
          continue;
        }
        const repo = this.reposReached(real)[0]?.repo;
        if (repo) return { link, repo };
      }
      if (depth >= BELOW_DEPTH) return undefined;
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
        if (budget-- <= 0) return undefined;
        const found = walk(join(folder, e.name), depth + 1);
        if (found) return found;
      }
      return undefined;
    };
    const found = walk(dir, 0);
    this.links.set(dir, found ?? null);
    return found;
  }

  /**
   * The content repositories a folder reaches: the one whose models folder it lies in or
   * lies above (upward, the session's, those found before), and the ones found below
   * it (reposBelow), each with the spelling of the folder that reaches it.
   * @param {string} abs @returns {{ repo: Repo, from: string }[]}
   */
  reposReached(abs) {
    /** @type {{ repo: Repo, from: string }[]} */
    const out = [];
    const add = (/** @type {Repo} */ repo, /** @type {string} */ from) => {
      if (!out.some((o) => o.repo === repo)) out.push({ repo, from });
    };
    for (const p of this.variants(abs)) {
      for (const repo of this.reposFor(p)) {
        const rest = inModels(repo, p);
        if ((rest !== undefined && !skipped(rest)) || isAbove(repo, p)) add(repo, p);
      }
    }
    if (statOf(abs)?.isDirectory()) for (const repo of this.reposBelow(abs)) add(repo, abs);
    return out;
  }

  /**
   * A recursive reader's source that reaches the models folder of a content repository
   * its exclusions do not leave out: a folder (the models folder, one in it or one
   * above it), or a glob whose segments can name a folder on the way to it.
   * @param {string} word @param {string} base the folder the word is read from
   * @param {Exclusion[]} excludes @param {string} [cwd] the shell's folder
   * @returns {SourceHit | undefined}
   */
  sourceHit(word, base, excludes, cwd = base) {
    const w = this.expand(word, cwd);
    for (const alt of isPattern(w) ? expandBraces(w) : [w]) {
      const first = alt.search(PATTERN_CHARS);
      const literal = first < 0 ? alt : alt.slice(0, first);
      const slash = first < 0 ? -1 : Math.max(literal.lastIndexOf("/"), literal.lastIndexOf("\\"));
      // a word reads the folder it names; a glob, the folder its literal start names, as far as its segments match
      const spelled = first < 0 ? alt : slash >= 0 ? literal.slice(0, slash) || "/" : "";
      const segments =
        first < 0 ? [] : (slash >= 0 ? alt.slice(slash + 1) : alt).split(/[\\/]/).filter((s) => s !== "" && s !== ".");
      const source = resolve(base, spelled || ".");
      for (const { repo, from } of this.reposReached(source)) {
        const rel = modelsBelow(repo, from);
        if (!globReaches(segments, rel) || excludesLeaveOut(excludes, spelled, rel)) continue;
        return { repo, source, spelled, rel };
      }
    }
    return undefined;
  }

  /**
   * A recursive reader's source that lies in the git folder (.git) of a working tree that holds a
   * content repository, or a glob whose first segment names that folder.
   * @param {string} word @param {string} base the folder the word is read from @param {string} cwd
   * @returns {{ repo: Repo, gitDir: string } | undefined}
   */
  gitSourceHit(word, base, cwd) {
    const w = this.expand(word, cwd);
    for (const alt of isPattern(w) ? expandBraces(w) : [w]) {
      const first = alt.search(PATTERN_CHARS);
      const literal = first < 0 ? alt : alt.slice(0, first);
      const slash = first < 0 ? -1 : Math.max(literal.lastIndexOf("/"), literal.lastIndexOf("\\"));
      const source = resolve(base, first < 0 ? alt : slash >= 0 ? literal.slice(0, slash) || "/" : ".");
      const segment = first < 0 ? undefined : (slash >= 0 ? alt.slice(slash + 1) : alt).split(/[\\/]/)[0];
      const named =
        segment !== undefined && globRegExp(segment, false, false)?.test(".git") ? join(source, ".git") : source;
      const hit = this.gitFolderOf(named);
      if (hit) return hit;
    }
    return undefined;
  }

  /**
   * The .git folder `abs` lies in (or is), when its working tree holds a content repository whose
   * git repository it is.
   * @param {string} abs @returns {{ repo: Repo, gitDir: string } | undefined}
   */
  gitFolderOf(abs) {
    for (let p = abs, depth = 0; depth < 256; depth++) {
      if (basename(p) === ".git") {
        const tree = dirname(p);
        const repo = [this.findRepo(tree), ...this.reposBelow(tree, true)].find(
          (r) => r && within(tree, r.root) !== undefined && this.gitTop(r.root) === tree,
        );
        return repo ? { repo, gitDir: p } : undefined;
      }
      const parent = dirname(p);
      if (parent === p) return undefined;
      p = parent;
    }
    return undefined;
  }

  /** @param {string} word @param {string} cwd @returns {string | undefined} */
  privateWord(word, cwd) {
    const w = this.expand(word, cwd);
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
    const w = this.expand(word, cwd);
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
      // from above, */*.bpmn and proc*/* reach the models folder's files: as deep as it lies, or deeper; *.md
      // there names the files beside it
      const reaching = where.where === "above" && reachesModels(named ? alt.slice(slash + 1) : alt, dir, where.repo);
      if (reaching && (open || couldNameModel(tail))) return reasons.bashFolder(where.repo);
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
   * @param {Record<string, string>} [env] the variables set for it (GIT_DIR, GIT_WORK_TREE)
   * @param {number} [aliased] how many inline aliases led here
   * @returns {{ handled: boolean, reason?: string }}
   */
  git(args, cwd, env = {}, aliased = 0) {
    let dir = cwd;
    /** @type {string | undefined} */
    let gitDir = env.GIT_DIR;
    /** @type {string | undefined} */
    let workTree = env.GIT_WORK_TREE;
    /** @type {Map<string, string>} the aliases -c alias.NAME=... defines */
    const aliases = new Map();
    let i = 0;
    while (i < args.length) {
      const a = args[i] ?? "";
      const eq = a.indexOf("=");
      const flag = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
      const value = flag === a ? args[i + 1] : a.slice(eq + 1);
      if (a === "-C") {
        if (value !== undefined) dir = this.abs(value, dir, cwd);
      } else if (a === "-c") {
        const m = /^alias\.([^=]+)=([^]*)$/i.exec(value ?? "");
        if (m) aliases.set((m[1] ?? "").toLowerCase(), m[2] ?? "");
      } else if (flag === "--git-dir" && value !== undefined) gitDir = this.abs(value, dir, cwd);
      else if (flag === "--work-tree" && value !== undefined) workTree = this.abs(value, dir, cwd);
      else if (!a.startsWith("-")) break;
      i += flag === a && ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"].includes(a) ? 2 : 1;
    }
    const sub = args[i];
    if (sub === undefined) return { handled: true };
    const alias = aliases.get(sub.toLowerCase());
    if (alias !== undefined && aliased < 3) {
      // an alias is the subcommand and words it names, or with "!" a shell command run with the words after it
      if (alias.startsWith("!")) {
        const tail = args.slice(i + 1).map(shellQuote);
        return { handled: true, reason: this.command([alias.slice(1), ...tail].join(" "), dir, 1) };
      }
      const words = splitCommand(alias)[0]?.words ?? [];
      return this.git([...args.slice(0, i), ...words, ...args.slice(i + 1)], cwd, env, aliased + 1);
    }
    if (gitDir !== undefined || workTree !== undefined) {
      // the repository git reads: the work tree, else the one its git folder belongs to; git reads paths from it
      const gd = gitDir === undefined ? undefined : this.abs(gitDir, dir, cwd);
      const tree =
        workTree !== undefined ? this.abs(workTree, dir, cwd) : gd && basename(gd) === ".git" ? dirname(gd) : gd;
      if (tree !== undefined && within(tree, dir) === undefined) dir = tree;
    }
    const rest = args.slice(i + 1);
    if (sub === "clone") return this.gitClone(rest, dir, cwd);
    if (sub === "diff") {
      const verdict = this.gitNoIndex(rest, dir, cwd);
      if (verdict) return verdict;
    }
    if (sub === "fetch" || sub === "pull" || sub === "push") {
      const verdict = this.gitTransfer(sub, rest, dir, cwd);
      if (verdict) return verdict;
    }
    if (sub === "remote") {
      // git remote add NAME URL: a later push or fetch in this command may name the remote
      const [action, name, url] = rest.filter((a) => !a.startsWith("-"));
      if ((action === "add" || action === "set-url") && name !== undefined && url !== undefined) {
        this.remotes.set(name, url);
      }
    }
    if (sub === "bundle" && rest.find((a) => !a.startsWith("-")) === "create") {
      // a bundle holds every object of the revisions it names, whatever path follows them
      const repo = this.findRepo(dir) ?? this.reposBelow(this.gitTop(dir) ?? dir, true)[0];
      return { handled: true, reason: repo ? reasons.gitCopy("git bundle create", repo) : undefined };
    }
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
      else if (statOf(this.abs(a, dir, cwd))) specs.push(a);
      else revisions.push(a);
    }
    if (sub === "show" && blobs.length > 0 && revisions.length === 0 && specs.length === 0) return { handled: true };
    return this.pathspecsLeaveOut(specs, dir, top, repos) ? { handled: true } : deny;
  }

  /**
   * git clone of a local repository (a path, file://, its .git) copies every model file
   * of the content repositories it holds: denied, as a recursive copy is. A remote URL
   * (https://, ssh://, host:path) is no folder here.
   * @param {string[]} rest the words after "clone" @param {string} dir the folder git runs in
   * @param {string} cwd the shell's folder
   * @returns {{ handled: boolean, reason?: string }}
   */
  gitClone(rest, dir, cwd) {
    const source = parseOptions(rest, "bocuj", GIT_CLONE_VALUE_FLAGS).operands[0]?.word;
    if (source === undefined || isRemote(source)) return { handled: true };
    const abs = this.abs(source.replace(/^file:\/\//i, ""), dir, cwd);
    for (const path of basename(abs) === ".git" ? [abs, dirname(abs)] : [abs]) {
      const hit = this.sourceHit(path, dir, []);
      if (hit) return { handled: true, reason: reasons.gitCopy("git clone", hit.repo) };
    }
    return { handled: true };
  }

  /**
   * git fetch and pull of a local repository copy its objects, every committed model file
   * included, into the repository they run in, and git push copies this one's into a local
   * folder: a clone in all but name. Denied from or into a folder that holds no content
   * repository (its git show is guarded nowhere); a remote's name, or a URL, is no folder here.
   * @param {"fetch" | "pull" | "push"} sub @param {string[]} rest the words after it
   * @param {string} dir the folder git runs in @param {string} cwd the shell's folder
   * @returns {{ handled: boolean, reason?: string } | undefined}
   */
  gitTransfer(sub, rest, dir, cwd) {
    const operand = parseOptions(rest, "sXoj", GIT_TRANSFER_VALUE_FLAGS).operands[0]?.word;
    if (operand === undefined) return undefined;
    const url = this.remotes.get(operand) ?? operand;
    if (isRemote(url)) return undefined;
    const spelled = url.replace(/^file:\/\//i, "");
    const path = this.abs(spelled, dir, cwd);
    const local = /^(?:\/|\.\.?(?:\/|$)|~|\$)/.test(spelled) || /^file:/i.test(url) || statOf(path)?.isDirectory();
    if (!local) return undefined;
    if (sub === "push") {
      const repo = this.findRepo(dir) ?? this.reposBelow(this.gitTop(dir) ?? dir, true)[0];
      if (!repo || this.findRepo(path)) return undefined;
      return { handled: true, reason: reasons.gitCopy("git push", repo) };
    }
    if (this.findRepo(dir)) return undefined;
    for (const p of basename(path) === ".git" ? [path, dirname(path)] : [path]) {
      const hit = this.sourceHit(p, dir, [], cwd);
      if (hit) return { handled: true, reason: reasons.gitCopy(`git ${sub}`, hit.repo) };
    }
    return undefined;
  }

  /**
   * git diff --no-index (also without the flag, outside a working tree or with a path outside it)
   * compares two paths, folders recursively, as diff -r does: denied when one is a model file or
   * reaches a models folder, unless it prints names or stats only.
   * @param {string[]} rest the words after "diff" @param {string} dir the folder git runs in
   * @param {string} cwd the shell's folder @returns {{ handled: boolean, reason?: string } | undefined}
   */
  gitNoIndex(rest, dir, cwd) {
    const dd = rest.indexOf("--");
    const before = dd < 0 ? rest : rest.slice(0, dd);
    const operands = [...before.filter((a) => !a.startsWith("-")), ...(dd < 0 ? [] : rest.slice(dd + 1))];
    const paths = operands.map((o) => this.abs(o, dir, cwd));
    const top = this.gitTop(dir);
    const outsideTree =
      paths.length === 2 && paths.every((p) => statOf(p)) && (!top || paths.some((p) => within(top, p) === undefined));
    if (!rest.includes("--no-index") && !outsideTree) return undefined;
    const flags = before.filter((a) => a.startsWith("-"));
    if (hasFlag(flags, GIT_STAT_FLAGS) && !gitPatchFlag(flags)) return { handled: true };
    /** @type {ReaderPlan} */
    const plan = {
      verb: "compares",
      sources: [],
      fed: false,
      excludes: [],
      patterns: new Set(),
      note: "git diff --no-index --stat or --name-only names the files that differ without their text.",
    };
    for (const operand of operands) {
      const model = this.modelFile(this.abs(operand, dir, cwd));
      if (model) return { handled: true, reason: reasons.bashModel(model) };
      const hit = this.sourceHit(operand, dir, [], cwd);
      if (hit) return { handled: true, reason: reasons.reader(plan, hit, undefined) };
    }
    return { handled: true };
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
 * @typedef {object} FindPlan what a find reads and prints
 * @property {string[]} starts its start folders
 * @property {boolean} leavesOut its expression keeps the model files out by itself
 * @property {Exclusion[]} excludes what it leaves out as a program's exclude option does
 * @property {string[][]} selecting the branches of its expression that print an entry or hand it to an action
 * @property {boolean} complex an expression with parentheses or a comma, which is not judged
 * @property {number} maxdepth -maxdepth (Infinity without it)
 * @property {number} mindepth -mindepth (0 without it)
 * @property {boolean} follow -L or -follow: it follows links
 */

/** find's options that hold for the whole expression wherever they stand, with the words they take */
const FIND_GLOBALS = /** @type {Readonly<Record<string, number>>} */ ({
  "-maxdepth": 1,
  "-mindepth": 1,
  "-depth": 0,
  "-d": 0,
  "-follow": 0,
  "-xdev": 0,
  "-mount": 0,
  "-noleaf": 0,
  "-ignore_readdir_race": 0,
  "-noignore_readdir_race": 0,
  "-regextype": 1,
  "-warn": 0,
  "-nowarn": 0,
  "-daystart": 0,
});
/** find's tests and actions that take a word, which is no part of the expression's structure */
const FIND_VALUE_TESTS = setOf(
  "-amin -anewer -atime -cmin -cnewer -ctime -fstype -gid -group -ilname -inum -iregex -links -lname -mmin -mtime " +
    "-newer -perm -regex -samefile -size -uid -used -user -context -fprint -fprint0 -fls -printf -files0-from",
);

/**
 * A find's start folders and whether its expression keeps the model files out by
 * itself. The expression is read branch by branch (the parts -o separates): an entry
 * a branch selects is printed or handed to its action, so every branch has to look for
 * folders only (-type d) or have a name test that no model can match. A branch without an
 * action, when there is one elsewhere, selects nothing. A negated test (! or -not)
 * limits nothing, and an expression with parentheses or a comma is not judged.
 * What it leaves out as a program's exclude option does: the folders the prune branches
 * that come first name (find does not enter them; with -depth, -prune does nothing), and in
 * an expression without -o the entries a negated name or path test names.
 * @param {string[]} args the words after "find" @returns {FindPlan}
 */
function parseFind(args) {
  let i = 0;
  let follow = false;
  for (; i < args.length && /^-[HLP]$|^-O\d$/.test(args[i] ?? ""); i++) if (args[i] === "-L") follow = true;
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
  let maxdepth = Infinity;
  let mindepth = 0;
  let depthFirst = false;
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
    } else if (Object.hasOwn(FIND_GLOBALS, a)) {
      const n = Number(args[j + 1]);
      if (a === "-maxdepth" && Number.isInteger(n)) maxdepth = Math.min(maxdepth, n);
      if (a === "-mindepth" && Number.isInteger(n)) mindepth = Math.max(mindepth, n);
      if (a === "-depth" || a === "-d") depthFirst = true;
      if (a === "-follow") follow = true;
      j += FIND_GLOBALS[a] ?? 0;
    } else {
      // -delete turns -depth on
      if (a === "-delete") depthFirst = true;
      branch.push(a);
    }
  }
  // without an action anywhere, find prints every entry the whole expression is true for, a pruned one too
  const acts = branches.some((b) => b.some((a) => FIND_ACTIONS.has(a)));
  const silent = (/** @type {string[]} */ b) => acts && !b.some((a) => FIND_ACTIONS.has(a));
  const prunes = (/** @type {string[]} */ b) => !depthFirst && silent(b) && b.includes("-prune");
  const selecting = branches.filter((b) => !silent(b));
  const leavesOut = !complex && selecting.every(narrows);
  /** @type {Exclusion[]} */
  const excludes = [];
  const plan = { starts, leavesOut, excludes, selecting, complex, maxdepth, mindepth, follow };
  if (complex) return plan;
  // a prune is reached only when the branches before it are false: those that prune first
  for (const b of branches) {
    if (!prunes(b)) break;
    const e = pruned(b);
    if (e) excludes.push(e);
  }
  const only = branches.length === 1 ? (branches[0] ?? []) : [];
  only.forEach((a, j) => {
    const value = only[j + 1];
    if ((only[j - 1] === "!" || only[j - 1] === "-not") && FIND_NAME_TESTS.has(a) && value !== undefined) {
      excludes.push(findExclusion(a, value, false, true));
    }
  });
  return plan;
}

/**
 * One branch of a find's expression can be true for a folder: none of its tests is surely false
 * for it (-type, a name or path test, negated or not); the others may be either.
 * @param {string[]} branch @param {{ path?: string, name?: string }} folder as find prints it, and its name
 *   (unknown for a folder a glob names)
 */
function selectsFolder(branch, folder) {
  for (let j = 0; j < branch.length; j++) {
    let a = branch[j] ?? "";
    let negate = false;
    while ((a === "!" || a === "-not") && j + 1 < branch.length) {
      negate = !negate;
      a = branch[++j] ?? "";
    }
    const value = branch[j + 1];
    /** @type {boolean | undefined} */
    let result;
    if ((a === "-type" || a === "-xtype") && value !== undefined) {
      result = value.split(",").includes("d");
      j++;
    } else if (FIND_NAME_TESTS.has(a) && value !== undefined) {
      const path = /path|wholename/.test(a);
      const text = path ? folder.path : folder.name;
      result = text === undefined ? undefined : globRegExp(value, path, a.startsWith("-i"))?.test(text);
      j++;
    } else if (FIND_VALUE_TESTS.has(a) || /^-newer[a-zB]{2}$/.test(a)) j++;
    else if (a === "-fprintf") j += 2;
    if (result !== undefined && result === negate) return false;
  }
  return true;
}

/**
 * The commands a find runs on what it finds: the words after each -exec, -execdir, -ok and
 * -okdir, up to its ; or {} +.
 * @param {string[]} args the words after "find" @returns {string[][]}
 */
function findCommands(args) {
  /** @type {string[][]} */
  const out = [];
  for (let j = 0; j < args.length; j++) {
    if (!FIND_EXEC.has(args[j] ?? "")) continue;
    const words = [];
    for (j++; j < args.length && args[j] !== ";" && !(args[j] === "+" && args[j - 1] === "{}"); j++) {
      words.push(args[j] ?? "");
    }
    out.push(words);
  }
  return out;
}

/**
 * The folders in `dir`, "/"-separated below it, down to `depth` levels: hidden and node_modules
 * folders left out (model discovery skips them), at most 200.
 * @param {string} dir @param {number} depth @returns {string[]}
 */
function foldersIn(dir, depth) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} rel @param {number} level */
  const walk = (rel, level) => {
    if (level >= depth || out.length >= 200) return;
    let entries;
    try {
      entries = readdirSync(rel === "" ? dir : join(dir, ...rel.split("/")), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules" || out.length >= 200) continue;
      const sub = joinRel(rel, e.name);
      out.push(sub);
      walk(sub, level + 1);
    }
  };
  walk("", 0);
  return out;
}

/**
 * The words of a find that name what it leaves out: the value of a name or path test
 * that -prune follows or ! (-not) negates. A pattern it matches, not a path it reads;
 * the find rules judge what it reads.
 * @param {string[]} args the words after "find" @returns {Set<number>}
 */
function findPatterns(args) {
  /** @type {Set<number>} */
  const out = new Set();
  args.forEach((a, i) => {
    if (!FIND_NAME_TESTS.has(a) || i + 1 >= args.length) return;
    const after = args[i + 2] === "-a" || args[i + 2] === "-and" ? args[i + 3] : args[i + 2];
    if (after === "-prune" || args[i - 1] === "!" || args[i - 1] === "-not") out.add(i + 1);
  });
  return out;
}

/**
 * The exclusion a prune branch makes: one name or path test, maybe -type d, then -prune.
 * @param {string[]} branch @returns {Exclusion | undefined}
 */
function pruned(branch) {
  /** @type {[string, string] | undefined} */
  let test;
  let dirs = false;
  for (let j = 0; j < branch.length; j++) {
    const a = branch[j] ?? "";
    const value = branch[j + 1];
    if (a === "-prune" || a === "-a" || a === "-and") continue;
    if (a === "-type" && value === "d") dirs = true;
    else if (FIND_NAME_TESTS.has(a) && value !== undefined && !test) test = [a, value];
    else return undefined;
    j++;
  }
  return test && findExclusion(test[0], test[1], true, !dirs);
}

/**
 * @param {string} test a find name test @param {string} pattern its value
 * @param {boolean} subtree @param {boolean} files @returns {Exclusion}
 */
function findExclusion(test, pattern, subtree, files) {
  const style = /path|wholename/.test(test) ? "find-path" : "find-name";
  return { pattern, style, subtree, files, icase: test.startsWith("-i") };
}

/**
 * @typedef {object} Exclusion a pattern a program leaves out (its exclude option, find's prune)
 * @property {string} pattern
 * @property {"diff" | "tar" | "rsync" | "zip" | "7z" | "7z-r" | "find-path" | "find-name"} style how the program matches it
 * @property {boolean} subtree a folder it matches is left out with everything in it
 * @property {boolean} files it leaves out the files it matches
 * @property {boolean} [icase] it matches without case
 * @property {boolean} [anchored] tar --anchored: the whole member name, not a part of it after a "/"
 * @property {boolean} [literal] tar --no-wildcards, zip -nw: no pattern, the text itself
 * @property {boolean} [slash] tar, zip: * and ? cross "/" (false after --no-wildcards-match-slash, zip -ws)
 * @property {boolean} [include] an rsync include rule: what it matches first comes through
 * @property {boolean} [relative] rsync -R: the source's path as spelled is part of each path it matches
 */
/**
 * @typedef {object} ReaderPlan a program that reads every file below the folders it is given
 * @property {"compares" | "archives" | "copies" | "compresses"} verb
 * @property {{ word: string, dirs: string[], excludes?: Exclusion[], anyDepth?: "zip" | "7z", top?: boolean }[]}
 *   sources the folders it reads, each with the folders (tar -C) its word is read from, one after the other,
 *   what its exclude options leave out there when that is not `excludes` (tar's are positional), whether it
 *   is a pattern the program matches at every depth below its folder (zip -R, 7z -r), and whether it reads
 *   the files at the folder's top only (rsync -d)
 * @property {boolean} fed it reads the names a pipe hands it (cpio, pax, tar -T -, zip -@, rsync --files-from=-)
 * @property {boolean} [recurses] it reads a folder it is handed whole (false: the entry alone, as cpio does)
 * @property {boolean} [follows] it reads what a symbolic link below its folders leads to (zip, 7z and diff
 *   unless told not to, tar -h, cp -L, rsync -L, -k and --copy-unsafe-links, pax -L, cpio -L)
 * @property {string[]} [namesDirs] the folders the names it is handed are read from, one after the other (tar
 *   -C, rsync's source)
 * @property {Exclusion[]} excludes what its own exclude options leave out
 * @property {Set<number>} patterns the words (indices into its arguments) that are exclude patterns, no paths it reads
 * @property {string[]} [reads] the files it reads besides its sources, out of a word that is no path (an rsync merge rule)
 * @property {(name: string, path: string, source: string) => string} [option] its exclude option for the
 *   models folder, by the folder's name, by its path as the program spells it and by the source it lies in
 * @property {string} [note] what else it can do without reading the files
 */
/**
 * @typedef {object} Parsed a command's words, getopt-style
 * @property {{ name: string, value: string | undefined, at: number }[]} options "-x" or "--name"; `at`
 *   is the index of the word that holds the value
 * @property {{ word: string, at: number }[]} operands
 */

/**
 * A long option as getopt_long and argp read it: itself when `longs` names it, else the one
 * option of `longs` it is an unambiguous prefix of (tar --cre is --create).
 * @param {string} name "--x" @param {Set<string> | undefined} longs @returns {string}
 */
function longName(name, longs) {
  if (!longs || longs.has(name) || name.length < 3) return name;
  /** @type {string | undefined} */
  let found;
  for (const l of longs) {
    if (!l.startsWith(name)) continue;
    if (found) return name;
    found = l;
  }
  return found ?? name;
}

/**
 * Options and operands, getopt-style: a short cluster (-rq) stops at a letter that takes
 * a value (the rest of the word, or the next word), a long option takes its value
 * after "=" or as the next word, "--" ends the options. With `longs`, a long option's
 * unambiguous prefix stands for it (longName).
 * @param {string[]} args @param {string} valueLetters @param {Set<string>} valueFlags
 * @param {number} [offset] what `at` counts from @param {Set<string>} [longs]
 * @returns {Parsed}
 */
function parseOptions(args, valueLetters, valueFlags, offset = 0, longs = undefined) {
  /** @type {Parsed} */
  const out = { options: [], operands: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === "--") {
      for (let j = i + 1; j < args.length; j++) out.operands.push({ word: args[j] ?? "", at: offset + j });
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = longName(eq > 0 ? a.slice(0, eq) : a, longs);
      if (eq > 0) out.options.push({ name, value: a.slice(eq + 1), at: offset + i });
      else if (valueFlags.has(name)) {
        out.options.push({ name, value: args[i + 1], at: offset + i + 1 });
        i++;
      } else out.options.push({ name, value: undefined, at: offset + i });
    } else if (a.startsWith("-") && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const letter = a[j] ?? "";
        if (!valueLetters.includes(letter)) {
          out.options.push({ name: `-${letter}`, value: undefined, at: offset + i });
          continue;
        }
        const rest = a.slice(j + 1);
        if (rest !== "") out.options.push({ name: `-${letter}`, value: rest, at: offset + i });
        else {
          out.options.push({ name: `-${letter}`, value: args[i + 1], at: offset + i + 1 });
          i++;
        }
        break;
      }
    } else out.operands.push({ word: a, at: offset + i });
  }
  return out;
}

/** @param {Parsed} p @param {string[]} names */
const hasOption = (p, names) => p.options.some((o) => names.includes(o.name));

/** @param {Parsed} p @param {string[]} names @returns {{ value: string, at: number }[]} */
const optionValues = (p, names) =>
  p.options.flatMap((o) => (names.includes(o.name) && o.value !== undefined ? [{ value: o.value, at: o.at }] : []));

/** @param {string} word @returns {boolean} a remote source: a URL (not file://), host:path, host::module */
function isRemote(word) {
  if (/^file:\/\//i.test(word)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(word)) return true;
  return /^[^/\\]+:/.test(word) && !/^[A-Za-z]:[\\/]/.test(word);
}

/** @param {{ word: string }[]} operands @returns {{ word: string, dirs: string[] }[]} */
const sourcesOf = (operands) => operands.map((o) => ({ word: o.word, dirs: [] }));

/**
 * @param {string} pattern @param {Exclusion["style"]} style
 * @returns {Exclusion} an exclude option's pattern: a folder it matches is left out whole
 */
const excluding = (pattern, style) => ({ pattern, style, subtree: true, files: true });

/**
 * What a program reads recursively, when it does: the folders it is given, the names a
 * pipe hands it, and what its exclude options leave out. Each program as it behaves:
 * diff with -r (without -q, which prints names only; plain diff of two folders compares
 * the files directly in them), tar, bsdtar and gtar creating or adding to an archive,
 * zip with -r or -@, 7z a and u, pax -w, cpio -o and -p, rsync with a source and a
 * destination, cp -r, scp -r, ditto, and gzip, pigz, bzip2, xz, zstd and lz4 with -r
 * when they compress. TAR_OPTIONS, ZIPOPT, GZIP and PIGZ add options in front of its words.
 * @param {string} program @param {string[]} args @param {Vars} [env] the variables it sees
 * @returns {ReaderPlan | undefined}
 */
function readerPlan(program, args, env = {}) {
  const extra = (ENV_OPTIONS[program] ?? []).flatMap((name) => {
    const value = env[name];
    return value ? (splitCommand(value)[0]?.words ?? []) : [];
  });
  if (extra.length === 0) return planOf(program, args);
  let own = args;
  let shift = extra.length;
  const first = args[0] ?? "";
  if (TARS.has(program) && first !== "" && !first.startsWith("-")) {
    // tar spells out an old-style first word (cf x.tar) before it puts TAR_OPTIONS in front
    /** @type {string[]} */
    const exploded = [];
    let next = 1;
    for (const letter of first) {
      exploded.push(`-${letter}`);
      if (TAR_VALUE_LETTERS.includes(letter) && next < args.length) exploded.push(args[next++] ?? "");
    }
    own = [...exploded, ...args.slice(next)];
    shift += exploded.length - next;
  }
  const plan = planOf(program, [...extra, ...own]);
  return plan && { ...plan, patterns: new Set([...plan.patterns].map((k) => k - shift)) };
}

/**
 * @param {string} program @param {string[]} args @returns {ReaderPlan | undefined}
 */
function planOf(program, args) {
  if (DIFFS.has(program)) {
    const p = parseOptions(args, "xXIFLUCWDS", DIFF_VALUE_FLAGS, 0, DIFF_LONGS);
    if (!hasOption(p, ["-r", "-R", "--recursive"]) || hasOption(p, ["-q", "--brief"])) return undefined;
    const exclude = optionValues(p, ["-x", "--exclude"]);
    const files = optionValues(p, ["--from-file", "--to-file"]).map((o) => ({ word: o.value }));
    return {
      verb: "compares",
      sources: sourcesOf([...p.operands, ...files]),
      fed: false,
      excludes: exclude.map((o) => excluding(o.value, "diff")),
      patterns: new Set(exclude.map((o) => o.at)),
      follows: !hasOption(p, ["--no-dereference"]),
      option: (name) => `with -x ${name}`,
      note: "diff -rq names the files that differ without their text.",
    };
  }
  if (TARS.has(program)) return tarPlan(args);
  if (SEVEN_ZIPS.has(program)) return sevenZipPlan(args);
  if (COMPRESSORS.has(program)) {
    // gzip reads a prefix of a long option (getopt_long); pigz, bzip2, xz, zstd and lz4 do not
    const longs = program === "gzip" ? GZIP_LONGS : undefined;
    const p = parseOptions(args, "SbpoDTFCM", setOf("--suffix --blocksize --processes --threads --output"), 0, longs);
    const listing = program === "lz4" ? ["--list"] : ["-l", "--list"];
    const other = ["-d", "--decompress", "--uncompress", "-t", "--test", ...listing];
    if (!hasOption(p, ["-r", "--recursive"]) || hasOption(p, other)) return undefined;
    return { verb: "compresses", sources: sourcesOf(p.operands), fed: false, excludes: [], patterns: new Set() };
  }
  switch (program) {
    case "zip":
      return zipPlan(args);
    case "pax": {
      const p = parseOptions(args, "bfosxBGTU", new Set());
      if (!hasOption(p, ["-w"]) || hasOption(p, ["-d"])) return undefined;
      const copy = hasOption(p, ["-r"]);
      const operands = copy ? p.operands.slice(0, -1) : p.operands;
      const verb = copy ? "copies" : "archives";
      return {
        verb,
        sources: sourcesOf(operands),
        fed: operands.length === 0,
        excludes: [],
        patterns: new Set(),
        follows: hasOption(p, ["-L"]),
      };
    }
    case "cpio": {
      const p = parseOptions(args, "HFOIEMRCD", setOf("--format --file --pattern-file --message --owner --directory"));
      const copy = hasOption(p, ["-p", "--pass-through"]);
      if (!copy && !hasOption(p, ["-o", "--create"])) return undefined;
      // cpio reads each name it is handed as that entry alone
      return {
        verb: copy ? "copies" : "archives",
        sources: [],
        fed: true,
        recurses: false,
        excludes: [],
        patterns: new Set(),
        follows: hasOption(p, ["-L", "--dereference"]),
      };
    }
    case "rsync":
      return rsyncPlan(args);
    case "cp": {
      const p = parseOptions(args, "tS", setOf("--target-directory --suffix"), 0, CP_LONGS);
      if (!hasOption(p, ["-r", "-R", "-a", "--recursive", "--archive"])) return undefined;
      const all = hasOption(p, ["-t", "--target-directory"]);
      const sources = sourcesOf(all ? p.operands : p.operands.slice(0, -1));
      // -L follows links, -P, -d and -a keep them: the last one decides
      let follows = false;
      for (const o of p.options) {
        if (o.name === "-L" || o.name === "--dereference") follows = true;
        else if (["-P", "-d", "-a", "--no-dereference", "--archive"].includes(o.name)) follows = false;
      }
      return { verb: "copies", sources, fed: false, excludes: [], patterns: new Set(), follows };
    }
    case "scp": {
      const p = parseOptions(args, "cDFiJloPSX", new Set());
      if (!hasOption(p, ["-r"])) return undefined;
      return {
        verb: "copies",
        sources: sourcesOf(p.operands.slice(0, -1)),
        fed: false,
        excludes: [],
        patterns: new Set(),
      };
    }
    case "ditto": {
      const p = parseOptions(args, "", setOf("--arch --bom --zlibCompressionLevel"));
      return {
        verb: "copies",
        sources: sourcesOf(p.operands.slice(0, -1)),
        fed: false,
        excludes: [],
        patterns: new Set(),
      };
    }
    default:
      return undefined;
  }
}

/**
 * tar, bsdtar, gtar: an archive made (c) or added to (r, u), in the old style too (the
 * first word bundles the letters, "czf", their values follow in order); -C moves the
 * folder the words after it are read from; -T - reads the names a pipe hands it.
 * @param {string[]} args @returns {ReaderPlan | undefined}
 */
function tarPlan(args) {
  const first = args[0] ?? "";
  /** @type {Parsed} */
  let p;
  if (first !== "" && !first.startsWith("-")) {
    /** @type {Parsed["options"]} */
    const bundled = [];
    let next = 1;
    for (const letter of first) {
      if (TAR_VALUE_LETTERS.includes(letter)) {
        bundled.push({ name: `-${letter}`, value: args[next], at: next });
        next++;
      } else bundled.push({ name: `-${letter}`, value: undefined, at: 0 });
    }
    const rest = parseOptions(args.slice(next), TAR_VALUE_LETTERS, TAR_VALUE_FLAGS, next, TAR_LONGS);
    p = { options: [...bundled, ...rest.options], operands: rest.operands };
  } else p = parseOptions(args, TAR_VALUE_LETTERS, TAR_VALUE_FLAGS, 0, TAR_LONGS);
  if (!hasOption(p, ["-c", "-r", "-u", "--create", "--append", "--update"])) return undefined;
  // GNU tar: --exclude, the options that say how it matches and --no-recursion are positional, they
  // count for the names after them only (one after the last name only draws a warning)
  /** @type {{ at: number, e: Exclusion }[]} */
  const exclude = [];
  /** @type {{ at: number, on: boolean }[]} */
  const recursion = [];
  const mode = { anchored: false, literal: false, slash: true, icase: false };
  for (const o of [...p.options].sort((a, b) => a.at - b.at)) {
    const off = o.name.startsWith("--no-");
    switch (o.name.replace(/^--no-/, "--")) {
      case "--anchored":
        mode.anchored = !off;
        break;
      case "--wildcards":
        mode.literal = off;
        break;
      case "--wildcards-match-slash":
        mode.slash = !off;
        break;
      case "--ignore-case":
        mode.icase = !off;
        break;
      case "--recursion":
        recursion.push({ at: o.at, on: !off });
        break;
      case "--exclude":
        if (o.value !== undefined && !off) exclude.push({ at: o.at, e: { ...excluding(o.value, "tar"), ...mode } });
        break;
      default:
    }
  }
  const recursesAt = (/** @type {number} */ at) => recursion.reduce((on, r) => (r.at < at ? r.on : on), true);
  const excludesAt = (/** @type {number} */ at) => exclude.filter((x) => x.at < at).map((x) => x.e);
  const moves = optionValues(p, ["-C", "--directory"]);
  const lists = optionValues(p, ["-T", "--files-from"]).filter((o) => isStdin(o.value));
  const list = lists[0];
  return {
    verb: "archives",
    // a name read without recursion is that entry alone: a folder's, without what it holds
    // --add-file names a member the way an operand does, one that may start with a "-"
    sources: [...p.operands, ...optionValues(p, ["--add-file"]).map((o) => ({ word: o.value, at: o.at }))]
      .filter((o) => recursesAt(o.at))
      .map((o) => ({
        word: o.word,
        dirs: moves.filter((m) => m.at < o.at).map((m) => m.value),
        excludes: excludesAt(o.at),
      })),
    fed: list !== undefined,
    recurses: list === undefined || recursesAt(list.at),
    follows: hasOption(p, ["-h", "--dereference"]),
    namesDirs: list === undefined ? [] : moves.filter((m) => m.at < list.at).map((m) => m.value),
    excludes: list === undefined ? [] : excludesAt(list.at),
    patterns: new Set(exclude.map((x) => x.at)),
    option: (name, _path, source) =>
      `with --exclude=${name} in front of ${source} (tar applies an --exclude to the names after it only)`,
  };
}

/**
 * zip: the first operand is the archive, the rest are read (folders only with -r); -x
 * and -i take the words after them up to the next option as patterns; -@ reads names
 * from a pipe.
 * @param {string[]} args @returns {ReaderPlan | undefined}
 */
function zipPlan(args) {
  let recursive = false;
  // -R: zip matches each pattern against every path below the current folder, its * across "/"
  let patternsRecurse = false;
  // -ws: a * stops at "/" (** crosses it); -nw: a pattern is a name, no wildcard
  let stopDirs = false;
  let noWild = false;
  // zip stores what a link leads to unless -y
  let links = false;
  let fed = false;
  /** @type {"files" | "exclude" | "include"} */
  let list = "files";
  /** @type {string | undefined} */
  let archive;
  /** @type {{ word: string }[]} */
  const operands = [];
  /** @type {Exclusion[]} */
  const excludes = [];
  /** @type {Set<number>} */
  const patterns = new Set();
  for (let i = 0; i < args.length; i++) {
    const word = args[i] ?? "";
    const a = word.startsWith("--") ? longName(word.split("=")[0] ?? word, ZIP_LONGS) : word;
    if (a.startsWith("-") && a !== "-") {
      list = "files";
      if (a === "-x" || a === "--exclude") list = "exclude";
      else if (a === "-i" || a === "--include") list = "include";
      else if (ZIP_VALUE_FLAGS.has(a)) i++;
      else if (a === "--recurse-paths" || a === "--recurse-patterns") {
        recursive = true;
        patternsRecurse ||= a === "--recurse-patterns";
      } else if (a === "--names-stdin") fed = true;
      else if (a === "--wild-stop-dirs") stopDirs = true;
      else if (a === "--symlinks") links = true;
      else if (a === "--no-wild") noWild = true;
      else if (/^-[0-9A-Za-z@]+$/.test(a) && !/^-[xi]@/.test(a)) {
        // zip's two-letter options sit in a cluster as letters do: taken wherever they appear
        if (a.includes("ws")) stopDirs = true;
        if (a.includes("nw")) noWild = true;
        if (a.includes("y")) links = true;
        if (/[rR]/.test(a)) recursive = true;
        if (a.includes("R")) patternsRecurse = true;
        if (a.includes("@")) fed = true;
      }
    } else if (list === "exclude") {
      // zip matches a pattern against the stored path of each file, never a folder's
      excludes.push({ ...excluding(a, "zip"), subtree: false });
      patterns.add(i);
    } else if (list === "files") {
      if (archive === undefined) archive = a;
      else operands.push({ word: a });
    }
  }
  if (!recursive && !fed) return undefined;
  return {
    verb: "archives",
    sources: recursive
      ? operands.map((o) => ({
          word: o.word,
          dirs: [],
          ...(patternsRecurse && isPattern(o.word) ? { anyDepth: /** @type {const} */ ("zip") } : {}),
        }))
      : [],
    fed,
    recurses: recursive,
    follows: !links,
    excludes: excludes.map((e) => ({ ...e, slash: !stopDirs, literal: noWild })),
    patterns,
    option: (_name, path) => `with -x '${path}/*'`,
  };
}

/**
 * 7z, 7za, 7zr, 7zz: a (add) and u (update) read the files after the archive, or the
 * whole folder when none is named; -x!pattern and -xr!pattern leave out.
 * @param {string[]} args @returns {ReaderPlan | undefined}
 */
function sevenZipPlan(args) {
  /** @type {string | undefined} */
  let command;
  /** @type {string | undefined} */
  let archive;
  // -r recurses for every name, -r0 for a wildcard name only, -r- (the default) for none
  let recursion = "r-";
  /** @type {{ word: string, recursion?: string }[]} */
  const operands = [];
  /** @type {Exclusion[]} */
  const excludes = [];
  let included = false;
  for (const a of args) {
    if (a.startsWith("-") && a.length > 1) {
      const m = /^-x(r0?|r-)?!(.+)$/i.exec(a);
      if (m) excludes.push({ ...excluding(m[2] ?? "", "zip"), style: m[1] && m[1] !== "r-" ? "7z-r" : "7z" });
      const r = /^-r(0|-)?$/i.exec(a);
      if (r) recursion = `r${r[1] ?? ""}`;
      // -i adds what it names, with its own recursion or the -r of the command
      const i = /^-i(r0?|r-)?([!@])(.*)$/i.exec(a);
      if (i) included = true;
      if (i && i[2] === "!") operands.push({ word: i[3] ?? "", recursion: i[1]?.toLowerCase() });
    } else if (command === undefined) command = a.toLowerCase();
    else if (archive === undefined) archive = a;
    else if (!a.startsWith("@")) operands.push({ word: a });
  }
  if (command !== "a" && command !== "u") return undefined;
  if (operands.length === 0 && !included) operands.push({ word: "." });
  return {
    verb: "archives",
    sources: operands.map((o) => {
      const mode = o.recursion ?? recursion;
      // a name 7z recurses for: it adds whatever bears it at any depth below its folder
      const anyDepth = mode === "r" || (mode === "r0" && isPattern(o.word));
      return { word: o.word, dirs: [], ...(anyDepth ? { anyDepth: /** @type {const} */ ("7z") } : {}) };
    }),
    fed: false,
    excludes,
    patterns: new Set(),
    // 7z stores what a link leads to unless -snl
    follows: !args.some((a) => /^-snl$/i.test(a)),
    option: (name) => `with -xr!${name}`,
  };
}

/**
 * rsync: every operand but the last is a source (a lone operand is listed, not copied);
 * --exclude and -f '- pattern' leave out, unless an include rule or a rule file could
 * take one back; --files-from=- copies the names a pipe hands it.
 * @param {string[]} args @returns {ReaderPlan | undefined}
 */
function rsyncPlan(args) {
  const p = parseOptions(args, "efTBM", RSYNC_VALUE_FLAGS);
  if (hasOption(p, ["--list-only"])) return undefined;
  /** @type {Set<number>} */
  const patterns = new Set();
  /** @type {string[]} */
  const reads = [];
  // -a brings -r, and the last of them and --no-r decides; -d copies what a folder holds at its top only
  let recursive = false;
  let relative = false;
  for (const o of p.options) {
    if (["-r", "--recursive", "-a", "--archive"].includes(o.name)) recursive = true;
    else if (["--no-r", "--no-recursive"].includes(o.name)) recursive = false;
    else if (["-R", "--relative"].includes(o.name)) relative = true;
    else if (["--no-R", "--no-relative"].includes(o.name)) relative = false;
  }
  // its filter rules in order: the first one that matches a path decides
  /** @type {Exclusion[]} */
  let rules = [];
  let trusted = !hasOption(p, ["-F", "--include-from", "--exclude-from"]);
  const rule = (/** @type {boolean} */ include, /** @type {string} */ pattern) => ({
    ...excluding(pattern, "rsync"),
    // a pattern that ends in "/" matches a folder only
    files: !pattern.endsWith("/"),
    include,
    relative,
  });
  for (const o of p.options) {
    if (o.value === undefined) continue;
    if (o.name === "--exclude" || o.name === "--include") {
      // "- " and "+ " in front pick the kind of rule, and "!" alone clears the list
      patterns.add(o.at);
      const prefixed = /^([-+]) (.*)$/.exec(o.value);
      if (o.value === "!") rules = [];
      else rules.push(rule(prefixed ? prefixed[1] === "+" : o.name === "--include", prefixed?.[2] ?? o.value));
    } else if (o.name === "-f" || o.name === "--filter") {
      patterns.add(o.at);
      const m =
        /^(exclude|include|hide|show|protect|risk|clear|merge|dir-merge|[-+HSPR!.:])(,?[^\s_]*)(?:[\s_]\s*(.*))?$/.exec(
          o.value.trim(),
        );
      const kind = m?.[1] ?? "";
      const modifiers = (m?.[2] ?? "").replace(/^,/, "");
      const pattern = m?.[3] ?? "";
      if (["merge", "dir-merge", ".", ":"].includes(kind)) {
        // a merge file's rules could take an excluded folder back; rsync reads the file
        trusted = false;
        if (pattern !== "") reads.push(pattern);
      } else if (kind === "clear" || kind === "!") rules = [];
      else if (["protect", "risk", "P", "R"].includes(kind)) continue;
      else if (!m || modifiers !== "" || pattern === "") trusted = false;
      else rules.push(rule(["include", "show", "+", "S"].includes(kind), pattern));
    }
  }
  // a dry run (no batch file written) copies nothing: it lists names at most
  const dry = hasOption(p, ["-n", "--dry-run"]) && !hasOption(p, ["--write-batch", "--only-write-batch"]);
  const nothing = { verb: /** @type {const} */ ("copies"), sources: [], fed: false, excludes: [], patterns, reads };
  if (dry) return nothing;
  const from = optionValues(p, ["--files-from"]);
  if (from.length > 0) {
    const fed = from.some((o) => isStdin(o.value));
    // --files-from turns off the recursion -a brings; only -r itself reads a listed folder whole
    const recurses = hasOption(p, ["-r", "--recursive"]);
    // the names are read from its source, the first operand
    const namesDirs = p.operands.slice(0, 1).map((o) => o.word);
    return fed ? { ...nothing, fed, recurses, namesDirs } : undefined;
  }
  if (p.operands.length < 2) return undefined;
  const dirs = hasOption(p, ["-d", "--dirs"]);
  if (!recursive && !dirs) return nothing;
  // -d reads the top of a folder spelled "." or with a trailing "/": a models folder's files
  const sources = p.operands
    .slice(0, -1)
    .filter((o) => recursive || o.word === "." || /\/\.?$/.test(o.word))
    .map((o) => ({ word: o.word, dirs: [], ...(recursive ? {} : { top: true }) }));
  return {
    verb: "copies",
    sources,
    fed: false,
    excludes: trusted ? rules : [],
    patterns,
    reads,
    follows: hasOption(p, ["-L", "--copy-links", "-k", "--copy-dirlinks", "--copy-unsafe-links"]),
    option: (name) => `with --exclude=${name}`,
  };
}

/** @type {Map<string, RegExp | null>} */
const GLOBS = new Map();

/**
 * A shell pattern as a regular expression: * and ? stop at "/" unless `slash` (tar's
 * and zip's exclusions, find's -path), ** crosses it, [...] is a class; null when it
 * does not read as one.
 * @param {string} pattern @param {boolean} slash @param {boolean} icase @returns {RegExp | null}
 */
function globRegExp(pattern, slash, icase) {
  const key = `${slash ? "s" : "-"}${icase ? "i" : "-"}${pattern}`;
  const cached = GLOBS.get(key);
  if (cached !== undefined) return cached;
  const literal = (/** @type {string} */ c) => c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] ?? "";
    if (c === "*" && pattern[i + 1] === "*") {
      re += ".*";
      while (pattern[i + 1] === "*") i++;
    } else if (c === "*") re += slash ? ".*" : "[^/]*";
    else if (c === "?") re += slash ? "." : "[^/]";
    else if (c === "[" && pattern.indexOf("]", i + 2) > 0) {
      const end = pattern.indexOf("]", i + 2);
      const body = pattern.slice(i + 1, end).replaceAll("\\", "\\\\");
      re += `[${body.startsWith("!") ? `^${body.slice(1)}` : body}]`;
      i = end;
    } else if (c === "\\" && i + 1 < pattern.length) re += literal(pattern[++i] ?? "");
    else re += literal(c);
  }
  /** @type {RegExp | null} */
  let out;
  try {
    out = new RegExp(`^${re}$`, icase || FOLD ? "i" : "");
  } catch {
    out = null;
  }
  GLOBS.set(key, out);
  return out;
}

/** @param {string} a @param {string} b @returns {string} two "/"-separated paths, joined */
const joinRel = (a, b) => (a === "" ? b : b === "" ? a : `${a}/${b}`);

/** @param {string} path @returns {string[]} the path and every part of it after a "/" */
const suffixes = (path) => path.split("/").map((_, i, parts) => parts.slice(i).join("/"));

/**
 * The program leaves `rel` out by `e`: `rel` is a path below its source ("/"-separated),
 * `spelled` the source as the command spells it, which some programs keep in the paths
 * they match (tar's member names, zip's stored paths, find's output).
 * @param {Exclusion} e @param {string} spelled @param {string} rel @returns {boolean}
 */
function excludedBy(e, spelled, rel) {
  const word = spelled.replaceAll("\\", "/");
  const last = rel.slice(rel.lastIndexOf("/") + 1);
  const test = (/** @type {string} */ pattern, /** @type {string} */ text, /** @type {boolean} */ slash) =>
    globRegExp(pattern, slash, e.icase === true)?.test(text) ?? false;
  switch (e.style) {
    case "diff":
    case "find-name":
      // a base name: diff -x and find -name
      return test(e.pattern, last, false);
    case "tar": {
      // GNU tar: the member name, or any part of it after a "/" (unless --anchored); * crosses "/" (unless
      // --no-wildcards-match-slash); --no-wildcards compares literally; a trailing "/" matches nothing
      const member = joinRel(word.replace(/^\/+/, "").replace(/\/+$/, ""), rel);
      const fold = (/** @type {string} */ s) => (e.icase || FOLD ? s.toLowerCase() : s);
      return (e.anchored ? [member] : suffixes(member)).some((s) =>
        e.literal ? fold(s) === fold(e.pattern) : test(e.pattern, s, e.slash !== false),
      );
    }
    case "rsync":
    case "7z-r": {
      // the path from the transfer's root: a source without a trailing "/" is part of it, and all of the
      // source's path with rsync -R (from a "/./" in it on)
      const root = e.relative
        ? relativeRoot(word)
        : word === "" || word === "." || /\/\.?$/.test(word)
          ? ""
          : posix.basename(word);
      const path = joinRel(root, rel);
      const pattern = e.pattern.replace(/\/$/, "");
      // rsync: "name/***" matches the folder and all it holds
      const forms = e.style === "rsync" && pattern.endsWith("/***") ? [pattern, pattern.slice(0, -4)] : [pattern];
      return forms.some((form) => {
        if (form.startsWith("/")) return e.style === "rsync" && test(form.slice(1), path, false);
        if (!form.includes("/") && !form.includes("**")) return test(form, last, false);
        return suffixes(path).some((s) => test(form, s, false));
      });
    }
    case "zip":
    case "7z": {
      // the stored path, whole: the source as written, without a leading ./ or /
      const stored = word.replace(/^(?:\.\/)+|^\/+/, "").replace(/\/+$/, "");
      const path = joinRel(stored === "." ? "" : stored, rel);
      // zip: * crosses "/" (not after -ws); -nw compares the pattern as it is
      if (e.literal) return path === e.pattern;
      return test(e.pattern, path, e.style === "zip" && e.slash !== false);
    }
    case "find-path":
      return test(e.pattern, joinRel(word.length > 1 ? word.replace(/\/+$/, "") : word || ".", rel), true);
    default:
      return false;
  }
}

/**
 * The exclusions leave the models folder out: a folder on the way to it (or the folder
 * itself) with all it holds, every file in it (one directly in it and one a folder
 * down), or every model extension. `rel` is the models folder below the source, "" when
 * the source lies in it.
 * @param {Exclusion[]} excludes @param {string} spelled the source as the command spells it @param {string} rel
 */
function excludesLeaveOut(excludes, spelled, rel) {
  if (excludes.length === 0) return false;
  if (excludes.some((e) => e.include)) return rulesLeaveOut(excludes, spelled, rel);
  const parts = rel === "" ? [] : rel.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const dir = parts.slice(0, i).join("/");
    if (excludes.some((e) => e.subtree && excludedBy(e, spelled, dir))) return true;
  }
  const out = (/** @type {string} */ file) =>
    excludes.some((e) => e.files && excludedBy(e, spelled, joinRel(rel, file))) ||
    (file.startsWith("d/") && excludes.some((e) => e.subtree && excludedBy(e, spelled, joinRel(rel, "d"))));
  if (["m", "n.x", "d/m", "d/n.x"].every(out)) return true;
  return PROTECTED_SUFFIXES.every((s) => [`m${s}`, `d/Order 2${s}`].every(out));
}

/**
 * rsync's filter rules leave the models folder out: the first rule that matches a path
 * decides, a folder left out is not entered, and an include rule that can match a model
 * file there lets one through, whatever name it has.
 * @param {Exclusion[]} rules @param {string} spelled the source as the command spells it @param {string} rel
 */
function rulesLeaveOut(rules, spelled, rel) {
  /** @param {Exclusion} r @param {string} path a file's */
  const mayName = (r, path) => {
    const pattern = r.pattern.replace(/\/+$/, "");
    const tail = literalTail(pattern);
    if (tail !== "" && !couldNameModel(tail)) return false;
    // its folders match the file's, its last part can end like a model file
    return excludedBy({ ...r, pattern: `${pattern.slice(0, pattern.lastIndexOf("/") + 1)}*` }, spelled, path);
  };
  /** @param {string} path @param {boolean} dir @returns {boolean} the first rule that matches leaves it out */
  const out = (path, dir) => {
    for (const r of rules) {
      if (!dir && !r.files) continue;
      if (excludedBy(r, spelled, path) || (r.include && !dir && mayName(r, path))) return !r.include;
    }
    return false;
  };
  const parts = rel === "" ? [] : rel.split("/");
  for (let i = 1; i <= parts.length; i++) if (out(parts.slice(0, i).join("/"), true)) return true;
  const fileOut = (/** @type {string} */ file) =>
    (file.startsWith("d/") && out(joinRel(rel, "d"), true)) || out(joinRel(rel, file), false);
  if (["m", "n.x", "d/m", "d/n.x"].every(fileOut)) return true;
  return PROTECTED_SUFFIXES.every((s) => [`m${s}`, `d/Order 2${s}`].every(fileOut));
}

/**
 * The path rsync -R keeps of a source: all of it as spelled, from a "/./" in it on,
 * without a leading "/" or "./" and a trailing "/".
 * @param {string} word @returns {string}
 */
function relativeRoot(word) {
  const at = word.indexOf("/./");
  return (at >= 0 ? word.slice(at + 3) : word)
    .replace(/^(?:\.?\/)+/, "")
    .replace(/(?:\/\.?)+$/, "")
    .replace(/^\.$/, "");
}

/**
 * A glob's segments (below the folder its literal start names) can name the folders on
 * the way to the models folder: each one matches, or one holds **.
 * @param {string[]} segments @param {string} rel the models folder below that folder
 */
function globReaches(segments, rel) {
  const parts = rel === "" ? [] : rel.split("/");
  for (let i = 0; i < segments.length && i < parts.length; i++) {
    const s = segments[i] ?? "";
    if (s.includes("**")) return true;
    if (!(globRegExp(s, false, false)?.test(parts[i] ?? "") ?? false)) return false;
  }
  return true;
}

/** @param {Repo} repo @param {string} from a folder above its models folder, or in it @returns {string} the models folder below it ("/"-separated, "" in it) */
function modelsBelow(repo, from) {
  for (const m of [repo.models, repo.modelsReal]) {
    if (m === undefined) continue;
    const rest = within(from, m);
    if (rest !== undefined) return rest.split(sep).join("/");
  }
  return "";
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
 * The names a command reads from its standard input when the guard can see them: the words of
 * the echo or printf (or the here-document a cat prints) that a pipe feeds it, and its own
 * here-strings and here-documents; undefined when there are none.
 * @param {string[]} heredocs @param {Segment | undefined} input @returns {string[] | undefined}
 */
function stdinNames(heredocs, input) {
  const from = input ? programName(input.words[programIndex(input.words)] ?? "") : "";
  const texts = [...(input ? printed(input) : []), ...(input && from === "cat" ? input.heredocs : []), ...heredocs];
  if (texts.length === 0) return undefined;
  // printf's and echo -e's \n and \t end a name as a newline does
  const names = texts
    .join("\n")
    .replace(/\\[ntr0]/g, "\n")
    .split(/\s+/);
  return names.filter((n) => n !== "");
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
        `to keep model files out of the conversation. Use the ${SERVER_TITLE} tools (list_models, get_outline, ` +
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
    editNotations: EDIT_NOTATIONS,
    hints: Object.fromEntries([...Object.keys(NOTATIONS), "decision-tests"].map((n) => [n, hintFor(n)])),
    serverTitle: SERVER_TITLE,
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
