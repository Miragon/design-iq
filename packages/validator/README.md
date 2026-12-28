# @miragon/design-iq-validator

Deterministic validator for designIQ content repositories: `designiq.yml` discovery, BPMN
structural checks (flow soundness, complete BPMNDI coverage), DMN structure and DMNDI coverage,
the generic cross-model reference rule (every required reference must resolve in the repo:
`callActivity` calls, `businessRuleTask` decides, the models a board shows), the schema check of
the Miragon JSON notations, the strict read of a board, and a per-mediaKind parse baseline for
every other registered notation (a file that is no JSON or XML is an ERROR; DSL notations are
lenient by design; a `mermaid` fence in a Markdown document that does not start with a diagram
type such as `flowchart` or `sequenceDiagram` is a WARN, `mermaid/diagram-type`, naming the
document's line; another casing passes only where mermaid draws it, so `Ishikawa` passes and
`Flowchart` warns). Every finding
carries a stable `ruleId` (e.g. `bpmn/flow`, `dmn/di`, `refs/dangling`). It treats the target
repo as pure data — it never executes content-repo code. Exit code 0 = no errors (warnings
allowed), 1 = errors.

An id that several findings name (a process's id in each of its nodes' `bpmn/flow` findings, a
decision's in each of its rules' `dmn/rules` and requirements' `dmn/requirements`) is written
whole up to 40 characters, a longer one cut after 40 with "...": a decision's id of 1,000,000
characters named in each of 600 rules' findings made 600 MB of messages from a file of 1.1 MB.

A models folder that is a link out of the checkout, or into its `.git` folder, is an ERROR
(`content/models-folder-link`) and no file in it is read: a link to another folder of the same
checkout is a models folder like any other.

A model's id is its file stem, one per notation. A second file of the same notation and stem in
another folder (`sales/onboarding.bpmn` beside `hr/onboarding.bpmn`) is in no listing of designIQ:
nothing opens or links it. It is an ERROR (`content/duplicate-id`) on that file which names the one
designIQ lists, and the file is checked like every model. A `.bpmn` and a `.dmn` may share a stem.

## BPMN and DMN

Every id of a BPMN or DMN element stands once in its file, its diagram included: shapes, edges,
planes and diagrams, and a DMN table's rules, entries, inputs and outputs share one id space with
the model. bpmn-js and dmn-js keep the first element of an id and drop the others with the next
save, so a second one is an ERROR (`bpmn/ids`, `dmn/ids`) that names the elements, e.g.
`id 'Task_check' is used by 2 elements (userTask, task)`. An id an extension element carries (a
Camunda form field) is no id of the model and is not counted. A `BPMNShape` or `DMNShape` without
`dc:Bounds` is an ERROR (`bpmn/di`, `dmn/di`): the canvas cannot draw it, and bpmn-js drops the
shape and the edges at it with its next save. An edge without waypoints passes: bpmn-js keeps it.

Every namespace prefix a tag or an attribute uses must be declared on that element or above it
(`bpmn/xml`, `dmn/xml`). Only the names count: a prefix in a comment, a CDATA section, a text
(a payload example in a documentation, `<inv:Invoice inv:id="1"/>`) or a processing instruction
is no use of one.

The file is also read the way bpmn-js and dmn-js read it, with bpmn-moddle (and designIQ's
sticky extension) or dmn-moddle. What they leave out, the canvas cannot show and a save from it
would drop, so the editor locks while its text holds one, and each is an ERROR:

- an id they do not take (`bpmn/ids`, `dmn/ids`): an id starts with a letter or `_` and holds
  only ASCII letters, digits, `_`, `-` and `.`, so `Task_Auftrag_prüfen`, `1_check` or an id
  with a space is refused, though XML allows each
- a second element of an id that the checks above do not name, a sticky's included: stickies
  share the model's id space (`bpmn/ids`)
- an element where the schema has none (`bpmn/schema`, `dmn/schema`), such as `camunda:formData`
  directly under a task instead of in its `extensionElements`, or a DMN rule outside its table

Text in an element that holds none is dropped without a lock: a WARN (`bpmn/schema`,
`dmn/schema`). An attribute they do not know is kept, and a reference to an id the file does not
have points at nothing: neither is a finding.

An XML comment is no part of the model, and bpmn-js and dmn-js keep none: the first edit on the
canvas writes the file back without it. Each file with comments gets one WARN (`bpmn/comment`,
`dmn/comment`) that names their lines, so the note can move into a documentation, a description
or a text annotation first. A `<!--` in a CDATA section is text, no comment.

A FEEL text of a decision (a rule's cell, an input's expression, a literal expression) too large
for the engine (more than 2,000 FEEL tokens, brackets nested deeper than 500, or names that alone
take more steps of FEEL than a file may) is a WARN (`dmn/feel-size`) that names it by the ids of
its decision, rule and column and says what makes it too large, never quoting it: the decision
analysis does not check such a text (`decision/feel-too-long` with `--decisions`), and the engine
does not evaluate a decision that holds one. A column's allowed values are no such text: the
analysis and the engine read them without the engine's parser, however many they are. The text is
weighed in one pass, without the engine (`@designiq/decisions/feel-size`), so the rule adds no
parse to a save, and it never refuses one.

A file the XML parser cannot read is an ERROR of that file (`bpmn/xml`, `dmn/xml`), and the run
goes on with the other files: a comment left open at the end, or a DOCTYPE that declares an
external entity. No external entity is ever read; a model needs no DOCTYPE.

A `callActivity` names the process it calls by the process's file stem, in `calledElement` or,
as Camunda 8 writes it, in `<zeebe:calledElement processId="…">`. A call that resolves to no
process of the repository is a WARN (`refs/dangling`); one through `processId` adds that the
value must be a file stem, since Camunda 8 names the process by its id.

A process that no pool of the diagram shows (its elements outside the pools, as Signavio and
Trisotech export them) is drawn by none of the bpmn-js modelers, and every save of one drops its
elements' shapes and edges from the diagram. The canvas stays editable, and it is a WARN
(`bpmn/di`) naming the process and its elements.

A BPMN model whose only flow node is one none start event, with no sequence flow or message flow,
is a fresh draft: designIQ creates every new BPMN model that way, so its start event is not
reported as a dead end. With a second flow node anywhere in the model (in another pool too), a
trigger on the event or any flow, every rule applies.

## Team Topologies, Context Maps and Value Chains

A `.tt`/`.ttm.json`, `.cm.json` or `.vc.json` file is parsed with the schema model its canvas
opens it with (`@miragon/team-topologies-schema-model`, `@miragon/context-maps-schema-model`,
`@miragon/value-chain-schema-model`). Whatever the schema model refuses, the canvas cannot open,
so each refusal is an ERROR (`team-topology/schema`, `context-map/schema`,
`value-chain/schema`) that names the offending value by its JSON path, e.g.
`nodes[1].id: duplicate id "a"` (a Team Topology names it by its first four keys). Refused among others:

- a duplicate id, and the ids the diagram keeps for itself: `tt-root`, `cm-root`, `vc-root`,
  every id starting with `__implicitroot`, and `assoc_<annotation id>` in a Team Topology;
- in all three notations, an id that names a built-in JavaScript object property such as
  `constructor`, `toString` or `__proto__`: the canvas keeps its elements in a plain object and
  cannot import it;
- in all three notations, objects and arrays nested more than 100 levels deep, the document
  counting as the first, at the first level too deep;
- in a Team Topology whose `version` is not 1, a file without `version` included: an interaction
  without `position` or `size`, at the missing field (`interactions[0].size`). Opened anyway, it
  would drop out of the file with the next save. A version 1 file still loses its edge
  interactions, which have no geometry;
- in a Context Map: a JSON list instead of an object, a `version` newer than 1, coordinates or
  sizes beyond 1,000,000, and a repeated id at the path of the repeat, e.g.
  `contexts.2.id: duplicate id "a"; ids must be unique across contexts and relationships`;
- in a Value Chain: keys other than `x`, `y`, `width`, `height` in `bounds` and other than `x`,
  `y` in a waypoint, coordinates beyond ±1e9 and a `__proto__` key anywhere.

A Context Map's strategic-DDD rules (`ContextMap.validate()`, e.g. `protect-or-conform`,
`endpoints-on-map`) are WARNs, `context-map/semantics`, with the rule named at the end of the
message: the canvas opens such a map and marks the finding.

A Team Topology's interaction names no teams: it is a shape placed between the two it relates.
Its ends are read from where it sits: it is seated when it overlaps exactly two teams (a team
drawn around another one it overlaps, such as a platform around its own teams, does not count), and lies
in a gap when it overlaps none and the nearest team on each side, within the interaction's own
extent, faces it. When it lies in a gap on both axes, the narrower one counts (the pair whose
facing edges are closer); two gaps of the same width name no pair. The canvas opens the file
whatever an interaction overlaps, so these are WARNs:

- `team-topology/interaction-ends`: an interaction not seated on two teams. When it lies in the
  gap between two teams the message names them, e.g.
  `interaction "int-pe-om" sits in the gap between "team-process-excellence" and "team-order-management" without overlapping either`;
  otherwise it says what the interaction overlaps (one team, three or more, or none), and which
  team drawn around another it does not count;
- `team-topology/interaction-duplicate`: a second interaction between the same two teams;
- `team-topology/interaction-direction`: an x-as-a-service whose upper team is a platform. The
  canvas draws the x-as-a-service glyph apex up, so the lower team is the provider; the file
  stores no provider, so only the team types show that the picture is upside down.

Paths count in the file, a Team Topology's interactions included. Some rules only run once the
document's shape is valid: the id rules of a Team Topology and a Value Chain, a Team Topology's
interaction rules and a Context Map's strategic-DDD rules. Fixing the reported errors can therefore bring up further ones, so check
again until the file is clean.

## Boards

A `.board` file is one JSON line per element after a header line, and it is read as strictly as
the board's canvas reads it back (`@miragon/board-schema-model`): a line or a key the board's reader
skips, and the next save would therefore drop, is an ERROR, `board/parse`, that names the line,
e.g. `line 3 repeats the element id n_a`. Refused: a line that is no JSON or no JSON object,
elements without a header line, a second header, a header of another format version or with keys
the board does not write back, an element without a string `id` or with an id another line already
has, and a key named `__proto__` at any depth (also as an element id). An empty file is a new
board. Attributes and element kinds the board does not know pass: the board keeps them.

The reader takes each line as JSON reads it, and the next save writes that back in the board's
canonical form, which normalizes the JSON itself. A key a line repeats keeps its last value, the
one every JSON reader sees, and a number is written as the double it reads as, so an integer
beyond 2^53 loses its last digits, a number out of range (`1e400`) is written as `null` and `-0`
as `0`. None of these is refused.

The models a board shows (its model nodes, by their repository path) are references like a
`callActivity`'s, resolved by notation and file stem. A model that is not in the repository is a
WARN, `refs/dangling`. So is a path outside the models folder, even when a model of its notation
and stem is in the folder: the message names the path as outside, since only the files in the
models folder are models. A path in the models folder that names where a model was before it moved
to another folder is a WARN, `refs/stale-path`, that says where it is now. A board shown on a board
is a WARN, `board/nested-board`: the canvas cannot show it.

## Usage

<!-- x-release-please-start-major -->

```sh
# validate the content repo in the current directory
npx @miragon/design-iq-validator@6 --root .

# validate a single process
npx @miragon/design-iq-validator@6 --root . order-to-cash

# one JSON object with every finding and its rule id, for a script or CI annotations
npx @miragon/design-iq-validator@6 --root . --format json

# and the decision gate: the FEEL of every decision, and its test cases
npx @miragon/design-iq-validator@6 --root . --decisions

# findings without their messages, for an AI assistant's tools
npx @miragon/design-iq-validator@6 --root . --sanitize
```

<!-- x-release-please-end -->

`--format json` prints one object instead of the lines: `ok`, the counts of `errors` and
`warnings`, what was `checked`, and `findings`, each with its `severity`, `ruleId`, `file` and
`message`. The exit code is the same in both formats: 0 without errors, 1 with errors, 2 for
wrong usage. `--help` prints the usage, `--version` the version.

A report reaches a pipe whole (`designiq-validate ... | wc -c`): the CLI ends once stdout has
taken it, and in text it writes the next line only while the pipe keeps up. It used to end
right after the last line, and a pipe lost what still waited: 65,627 bytes of a report of
600 MB arrived, without the summary line. A reader that stops early and closes the pipe
(`| head -1`, `| grep -q`) ends the report quietly, and the exit code stays the report's own.
A JSON report too large for one string (512 MiB, a decision of 1 MB whose 8,000 findings each
list an output's 8,000 allowed values) is one object that says so instead: `ok` false, the
counts and what was `checked`, and one finding `report/too-large` (its message on stderr too),
with exit code 1. Run such a repository with `--format text`, which writes the report line by
line, or, where it holds several models, validate one model at a time.

`--sanitize` leaves every finding's message out, since a parser's message can quote the model's
source (`Unexpected token 'D', ..."contexts": [Draft`): a finding is printed as its severity,
file, the line its message names and its rule id (`[WARN] processes/map.owm line 2:
wardley/parse`), and with `--format json` it carries `severity`, `ruleId`, `file` and `line`
only. The summary and the exit code stay as they are. designIQ local's guard lets an AI
assistant run the validator on a content repository only with this flag; the validate tool of
designIQ local gives the same findings with a fixed sentence per rule.

## Decisions

`--decisions` adds the decision gate to a run, the one a content repository's CI runs on every
pull request. For every `.dmn` it reports what needs the FEEL engine, as rules of the family
`decision/`:

- the analysis of the decision (`decision/<check>`): FEEL that does not parse
  (`decision/feel-syntax`, an ERROR, since an engine reads a broken rule as one that did not
  match), a number with an exponent (`decision/feel-exponent`, an ERROR: FEEL has none, and
  the engine reads `1e2` as 1), a rule an earlier one shadows, two rules of a UNIQUE table (or
  of an ANY table, with results that differ) that one input matches together, a WARN that
  names that input (`decision/rules-overlap`: no save is refused for it), a requirement whose
  result nothing reads, a cycle, a FEEL text too long to check (`decision/feel-too-long`, a WARN:
  more than 2,000 tokens, or an input's name of more than 2,000 characters) and the texts left
  past the file's bound of FEEL (`decision/feel-unchecked`, a WARN). Where the overlap check stops at its bound, `analyze_decision`
  says so; the gate leaves that note out. A finding's line starts with where it sits,
  `(credit-limit-check/Rule_small_order/Order value)`: the decision, the rule and the column
  by their ids, one longer than 40 characters by its place (`rule 3`, `input 2`), since its
  message writes it once, cut after 40 characters, and one without an id by its place too;
- its test cases, `<decision>.tests.yaml` next to it: a failing case is an ERROR
  (`decision/test-failed`) that names the case and both values, a case without an expectation
  a WARN with the value it gives today (`decision/test-pending`), and so are a rule no case
  decides (`decision/uncovered-rule`) and a decision without a test file (`decision/no-tests`).
  What they write stays in proportion to the files: a failing case names six of its failure
  lines at most, each cut after 300 characters, and how many more, at least three of them about
  its expectations where it has as many; a pending case its value cut after 200 characters; an
  uncovered rule its decision and its id, one longer than 40 characters cut and named by its
  place (`decision 2`, `rule 3`), one without an id by its place alone (`(decision 1)/(rule 2)`).
  A test file that is no suite is an ERROR (`decision/tests-invalid`), and so is one that is a
  link: no link leads out of a content repository, so the gate reads no file through one.
  Cases the engine does not run are one ERROR on the test file (`decision/tests-not-run`): the
  decision holds a FEEL text it would evaluate of more than 2,000 tokens, a name it would bind
  of more than 2,000 characters, or texts that cost one scenario more FEEL than it evaluates,
  which the message says in the engine's words, naming the text by its ids.

The summary counts the cases run (`7 decision test case(s) run`, then `7 not run` where the
engine does not evaluate a decision), and `--format json` carries them as
`decisionCases: { run, failed, notRun }`, `notRun` only where there are any. The gate is the computation the Live Host's decision
tools and the DMN editor's Checks panel run, on the same engine. Without the flag a run checks
the models alone, as before.

As a library, the package exports `checkBpmnXml`, `checkDmnXml`, `checkModel` and their
`Finding` type, with declarations for TypeScript (`dist/validate.d.ts`).

In the source, `src/validate.ts` is that entry and nothing else. Each notation's check of a
model text is a module of its own in `src/notations/`, beside what they share (`finding.ts`,
`xml.ts` for BPMN and DMN, `dsl.ts` for the text DSLs' readers, `schema.ts`); `src/check.ts`
dispatches a file to its notation, `src/folder.ts` holds the checks of the repository as a whole
(discovery, the models folder, duplicate ids, references between models) and `src/cli/` the CLI,
which `src/cli.ts` starts. A notation's module imports no other notation's module and nothing
above it (`pnpm arch`, rule `validator-notations-stand-alone`).

`--root` points at any checkout that follows the content contract (a root `designiq.yml` naming
the models folder — `models:`, legacy alias `processes:`). A repo that still carries the legacy
file name `bpmiq.yml` validates unchanged, plus one `[WARN]` that suggests the rename
(`git mv bpmiq.yml designiq.yml`); the exit code is not affected.

## Versions

The validator is released together with designIQ and carries its version: one release for the
platform, the plugin's skills and both npm packages, so a skill and the validator it runs come
from the same commit. Pin the major in a script or CI, as the skills do
(`npx @miragon/design-iq-validator@6`): the exact version of a release can be named in the <!-- x-release-please-major -->
plugin before npm has published it. Within a major, a check that fails content an earlier
release passed arrives as a `WARN` first and becomes an `ERROR` with the next major.

## Part of designIQ

Source, content contract, and the example content repo live in
[Miragon/design-iq](https://github.com/Miragon/design-iq) — see
[docs/on-prem](https://github.com/Miragon/design-iq/tree/main/docs/on-prem) for running the
platform yourself.

## License

MIT
