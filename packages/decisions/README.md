# @designiq/decisions

Simulation, analysis and tests for DMN decisions — **one implementation, every side**.

```ts
import { analyzeDecision, simulateDecision } from "@designiq/decisions";
import { runDecisionTests, parseTestSuite } from "@designiq/decisions/tests";
```

## Isomorphic on purpose

This package runs unchanged in Node **and** in the browser. Its engine is
[`@emaarco/dmn-js-simulation`](https://github.com/emaarco/dmn-js-simulation) (FEEL via
[`feelin`](https://github.com/nikku/feelin)) — the add-on the dmn-js modeler mounts in the
browser — driven through the platform's own DMN parse (`@designiq/notations`, itself pure).
Nothing it exports touches a Node builtin.

| Where                                  | What it does                                                     |
| -------------------------------------- | ---------------------------------------------------------------- |
| `apps/live-host` (Node)                | the `/mcp` decision tools; the release PR's **Decision impact**  |
| `@miragon/design-iq-validator` (Node)  | `--decisions`: the gate (`./gate`), every `.dmn` and its cases   |
| `apps/web` — live DMN editor (browser) | the **Checks** panel: findings + "try a scenario", no round-trip |
| `apps/web` — MCP-App widget (browser)  | maps the dmn-js simulator's columns onto scenario variables      |

So a scenario a human clicks, one an agent simulates through MCP and one CI runs are the
**same computation**, not three implementations that agree until they don't.

The walk over a DRD is the one step that is designIQ's own (`evaluateDrd` in `engine.ts`).
It follows the engine's `evaluate` step for step (its order, its skips, its evaluation of each
decision) and differs in what it hands a decision: the names of the context its FEEL could
read (`context-names.ts`), not every InputData and every result so far. feelin copies and
indexes the whole context on every evaluate, so the engine's walk costs the square of the
decisions: 10,000 literal decisions took 142 seconds per scenario, and take about one. A name
is kept for a decision when each of its pieces (split at white space and at `. / - ' + * ^`)
occurs in the decision's input expressions or its literal expression and that text is at least
as long as the pieces together (feelin reads a name from one token of the text for each piece),
and `?` and a name that starts with `date and time` are kept wherever they could change how
feelin reads a text. The order and the names each decision could read are worked out once for
a model (`drdEvaluator`), and a name no text of the model is long enough to spell is never
indexed: an InputData of 1,000,000 characters that nothing reads cost each case 2 seconds and
370 MB, and costs nothing now. An InputData or a decision named `__proto__` sets the context's
prototype as an assignment does in the engine, and each decision's context keeps it.
A decision table's output cells are the walk's too (`evaluateTable`): the engine evaluates the
input expressions and matches the rules, and binds every input column's expression and label for
each output cell it evaluates, so a table of 40 columns and 770 rules that all match took 16
seconds for 5 cases; the walk hands each output cell the names of those it could read, and
takes 8. The hit policy and the result are the engine's own (`HitPolicyResolver`).
`test/engine-drd.test.ts` holds the walk to the engine's own on the repository's models, on
targeted names and on random DRDs (`DESIGNIQ_DRD_FUZZ=<count>` runs more of them). The
dmn-js widget's DRD panel runs the engine's walk, with the same results. No module of
the package reads a file: the validator reads them for the gate, and a host hands the test
file's I/O to `./sidecar` ([below](#reading-and-saving-the-test-file)). `pnpm arch` fails the
build if one ever imports `node:fs` & co. or `node:crypto` (rule
`decisions-lib-stays-isomorphic`).

One caveat worth knowing when crossing into a dmn-js simulator: it holds a **column's**
value (what the input expression computed), a scenario holds a **variable's** value (what
the model reads). Those coincide only for a plain read — `variableOf()` is the shared
answer to "can this column be stated as a scenario key?", so both browser consumers skip
a computed column instead of inventing a key nothing binds.

| Function             | What it answers                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `simulateDecision`   | Given these values, which rules fire and what comes out? (whole DRD, in dependency order)  |
| `analyzeDecision`    | What is wrong with this decision without any test data — and what values would a test use? |
| `runDecisionTests`   | Do the stored cases still hold, and which rules does no case ever exercise?                |
| `recordExpectations` | Freeze what the decision does today (golden master) for cases that carry no expectation.   |

## Why analysis exists

Every FEEL engine treats a broken expression as "did not match". A typo in a rule is
therefore indistinguishable from a rule that legitimately did not apply — the model looks
fine and quietly decides nothing. `analyzeDecision` is the only place that tells the two
apart. It also reports what the engine cannot: rules that can never be reported under the
hit policy, requirements whose result variable nothing reads, cycles.

A rule whose output is not among its column's allowed values is a WARN,
`output-value-not-allowed`. The check trims each allowed value once per column and looks a
rule's trimmed output up among them (trimmed and compared again for each rule, 4,000 rules
against 20,000 values took 5 seconds), and its message names six of the values, each cut
after 40 characters (a string closed again, `"aaa..."`), and how many more (`"value 0", …,
"value 5" and 7,994 more`): the whole list in each message made 2,000 rules against 8,000
values an analysis of 254 MB of JSON, and 64,000 rules (7.76 MB) ran the process out of heap.

A number written with an exponent (`1e5`) is an ERROR, `feel-exponent`: FEEL has no such
notation, and the engine reads `1e5` as 1. Its message says what the engine reads, asked of
the engine once per distinct literal in an analysis: asked again for each cell, a table of
15,000 rules whose 180,000 cells write `1e5` took 3.9 seconds, 1.7 of them in the engine.

A text the analysis does not hand feelin is a WARN ([below](#how-much-feel-a-text-is)):
`feel-too-long` for a cell, an input expression or a literal expression that weighs more than
2,000 FEEL tokens (or nests brackets more than 500 deep, or holds a name of more than 65,536
characters, or whose names alone take more steps of FEEL than a file may), and for an input
whose expression or label has more than 2,000 characters, which the engine binds as a name and
does not evaluate. Its message says what makes the text too large and never quotes it (`rule
'R7', column 'Age': the cell holds 2,450 FEEL tokens, over the bound of 2,000, so its syntax is
not checked and it makes no claim in the overlap check`). The texts of a file share 1,500,000
steps of FEEL (the variables' parses first, a parse of a text that met a syntax error 40 steps
per token more): past them no text is parsed, and
one WARN, `feel-unchecked`, names the first and counts them (`the FEEL syntax check stopped at
rule 'R412', column 'Age' of decision 'd' at its bound of 1,500,000 steps, which the texts of
the file share: 3,291 texts are not checked`). A text not read makes no claim: a cell none in
the overlap check, an output counts as computed, an input column's expression is read as one
that does not parse, and the variables of an input expression or a literal expression are the
InputData whose names it could spell (it may name more, never fewer, so no requirement reads as
unused for it). Before, 7.9 MB of cells of 2,000 characters took 48 to 180 seconds of CPU, and
a cell of 256,000 numbers ran the process out of memory.

Findings are conservative by design. Rule shadowing, for instance, is only reported when
one entry literally subsumes another (`-`, or an identical test) — never for ranges that
would need interval arithmetic, because a false "unreachable" is worse than a missed one.
Under ANY a subsumed rule counts only where its results and the earlier rule's certainly
differ as the engine compares them: in some output both yield a literal, of other values
(`10` and `10.0` agree, as do an empty entry, one the rule leaves out and `null`), under the
keys the engine reports results by, and neither can hide its results under `__proto__` or
`toJSON` ([below](#rules-that-match-together)). A result an entry computes may be the other
rule's (`5 + 5` and `10`, `null + 1` and an empty entry), so it tells no two apart.

The shadow check finds the first earlier rule that subsumes a rule by a search over the
earlier rules' entries, column by column, and leaves out what cannot come first. A rule no
earlier rule subsumes leaves nothing out: its search visits each earlier entry its own
entries match, so 8,192 rules over every mix of `-` and one test in 13 columns, then 4,300
that none of them subsumes, took seconds. Each entry the search visits is a step, at most
4,000,000 in one analysis (`SHADOW_BUDGET`), which every decision table of the file shares:
the analysis checks each of them, so a bound per table would grow with the number of tables.
Once a step would pass it the search stops, and an INFO, `rules-shadow-unchecked`, names the
rule it stopped at: from that rule on, a rule is named only as a duplicate of an identical
earlier one, and the others go to the overlap check below, which is bounded on its own. A
later table is searched no more either: its rules too are named only as duplicates, and the
INFO counts each later table whose search would take a step (`and the rules of 2 later
tables`), which gets no INFO of its own: an INFO for each, which no step counts, made 16,000
small tables after one that spent the bound twelve times main's analysis. The INFO's message
cuts every id at 40 characters; its `decision` and `rule` hold an id only where the message
names it whole.

The analysis keys no map or set by a text of the file longer than 16,383 code units. A cell's
entry, a rule's identity (its entries), a literal of a variable's profile, an allowed output
value and a run of name characters the mention search reads in a decision's text (below) are
each numbered by their text (`text-numbers.ts`), a longer text by the numbers of its pieces of
16,383 units. V8 hashes a longer string by its length alone, and the first
lookup of a string in a map, a set or an object finds it among the strings of its hash in V8's
one table of strings for the process, so each such text was compared with every one as long:
a FIRST table of 960 rules whose cells are distinct string literals of 16,408 units took 2.7
seconds of CPU time, now 0.37, and one of 480 rules 0.54, now 0.21, as fast as cells of 16,006
units. Maps keyed by an id or a variable's name stay as they are: the reader and the engine key
the same strings before the analysis does.

### What a finding writes

A finding writes an id or a name of the file (a decision's id, a rule's, a column's label or
name, a variable's name) whole only where it is at most 40 characters, in its message and in
its fields alike. A longer one its message cuts after 40 characters (`'Rxxx...'`), its fields
(`decision`, `rule`, `earlier`, `column`) leave out, and its places name it whatever its
length: `decisionAt` (the decision among the file's, in the order of the analysis's `rules`),
`ruleAt` and `earlierAt` (the rule and the earlier rule among the table's rules), `inputAt`
and `outputAt` (the column among the table's inputs or outputs). Every finding about a
decision, a rule or a column has them; a consumer reads the element against the file the
analysis read (`file.decisions[f.decisionAt].rules[f.ruleAt]`), or against the analysis's own
`rules` (`rules[f.decisionAt].ruleIds[f.ruleAt]`). A message that names two rules (a
duplicate, a shadowed rule, an overlap) also gives a cut one its number in the table, as two
ids that share their first 40 characters read the same cut: `the earlier 'Rxxx...' (rule 1)`.
So what the analysis writes out stays linear in the file, whatever its ids: the id of a rule
that shadowed 300 later ones, 1,000,000 letters long, was written once for each of them, and
the analysis of that file of 1 MB took 301 MB of JSON (at 600 rules more than a string holds,
and designIQ local's server process died answering it); a rule's own id, a decision's and an
output's name, quoted by every finding about them, did the same. Two ids are written whole
whatever their length: the element a requirement names (`requirement-dangling`,
`requirement-unused`), which the file writes in that requirement too, and the ids and names of
an overlap's finding in its `example`, within that check's bound of 500,000 bytes below. A
cell's own text is written in the findings about that cell only.

A cycle of requirements is one `requirement-cycle` per set of decisions that require each
other, on its first decision (`decisionAt`): it names the shortest loop from that decision
back to it, ten decisions at most and then how many more (`d0 → d1 → ... → d8 → (3991 more) →
d0`), and how many require each other in all where that is more than the loop. It was one
finding per requirement back into a loop, each naming the path to it: a loop of 4,000
decisions that 1,000 requirements close wrote 172 MB of JSON from a file of 2.4 MB, and 13,000
of them ran the process out of memory. The decisions are walked on a stack of the analysis's
own, so a chain of thousands of decisions no longer overflows the call stack.

A required decision is `requirement-unused` (a WARN) when the decision's text, its input
expressions and its literal expression read as they are, names its variable nowhere on its
own: where the characters on both sides of the name are no name characters (a letter, a
digit or `_` of any script) or the text's edge. The analysis reads each decision's text once
into its runs of name characters (`mentions.ts`), so a variable of one word is a lookup, and
a variable of several words is looked for only where its first word can start a run. It
searched the text again for each requirement, through every occurrence of the name inside a
longer name too: 500 names `x`, `xx`, ... against a string literal of 200,000 x's took 29
seconds of CPU time for the analysis, and 2,000 requirements of a text of 1 MB that names
none of them 6.6; now 0.3 and 0.6. A name that starts or ends with a character no name has
(a variable called `.x`) is still looked for at each place its words take in the text, so
such names cost their number times those places: 500 of them against a text of 50,000 `.x`
took 15 seconds and take 0.6. From such a place the text is searched for the name, and each
search ends at an occurrence of it, as each step of the old search did, so it never reads more
of the text than that did. A comparison with the text at each place would read a name of 1,003
units up to its end at each of 20,000 places of a run of a's one space apart: a file of 2.7 MB
took 67 seconds that way in the validator's decision gate, 0.6 now and 0.4 before.

### An element without an id

The view reads a decision, a rule, a column or an InputData without an id as one whose id is
empty, as it reads `id=""` (`@designiq/notations` makes up no id for one). The validator
reports a decision without an id (`dmn/structure`); here such a file is checked, simulated and
tested like any other. Before, a decision without an id reached the package as `undefined`,
and the analysis and a test run threw a `TypeError` (the gate's `decision/unreadable`), and a
rule or a column without one was `Rule_2` or `Input_1`, an id the file does not have, which
could also be another one's.

A message names an element without an id by its place alone, as it names a long id by its cut
and its place: `decision (decision 2) has no rules`, `rule (rule 3) leaves output 'x' empty`,
`rule (rule 2) tests exactly the same inputs as (rule 1)`, a test's `decision (decision 1):
expected 2, got 1` and the gate's `no case decides (decision 1)/(rule 2)`. A finding's fields
leave the empty id out and carry its places (`decisionAt`, `ruleAt`). The simulation, a test
run and the analysis's `rules` name a rule without an id by its place in its table, `(rule 3)`
(`ruleKeyOf`): the engine reports the rules that match by their place, so the name is exact, a
case's `expect.rules` expects such a rule by it, and no id of a file can be it (an XML id
holds no space or parenthesis). A decision is keyed by its id in the simulation, so decisions
without an id read as decisions that share one id, the empty one, as two decisions of one id
read: the view gives each the information requirements of all of them, the engine's walk
evaluates the last of them, and a simulation reports its value under the first one's name and
variable. A result names such a decision by its empty id (`order`, `id`, a run's `decision`
and `actual.decisions`), and coverage by its place. A decision without a variable, a name or
an id binds its result to no name (it was `undefined`). A column has no id in what the package
writes: it is named by its label (an output by its name) or its place (`#2`).

### Rules that match together

UNIQUE allows one rule per input, ANY several only when their results agree; the simulator
reports a violation only for an input that hits it, and every case of a test file can pass
while the table breaks its hit policy (UNIQUE reports the first rule that matched). So for a
UNIQUE table, and for an ANY table where two results certainly differ (literals of other
values under one key the engine reports a result by: an output's name, else its label, else
`result`, and of columns that share one only the last counts, since its value is the one the
engine keeps; never `__proto__`, under which the engine, setting a result by assignment,
keeps no literal), `rules-overlap` (a WARN, `overlap.ts`) names each rule with the first
earlier rule one input matches together with it, and that input: in the message, and as
`example`, by variable, the `given` of a simulation. Its `rule` is the later rule, `earlier`
the earlier one (each where it is at most 40 characters, [above](#what-a-finding-writes)), and
`earlierAt` the earlier one's place in the table; `earlierRuleOf(finding, file)` reads the
earlier rule of every rule finding (a duplicate, a shadowed rule, an overlap) from that place:

```text
rules 'Rule_key_account' and 'Rule_small_order' both match one input (customerSegment
"key-account", orderValue 1000, overdueInvoices 0): it violates UNIQUE
```

The claim is certain or there is none. The check reads `-` and empty cells, number, string
and boolean literals, comparisons with a number (`<`, `<=`, `>`, `>=`, `=`, `!=`), ranges of
numbers (`[1..5]`, `(1..5)`, `]1..5[` and their mixes), `=` and `!=` with a string or a
boolean, lists of one kind of these and `not(...)` of such a list. A cell of any other shape
(a function, a name, a date, a range read backwards) makes no claim for its rule. A column
reads a variable when its expression is the variable's name, of any script and of words too
(`größe`, `Kunden Typ`). A column whose value nobody states as it is (an expression that
computes, another decision's result, a variable named `__proto__` or whose id is empty,
`__proto__` or another's too, which the engine binds no stated value to, as it keeps a
scenario's values by variable id) counts only where both rules leave it open, and two
columns that read one variable take one value. The value respects the variable's and the
columns' types (a whole number for an `integer` or `long`) and the column's allowed values
(a cell that excludes values takes one the column lists, and stays an exclusion until then),
and is never a blank string, which the simulator reads as missing. A column's allowed values
are read once an example needs them: a list of literals as a cell writes them (a number, a
string without an escape, a boolean) as it is, any other list whole, as the engine reads a
cell, once one pass over its text found only the shapes the check reads in a cell (no
comment either), with at most 100 code units of space in a row (`MAX_SPACE_RUN`). A text of
any other shape is not read and never reaches the engine's parser, which takes a time that
grows faster than its text for one of many tokens without a comma (allowed values of 20,000
words `x` took 5 seconds, of 25,000 items `1.` ran out of heap and ended the process) and
with the square of a long run of some space (79,000 U+1680 in a range took 34 seconds,
60,000 U+2028 after `not` 40). A rule with a cell in a column whose allowed values the check
does not read makes no claim, and so does a rule with a cell that holds a longer run of
space than that between its tokens (the space in a string is none, as the engine reads a
string in a time its length bounds, and a cell with a comment is not read, as a quote in a
comment starts no string): the engine parses a cell again for each value it is asked about
(`not`, 10,000 U+2028 and `(0)`, overlapped by 30 later rules, took 8.8 seconds). A string
longer than 16,383 code units as written is not read either (`MAX_STRING_UNITS`): V8 hashes
a longer string by its length alone, so each one a set looks up is compared with every one as
long (two columns of 200 allowed strings of 17,000 characters and 40 rules took 12 seconds); in a cell such a string makes no claim, a column that allows one is
not read, and as a result it counts as computed. Each string the check reads is kept as one
copy per analysis, so a lookup tells two equal ones equal at once (240 blank allowed values
of 16,383 code units that a rule listed too, compared with its copies for each pair of 400
rules, took 9 to 14 seconds). Last, the engine's own unary tests are asked whether every
cell of both rules accepts it. Under ANY a rule that writes a value no literal gives under
`__proto__` or `toJSON` (a date, a duration, a context, a function such as `string`) makes
no claim: the engine compares results by their JSON, and such a value can write the whole
object that holds the rule's results, which hides them. A result `true`, `false` or `null`
counts as computed where an input column's label or expression holds that word: the engine
evaluates a result in a context that binds each input's expression and label to its value,
and reads those words from it. Each table numbers its results once, a literal by its value
and a text that computes one by its text, and the checks compare the numbers (by their text,
results of 16,400 code units that differ at their end took 11 seconds for 1,430 rules). A
rule already reported as a duplicate or as shadowed gets no second finding: whatever matches
together with it matches the rule that subsumes it.

The check is bounded, since an editing engine analyses a decision before and after each edit
and the DMN editor's Checks panel on every change: at most 4,000,000 steps in one analysis
(`OVERLAP_BUDGET`), which every decision table of the file shares (a bound per table let a
file of 60 small tables that each reached it take 12 seconds). A pair of rules it looks at
is a step (under ANY one more per output), each pair of cells it compares one per value or
range it walks, working out an example as many again (a range costs that step: its number is
an end, a whole number near its start or the midpoint of its ends), and asking the engine
about one cell what the engine's parse of it takes: 1,000 steps, 50 per character of its
text and 2 per square of its commas, as that parser takes a time that grows with the square
of a list's values and parses a cell again for each value it is asked about (4,400 numbers
each followed by U+1680, asked about by 6 later rules, took 5.6 seconds). Rules no two of
which overlap thus fill it at about 2,000 rules when one column tells them apart and 1,400
when three must, and an overlap of two rules that test two columns each takes about 6,000
steps. An overlap found costs eight steps per UTF-8 byte its finding writes out as JSON
(`WRITE_STEPS`), so the findings of a file write at most 500,000 bytes: a host's answer
holds them more than once (designIQ local's as its text and as structured content, the text
escaped again), and at a step a character a file of 26 KB made an answer of 11 MB, which
designIQ local refused. A finding writes the ids of the decision and of both rules, and each
variable's name and value as its message and its `example` write them, a number with all its
digits and JSON's escapes and punctuation included (counted by their characters alone, a
control character JSON writes as six and a number of 309 digits counted as 23 made the
findings six times the bound; names of 100,000 letters that 10,000 rules overlapped with ran
out of heap, and a listed value of 1,000,000 letters that 4,000 rules overlapped with took
24 seconds). A string with an escape in a cell is read as the engine's parser reads it,
without asking the engine (asking it once per such string took 5 seconds for 3,000 rules of
100 of them). Reading a column's allowed values costs 20 steps per value, and for a list
that is not one of literals and that the engine parses what that parse takes on top (the
pass before it costs nothing on top). Only an example reads them, so a table of one rule, a
pair its cells rule out and a table past the bound read none (they were once read for every
column first, whole by the engine's parser: a table of one rule over 6,000 columns of 80
allowed ranges took 6 seconds, and one column of 40,000 allowed numbers ran out of heap).
The engine is asked only once every variable has a value, so a pair one variable rules out
costs no engine call, and never twice about one cell and value. Only such an example has its
midpoints made short (`0.15` for `(0.1..0.2)`, at most 16 rounds of digits each), and it
ends in an overlap or in a rule the engine refuses it in, which the check compares no more:
the rounds run at most twice per rule and variable, not once per pair. A cell that refuses a
value the check read in it makes no claim from then on, nor does its rule. Once a step would
pass the bound the check stops, and an INFO, `rules-overlap-unchecked`, names the rule it
stopped at. It compares no pair of a later table either, and the INFO counts each later
table where it would compare one, as the shadow check's does. Both INFOs cut an id after 40
characters in their message and hold the decision's and the rule's id in their `decision`
and `rule` fields only where the message names them whole: no step counts them. The gate
leaves INFOs out. On a table of 20,000 rules the whole analysis takes about as long as it
did before the check: every cell is parsed once now, where its syntax and its exponent
checks parsed it twice, and a list in a cell is read in one pass.

### How much FEEL a text is

```ts
import { feelPlan, feelTokens, feelWeight, MAX_FEEL_TOKENS } from "@designiq/decisions/feel-size";
```

feelin's parse of a long text grows faster than the text (a cell of 4,000 words took 150 ms,
of 64,000 words 14 seconds; a list of 256,000 numbers ran out of memory), and every side that
reads a decision parses its texts. `./feel-size` weighs a text without feelin, in one pass
(`feelTokens`): its tokens, never fewer than feelin reads (`test/feel-size.test.ts` holds the
count to feelin's own tree on generated texts), its longest run of space, its longest name and
how deep its brackets nest. `feelWeight` is its tokens, plus each unit of a run of more than
100 units of space that holds U+2028, U+2029, U+1680 or U+FEFF (feelin reads such a run in a
time that grows with its square; a run of spaces, tabs or line feeds costs it nothing); a name
of more than 65,536 units (feelin throws on one) or brackets nested more than 500 deep make it
infinite. Names cost feelin more than their tokens: it makes every prefix of every name in scope
a string of its own for each text it parses, again for each filter the text opens (which binds
`item` beside them) and for the keys of the value it opens a path on, copies those prefixes for
each name the text defines, and reads a name of many words again for each word. A key of 128,000
characters, five tokens, ran out of memory; a name of 990 words defined and read again took 5.4
seconds; 400 input labels of 1,999 characters, bound for every output, took 69 seconds a
scenario. So the pass also counts the names a text defines (a context's keys, wherever a comment
or a line feed falls in them, a parameter, an iteration's variable), its runs of words, its
filters, its paths and its units, and `textSteps` is what one parse costs: `feelSteps(w)` =
5 + w + w²/50 for its weight w, a step per 50 units (a string is one token, read unit by unit), each
name it defines and each name of the context it is parsed in indexed once and again for each
filter (`keySteps(u)` = u/6 + u²/400 for a name of u units), the names it defines again for each
path, a copy of the prefixes of the context and of the names defined before it for each name it
defines, and its tokens times the words and the units of the longest name for the names it reads
again. A text over `MAX_FEEL_TOKENS` (2,000), or one whose parse alone takes more than
`FEEL_BUDGET` steps, is too large (`isTooLarge`) and never handed to feelin; a file may spend
`FEEL_BUDGET` (1,500,000) steps. A step of a long text (words, keys, names of many words, a
context of long names, filters, paths) took 0.15 to 0.5 µs and 72 to 171 bytes here, so the bound
is some 0.75 seconds and 260 MB. Two costs are not weighed in full: feelin sets up a parser and
copies the context for each call, which a text of a few tokens is charged too little for (a short
cell took 38 to 66 µs for its 9 to 12 steps, so a scenario of short cells at the bound takes some
6.4 seconds), and the values a scenario binds are not weighed at all. No decision of the corpus the
bound was measured on (the repository's 11 files and 1,845 of the DMN TCK, dmn-js, dmn-scala,
kogito, drools and the Camunda platform) holds a text of more than 348 tokens, none is refused,
and the costliest file, dmn-js's performance test, takes 9.3% of the budget in one scenario.
`feelPlan` is what the engine would evaluate of a file for one scenario: the texts too large, the
names longer than it binds (2,000 units), and the steps of the rest, each in the names the engine
parses it in (an output cell in the input columns' expressions and labels it could read, as the
walk binds them, an input expression and a literal expression in the names of the DRD it may
read), each decision counted as often as the engine evaluates it (the last of its id, once for
each decision of that id). It weighs every cell of every rule, where the engine stops a rule at its
first input cell that does not match and evaluates the outputs of the rules that match only.
`feelPlan(view, { outputNames: "every" })` weighs an output cell in every input's expression and
label, as the engine's own `DecisionTableEvaluator` binds them, which the dmn-js add-on runs in
the browser (`apps/web`'s guards). Nothing in the module loads feelin.

The engine does not evaluate a file its plan refuses (`planRefusal`): one that holds a text it
would evaluate that is too large (`isTooLarge`), an input expression or label, or a name of an InputData
or a decision some text reads, of more than 2,000 characters (each evaluation binds them as keys:
a key of 4,000 characters cost 6 ms an evaluation), a variable no InputData binds of that length,
or texts that cost one scenario more than `FEEL_BUDGET` steps. `simulateDecision` throws
`DecisionTooLarge` (its `reason`: `feel-too-long`, `key-too-long` or `feel-too-costly`) before it
builds an evaluator, with a sentence that names the text by its ids and says how much it holds,
never quoting it (`decision 'd' is not evaluated: rule 'R7', column 'Age' holds 2,450 FEEL tokens,
over the bound of 2,000`). `runDecisionTests` answers one refusal for the suite
(`refused`, no case and no coverage, `ok` false), never a failed case for each; a suite of no case
evaluates nothing and is not weighed. Before, one scenario on a cell of 256,000 numbers ran the
process out of memory, and on a words cell of 96,000 characters took 30 seconds.

### The analysis on its own

```ts
import { analyzeDecision } from "@designiq/decisions/analyze";
```

`./analyze` loads `analyze.ts` and `model.ts` with `feelin` for the FEEL, and not the
simulator; the derived view of `@designiq/notations/derive` is only the input type it reads.
The package index does load the simulator, and its `inferno` announces its development
build on stdout ("Inferno is in development mode."), where a stdio MCP server speaks its
protocol. So an editing engine in such a server checks a decision through
`./analyze`: no `inferno` module is loaded and nothing is printed
(`test/analyze-entry.test.ts` imports it in a child process and pins both).

## Test cases

A decision's cases live next to it as `<decision>.tests.yaml` — an ordinary, reviewable
repo file that ships in the same release PR as the model:

```yaml
decision: credit-limit-check
cases:
  - name: A blocked customer is rejected even for a tiny, clean order
    given: { customerSegment: blocked, orderValue: 50, overdueInvoices: 0 }
    expect:
      value: reject
      rules: [Rule_blocked_customer] # WHICH rule produced it
```

`expect.rules` is what makes a case more than an output check: a right answer produced by
the wrong rule still fails. A case without `expect` is legal — it reports as `pending`
with the value it currently produces, and `recordExpectations` freezes exactly that.

Coverage counts the rules the hit policy actually **reported**, not the ones that merely
matched: under `FIRST` a shadowed rule can match in every case without ever deciding
anything. `runDecisionTests` keeps the cases of each rule by its decision's id and then the
rule's id, and adds a case to a rule's list in place. A key joined from both ids
(`<decision>/<rule>`) was a new string for each lookup, which a decision id near 16,384
units turns into one V8 hashes by its length alone (the gate of 2,000 rules took 6 to 7
seconds, now about one), and copying a rule's list for each case cost the square of the
cases that matched it (40,000 cases of one rule took 22 to 24 seconds, now 8 to 10). So a
decision `a` with a rule `b/c` and a decision `a/b` with a rule `c` each keep their own
cases, where both shared one list before (an XML id holds no `/`).

What a run answers stays in proportion to the files where it repeats what they hold once:
`coverage` and `uncoveredRules` name a decision id longer than 200 characters cut and by its
place (`runId`: `Dxxx... (decision 2)`), once for each of its rules; a failure line names a
decision and a rule by its id, one longer than 200 characters so cut and placed (`(rule 3)`),
a value cut after 200 characters and at most 20 rule ids of a list, then how many more; a
case writes its first six unknown inputs in a line each and counts the rest in one
(`unknownInputs` names them all); and its `missingInputs` keep every variable a decision reads
(its FEEL reads it, or a requirement connects it) but only the first six that no decision
reads, counting the others in `missingInputsOmitted`. An id up to 200 characters is written
whole, as the files hold it. The suite's `decision`, a case's
`actual` and `unknownInputs` stay whole: a reader writes expectations with them, and the
recorded and compared results are these. Written whole, a decision id of 16,380 characters
over 2,000 rules made a run of 65.7 million characters of JSON (now 1.04 million), and 2,000
input data nothing reads 5.2 million for 200 cases (now 55,196).

A result is plain data (`plainValue`): a date, a time, a date and time or a duration is its
ISO text (`2024-03-01`, `P1DT2H`), a number has no binary noise (`0.1 + 0.2` is `0.3`) but
every digit it has beyond it (`1234567.123456789` stays as it is), and an expectation is
compared the same way. So a recorded result is the value the next run gives,
and `value: 2024-03-01` in YAML expects that date.

### Reading and saving the test file

`@designiq/decisions/sidecar` is the use-case behind the `get_decision_tests`,
`run_decision_tests` and `save_decision_tests` tools: `storedTestsResult`, `runTestsFor`
and `saveTestsFor`. It still reads no file. The host implements a `DecisionTestsStore`
with three calls on repo-relative paths, and the use-case runs through it:

| Call      | What the host does                                                                                         |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| `read`    | the file's text and its version token, or `undefined` when there is none (a dangling link included)        |
| `create`  | writes a file that is not there yet, never through a link or over a file; gives the token of what it wrote |
| `replace` | a compare-and-set on the token; a stale one gives the host's own conflict object, passed on untouched      |

The store owns the path gate, the token and every I/O error. The use-case decides the
rest, once for every host: the stored `decision:` key is kept (callers send cases only),
`record` freezes the pending cases, a save writes into the stored text (its comments stay),
a missing file is created, and an existing one needs its `baseVersion`, or the save is
refused with `DecisionTestsError` (`decision-tests/base-version-required`). A run, and a save
that records, of a decision the engine does not evaluate is refused with `DecisionTestsError`
`decision-tests/not-run` in the engine's words; a save that does not record writes, and its
`outcome` carries the refusal. The Live Host's
store reads and writes the live document and creates the file on the first save
(`apps/live-host/src/application/decision-tests.ts`); it merges a stale save line by line,
where a strict store reports the conflict.

## The gate in CI

```sh
designiq-validate --root <checkout> --decisions   # the bin of @miragon/design-iq-validator
```

`checkDecision` (`@designiq/decisions/gate`) turns the analysis and the cases of one `.dmn`
into findings in the validator's shape; the published validator runs it for every decision
with `--decisions`, after its own checks (XML, DMNDI coverage, requirement integrity). Exit
code 1 on an error or a failing case. Cases the engine does not run, as it does not evaluate
the decision ([above](#how-much-feel-a-text-is)), are one ERROR on the test file,
`decision/tests-not-run` (`2 test cases not run: decision 'd' is not evaluated: ...`), and the
result counts them as `notRun`. `pnpm validate` in this repository runs exactly that
(`node packages/validator/src/cli.ts --root . --decisions`).
What the gate writes stays in proportion to the files it reads: a failing case names six of
its failure lines at most, each cut after 300 characters, then how many more, and of those six
the lines about its expectations keep at least three where it has as many (the lines about
unknown inputs come first and take the rest); a pending case its value cut after 200 characters; an uncovered rule
its decision's id and its own, one longer than 40 characters cut (`shortId`) and named by its
place (`decision 2`, `rule 3`). Written whole, a
decision id of 16,380 characters over 2,000 rules made a message of 32.8 million characters,
and a literal of 1,000,000 letters a report of 100 MB for 100 pending cases. The validator's bundle carries
this package and its engine, the version this workspace runs.

## Free variables

Most real decision tables are written without modelled `InputData`: a column simply reads
`kundentyp` and nothing declares it. Those free variables are read from the FEEL engine's
own parse of each input expression and literal expression (`free-variables.ts`) and fed
in as synthetic inputs, so such a table simulates exactly like a fully modelled DRD — and
`decisionVariables()` doubles as the list a test case has to fill in.

A free variable is a name the text reads that nothing in it binds (a `for`, `some` or
`every` variable, `partial`, a function's parameter, a context's key, a filter's `item` in a
test, which an `if` of tests and arithmetic of tests are too) and that is none of the engine's
built-in functions, written as the engine writes it (its words joined by one space), each once
in the order the text reads them. Nothing binds `__proto__`, as the engine sets no key of that
name. A function a context's entry holds (its value, an element of a list or a branch of an
`if` there) reads the context as it is when it is called: a key written after the function
and before its first call is no variable (`{netto: function(b) b / (1 + satz), satz: 0.19,
r: netto(Betrag)}.r` reads `Betrag` alone), one written after its first call is. The analysis
never evaluates the text to find them. It evaluated it against an empty context before and
read the names the engine reported unresolved, and a loop or a recursion in a literal
expression ran there without bound: `count(for a in 1..8000, b in 1..8000 return 0)` ran 64
million iterations and the validator's decision gate out of memory after a minute, and a
recursion of 22 levels that doubles its calls took 8 seconds; each now takes a parse of a few
milliseconds. Each call reads its function's parameters once, and each name the function's
body reads of them counts once: a function of 1,000 parameters called 5,000 times took the
evaluation 1.4 seconds, 1.3 of them its parse, and takes the walk about the parse.
Where that evaluation read a part of the text only, the parse names more: the branch an `if`
does not take, the body of a loop over a list that is null (`for x in Positionen return
x.Preis * Menge` reads `Menge` too), the value `between` compares with a bound that is null,
the arguments of a call of a name that is no function, a function's body, a name in a
filter's test that may be a key of the elements it tests (`[{a: 1}][a > 0]` reads `a`), a
type `instance of` names after its first name, a key written after a function that reads it
where the function's key is read before that (`{f: function() g, h: f, g: 1, r: h()}.r` reads
`g`), and every name of a text the engine failed on while it ran. Each such name is an input
of the decision now, which a scenario can give and a test case can fill in. Such a name comes
where the parse meets it first, and a function's body is read where it is written, not where
it is called, so either may come earlier in the list than it did. A parameter a call leaves
out is named as the engine named it, where the function is written in the call or held by a
context's entry and called by its key; called through another name, a path or a list, it is
not.

A free variable, and an `InputData` of type `Any` (dmn-js's default) or of none, takes the
type of a typed column that reads it directly. One read only in an expression
(`amount * quantity`, a literal expression) has no type the model states: its type is `Any`,
and a simulation reads the value it is given as what it is (`typeRefOfValue`). A number or a
boolean stays one, and a string stays a string, one that spells a number included: a scenario
and a test case say what a value is, as JSON and YAML do, so `"01067"` is a postal code and
keeps its leading zero, its string comparisons and its string functions, while `100` is a
number to compute with. Before, every such value was read as a string, and FEEL arithmetic on
a string is null.

A form field holds text alone, so the SPA's Checks panel and the MCP-App widget read the text
for a variable of no type with `valueOfText`: a number as JSON writes it (`100`, `-4.5`) is
that number, `true` and `false` are booleans, a text in double quotes is the string in them
(`"80331"`), and any other text is the string as typed (`01067`).

`decisionVariables()` reads the decisions once: each variable's `usedBy` names the decisions
that read it once each, in the order they read it, collected in a set and listed at the end
(a search of the list for each decision cost the square of their number: 60,000 decisions
that read one variable took 4 seconds). `toDrdModel()` and `simulateDecision()` look an
`InputData` and a decision up by its id, the first of an id where two share one, as a search
of the list did.

`runDecisionTests()` derives what the view alone decides once for the suite: its variables,
which evaluate every expression that is no plain name with feelin, the engine's model of
its decisions (`decisionSimulator()`, `drdModelFor()`), and the walk's order and its index of
the names each decision could read (`drdEvaluator()`). A case only types the inputs by its
values and evaluates. Each case derived them twice before: 100 cases of a decision that
returns a literal of 1 MB took 13 to 16 seconds and take 6 to 7, and 20 cases of 2,000
literal decisions took 42 to 52 seconds and take 15 to 18.
