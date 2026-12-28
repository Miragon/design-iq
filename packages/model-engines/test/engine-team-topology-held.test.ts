/**
 * The Team Topology engine's answers (src/team-topology/, ADR 0011, S1), byte
 * for byte, on fixed small drawings: the text, unchanged, the report and the
 * ids of a batch or a layout mode, or the refusal's code, message, category and
 * details. They hold what the engine answers today, not what it should: a
 * rework of its inside keeps every byte of them, and a case whose answer looks
 * odd says so. The rules behind the answers are
 * engine-team-topology.test.ts's, engine-team-topology-place.test.ts's and
 * engine-team-topology-grouping.test.ts's.
 *
 * Many cases are a small drawing on which one planted change of the engine
 * answers otherwise: an order (by id, or as the file has it), a rounding, which
 * of two causes a refusal names, what a refusal's op to send instead is tried
 * on. The file's order and decimals the format does not keep only show on a
 * file that is not canonical (`raw`).
 *
 * One golden per group in test/fixtures/engine-held/team-topology/, a list of
 * { name, does, answer }, written as JSON.stringify(x, null, 2) and a line
 * break, the filler of a long id by its length (<125 l>); catalog.json is what
 * the engine says of itself. DESIGNIQ_ENGINE_HELD=write rewrites them. Prettier
 * leaves them alone (.prettierignore).
 *
 * Like the other engine-level tests it imports nothing of designIQ (pnpm arch:
 * engine-level-tests-import-nothing-of-designiq).
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { isEngineRefusal, type ModelLayoutMode } from "@miragon/modeler-operations";
import { DirectEngineRun, type Ops } from "@miragon/modeler-operations/conformance";
import { type InteractionMode, type TeamType, Topology } from "@miragon/team-topologies-schema-model";
import { z } from "zod";

import { teamTopologyEngine } from "../src/team-topology/engine.ts";
import {
  AT_THE_BOUND,
  DEFAULT_SIZE,
  FIXTURES,
  GROUPING,
  MODE_SIZE,
  PATH,
  SAMPLE,
  SMALL,
  TEMPLATE,
  THREE_TEAMS,
  TOPOLOGY,
  TWINS,
  UPSIDE_DOWN,
  VERSION_1,
} from "./engine-team-topology-fixtures.ts";
import { input } from "./engine-team-topology-inputs.ts";

// ── the drawings ────────────────────────────────────────────────────────────

interface Shape {
  readonly id: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly size: { readonly width: number; readonly height: number };
}
interface Lists {
  readonly nodes: Shape & { readonly type: TeamType; readonly label: string };
  readonly interactions: Shape & { readonly mode: InteractionMode; readonly label?: string };
  readonly flows: Shape & { readonly label: string };
  readonly annotations: Shape & { readonly text: string; readonly attachedTo?: string };
}
type Drawn = { [In in keyof Lists]: { readonly in: In; readonly e: Lists[In] } }[keyof Lists];

const shape = (id: string, x: number, y: number, width: number, height: number): Shape => ({
  id,
  position: { x, y },
  size: { width, height },
});

/** a team of `type`, at its default size but where a width and a height are given; its name is its id */
const teamOf =
  (type: TeamType) =>
  (id: string, x: number, y: number, width = DEFAULT_SIZE[type].width, height = DEFAULT_SIZE[type].height): Drawn => ({
    in: "nodes",
    e: { ...shape(id, x, y, width, height), type, label: id },
  });
const stream = teamOf("stream-aligned");
const enabling = teamOf("enabling");
const subsystem = teamOf("complicated-subsystem");
const platform = teamOf("platform");

const interactionOf =
  (mode: InteractionMode) =>
  (id: string, x: number, y: number, width = MODE_SIZE[mode].width, height = MODE_SIZE[mode].height): Drawn => ({
    in: "interactions",
    e: { ...shape(id, x, y, width, height), mode },
  });
const collaboration = interactionOf("collaboration");
const xaas = interactionOf("x-as-a-service");
const facilitating = interactionOf("facilitating");

const flow = (id: string, x: number, y: number, width = 520, height = 64): Drawn => ({
  in: "flows",
  e: { ...shape(id, x, y, width, height), label: id },
});
/** a note, on the element `on` where one is given; its text is its id */
const note = (id: string, x: number, y: number, on?: string): Drawn => ({
  in: "annotations",
  e: { ...shape(id, x, y, 200, 64), text: id, ...(on === undefined ? {} : { attachedTo: on }) },
});
/** `drawn` with other fields: a label, a colour */
const having = (drawn: Drawn, fields: Readonly<Record<string, unknown>>): Drawn =>
  ({ ...drawn, e: { ...drawn.e, ...fields } }) as Drawn;

const documentOf = (elements: readonly Drawn[], version: number) => {
  const list = <In extends keyof Lists>(of: In): Lists[In][] =>
    elements.filter((d) => d.in === of).map((d) => d.e as Lists[In]);
  return {
    version,
    title: "Held",
    nodes: list("nodes"),
    interactions: list("interactions"),
    flows: list("flows"),
    annotations: list("annotations"),
  };
};

/** a canonical text: every list by id, two decimals */
const drawing = (...elements: readonly Drawn[]): string =>
  Topology.of({ ...documentOf(elements, 3), version: 3 }).text();
/** a text as a hand or another tool writes it: the elements in the order given, every decimal kept */
const raw = (...elements: readonly Drawn[]): string => JSON.stringify(documentOf(elements, 3));

// ── the cases ───────────────────────────────────────────────────────────────

interface Case {
  readonly name: string;
  readonly text: string;
  /** the batch, or the layout mode */
  readonly does: Ops | ModelLayoutMode;
  /** the engine as a host runs it: with designIQ local's tool words, where none is named */
  readonly host?: DirectEngineRun;
}

const on = (name: string, text: string, does: Ops | ModelLayoutMode): Case => ({ name, text, does });

/** two columns, a platform under the first that reaches the edge of the second */
const TWO_COLUMNS = drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), platform("team_p", 0, 150));
/** a team over a platform, an x-as-a-service on both */
const SERVED = drawing(stream("team_a", 0, 0), platform("team_p", 0, 150), xaas("int_p_a", 76, 84));

const BATCH: readonly Case[] = [
  on("a connect resolves its first team first", TEMPLATE, [
    { op: "connect", mode: "facilitating", between: ["Nobody", "No one"] },
  ]),
  on("a note's hint resolves before what it is on", drawing(platform("team_a", 600, 400), flow("flow_a", 0, 0)), [
    { op: "remove", ids: ["flow_a", "team_a"] },
    { op: "add", kind: "annotation", text: "Note", on: "flow_a", rightOf: "team_a" },
  ]),
  on("a team named twice comes before a taken id", drawing(stream("team_a", 0, 200), stream("team_b", 0, 0)), [
    { op: "connect", mode: "facilitating", between: ["team_b", "team_a"], id: "int_new" },
    { op: "connect", mode: "facilitating", between: ["team_b", "team_b"], id: "int_new" },
  ]),
  on("ifAbsent comes before a taken id", drawing(platform("team_a", 0, 150), stream("team_b", 0, 0)), [
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b", id: "int_new" },
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b", ifAbsent: true, id: "int_new" },
  ]),
  on(
    "ifAbsent answers the first by id of two on the pair, whatever the file's order",
    raw(stream("team_a", 240, 200), platform("team_p", 240, 350), xaas("int_b", 250, 284), xaas("int_a", 360, 284)),
    [{ op: "connect", mode: "collaboration", between: ["team_a", "team_p"], ifAbsent: true, as: "$i" }],
  ),
  on("a changed line names the new mode, its part the old one", drawing(xaas("int_a", 0, 0)), [
    { op: "set", id: "int_a", set: { mode: "facilitating" } },
  ]),
  on("a new mode comes before a new label, a colour after both", SERVED, [
    { op: "set", id: "int_p_a", set: { fill: "#123456", label: "API", mode: "collaboration" } },
  ]),
  on("a key set and unset at once: set comes before removed, though nothing changes", drawing(xaas("int_a", 0, 0)), [
    { op: "set", id: "int_a", set: { fill: "#123456" }, unset: ["fill"] },
  ]),
  on("a new text comes before detached", drawing(stream("team_a", 0, 0), note("ann_a", 400, 0, "team_a")), [
    { op: "set", id: "ann_a", set: { text: "New" }, unset: ["on"] },
  ]),
  on("an element changed twice has two lines and one id", drawing(enabling("team_a", 0, 0)), [
    { op: "retype", id: "team_a", kind: "stream-aligned" },
    { op: "retype", id: "team_a", kind: "enabling" },
  ]),
  on(
    "a refused retype names the first interaction by id, whatever the file's order",
    raw(
      stream("team_s", 0, 0, 600),
      stream("team_x", 0, 150),
      stream("team_y", 320, 150),
      xaas("int_b", 76, 84),
      xaas("int_a", 396, 84),
    ),
    [{ op: "retype", id: "team_s", kind: "platform" }],
  ),
  on("a set that changes nothing says nothing", SERVED, [
    { op: "set", id: "team_a", set: { name: "team_a", description: "" }, unset: ["fill"] },
    { op: "set", id: "int_p_a", set: { mode: "x-as-a-service", label: "" } },
    { op: "retype", id: "team_p", kind: "platform" },
    { op: "title", name: "Held" },
  ]),
  on(
    "every key of every kind, set and taken away",
    drawing(
      having(stream("team_a", 0, 0), { description: "Was", stroke: "#111111" }),
      platform("team_p", 0, 150),
      having(xaas("int_p_a", 76, 84), { label: "Was", stroke: "#222222" }),
      flow("flow_a", 0, -118),
      note("ann_a", 280, 0, "team_a"),
    ),
    [
      { op: "set", id: "team_a", set: { name: "A", description: "Now", fill: "#abc", stroke: "" } },
      { op: "set", id: "int_p_a", set: { label: "", fill: "#abcdef" }, unset: ["stroke"] },
      { op: "set", id: "flow_a", set: { name: "Change" } },
      { op: "set", id: "ann_a", set: { text: "On the platform", on: "team_p" } },
      { op: "title", name: "New title" },
    ],
  ),
  on("names and aliases: each name that resolves is noted", SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Payments", as: "$payments", rightOf: "Fraud Detection" },
    {
      op: "connect",
      mode: "collaboration",
      between: ["Fraud Detection", "$payments"],
      as: "$link",
      set: { label: "" },
    },
    { op: "set", id: "$link", set: { label: "hand-over" } },
    { op: "add", kind: "annotation", text: "To review", on: "hand-over", as: "$note" },
    { op: "set", id: "To review", set: { on: "Payments" } },
  ]),
  on("ids of long, equal and empty names, and an id given", TEMPLATE, [
    { op: "add", kind: "platform", name: "Payments & Payouts" },
    { op: "add", kind: "platform", name: "Payments & Payouts" },
    { op: "add", kind: "platform", name: "!!!" },
    { op: "add", kind: "platform", name: "A name that goes on past the forty characters a part of an id carries" },
    { op: "add", kind: "flow", name: "Payments & Payouts" },
    { op: "add", kind: "platform", name: "Mine", id: "my-team", set: { description: "d", fill: "#fff", stroke: "" } },
  ]),
  on("a stroke on a new team and on an interaction", SERVED, [
    { op: "add", kind: "platform", name: "New", set: { stroke: "#123456" } },
    { op: "set", id: "int_p_a", set: { stroke: "#654321" } },
  ]),
  on(
    "ids minted of ids that leave no word: team, note",
    drawing(stream("???", 0, 0), platform("team_", 0, 150), stream("!!!", 320, 0)),
    [
      { op: "connect", mode: "collaboration", between: ["!!!", "???"] },
      { op: "connect", mode: "x-as-a-service", provider: "team_", consumer: "???" },
      { op: "add", kind: "annotation", text: "T", on: "!!!" },
      { op: "add", kind: "annotation", text: "T", on: "team_" },
    ],
  ),
  on(
    "ids minted of long ids are cut to forty characters each",
    drawing(stream(`team_${"checkout-".repeat(8)}`, 0, 0), platform(`team_${"cloud-".repeat(7)}`, 0, 150)),
    [
      {
        op: "connect",
        mode: "x-as-a-service",
        provider: `team_${"cloud-".repeat(7)}`,
        consumer: `team_${"checkout-".repeat(8)}`,
      },
      { op: "add", kind: "annotation", text: "T", on: `team_${"checkout-".repeat(8)}` },
    ],
  ),
  on(
    "a label and a mode on an interaction off its middle",
    drawing(stream("team_a", 240, 200), platform("team_p", 240, 350), xaas("int_a", 360, 284)),
    [{ op: "set", id: "int_a", set: { label: "L", mode: "collaboration" } }],
  ),
  on("blanks around a title, a name and a description", drawing(stream("team_a", 0, 0)), [
    { op: "title", name: " New title " },
    { op: "add", kind: "platform", name: " Data " },
    { op: "set", id: "team_a", set: { name: " A ", description: " " } },
  ]),
  on(
    "keys the format does not know stay on the topology and its elements, not in a position",
    raw(
      having(stream("team_a", 0, 0), { "x-owner": "me", position: { x: 0, y: 0, "x-pin": true } }),
      having(platform("team_p", 400, 150), { "x-owner": "you", position: { x: 400, y: 150, "x-pin": true } }),
      having(note("ann_a", 0, 400), { "x-by": "me" }),
    ).replace('"title":"Held"', '"title":"Held","$comment":"stays"'),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
      { op: "set", id: "team_a", set: { name: "A" } },
      { op: "move", ids: ["ann_a"], rightOf: "team_a" },
    ],
  ),
];

const REMOVALS: readonly Case[] = [
  on(
    "a team's interactions go with it, the team's line first",
    drawing(enabling("team_a", 0, 0), platform("team_b", 200, 100), xaas("int_a", 118, 100)),
    [{ op: "remove", ids: ["team_a"] }],
  ),
  on(
    "the interactions of a removed team by id, the one the batch connected among them",
    drawing(platform("team_a", 0, 100), stream("team_b", 400, 0), xaas("int_w", 350, 80)),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
      { op: "remove", ids: ["team_a"] },
    ],
  ),
  on(
    "a second remove finds what the batch added after the first",
    drawing(stream("team_a", 0, 0), platform("team_p", 0, 150), note("ann_a", 700, 0)),
    [
      { op: "remove", ids: ["ann_a"] },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
      { op: "add", kind: "annotation", text: "On the platform", on: "team_p" },
      { op: "remove", ids: ["team_p"] },
    ],
  ),
  on(
    "an interaction on three teams would connect the two that are left",
    drawing(stream("team_a", 300, 0), platform("team_b", 300, 100), platform("team_c", 0, 100), xaas("int_a", 300, 50)),
    [{ op: "remove", ids: ["team_b"] }],
  ),
  on(
    "the first by id of two interactions a removal parts, whatever the file's order",
    raw(
      stream("team_a", 200, 0),
      platform("team_b", 0, 100, 700, 100),
      platform("team_c", 300, 100),
      xaas("int_b", 300, 50),
      facilitating("int_a", 400, 50),
    ),
    [{ op: "remove", ids: ["team_a"] }],
  ),
  on(
    "notes detached in the topology's order, not by id: the file's before the new one",
    drawing(subsystem("team_a", 0, 0), note("ann_z", 0, 0, "team_a")),
    [
      { op: "add", kind: "annotation", text: "Note", on: "team_a" },
      { op: "remove", ids: ["team_a"] },
    ],
  ),
  // The gap team_b closed is put on the removal of team_d, which lay far off: the last team the batch removed.
  on(
    "a pair a removal opens is put on the last team removed, whichever opened it",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 400, 0),
      stream("team_c", 400, 100),
      stream("team_d", 1000, 600),
      collaboration("int_x", 260, 60),
    ),
    [
      { op: "remove", ids: ["team_b"] },
      { op: "remove", ids: ["team_d"] },
    ],
  ),
  on(
    "of two teams that go, the one an interaction sat on is named, not the last",
    drawing(
      platform("team_a", 400, 100),
      subsystem("team_b", 300, 0),
      platform("team_c", 0, 200),
      platform("team_d", 400, 200),
      facilitating("int_a", 350, 200),
    ),
    [{ op: "remove", ids: ["team_d", "team_b"] }],
  ),
  // An id that comes back: the file's interaction is compared with the new one of its id, which has no place yet.
  on(
    "an interaction's id taken again after both its teams went is pair-broken, on the first team in the file's order",
    drawing(
      platform("team_a", 0, 150),
      stream("team_b", 0, 0),
      stream("team_c", 1000, 0),
      platform("team_d", 1000, 150),
      xaas("int_ab", 76, 84),
    ),
    [
      { op: "remove", ids: ["team_b"] },
      { op: "remove", ids: ["team_a"] },
      { op: "connect", mode: "x-as-a-service", provider: "team_d", consumer: "team_c", id: "int_ab" },
    ],
  ),
  on(
    "the same id taken again passes where no team went",
    drawing(stream("team_a", 240, 200), platform("team_p", 240, 350), collaboration("int_p_a", 360, 284)),
    [
      { op: "remove", ids: ["int_p_a"] },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
    ],
  ),
  on(
    "the same id taken again is pair-exists where a retype read the ends first",
    drawing(
      stream("team_a", 240, 200),
      platform("team_p", 240, 350),
      stream("team_z", 2000, 200),
      collaboration("int_p_a", 360, 284),
    ),
    [
      { op: "retype", id: "team_z", kind: "platform" },
      { op: "remove", ids: ["int_p_a"] },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
    ],
  ),
  on(
    "the same id taken again passes where a team went after it",
    drawing(
      stream("team_a", 240, 200),
      platform("team_p", 240, 350),
      stream("team_z", 2000, 200),
      collaboration("int_p_a", 360, 284),
    ),
    [
      { op: "remove", ids: ["int_p_a"] },
      { op: "remove", ids: ["team_z"] },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
    ],
  ),
  on(
    "the same id taken again is pair-broken where a team far off went before it",
    drawing(
      stream("team_a", 240, 200),
      platform("team_p", 240, 350),
      stream("team_z", 2000, 200),
      collaboration("int_p_a", 360, 284),
    ),
    [
      { op: "remove", ids: ["team_z"] },
      { op: "remove", ids: ["int_p_a"] },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
    ],
  ),
  on(
    "an interaction, a flow and a note go alone, a name in the line but an interaction's",
    drawing(
      stream("team_a", 0, 0),
      platform("team_p", 0, 150),
      having(xaas("int_p_a", 76, 84), { label: "API" }),
      flow("flow_a", 0, -118),
      note("ann_a", 280, 0, "int_p_a"),
      note("ann_b", 560, -118, "flow_a"),
    ),
    [{ op: "remove", ids: ["API", "flow_a", "ann_b"] }],
  ),
  on("ifExists passes over what is not there, not over a name of two", TWINS, [
    { op: "remove", ids: ["Nobody", "team_checkout"], ifExists: true },
    { op: "remove", ids: ["team_checkout"], ifExists: true },
  ]),
  on("a name of two is ambiguous, ifExists or not", TWINS, [{ op: "remove", ids: ["Checkout"], ifExists: true }]),
  on("what an earlier op removed is not found again", SMALL, [
    { op: "remove", ids: ["team_a"] },
    { op: "remove", ids: ["team_a"] },
  ]),
  on("a new interaction's id taken again by a team: the pair is free", TWO_COLUMNS, [
    { op: "connect", mode: "collaboration", between: ["team_a", "team_p"], id: "int_x" },
    { op: "remove", ids: ["int_x"] },
    { op: "add", kind: "platform", name: "New", id: "int_x" },
    { op: "connect", mode: "collaboration", between: ["team_a", "team_p"], ifAbsent: true },
  ]),
  on(
    "a note on a note, as a file may have it: the one on it stays as it was",
    raw(stream("team_a", 0, 0), note("ann_a", 280, 0, "team_a"), note("ann_b", 520, 0, "ann_a")),
    [{ op: "remove", ids: ["ann_a"] }],
  ),
  on(
    "an interaction removed, its pair connected in another mode under the same minted id",
    drawing(
      stream("team_a", 240, 200),
      platform("team_p", 240, 350),
      stream("team_z", 2000, 200),
      collaboration("int_p_a", 360, 284),
    ),
    [
      { op: "remove", ids: ["int_p_a"] },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
    ],
  ),
];

const PUSHES: readonly Case[] = [
  on(
    "what is pushed twice is said once, next to the last that pushed it",
    drawing(stream("team_a", 0, 0), platform("team_b", 200, 0), note("ann_a", 300, 80)),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "a push makes room from where what pushes stood when it covered the next, not from where it ends",
    drawing(stream("team_a", 0, 0), platform("team_b", 200, 0, 600, 100), note("ann_a", 300, 80)),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "pushed lines keep the order of the first push, not of the last",
    drawing(subsystem("team_a", 300, 0), stream("team_b", 0, 100), note("ann_a", 500, 100)),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "what one box covers is pushed by id, wherever it lay",
    drawing(
      stream("team_a", 0, 0, 200, 100),
      subsystem("team_b", 400, 0),
      note("ann_a", 300, 50),
      note("ann_b", 600, 140),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on("placed comes before pushed", drawing(stream("team_a", 0, 50), note("ann_a", 500, 0)), [
    { op: "add", kind: "stream-aligned", name: "New" },
  ]),
  on(
    "widened comes before pushed",
    drawing(stream("team_a", 900, 0), enabling("team_b", 0, 0), platform("team_p", 0, 100)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on(
    "past the first by id of what ends equally far",
    drawing(
      stream("team_a", 200, 38),
      stream("team_b", 0, 38),
      stream("team_c", 676, 0),
      xaas("int_a", 600, 0),
      note("ann_a", 716, 100),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "past the first by id of two teams that end equally far down",
    drawing(
      stream("team_a", 0, 200),
      platform("team_b", 100, 490),
      stream("team_c", 0, 0),
      platform("team_d", 0, 490),
      note("ann_a", 100, 400),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "a push past the bounds is no-room before it is a pair it would cover",
    drawing(
      stream("team_a", 500, 999_500),
      subsystem("team_c", 300, 999_650, 170, 300),
      platform("team_p", 0, 999_650, 200, 60),
      collaboration("int_x", 320, 999_960, 20, 20),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on(
    "a widening that pushes two teams in turn past the bounds",
    drawing(
      stream("team_a", 500, 999_500),
      subsystem("team_c", 300, 999_640),
      subsystem("team_d", 300, 999_840),
      platform("team_p", 0, 999_650, 200, 60),
      collaboration("int_cd", 320, 999_780),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on(
    "a widening whose push covers an interaction of two other teams",
    drawing(
      stream("team_a", 500, 999_500),
      subsystem("team_c", 300, 999_600, 170, 100),
      subsystem("team_d", 300, 999_890, 170, 100),
      platform("team_p", 0, 999_650, 200, 60),
      collaboration("int_cd", 320, 999_760),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on(
    "an interaction follows two teams pushed alike, by the way they went, unrounded",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      subsystem("team_c", 700.78, 90, 400, 60),
      enabling("team_e", 700.78, -20, 400, 60),
      collaboration("int_x", 950.13, 30),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "the interactions of a pushed team follow by id, whatever the file's order",
    raw(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      subsystem("team_c", 700, 30, 400, 20),
      subsystem("team_d", 700, 0, 400, 20),
      subsystem("team_e", 700, 60, 400, 20),
      collaboration("int_2", 950, 15, 30, 20),
      collaboration("int_1", 1000, 45, 30, 20),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "of two pairs a push would part, the first by id, whatever the file's order",
    raw(
      stream("team_a", 500, 0),
      platform("team_p", 0, 150, 200, 60),
      subsystem("team_c", 300, 160),
      subsystem("team_d", 300, 600),
      subsystem("team_e", 540, 180),
      collaboration("int_2", 320, 300, 112, 310),
      facilitating("int_1", 465, 190),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  // The file holds two decimals everywhere; the line comes from what is left over of the engine's own sum.
  on(
    "a pushed interaction's place is rounded and said so, though the file had two decimals",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      subsystem("team_c", 50.19, 90, 1000, 60),
      enabling("team_e", 50.19, -20, 1000, 60),
      collaboration("int_x", 900.33, 30),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "a widening that pushes one team of a pair and not the other",
    drawing(
      stream("team_a", 500, 0),
      platform("team_p", 0, 150, 200, 60),
      subsystem("team_c", 300, 160),
      subsystem("team_d", 300, 600),
      collaboration("int_cd", 320, 300, 112, 310),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on(
    "a new lane pushes what lies below the last one down",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 0, 126),
      enabling("team_e", 200, 240),
      note("ann_a", 100, 430, "team_e"),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "a new lane goes past what it cannot push, then pushes a note",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 0, 126),
      platform("team_p", 0, 276),
      platform("team_q", 0, 420),
      note("ann_a", 40, 560, "team_q"),
      collaboration("int_pq", 300, 380, 60, 60),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "a pushed team of a broken width pushes a note on, to a whole number",
    raw(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      enabling("team_e", 700, 0, 120.4, 200),
      note("ann_a", 1000.25, 60),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "a platform that meets the team's edge only is widened, on either side",
    drawing(stream("team_a", 0, 0), platform("team_p", 240, 150, 200), stream("team_b", 440, 0)),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_b" },
    ],
  ),
  ...(
    [
      [700, 700.3, 750],
      [700.78, 700.78, 750.13],
    ] as const
  ).map(([e, c, i]) =>
    on(
      `a new column goes past a pair at ${e} and ${c}, one below the other, it would part`,
      drawing(
        stream("team_a", 0, 0),
        stream("team_b", 320, 0),
        enabling("team_e", e, -20, 200, 60),
        subsystem("team_c", c, 90, 200, 60),
        collaboration("int_x", i, 30),
      ),
      [{ op: "add", kind: "stream-aligned", name: "C" }],
    ),
  ),
  ...(
    [
      [700.78, 940.78, 864.78],
      [700.3, 940.3, 864.3],
      [700.13, 940.13, 864.13],
      [701.07, 941.07, 865.07],
      [700.01, 940.01, 864.01],
    ] as const
  ).map(([e, c, i]) =>
    on(
      `a new column goes past a pair side by side from ${e}`,
      drawing(
        stream("team_a", 0, 0),
        stream("team_b", 320, 0),
        enabling("team_e", e, 0, 200, 90),
        subsystem("team_c", c, 0, 200, 90),
        collaboration("int_x", i, 10),
      ),
      [{ op: "add", kind: "stream-aligned", name: "N" }],
    ),
  ),
];

/** a team over `n` platforms, each in the slot a new one tries after the one above it */
const stacked = (n: number): string =>
  drawing(
    stream("team_a", 0, 0),
    ...Array.from({ length: n }, (_, k) => platform(`team_${String(k + 1).padStart(2, "0")}`, 0, 150 + 184 * k)),
  );
/** a team beside `n` interactions, each in the slot a new column tries after the one before it */
const strewn = (n: number): string =>
  drawing(
    stream("team_a", 0, 0),
    ...Array.from({ length: n }, (_, k) => facilitating(`int_${String(k + 1).padStart(2, "0")}`, 470 + 314 * k, 0)),
  );

const PLACES: readonly Case[] = [
  on("a platform in the fiftieth slot", stacked(49), [{ op: "add", kind: "platform", name: "New" }]),
  on("no fifty-first slot for a platform", stacked(50), [{ op: "add", kind: "platform", name: "New" }]),
  on("a column in the fiftieth slot, where it gives the interactions before it a pair", strewn(49), [
    { op: "add", kind: "stream-aligned", name: "New" },
  ]),
  on("no fifty-first slot for a column", strewn(50), [{ op: "add", kind: "stream-aligned", name: "New" }]),
  on("every kind into a new topology, without a hint", TEMPLATE, [
    { op: "add", kind: "flow", name: "Change" },
    { op: "add", kind: "annotation", text: "On the flow", on: "Change" },
    { op: "add", kind: "platform", name: "Cloud" },
    { op: "add", kind: "platform", name: "Data" },
    { op: "add", kind: "enabling", name: "Testing" },
    { op: "add", kind: "enabling", name: "Security" },
    { op: "add", kind: "complicated-subsystem", name: "Pricing" },
    { op: "add", kind: "complicated-subsystem", name: "Routing" },
    { op: "add", kind: "stream-aligned", name: "Checkout" },
    { op: "add", kind: "stream-aligned", name: "Search" },
    { op: "add", kind: "flow", name: "Returns" },
    { op: "add", kind: "annotation", text: "On Checkout", on: "Checkout" },
    { op: "add", kind: "annotation", text: "On Checkout too", on: "Checkout" },
  ]),
  on("every kind into lanes, without a hint", input("ride-hailing.tt"), [
    { op: "add", kind: "enabling", name: "Testing" },
    { op: "add", kind: "complicated-subsystem", name: "Routing" },
    { op: "add", kind: "platform", name: "Data" },
    { op: "add", kind: "stream-aligned", name: "Loyalty" },
    { op: "add", kind: "flow", name: "Change" },
  ]),
  on(
    "beside and below every stream-aligned team, one out of the row among them",
    drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), stream("team_c", -500, 400), stream("team_d", 900, -300)),
    [
      { op: "add", kind: "enabling", name: "Testing" },
      { op: "add", kind: "complicated-subsystem", name: "Pricing" },
      { op: "add", kind: "platform", name: "Cloud" },
    ],
  ),
  on(
    "the first stream-aligned team above the first platform from the left",
    drawing(platform("team_p", 500, 300), platform("team_q", 0.5, 600.4), enabling("team_e", 40, 420)),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on("on each side of a team, past what lies there", SAMPLE, [
    { op: "add", kind: "stream-aligned", name: "Right", rightOf: "team_discovery" },
    { op: "add", kind: "stream-aligned", name: "Left", leftOf: "team_discovery" },
    { op: "add", kind: "enabling", name: "Above", above: "team_discovery" },
    { op: "add", kind: "platform", name: "Below", below: "team_discovery" },
    { op: "add", kind: "flow", name: "Flow", above: "team_checkout" },
    { op: "add", kind: "annotation", text: "Left note", on: "team_checkout", leftOf: "team_checkout" },
  ]),
  on(
    "a gap along the arrangement: the one the last two columns keep",
    drawing(stream("team_a", 0, 0), stream("team_b", 300, 0), stream("team_c", 550, 0), enabling("team_e", 900, -40)),
    [
      { op: "add", kind: "stream-aligned", name: "D", rightOf: "team_c" },
      { op: "add", kind: "stream-aligned", name: "E", rightOf: "team_e" },
    ],
  ),
  on(
    "a move along the arrangement, where the moved team changes which gap counts",
    drawing(stream("team_a", 0, 0), stream("team_b", 300, 0), stream("team_c", 550, 0), stream("team_d", 0, 400)),
    [{ op: "move", ids: ["team_d"], rightOf: "team_c" }],
  ),
  on(
    "a move of the middle one of three columns to the end",
    drawing(stream("team_a", 0, 0), stream("team_b", 300, 0), stream("team_c", 550, 0)),
    [{ op: "move", ids: ["team_b"], rightOf: "team_c" }],
  ),
  on("a move of one of two columns, the other alone left", SMALL, [{ op: "move", ids: ["team_a"], rightOf: "team_b" }]),
  on(
    "the only stream-aligned team above a platform, left-aligned with it",
    drawing(stream("team_a", 900, 0), platform("team_p", 0.4, 300)),
    [{ op: "move", ids: ["team_a"], above: "team_p" }],
  ),
  on(
    "a lane left-aligned below, in line with the last where it still faces the neighbour",
    drawing(stream("team_a", 0, 0), stream("team_b", 0, 126), platform("team_p", 60, 276)),
    [
      { op: "add", kind: "stream-aligned", name: "Under", below: "team_p" },
      { op: "add", kind: "stream-aligned", name: "Over", above: "team_a" },
      { op: "add", kind: "stream-aligned", name: "Beside", rightOf: "team_a" },
    ],
  ),
  on(
    "the first stream-aligned team above the upper of two platforms at one left edge",
    raw(platform("team_p", 0, 600), platform("team_q", 0, 200)),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on("the first stream-aligned team above a platform at the bounds", drawing(platform("team_p", 0, -999_950)), [
    { op: "add", kind: "stream-aligned", name: "New" },
  ]),
  on(
    "a column next to a team that ends where the columns begin is centred on it",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      enabling("team_e", 700, -200),
      enabling("team_f", 1200, 96),
    ),
    [
      { op: "add", kind: "stream-aligned", name: "Past E", rightOf: "team_e" },
      { op: "add", kind: "stream-aligned", name: "Past F", rightOf: "team_f" },
    ],
  ),
  on(
    "a lane next to a team that ends where the lanes begin is centred on it",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 0, 126),
      enabling("team_e", -120, 400),
      enabling("team_f", 240, 900),
    ),
    [
      { op: "add", kind: "stream-aligned", name: "Past E", below: "team_e" },
      { op: "add", kind: "stream-aligned", name: "Past F", below: "team_f" },
    ],
  ),
  on(
    "ids given for a flow, a note on it and a lane that pushes",
    drawing(stream("team_a", 0, 0), stream("team_b", 0, 126), enabling("team_e", 60, 270)),
    [
      { op: "add", kind: "flow", name: "Change", id: "flow_x" },
      { op: "add", kind: "annotation", text: "On it", on: "flow_x", id: "ann_x" },
      { op: "add", kind: "stream-aligned", name: "Lane", id: "team_x" },
    ],
  ),
];

const MOVES: readonly Case[] = [
  on(
    "moved lines in the order the op names",
    drawing(stream("team_a", 1000, 0), enabling("team_b", 0, 0), enabling("team_c", 200, 0)),
    [{ op: "move", ids: ["team_b", "team_a"], above: "team_c" }],
  ),
  on("an element named twice moves once", TWO_COLUMNS, [{ op: "move", ids: ["team_b", "team_b"], below: "team_p" }]),
  on(
    "the interactions of teams moved together follow by id",
    drawing(
      stream("team_a", 500, 100),
      enabling("team_b", 0, 0),
      stream("team_c", 200, 100),
      facilitating("int_a", 400, 20, 200, 100),
      facilitating("int_b", 150, 100, 50, 100),
    ),
    [{ op: "move", ids: ["team_c", "team_b", "team_a"], above: "int_a" }],
  ),
  on(
    "the interactions that follow are said by id, not in the order of their teams",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      stream("team_c", 640, 0),
      platform("team_p", 0, 1000),
      collaboration("int_2", 224, 12),
      collaboration("int_1", 544, 12),
    ),
    [{ op: "move", ids: ["team_a", "team_b", "team_c"], above: "team_p" }],
  ),
  on(
    "the interactions re-seated are said by id, not in the order of their teams",
    drawing(
      stream("team_a", 0, -20),
      stream("team_b", 320, -20),
      platform("team_p", 0, 150, 560),
      xaas("int_2", 76, 74),
      xaas("int_1", 396, 74),
    ),
    [{ op: "move", ids: ["team_a", "team_b"], above: "team_p" }],
  ),
  on(
    "an interaction loose in a gap is seated where a move makes the gap narrow enough",
    drawing(stream("team_a", 0, 0), platform("team_p", -60, 200), facilitating("int_x", 100, 118, 60, 60)),
    [{ op: "move", ids: ["team_p"], below: "team_a" }],
  ),
  on(
    "the middle one of three columns one apart moved to the end, one from the last",
    drawing(stream("team_a", 0, 0), stream("team_b", 241, 0), stream("team_c", 482, 0)),
    [{ op: "move", ids: ["team_b"], rightOf: "team_c" }],
  ),
  on(
    "two columns named with the interaction between them keep the arrangement's gap",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      collaboration("int_ab", 224, 12),
      stream("team_c", 1200, 0),
    ),
    [{ op: "move", ids: ["team_a", "int_ab", "team_b"], leftOf: "team_c" }],
  ),
  on(
    "of two interactions named without all their teams, the first the op names",
    drawing(
      stream("team_a", 400, 0),
      enabling("team_b", 0, 0, 400, 200),
      subsystem("team_c", 700, 0),
      xaas("int_b", 350, 0),
      xaas("int_a", 500, 100),
    ),
    [{ op: "move", ids: ["team_a", "int_b", "int_a"], below: "team_c" }],
  ),
  on(
    "the teams, then the interaction between them, then the ones re-seated; a note on a team stays",
    drawing(
      stream("team_a", 0, -20),
      stream("team_b", 320, -20),
      platform("team_p", 0, 150, 560),
      collaboration("int_ab", 224, -8),
      xaas("int_pa", 76, 74),
      xaas("int_pb", 396, 74),
      note("ann_a", 600, -20, "team_b"),
    ),
    [{ op: "move", ids: ["team_a", "team_b"], above: "team_p" }],
  ),
  on(
    "a move into the place it has already changes nothing and says nothing",
    drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), note("ann_a", 600, 16, "team_b")),
    [
      { op: "move", ids: ["team_b"], rightOf: "team_a" },
      { op: "move", ids: ["ann_a"], rightOf: "team_b" },
    ],
  ),
  on(
    "a place reached by the way there, not set: what is left over of the sum is rounded and said so",
    drawing(stream("team_a", -48, 0), enabling("team_e", 169.78, 700)),
    [{ op: "move", ids: ["team_e"], leftOf: "team_a" }],
  ),
  on("the same left over downward", drawing(enabling("team_a", 1400, 141.17), flow("flow_a", 0, -250)), [
    { op: "move", ids: ["team_a"], below: "flow_a" },
  ]),
  on("a move of what a later op removes is none", drawing(stream("team_a", 400, 0), collaboration("int_a", 0, 200)), [
    { op: "move", ids: ["int_a"], below: "team_a" },
    { op: "remove", ids: ["int_a"] },
  ]),
  on("a move of two, one removed later, moves the other", TWO_COLUMNS, [
    { op: "move", ids: ["team_a", "team_b"], below: "team_p" },
    { op: "remove", ids: ["team_a"] },
  ]),
  on("an interaction on no pair does not move", THREE_TEAMS, [
    { op: "move", ids: ["int_x", "team_a"], rightOf: "team_p" },
  ]),
  on(
    "a move into the place a platform has already leaves its interaction off its middle",
    drawing(stream("team_a", 0, 0), platform("team_p", -70, 150), xaas("int_p_a", 10, 84)),
    [{ op: "move", ids: ["team_p"], below: "team_a" }],
  ),
  on("an interaction moves with both its teams", SERVED, [
    { op: "add", kind: "platform", name: "Far", id: "team_far", rightOf: "team_p" },
    { op: "move", ids: ["int_p_a", "team_a", "team_p"], rightOf: "team_far" },
  ]),
  on("an interaction does not move with one of its teams", SERVED, [
    { op: "add", kind: "platform", name: "Far", id: "team_far", rightOf: "team_p" },
    { op: "move", ids: ["int_p_a", "team_a"], rightOf: "team_far" },
  ]),
  on("a neighbour that moves itself", TWO_COLUMNS, [{ op: "move", ids: ["team_a", "team_b"], rightOf: "team_b" }]),
  on("a move that parts a pair", SERVED, [{ op: "move", ids: ["team_a"], below: "team_p" }]),
  on(
    "two notes move as one, at a note's gap beside and a stack's below, then a flow and a note",
    drawing(
      stream("team_a", 0, 0),
      platform("team_p", 0, 150),
      flow("flow_a", 0, -118),
      note("ann_a", 900, 0, "team_a"),
      note("ann_b", 900, 104),
    ),
    [
      { op: "move", ids: ["ann_b", "ann_a"], rightOf: "team_p" },
      { op: "move", ids: ["ann_b", "ann_a"], below: "team_p" },
      { op: "move", ids: ["flow_a", "ann_a"], rightOf: "team_p" },
    ],
  ),
  on(
    "a platform moved where its interaction keeps its place",
    drawing(stream("team_a", 0, 0), platform("team_p", -30, 150), xaas("int_p_a", 76, 84)),
    [{ op: "move", ids: ["team_p"], below: "team_a" }],
  ),
  on(
    "a lane moved below the lanes, in line with them to a whole number",
    raw(stream("team_a", 0.4, 0), stream("team_b", 0.4, 126), stream("team_c", 600, 0)),
    [{ op: "move", ids: ["team_c"], below: "team_b" }],
  ),
  on(
    "two teams next to one at the bounds",
    drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), platform("team_p", 0, 999_800)),
    [{ op: "move", ids: ["team_b", "team_a"], below: "team_p" }],
  ),
  ...[1000, 100].map((x) =>
    on(
      `a move from 169.78 to the left of a team at ${x}`,
      drawing(stream("team_a", x, 0), enabling("team_e", 169.78, 700)),
      [{ op: "move", ids: ["team_e"], leftOf: "team_a" }],
    ),
  ),
];

/** what a later op names before the placement gave it a place, and ids that come back within a batch */
const UNPLACED: readonly Case[] = [
  on("a chain of hints, each next to the one before", TEMPLATE, [
    { op: "add", kind: "stream-aligned", name: "A", as: "$a" },
    { op: "add", kind: "stream-aligned", name: "B", as: "$b", rightOf: "$a" },
    { op: "add", kind: "platform", name: "P", as: "$p", below: "$b" },
    { op: "add", kind: "enabling", name: "E", as: "$e", leftOf: "$a" },
    { op: "add", kind: "annotation", text: "On E", on: "$e", as: "$n", above: "$e" },
    { op: "add", kind: "flow", name: "F", above: "$n" },
  ]),
  on("a new platform, then the first stream-aligned team above it", TEMPLATE, [
    { op: "add", kind: "platform", name: "P", as: "$p" },
    { op: "add", kind: "stream-aligned", name: "A", above: "$p" },
  ]),
  on("a new team moved by a later op: placed by its kind first, then moved", TWO_COLUMNS, [
    { op: "add", kind: "stream-aligned", name: "New", as: "$n" },
    { op: "move", ids: ["$n"], leftOf: "team_a" },
  ]),
  on("a new team and one of the file moved as one", TWO_COLUMNS, [
    { op: "add", kind: "enabling", name: "New", as: "$n", rightOf: "team_b" },
    { op: "move", ids: ["$n", "team_b"], below: "team_p" },
  ]),
  on("a team of the file moved next to a new one", TWO_COLUMNS, [
    { op: "add", kind: "complicated-subsystem", name: "New", as: "$n" },
    { op: "move", ids: ["team_b"], rightOf: "$n" },
  ]),
  on("a connect of two new teams", TEMPLATE, [
    { op: "add", kind: "stream-aligned", name: "A", as: "$a" },
    { op: "add", kind: "stream-aligned", name: "B", as: "$b" },
    { op: "connect", mode: "collaboration", between: ["$b", "$a"] },
  ]),
  on("a note on a new interaction, and one below it", SERVED, [
    { op: "add", kind: "stream-aligned", name: "B", as: "$b" },
    { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "$b", as: "$i" },
    { op: "add", kind: "annotation", text: "On the interaction", on: "$i" },
    { op: "add", kind: "annotation", text: "Below it", on: "$i", below: "$i" },
  ]),
  on("a team next to a new interaction", TWO_COLUMNS, [
    { op: "connect", mode: "collaboration", between: ["team_a", "team_b"], as: "$i" },
    { op: "add", kind: "enabling", name: "New", above: "$i" },
  ]),
  on("a note placed next to a new note", TWO_COLUMNS, [
    { op: "add", kind: "annotation", text: "One", on: "team_b", as: "$one" },
    { op: "add", kind: "annotation", text: "Two", on: "team_a", below: "$one" },
  ]),
  on(
    "a new interaction takes the size of the mode it is set to",
    drawing(stream("team_a", 0, 0), platform("team_b", 0, 150)),
    [
      { op: "connect", mode: "collaboration", between: ["team_a", "team_b"], as: "$i" },
      { op: "set", id: "$i", set: { mode: "facilitating" } },
    ],
  ),
  on("a new team retyped before it has a place goes by its new kind, at its old size", TWO_COLUMNS, [
    { op: "add", kind: "stream-aligned", name: "New", as: "$n" },
    { op: "retype", id: "$n", kind: "platform" },
  ]),
  on("a new team set to another name keeps the id of its first", TWO_COLUMNS, [
    { op: "add", kind: "enabling", name: "New", as: "$n" },
    { op: "set", id: "$n", set: { name: "Newer" } },
  ]),
  on("a note of the file set on a new team stays where it is", drawing(stream("team_a", 0, 0), note("ann_a", 280, 0)), [
    { op: "add", kind: "enabling", name: "New", as: "$n" },
    { op: "set", id: "ann_a", set: { on: "$n" } },
  ]),
  on("a new note set on a team a later op adds: the team is placed first", drawing(stream("team_a", 0, 0)), [
    { op: "add", kind: "annotation", text: "Note", on: "team_a", as: "$note" },
    { op: "add", kind: "platform", name: "New", as: "$n" },
    { op: "set", id: "$note", set: { on: "$n" } },
  ]),
  // Three ops that fit together: the note comes to be placed before the connect that seats what it is on.
  on(
    "a new note set on an interaction a later op connects is refused as the engine's own mistake",
    drawing(stream("team_a", 0, 0), platform("team_p", 0, 150)),
    [
      { op: "add", kind: "annotation", text: "Note", on: "team_a", as: "$note" },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a", as: "$i" },
      { op: "set", id: "$note", set: { on: "$i" } },
    ],
  ),
  on("a new team removed again leaves nothing but its lines", TWO_COLUMNS, [
    { op: "add", kind: "platform", name: "New", as: "$n" },
    { op: "connect", mode: "x-as-a-service", provider: "$n", consumer: "team_b", as: "$i" },
    { op: "add", kind: "annotation", text: "On it", on: "$i" },
    { op: "remove", ids: ["$n"] },
  ]),
  on("a neighbour a new team is placed next to does not go", TWO_COLUMNS, [
    { op: "add", kind: "enabling", name: "New", rightOf: "team_b" },
    { op: "remove", ids: ["team_b"] },
  ]),
  on("a neighbour a move names does not go", TWO_COLUMNS, [
    { op: "move", ids: ["team_a"], rightOf: "team_b" },
    { op: "remove", ids: ["team_b"] },
  ]),
  // An id that comes back within the batch: the requests of both elements find the new one.
  on("a removed team's id taken again: the move of the old one places the new one", drawing(stream("team_a", 0, 0)), [
    { op: "add", kind: "platform", name: "P", as: "$p" },
    { op: "move", ids: ["team_a"], rightOf: "$p" },
    { op: "remove", ids: ["team_a"] },
    { op: "add", kind: "stream-aligned", name: "New", id: "team_a" },
  ]),
  on(
    "a removed team's id taken again: no room next to the neighbour is put on an add, and offers a move",
    drawing(stream("team_a", 240, 200), platform("team_edge", 999_400, 200)),
    [
      { op: "move", ids: ["team_a"], rightOf: "team_edge" },
      { op: "remove", ids: ["team_a"] },
      { op: "add", kind: "platform", name: "New", id: "team_a" },
    ],
  ),
  on(
    "a removed team's id taken again, moved with another: placed by its own hint, then moved",
    drawing(enabling("team_a", 0, 600), enabling("team_b", 200, 600), platform("team_p", 0, 0)),
    [
      { op: "move", ids: ["team_a", "team_b"], below: "team_p" },
      { op: "remove", ids: ["team_a"] },
      { op: "add", kind: "enabling", name: "New", id: "team_a", leftOf: "team_p" },
    ],
  ),
  on(
    "an id added twice, the first removed: the first add's hint places it",
    drawing(enabling("team_a", 0, 600), enabling("team_b", 200, 600), platform("team_p", 0, 0)),
    [
      { op: "move", ids: ["team_a", "team_b"], below: "team_p" },
      { op: "remove", ids: ["team_a"] },
      { op: "add", kind: "enabling", name: "One", id: "team_a", leftOf: "team_p" },
      { op: "remove", ids: ["team_a"] },
      { op: "add", kind: "enabling", name: "Two", id: "team_a", rightOf: "team_p" },
    ],
  ),
  on(
    "an id a new team left behind: the add that went still places the one that has it",
    drawing(enabling("team_a", 0, 0)),
    [
      { op: "add", kind: "stream-aligned", name: "New", as: "$n", above: "team_a" },
      { op: "remove", ids: ["$n"] },
      { op: "add", kind: "stream-aligned", name: "New" },
    ],
  ),
  on("an interaction connected twice, its teams gone in between: the first connect places both", SMALL, [
    { op: "connect", mode: "collaboration", between: ["team_a", "team_b"], id: "int_ab" },
    { op: "remove", ids: ["team_a", "team_b"] },
    { op: "add", kind: "stream-aligned", name: "B", id: "team_b" },
    { op: "add", kind: "stream-aligned", name: "A", id: "team_a" },
    { op: "connect", mode: "facilitating", between: ["team_b", "team_a"], id: "int_ab" },
  ]),
  on(
    "a move of a removed team whose id a new team takes places the new one, by the move",
    drawing(stream("team_a", 240, 200), platform("team_edge", 999_000, 200)),
    [
      { op: "move", ids: ["team_a"], rightOf: "team_edge" },
      { op: "remove", ids: ["team_a"] },
      { op: "add", kind: "platform", name: "New", id: "team_a" },
    ],
  ),
];

const CONNECTS: readonly Case[] = [
  on("side by side comes before a platform on the left", drawing(platform("team_a", 0, 0), stream("team_b", 800, 0)), [
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
  ]),
  on("a pair that exists comes before a widening", drawing(platform("team_a", 0, 150), stream("team_b", 600, 0)), [
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
  ]),
  on(
    "the first by id of two interactions on the pair, whatever the file's order",
    raw(stream("team_b", 0, 0), stream("team_a", 0, 100), xaas("int_b", 100, 50), xaas("int_a", 0, 50)),
    [{ op: "connect", mode: "collaboration", between: ["team_b", "team_a"] }],
  ),
  on("a pair that exists: set offered where the mode can change", SERVED, [
    { op: "connect", mode: "facilitating", between: ["team_a", "team_p"] },
  ]),
  on(
    "a pair that exists in the mode already",
    drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), collaboration("int_ab", 224, 12)),
    [{ op: "connect", mode: "collaboration", between: ["team_b", "team_a"] }],
  ),
  on(
    "a pair side by side cannot become an x-as-a-service",
    drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), collaboration("int_ab", 224, 12)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_b", consumer: "team_a" }],
  ),
  on(
    "a pair with the platform on the left cannot: side by side comes before the platform",
    drawing(platform("team_p", 0, 0), stream("team_a", 460, 17), collaboration("int_ap", 364, 29)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on("a pair with the platform above cannot become an x-as-a-service", UPSIDE_DOWN, [
    { op: "connect", mode: "x-as-a-service", provider: "team_platform", consumer: "team_orders" },
  ]),
  on(
    "a pair cannot become an x-as-a-service from its upper team",
    drawing(stream("team_a", 0, 0), platform("team_p", 0, 150), collaboration("int_p_a", 64, 87)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_p" }],
  ),
  on("a second connect of the batch on the pair", TWO_COLUMNS, [
    { op: "connect", mode: "collaboration", between: ["team_a", "team_b"], id: "int_one" },
    { op: "connect", mode: "facilitating", between: ["team_b", "team_a"] },
  ]),
  on("a second connect of the batch, ifAbsent", TWO_COLUMNS, [
    { op: "connect", mode: "collaboration", between: ["team_a", "team_b"], as: "$one" },
    { op: "connect", mode: "facilitating", between: ["team_b", "team_a"], as: "$two", ifAbsent: true },
    { op: "set", id: "$two", set: { label: "both" } },
  ]),
  on("the provider above", TWO_COLUMNS, [
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_p" },
  ]),
  on("a platform above the team it would serve", drawing(platform("team_p", 0, 0), stream("team_a", 0, 184)), [
    { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
  ]),
  on(
    "a set to x-as-a-service on teams side by side",
    drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), collaboration("int_ab", 224, 12)),
    [{ op: "set", id: "int_ab", set: { mode: "x-as-a-service" } }],
  ),
  on("a set to x-as-a-service below a platform", UPSIDE_DOWN, [
    { op: "set", id: "int_orders_platform", set: { mode: "x-as-a-service" } },
  ]),
  on("a set to x-as-a-service on no pair", drawing(collaboration("int_x", 0, 0)), [
    { op: "set", id: "int_x", set: { mode: "x-as-a-service" } },
  ]),
  on(
    "the third team between two is the first by id, whatever the file's order",
    raw(platform("team_d", 300, 100), stream("team_a", 200, 0), platform("team_b", 0, 100), stream("team_c", 300, 400)),
    [{ op: "connect", mode: "collaboration", between: ["team_a", "team_c"] }],
  ),
  on("a gap wider than the interaction", drawing(stream("team_a", 0, 0), stream("team_b", 0, 400)), [
    { op: "connect", mode: "facilitating", between: ["team_a", "team_b"] },
  ]),
  on(
    "an interaction loose in the gap of the two holds their pair",
    drawing(
      stream("team_a", 0, 0),
      platform("team_p", 0, 150),
      note("ann_a", 700, 0),
      facilitating("int_x", 200, 100, 10, 10),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on("a label, and an id given", TWO_COLUMNS, [
    { op: "connect", mode: "collaboration", between: ["team_p", "team_a"], id: "int_mine", set: { label: "API" } },
  ]),
  on("another interaction sits where it would sit", TWO_COLUMNS, [
    { op: "connect", mode: "facilitating", between: ["team_b", "team_a"], set: { label: "coaching" } },
    { op: "connect", mode: "collaboration", between: ["team_p", "team_a"], id: "int_mine" },
    { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_b" },
  ]),
  on("another interaction with an id given sits where it would sit", TWO_COLUMNS, [
    { op: "connect", mode: "facilitating", between: ["team_b", "team_a"], id: "int_1", set: { label: "coaching" } },
    { op: "connect", mode: "collaboration", between: ["team_p", "team_a"], id: "int_2" },
    { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_b", id: "int_3" },
  ]),
  on(
    "a widening to the left",
    drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), platform("team_p", 320, 150)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on(
    "a widening that would cover an interaction of other teams",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 800, 0),
      platform("team_p", 0, 150),
      subsystem("team_c", 500, 300),
      enabling("team_e", 500, 40, 170, 60),
      collaboration("int_ce", 530, 80, 100, 240),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_b" }],
  ),
  on(
    "a platform beside the team it would serve does not widen",
    drawing(stream("team_a", 0, 0), platform("team_p", 500, 60)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" }],
  ),
  on(
    "a platform does not widen for an enabling team",
    drawing(enabling("team_e", 0, 0), platform("team_p", 200, 254)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_e" }],
  ),
];

/** an id longer than a line shows: cut in every line, and no refusal offers an op that names it */
const LONG = `team_${"l".repeat(140)}`;

const OFFERS: readonly Case[] = [
  // OtherSides: the op alone, on another side
  on(
    "a move whose place is taken: the first other side that takes it, the ids before the side",
    drawing(enabling("team_a", 300, 180), flow("flow_a", 100, 0), flow("flow_b", 0, 200)),
    [{ op: "move", ids: ["flow_a"], leftOf: "team_a" }],
  ),
  on(
    "the sides in their order: right of comes before above",
    drawing(enabling("team_a", 300, 180, 300, 200), flow("flow_a", 100, 0), flow("flow_b", 0, 200)),
    [{ op: "move", ids: ["flow_a"], leftOf: "team_a" }],
  ),
  on(
    "a side where the team stands already is no offer",
    drawing(stream("team_a", 400, 162), stream("team_b", 700, 162), flow("flow_a", 0, 0)),
    [{ op: "move", ids: ["team_b"], above: "team_a" }],
  ),
  on(
    "a side is tried without the ops that follow",
    drawing(
      enabling("team_a", 0, 400),
      platform("team_b", 100, 400),
      enabling("team_c", 500, 0),
      platform("team_d", 300, 200),
    ),
    [
      { op: "move", ids: ["team_a"], below: "team_c" },
      { op: "connect", mode: "x-as-a-service", provider: "team_b", consumer: "team_d" },
    ],
  ),
  on(
    "a side is tried without the teams that later ops add",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 300, 0),
      stream("team_c", 700, 0),
      facilitating("int_a", 200, 0),
      note("ann_a", 400, 200),
    ),
    [
      { op: "move", ids: ["team_a"], below: "team_b" },
      { op: "add", kind: "stream-aligned", name: "New" },
    ],
  ),
  on(
    "a side is tried with the pairs the batch connected before: no side is left",
    drawing(platform("team_a", 0, 150), stream("team_b", 0, 0)),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b", as: "$i" },
      { op: "move", ids: ["team_a"], rightOf: "$i" },
    ],
  ),
  on(
    "no side takes it: name another neighbour",
    drawing(
      platform("team_n", 0, 0, 200, 60),
      platform("team_1", 0, 70, 200, 60),
      platform("team_2", 0, -70, 200, 60),
      platform("team_3", 210, 0, 200, 60),
      platform("team_4", -210, 0, 200, 60),
      enabling("team_e", 2000, 0),
    ),
    [{ op: "move", ids: ["team_e"], below: "team_n" }],
  ),
  on(
    "three teams and a note lie there: two teams named in the words, the note before an interaction",
    drawing(
      stream("team_n", 0, 0, 600, 60),
      enabling("team_1", 0, 80, 60, 60),
      enabling("team_2", 100, 80, 60, 60),
      enabling("team_3", 200, 80, 60, 60),
      note("ann_a", 300, 100),
      collaboration("int_x", 540, 100, 40, 40),
      platform("team_p", 0, 1000, 600),
    ),
    [{ op: "move", ids: ["team_p"], below: "team_n" }],
  ),
  on(
    "an interaction alone lies there",
    drawing(stream("team_n", 0, 0), collaboration("int_x", 40, 110), platform("team_p", 600, 1000)),
    [{ op: "move", ids: ["team_p"], below: "team_n" }],
  ),
  on(
    "a long id is cut and not offered",
    drawing(stream("team_n", 0, 0), platform(LONG, 0, 100), platform("team_p", 0, 1000)),
    [
      { op: "move", ids: [LONG], above: "team_n" },
      { op: "move", ids: ["team_p"], below: LONG },
    ],
  ),
  on(
    "a move of a long id whose place is taken: no offer",
    drawing(stream("team_n", 0, 0), platform("team_p", 0, 100), platform(LONG, 0, 1000)),
    [{ op: "move", ids: [LONG], below: "team_n" }],
  ),
  on("an add next to a team at the bounds: below, with what the op sets", AT_THE_BOUND, [
    {
      op: "add",
      kind: "stream-aligned",
      name: "New",
      as: "$n",
      rightOf: "team_edge",
      set: { description: "d", fill: "#fff" },
    },
  ]),
  on("a move next to a team at the bounds", drawing(platform("team_edge", 999_600, 0), enabling("team_e", 0, 0)), [
    { op: "move", ids: ["team_e"], rightOf: "team_edge" },
  ]),
  on("an add with no hint at the bounds: no offer", AT_THE_BOUND, [
    { op: "add", kind: "stream-aligned", name: "New" },
    { op: "add", kind: "stream-aligned", name: "Newer" },
  ]),
  on("a platform below a team at the bounds", AT_THE_BOUND, [{ op: "add", kind: "platform", name: "New" }]),
  on("an enabling team beside a team at the bounds, then a complicated-subsystem team", AT_THE_BOUND, [
    { op: "add", kind: "enabling", name: "E" },
    { op: "add", kind: "complicated-subsystem", name: "C" },
  ]),
  on("a flow above the bounds", drawing(stream("team_a", 0, -999_950)), [{ op: "add", kind: "flow", name: "New" }]),
  on("a note right of the bounds", AT_THE_BOUND, [{ op: "add", kind: "annotation", text: "New", on: "team_edge" }]),
  // OtherSidesInBatch: the whole batch, run again from its start
  on(
    "the whole batch is tried from where it started, not from where it stands",
    drawing(stream("team_a", 100, 100), collaboration("int_a", 0, 0)),
    [{ op: "add", kind: "stream-aligned", name: "New", above: "team_a" }],
  ),
  on(
    "a team that would come between two: the first other side the batch passes on",
    drawing(stream("team_a", 0, 0), stream("team_b", 0, 600), collaboration("int_ab", 64, 310)),
    [
      { op: "add", kind: "enabling", name: "Z", below: "team_a" },
      { op: "add", kind: "platform", name: "A", above: "team_b" },
    ],
  ),
  on(
    "a moved team that would come between two: the side the whole batch passes on, past one a later op takes",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 0, 900),
      enabling("team_e", 600, 0),
      enabling("team_f", 800, 0),
      collaboration("int_ab", 64, 600),
    ),
    [
      { op: "add", kind: "platform", name: "Before", rightOf: "team_b" },
      { op: "move", ids: ["team_e"], below: "team_a" },
      { op: "move", ids: ["team_f"], rightOf: "team_a" },
    ],
  ),
  on(
    "a batch no other side saves: no offer",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 0, 900),
      collaboration("int_ab", 64, 600),
      stream("team_c", 600, 0),
      stream("team_d", 600, 900),
      collaboration("int_cd", 664, 600),
    ),
    [
      { op: "add", kind: "enabling", name: "Y", below: "team_a" },
      { op: "add", kind: "enabling", name: "Z", below: "team_c" },
    ],
  ),
  // FirstMoves: a move, then the connect again
  // The trial places what later ops add and has no place for an interaction, so a later connect costs the offer.
  on("no offer where a later op connects too", drawing(platform("team_a", 1400, 0), stream("team_b", 0, 0)), [
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
    { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
  ]),
  on(
    "nor where the later one connects two others",
    drawing(
      platform("team_a", 1400, 0),
      stream("team_b", 0, 0),
      stream("team_c", 3000, 0),
      platform("team_d", 3000, 150),
    ),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
      { op: "connect", mode: "x-as-a-service", provider: "team_d", consumer: "team_c" },
    ],
  ),
  on(
    "two teams that do not face: the first move that passes, then the connect again",
    drawing(platform("team_a", 1400, 0), stream("team_b", 0, 0)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" }],
  ),
  on(
    "a move is tried with the elements of later ops placed by their kinds",
    drawing(enabling("team_a", 0, 0), subsystem("team_b", 700, 500)),
    [
      { op: "connect", mode: "facilitating", between: ["team_a", "team_b"] },
      { op: "add", kind: "platform", name: "New" },
    ],
  ),
  on(
    "the elements of later ops are placed by id, not in the batch's order",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 600, 100),
      collaboration("int_a", 780, 0),
      flow("flow_a", 100, 200),
    ),
    [
      { op: "connect", mode: "collaboration", between: ["team_a", "team_b"] },
      { op: "add", kind: "stream-aligned", name: "Z" },
      { op: "add", kind: "complicated-subsystem", name: "Y" },
    ],
  ),
  on(
    "what a later op notes is placed before its note",
    drawing(platform("team_a", 1600, 300), stream("team_b", 0, 0)),
    [
      { op: "connect", mode: "collaboration", between: ["team_b", "team_a"] },
      { op: "add", kind: "stream-aligned", name: "New", as: "$n" },
      { op: "add", kind: "annotation", text: "Note", on: "$n" },
    ],
  ),
  on(
    "the second team below where right of is taken",
    drawing(stream("team_a", 0, 0), stream("team_b", 900, 900), platform("team_p", 280, -40, 200, 100)),
    [{ op: "connect", mode: "facilitating", between: ["team_a", "team_b"] }],
  ),
  on(
    "the second team left of, where right of and below are taken",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 900, 900),
      platform("team_p", 280, -40, 200, 100),
      platform("team_q", 0, 120, 240, 60),
    ),
    [{ op: "connect", mode: "facilitating", between: ["team_a", "team_b"] }],
  ),
  on(
    "the second team above, where only that is free",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 900, 900),
      platform("team_p", 280, -40, 200, 100),
      platform("team_q", 0, 120, 240, 60),
      platform("team_r", -240, 0, 200, 60),
    ),
    [{ op: "connect", mode: "facilitating", between: ["team_a", "team_b"] }],
  ),
  on(
    "the first team, where the second is held by a pair",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 900, 900),
      platform("team_c", 900, 1050),
      xaas("int_cb", 976, 984),
    ),
    [{ op: "connect", mode: "facilitating", between: ["team_a", "team_b"] }],
  ),
  on(
    "both held by pairs: a person moves them",
    drawing(
      stream("team_a", 0, 0),
      platform("team_d", 0, 150),
      xaas("int_da", 76, 84),
      stream("team_b", 900, 900),
      platform("team_c", 900, 1050),
      xaas("int_cb", 976, 984),
    ),
    [{ op: "connect", mode: "facilitating", between: ["team_a", "team_b"] }],
  ),
  on(
    "the consumer above, where the provider is held by a pair",
    drawing(
      stream("team_a", 0, 0),
      platform("team_p", 0, 150, 1000),
      xaas("int_pa", 76, 84),
      enabling("team_e", 1200, 100),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_e" }],
  ),
  on("a long id among the two: no offer", drawing(platform(LONG, 1400, 0), stream("team_b", 0, 0)), [
    { op: "connect", mode: "x-as-a-service", provider: LONG, consumer: "team_b" },
  ]),
];

const PARTED: readonly Case[] = [
  on(
    "the first by id of two interactions, the other counted, whatever the file's order, and no op named",
    raw(
      stream("team_a", 200, 0),
      stream("team_b", 0, 0),
      platform("team_d", 100, 150),
      subsystem("team_c", 1000, 100),
      xaas("int_b", 300, 50),
      xaas("int_a", 120, 80),
    ),
    [{ op: "move", ids: ["team_a"], above: "team_c" }],
  ),
  on(
    "of two moved teams an interaction comes to sit on, the upper one is named, not the file's first",
    drawing(
      enabling("team_a", 0, 0, 60, 60),
      enabling("team_b", 0, 360, 60, 60),
      platform("team_t", 0, 1000),
      platform("team_u", 670, 1000),
      enabling("team_x", 2000, 130, 100, 80),
      enabling("team_y", 2000, 0, 100, 80),
      collaboration("int_ab", 50, 174),
    ),
    [
      { op: "move", ids: ["team_x", "team_y"], leftOf: "team_u" },
      { op: "move", ids: ["team_a", "team_b"], rightOf: "team_t" },
    ],
  ),
  on(
    "a moved interaction that comes to sit on a third team beside its own two",
    drawing(
      enabling("team_a", 0, 0, 60, 60),
      enabling("team_b", 0, 100, 60, 60),
      platform("team_t", 0, 1000),
      platform("team_u", 670, 1000),
      enabling("team_x", 2000, 0, 100, 80),
      collaboration("int_ab", -26, 44),
    ),
    [
      { op: "move", ids: ["team_x"], leftOf: "team_u" },
      { op: "move", ids: ["team_a", "team_b"], rightOf: "team_t" },
    ],
  ),
  // The add of W parts the pair, the move and the connect before it do not: the answer blames the move.
  on(
    "a pair a third op parts is put on the last that moved the interaction, not on that op",
    drawing(
      stream("team_s", 900, 665),
      platform("team_t", 0, 1000),
      platform("team_u", 0, 0, 200, 60),
      enabling("team_v", 0, 300),
      collaboration("int_uv", 100, 140),
    ),
    [
      { op: "move", ids: ["team_u", "team_v"], rightOf: "team_t" },
      { op: "connect", mode: "x-as-a-service", provider: "team_u", consumer: "team_s" },
      { op: "add", kind: "enabling", name: "W", rightOf: "team_v" },
    ],
  ),
  on(
    "an interaction on no pair that a new team would give one",
    drawing(stream("team_a", 0, 0), collaboration("int_x", 280, 12)),
    [{ op: "add", kind: "stream-aligned", name: "New", rightOf: "team_a" }],
  ),
  on(
    "an interaction on no pair that a new column would give one",
    drawing(stream("team_a", 0, 0), stream("team_b", 320, 0), collaboration("int_x", 580, 12, 40, 40)),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  // The refusal says both: the subsystem comes to lie there, and another neighbour is asked for the team that pushed it.
  on(
    "a new team a later one pushes to where an interaction on no pair gets one: put on the later add",
    drawing(stream("team_a", 100, 20), enabling("team_b", 0, 0), xaas("int_a", 300, 140)),
    [
      { op: "add", kind: "complicated-subsystem", name: "D" },
      { op: "add", kind: "stream-aligned", name: "New" },
    ],
  ),
  on(
    "five parted at once: three of the others named, the rest counted",
    drawing(
      stream("team_a", 0, 0, 900),
      platform("team_p", 0, 800, 900),
      collaboration("int_1", 270, 500, 60, 60),
      collaboration("int_2", 340, 500, 60, 60),
      collaboration("int_3", 410, 500, 60, 60),
      collaboration("int_4", 480, 500, 60, 60),
      collaboration("int_5", 550, 500, 60, 60),
    ),
    [{ op: "add", kind: "platform", name: "New", id: "team_n", below: "team_a", as: "$n" }],
  ),
];

const REPAIRS: readonly Case[] = [
  on(
    "a seat's half goes up",
    drawing(platform("team_a", 0, 0, 253, 100), platform("team_b", 325, 0), facilitating("int_a", 250, 0, 99, 100)),
    "repair",
  ),
  on(
    "the notes of what cannot sit by id, whatever the file's order",
    raw(
      platform("team_b", 1000, 200),
      enabling("team_a", 0, 0),
      facilitating("int_b", 800, 150),
      xaas("int_a", 700, 150),
    ),
    "repair",
  ),
  on(
    "the third team where it would sit is the file's first, not the first by id",
    raw(
      stream("team_c", 200, 0),
      enabling("team_b", 0, 0),
      stream("team_a", 500, 0),
      stream("team_d", 800, 0, 200, 200),
      facilitating("int_a", 500, 150),
    ),
    "repair",
  ),
  on(
    "an interaction loose in a gap wider than it stays there, with a note",
    drawing(stream("team_a", 0, 0), platform("team_p", 0, 300), xaas("int_a", 90, 150)),
    "repair",
  ),
  on(
    "a seated one off its middle, one on teams that do not face, one on no pair",
    drawing(
      stream("team_a", 0, 0),
      platform("team_p", 0, 150),
      xaas("int_1", 10, 80),
      stream("team_b", 1000, 0),
      enabling("team_e", 1250, 100),
      collaboration("int_2", 1200, 60),
      facilitating("int_3", 2000, 0),
    ),
    "repair",
  ),
];

const TIDIES: readonly Case[] = [
  on(
    "off the first it overlaps, not the first by id",
    drawing(stream("team_a", 300, 0), platform("team_b", 500, 0), platform("team_c", 0, 100, 600, 100)),
    "tidy",
  ),
  on(
    "two ways equally short: down first in lanes",
    drawing(enabling("team_a", 0, 0), stream("team_b", 0, 400), stream("team_c", 0, 50, 200, 100)),
    "tidy",
  ),
  on(
    "no way keeps the pair as it faces: along the arrangement, and re-seated there",
    drawing(platform("team_a", 0, 0), platform("team_b", 200, 0), platform("team_c", 500, 0), xaas("int_a", 420, 0)),
    "tidy",
  ),
  on(
    "right, down, left and up, each where it is the shortest",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 230, 0),
      stream("team_c", 1000, 0),
      platform("team_d", 1050, 90),
      stream("team_e", 2000, 0, 600),
      enabling("team_f", 2010, -190),
      platform("team_g", 3000, 200, 300, 400),
      platform("team_h", 2990, 210, 40, 60),
    ),
    "tidy",
  ),
  on(
    "in lanes, each where it is the shortest",
    drawing(
      stream("team_a", 0, 0, 600),
      stream("team_b", 0, 80, 600),
      stream("team_c", 0, 400, 600),
      platform("team_d", 580, 380),
      enabling("team_e", -110, 0),
    ),
    "tidy",
  ),
  on(
    "a way past an interaction of other teams is none",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 220, 0),
      stream("team_c", 760, 0),
      stream("team_d", 760, 180),
      collaboration("int_cd", 470, 60, 400, 150),
    ),
    "tidy",
  ),
  on(
    "a way past the teams already apart, each at its gap",
    drawing(stream("team_a", 0, 0), stream("team_b", 100, 0), stream("team_c", 200, 0), platform("team_p", 300, 40)),
    "tidy",
  ),
  on(
    "interactions and notes follow the teams that moved, by id",
    raw(
      stream("team_a", 0, 0),
      stream("team_b", 200, 0),
      platform("team_q", 200, 150, 240),
      note("ann_b", 0, 300, "int_qb"),
      note("ann_a", 600, 0, "team_b"),
      xaas("int_qb", 276, 84),
    ),
    "tidy",
  ),
  on(
    "an interaction that would come to sit on two teams",
    raw(
      platform("team_p", 0, 150, 200),
      stream("team_a", 0, 0),
      stream("team_b", 20, 10),
      xaas("int_b", 80, 90),
      collaboration("int_a", 300, 30, 40, 40),
      platform("team_z", 330, 0),
    ),
    "tidy",
  ),
  on(
    "two pairs parted: the first by id, whatever the file's order",
    raw(
      platform("team_p", 0, 150),
      platform("team_q", 100, 160),
      stream("team_a", 0, 0),
      stream("team_b", 250, 0),
      enabling("team_e", -180, 300),
      facilitating("int_q", 300, 84, 84, 84),
      collaboration("int_p", 0, 84, 90, 78),
      facilitating("int_e", -80, 270, 200, 60),
    ),
    "tidy",
  ),
  on("no overlap: nothing said", TWO_COLUMNS, "tidy"),
  on(
    "off an overlap at the bounds",
    drawing(stream("team_a", 999_700, 0), stream("team_b", 999_750, 0), stream("team_c", 999_700, 60)),
    "tidy",
  ),
  on(
    "no way inside the bounds",
    drawing(stream("team_a", -999_999, -999_990, 1_999_990, 999_980), stream("team_b", 0, -100, 999_900, 999_980)),
    "tidy",
  ),
];

const REDRAWS: readonly Case[] = [
  on(
    "of two rows of two teams, the upper one makes the arrangement",
    drawing(stream("team_a", 600, 0), stream("team_b", 300, 0), stream("team_c", 0, 1), stream("team_d", 900, 1)),
    "redraw",
  ),
  on(
    "re-seated lines by id, whatever the file's order",
    raw(
      stream("team_a", 200, 20),
      platform("team_b", 200, 150),
      enabling("team_c", 0, 0),
      xaas("int_b", 300, 100),
      facilitating("int_a", 119, 0),
    ),
    "redraw",
  ),
  on(
    "notes follow a flow by id, whatever the file's order",
    raw(flow("flow_a", 0, 0), note("ann_b", 500, 0, "flow_a"), note("ann_a", 500, 0, "flow_a")),
    "redraw",
  ),
  on("notes off each other by id, whatever the file's order", raw(note("ann_b", 0, 0), note("ann_a", 0, 0)), "redraw"),
  on("a note off an interaction on no pair", drawing(facilitating("int_a", 0, 0), note("ann_a", 0, 0)), "redraw"),
  on(
    "a note off the team drawn first, not the first by id",
    drawing(stream("team_a", 100, 0), facilitating("int_a", 0, 0), note("ann_a", 0, 0)),
    "redraw",
  ),
  on(
    "a note off the file's first interaction, not the first by id",
    raw(collaboration("int_b", 100, 0), xaas("int_a", 100, 0), note("ann_a", 0, 0)),
    "redraw",
  ),
  on(
    "the enabling teams before the complicated-subsystem teams",
    drawing(subsystem("team_a", 100, 0), enabling("team_b", 0, 0)),
    "redraw",
  ),
  on(
    "two pairs it cannot seat: the first by id, whatever the file's order",
    raw(
      stream("team_a", 0, 100),
      stream("team_b", 100, 0),
      facilitating("int_b", 100, 50),
      facilitating("int_a", 100, 50),
    ),
    "redraw",
  ),
  on(
    "drawn twice: the second drawing starts from the file, not from the first",
    drawing(
      platform("team_a", 100, 100, 600, 100),
      stream("team_b", 0, 0),
      stream("team_c", 600, 0),
      xaas("int_a", 600, 50),
    ),
    "redraw",
  ),
  on(
    "drawn once where that seats every pair: no platform widened",
    drawing(
      platform("team_a", 500, 100),
      stream("team_b", 600, 0),
      stream("team_c", 0, 0),
      platform("team_d", 0, 100),
      xaas("int_a", 700, 80),
    ),
    "redraw",
  ),
  on(
    "redrawn comes before widened",
    drawing(stream("team_a", 0, 0), platform("team_b", 0, 200), stream("team_c", 400, 0), xaas("int_a", 350, 100)),
    "redraw",
  ),
  on(
    "a platform only wider is widened, not redrawn",
    drawing(
      stream("team_a", 200, 100),
      platform("team_b", 0, 150),
      stream("team_c", 0, 0, 300, 96),
      xaas("int_a", 200, 100),
    ),
    "redraw",
  ),
  on(
    "a platform widened under two columns, another after it",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 250, 0),
      stream("team_c", 500, 0),
      stream("team_d", 1400, 0),
      platform("team_p", 0, 150, 740),
      platform("team_q", 1400, 150),
      xaas("int_pa", 76, 84),
      xaas("int_pb", 326, 84),
      xaas("int_pc", 576, 84),
      note("ann_a", 800, 150, "team_p"),
    ),
    "redraw",
  ),
  on(
    "a platform that reaches its column too little to be seated on it is not widened",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      stream("team_d", 580, 0),
      platform("team_p", 280, 150, 280),
      xaas("int_pb", 396, 84),
    ),
    "redraw",
  ),
  on(
    "a platform is not widened for an interaction that stays where it touches both its teams",
    drawing(
      stream("team_c1", 240, 200),
      stream("team_c2", 560, 200),
      stream("team_d", 880, 200),
      platform("team_p", 240, 350, 320),
      platform("team_q", 880, 350, 200),
      xaas("int_pc1", 316, 284),
      xaas("int_pc2", 516, 284),
      xaas("int_qd", 936, 284),
    ),
    "redraw",
  ),
  on(
    "a platform widened over the column of the next one: the refusal names the platform in the way",
    drawing(
      stream("team_a", 0, 2),
      stream("team_b", 850, 2),
      stream("team_c", 320, 2),
      subsystem("team_f", 620, -25),
      platform("team_p", 0, 152, 560, 110),
      platform("team_q", 850, 152, 380, 110),
      xaas("int_pa", 76, 86),
      xaas("int_pc", 396, 86),
      collaboration("int_cf", 534, 14),
      xaas("int_qb", 926, 86),
    ),
    "redraw",
  ),
  on(
    "a platform widened under five columns names three and counts the rest",
    drawing(
      ...["a", "b", "c", "d", "e"].map((x, k) => stream(`team_${x}`, 250 * k, 0)),
      stream("team_f", 2500, 0),
      platform("team_p", 0, 150, 1240),
      ...["a", "b", "c", "d", "e"].map((x, k) => xaas(`int_${x}`, 250 * k + 76, 84)),
      platform("team_q", 2500, 150),
      xaas("int_f", 2576, 84),
    ),
    "redraw",
  ),
  on(
    "a platform is not widened toward a column it collaborates with",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      stream("team_c", 1120, 0),
      platform("team_p", 0, 150, 560),
      collaboration("int_pa", 64, 87),
      collaboration("int_pb", 384, 87),
    ),
    "redraw",
  ),
  on(
    "a platform widened under two columns names them from the left, not by its interactions' ids",
    drawing(
      stream("team_a", 200, 0),
      stream("team_b", 0, 0),
      platform("team_c", 400, 200),
      stream("team_d", 600, 0),
      xaas("int_a", 700, 100),
      xaas("int_b", 400, 100),
    ),
    "redraw",
  ),
  on(
    "a platform that no width seats on its column, below a taller one, is not widened",
    drawing(
      stream("team_a", 800, 0, 200, 200),
      platform("team_b", 400, 300, 100, 100),
      stream("team_c", 500, 0),
      stream("team_d", 0, 0),
      xaas("int_a", 496, 150),
    ),
    "redraw",
  ),
  on(
    "columns of broken sizes: every place in whole units",
    drawing(
      stream("team_a", 0.5, 0, 240.5, 96.5),
      stream("team_b", 330, 0, 240.25, 90),
      platform("team_p", 0, 150, 380.5, 130.5),
      platform("team_q", 500, 150, 200.25, 100),
      enabling("team_e", -180, 0, 120.25, 200.5),
      enabling("team_f", -400, 10, 120.25),
      subsystem("team_s", 700, 0, 170.75, 150.5),
      subsystem("team_t", 1000, 10),
      flow("flow_a", 0, -120, 520, 64.25),
      flow("flow_b", 0, -300, 520, 64.25),
    ),
    "redraw",
  ),
  on(
    "lanes of broken sizes: every place in whole units",
    drawing(
      stream("team_a", 0, 0, 600, 96.5),
      stream("team_b", 0, 130, 600, 96.25),
      stream("team_c", 0, 300, 600.5),
      platform("team_p", 0, 450, 380.5, 130.5),
      enabling("team_e", -180, 0, 120.25, 200.5),
      subsystem("team_s", 700, 0, 170.75, 150.5),
    ),
    "redraw",
  ),
  on(
    "two platforms, each widened toward its column, in the order of the columns",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 500, 0),
      stream("team_c", 1200, 0),
      platform("team_p", 1100, 150, 200),
      platform("team_q", 0, 150, 700),
      xaas("int_pc", 1206, 84),
      xaas("int_qa", 76, 84),
      xaas("int_qb", 576, 84),
    ),
    "redraw",
  ),
  on(
    "a column a platform cannot reach, the first platform of the row below it",
    drawing(
      stream("team_c", 0, 0, 720),
      platform("team_p", 0, 150, 300),
      platform("team_q", 310, 150, 300),
      platform("team_t", 620, 400),
      xaas("int_p", 100, 84),
      xaas("int_q", 400, 84),
      xaas("int_t", 620, 86, 88, 330),
    ),
    "redraw",
  ),
  on(
    "a column a platform cannot reach, no platform below it",
    drawing(
      stream("team_a", 0, 0, 100),
      stream("team_b", 180, 0, 40),
      platform("team_p", 0, 150, 145),
      platform("team_q", 170, 150, 200),
      xaas("int_pa", 6, 84),
      xaas("int_qb", 180, 84, 40, 78),
    ),
    "redraw",
  ),
  on(
    "a pair it cannot seat where no platform serves a column: drawn once",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      stream("team_c", 640, 0),
      enabling("team_e", 640, 150),
      facilitating("int_e", 660, 80),
    ),
    "redraw",
  ),
  on(
    "a pair it cannot seat in lanes: drawn once",
    drawing(
      stream("team_a", 0, 0, 600),
      stream("team_b", 0, 126, 600),
      platform("team_p", 700, 0),
      collaboration("int_pa", 600, 20, 100, 72),
    ),
    "redraw",
  ),
  on(
    "lanes: the one a platform serves last, the enabling team beside the first",
    drawing(
      stream("team_a", 0, 0, 700),
      stream("team_b", 0, 126, 200),
      stream("team_c", 0, 252, 200),
      platform("team_p", 300, 150),
      xaas("int_pa", 456, 84),
      enabling("team_e", 700, 300),
      subsystem("team_s", 900, 300),
      flow("flow_a", 0, -200),
      flow("flow_b", 0, -400),
      note("ann_a", 1100, 0, "team_p"),
      note("ann_b", 0, 500, "flow_a"),
    ),
    "redraw",
  ),
  on(
    "columns by what they work with, then by place",
    drawing(
      stream("team_a", 0, 0),
      subsystem("team_s", 300, -27),
      stream("team_b", 560, 0),
      enabling("team_e", 860, -52),
      stream("team_c", 1040, 0),
      collaboration("int_sa", 214, 12),
      facilitating("int_ec", 968, 6),
    ),
    "redraw",
  ),
  on(
    "a flow, a note on it, a note on a team, one on an interaction, one on nothing",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 330, 40),
      collaboration("int_ab", 229, 30),
      flow("flow_a", 50, 300),
      note("ann_1", 600, 300, "flow_a"),
      note("ann_2", 700, 0, "team_b"),
      note("ann_3", 260, 100, "int_ab"),
      note("ann_4", 80, 20),
    ),
    "redraw",
  ),
  on(
    "a column past the bounds",
    drawing(stream("team_a", 999_000, 0, 900), stream("team_b", 999_100, 0, 900)),
    "redraw",
  ),
  on("a platform past the bounds", drawing(stream("team_a", 0, 999_850), platform("team_p", 0, 0)), "redraw"),
  on("a new topology", TEMPLATE, "redraw"),
  on(
    "two lanes side by side, before a third: from the left",
    raw(stream("team_a", 0, 0), stream("team_b", 0, 126), stream("team_c", 0, 252), stream("team_d", -400, 0)),
    "redraw",
  ),
  on(
    "a platform widened under five columns: three named, the rest counted",
    drawing(
      ...["a", "b", "c", "d", "e"].flatMap((k, n) => [
        stream(`team_${k}`, 250 * n, 0),
        xaas(`int_${k}`, 250 * n + 76, 84),
      ]),
      stream("team_z", 2000, 0),
      platform("team_p", 0, 150, 1240),
      platform("team_q", 2000, 150),
    ),
    "redraw",
  ),
  on(
    "a wide column over two platforms, a third past them",
    drawing(
      stream("team_a", 0, 0, 900),
      stream("team_b", 980, 0),
      platform("team_p", 0, 150, 200),
      platform("team_q", 280, 150, 200),
      platform("team_r", 600, 150, 200),
      xaas("int_1", 60, 84),
      xaas("int_2", 340, 84),
      xaas("int_3", 660, 84),
    ),
    "redraw",
  ),
  on(
    "a column over two platforms, a third below them the row has no room for",
    drawing(
      stream("team_a", 0, 0, 500),
      stream("team_b", 580, 0),
      platform("team_p", 0, 150, 200),
      platform("team_q", 280, 150, 200),
      platform("team_r", 100, 400, 300),
      xaas("int_1", 60, 84),
      xaas("int_2", 340, 84),
      xaas("int_3", 220, 208, 88, 190),
    ),
    "redraw",
  ),
];

/** three overlapping teams in the corner of the area the engine works in */
const IN_THE_CORNER = drawing(
  stream("team_a", 1_000_000 - 500, 1_000_000 - 96),
  stream("team_b", 1_000_000 - 400, 1_000_000 - 96),
  stream("team_c", 1_000_000 - 300, 1_000_000 - 96),
);

const NUMBERS: readonly Case[] = [
  on("a team that ends on the bound", drawing(stream("team_a", 1_000_000 - 240, 0)), "tidy"),
  on("a team that ends one past the bound", drawing(stream("team_a", 1_000_001 - 240, 0)), "tidy"),
  on(
    "repair that would seat an interaction past the bound",
    drawing(
      stream("team_a", 1_000_000 - 240, 0),
      platform("team_b", 1_000_000 - 20, 150, 20),
      xaas("int_ba", 1_000_000 - 100, 84),
    ),
    "repair",
  ),
  on("tidy in the corner of the area", IN_THE_CORNER, "tidy"),
  on("redraw in the corner of the area", IN_THE_CORNER, "redraw"),
  on("no next column before the bound", drawing(stream("team_a", 1_000_000 - 300, 200)), [
    { op: "add", kind: "stream-aligned", name: "New" },
  ]),
  on("no slot left of a team at the negative bound", drawing(stream("team_a", -1_000_000, -1_000_000)), [
    { op: "add", kind: "enabling", name: "New", leftOf: "team_a" },
  ]),
  on(
    "rounded by kind: a team, an interaction, a flow, a note",
    raw(
      note("ann_a", 700.001, 0),
      flow("flow_a", 0.123, -300),
      xaas("int_a", 500.123, 0, 88.001, 78),
      stream("team_b", 320, 0, 240.005, 96),
      stream("team_a", 0.001, 0),
    ),
    [],
  ),
  on(
    "rounded by kind: an interaction before a flow",
    raw(stream("team_a", 0, 0), xaas("int_a", 500.123, 0), flow("flow_1", 0.123, -300)),
    [],
  ),
  on(
    "rounded lines by kind in a layout mode, not by id",
    raw(facilitating("int_a", 0, -170.154), note("ann_a", 470.588, 100)),
    "tidy",
  ),
  on(
    "the far edge of the teams is read again from their box, not kept",
    drawing(stream("team_a", -434.8, 200), stream("team_b", 61.5, 200)),
    [{ op: "add", kind: "complicated-subsystem", name: "C" }],
  ),
  on(
    "a gap is added before the rounding: a far edge just under a half",
    raw(stream("team_a", -400, 0), subsystem("team_c", -0.25, 0, 0.749_999_999_999_999_9, 40)),
    [{ op: "add", kind: "complicated-subsystem", name: "New" }],
  ),
  on(
    "places in whole units next to teams at halves",
    raw(stream("team_a", 0.5, 0.5), stream("team_b", 320.5, 0.5), platform("team_p", 0.5, 150.5)),
    [
      { op: "add", kind: "stream-aligned", name: "C" },
      { op: "add", kind: "enabling", name: "E" },
      { op: "add", kind: "platform", name: "Q" },
      { op: "add", kind: "flow", name: "F" },
      { op: "add", kind: "annotation", text: "N", on: "team_b" },
      { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
    ],
  ),
  on(
    "moves in whole units next to teams at halves",
    raw(stream("team_a", 0.5, 0.5), stream("team_b", 320.5, 0.5), platform("team_p", 0.5, 150.5)),
    [
      { op: "move", ids: ["team_b"], below: "team_p" },
      { op: "move", ids: ["team_a"], rightOf: "team_p" },
    ],
  ),
  on(
    "a redraw of teams at halves",
    raw(
      stream("team_a", 0.5, 0.5),
      stream("team_b", 340.25, 0.5),
      platform("team_p", 0.5, 150.5),
      enabling("team_e", -200.5, 0.25),
      subsystem("team_s", 900.75, 0.25),
      flow("flow_a", 0.5, -99.5),
    ),
    "redraw",
  ),
  on("a file of version 2 is written as version 3", JSON.stringify(documentOf([stream("team_a", 0, 0)], 2)), []),
  on("a file of a version nobody writes", JSON.stringify(documentOf([stream("team_a", 0, 0)], 7)), "repair"),
  on("a file of version 1 that would lose an interaction", VERSION_1, []),
  on(
    "a file of version 1 that would lose two, and what else is no shape",
    JSON.stringify({
      version: 1,
      title: "Held",
      nodes: [stream("team_a", 0, 0).e, platform("team_p", 0, 150).e],
      interactions: [
        xaas("int_a", 76, 84).e,
        { id: "int_b", source: "team_p", target: "team_a", mode: "collaboration" },
        { id: "int_c", mode: "collaboration", position: { x: 0, y: 0 } },
      ],
    }),
    [],
  ),
  on(
    "a list of interactions of version 1 that holds nothing and a word",
    '{"version":1,"interactions":[null,"int_a"]}',
    [],
  ),
  on(
    "a file of version 1 whose interactions are shapes",
    JSON.stringify(documentOf([stream("team_a", 0, 0), platform("team_p", 0, 150), xaas("int_a", 76, 84)], 1)),
    [],
  ),
  on("a file of version 1 without interactions", '{"version":1,"title":"Held","nodes":[]}', []),
  on("interactions of version 3 without a place", '{"version":3,"title":"Held","interactions":[{"id":"int_a"}]}', []),
  on("a text that is null", "null", []),
  on("a text that is no JSON", "{", "tidy"),
  on("a list is read as a topology of nothing", "[]", []),
  on("an object of nothing is one too", "{}", "redraw"),
  on("a text that is a JSON string", '"text"', []),
  on("a team without a size", '{"version":3,"title":"Held","nodes":[{"id":"team_a","type":"platform"}]}', []),
  on("a team outside the bounds", drawing(stream("team_a", 999_900, 0)), [{ op: "title", name: "New" }]),
  on("a batch of nothing on a canonical file", SMALL, []),
  on("an op that is none, before the text is read", "{", [{ op: "resize", id: "team_a" }]),
  on("a layout mode of a long name it does not have", SMALL, "shuffle".repeat(12) as ModelLayoutMode),
  on("a layout mode it does not have", SMALL, "shuffle" as ModelLayoutMode),
];

/** a platform drawn around two teams, a lane above it; the inner ones not connected, the platform not either */
const AROUND = drawing(
  stream("team_a", 0, 0, 600),
  platform("team_p", 0, 150, 600, 260),
  platform("team_q", 40, 300, 240, 90),
  platform("team_r", 320, 300, 240, 90),
);

/** two teams flush with the lower edge of the platform around them, whose sum differs in the last bit */
const CENTS = drawing(
  subsystem("team_a", 900, 300),
  platform("team_p", 20, 270.72, 540, 242.54),
  platform("team_q", 60, 423.26, 200, 90),
  platform("team_r", 320, 423.26, 200, 90),
  collaboration("int_qr", 234, 432.26),
);

const DRAWN_AROUND: readonly Case[] = [
  ...(["tidy", "redraw", "repair"] as const).map((mode) =>
    on(`${mode} of a platform around two teams`, GROUPING, mode),
  ),
  on(
    "tidy names the first team by id that is drawn around others, and three inside it",
    raw(
      platform("team_z", -100, -100, 900, 900),
      platform("team_o", 0, 0, 700, 300),
      enabling("team_4", 610, 10, 60, 60),
      enabling("team_3", 410, 10, 60, 60),
      enabling("team_2", 210, 10, 60, 60),
      enabling("team_1", 10, 10, 60, 60),
    ),
    "tidy",
  ),
  on(
    "redraw of one team inside another, edges that meet",
    drawing(stream("team_a", 0, 0, 600, 200), enabling("team_b", 0, 0, 120, 200)),
    "redraw",
  ),
  on(
    "two equal boxes are not drawn around each other",
    drawing(stream("team_a", 0, 0), stream("team_b", 0, 0)),
    "tidy",
  ),
  on("a move of the outer team alone", AROUND, [{ op: "move", ids: ["team_p"], rightOf: "team_a" }]),
  on("a move of the outer team with one of two", AROUND, [
    { op: "move", ids: ["team_p", "team_q"], rightOf: "team_a" },
  ]),
  on("a move of the outer team with both", AROUND, [
    { op: "move", ids: ["team_p", "team_q", "team_r"], rightOf: "team_a" },
  ]),
  on(
    "a move of the outer team alone by less than its margin: the inner one lies where it would go",
    drawing(stream("team_a", 0, 0, 600), platform("team_p", 0, 140, 600, 260), platform("team_q", 40, 250, 240, 90)),
    [{ op: "move", ids: ["team_p"], below: "team_a" }],
  ),
  on(
    "an inner team left behind comes before a pair a later op parts",
    drawing(
      stream("team_a", 0, 0, 600),
      platform("team_p", 0, 150, 600, 260),
      platform("team_q", 40, 300, 240, 90),
      stream("team_x", 2000, 0),
      stream("team_y", 2000, 900),
      collaboration("int_xy", 2064, 600),
    ),
    [
      { op: "move", ids: ["team_p"], rightOf: "team_a" },
      { op: "add", kind: "enabling", name: "New", below: "team_x" },
    ],
  ),
  on(
    "the outer team moved alone after a new column went past it: put on the move",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      platform("team_p", 620, -100, 600, 260),
      platform("team_q", 660, 0, 240, 90),
    ),
    [
      { op: "add", kind: "stream-aligned", name: "New" },
      { op: "move", ids: ["team_p"], below: "team_a" },
    ],
  ),
  on("a connect offers a move of a team an op before it took out of another", AROUND, [
    { op: "move", ids: ["team_q"], rightOf: "team_p" },
    { op: "connect", mode: "collaboration", between: ["team_a", "team_q"] },
  ]),
  on(
    "a connect offers a move where an outer team and its inner one moved together before",
    drawing(enabling("team_b", 0, 0), platform("team_c", 200, 350), stream("team_a", 200, 350)),
    [
      { op: "move", ids: ["team_c", "team_a"], below: "team_b" },
      { op: "add", kind: "stream-aligned", name: "New", as: "$n", rightOf: "team_c" },
      { op: "connect", mode: "x-as-a-service", provider: "$n", consumer: "team_b" },
    ],
  ),
  on("a move that names an inner team takes it out", AROUND, [{ op: "move", ids: ["team_q"], rightOf: "team_p" }]),
  on("adds that need no room of the outer team keep the inner ones", AROUND, [
    { op: "add", kind: "stream-aligned", name: "New", below: "team_a" },
    { op: "add", kind: "stream-aligned", name: "Newer" },
  ]),
  on(
    "a new lane where the platform is",
    drawing(
      stream("team_a", 0, 0, 600),
      stream("team_b", 0, 126, 600),
      platform("team_p", 0, 260, 600, 260),
      platform("team_q", 40, 400, 240, 90),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "a widening of the outer team, on the connect",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 700, 0),
      platform("team_p", 0, 150, 500, 260),
      platform("team_q", 40, 300, 240, 90),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_b" }],
  ),
  on(
    "a widening that would push a platform around a team, and one that would push the team inside it first",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      stream("team_c", 640, 0),
      platform("team_p", 0, 150, 560, 130),
      platform("team_x", 620, 200, 400, 260),
      platform("team_y", 640, 340, 200, 90),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_c" }],
  ),
  on(
    "a new column pushes a team that would push a platform around another: past both",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 320, 0),
      subsystem("team_c", 660, -20),
      platform("team_p", 860, -50, 400, 260),
      platform("team_q", 900, 100, 200, 90),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on("a move of the outer team and all it holds where another lies: the other side of all three", GROUPING, [
    { op: "remove", ids: ["int_platform_payments", "int_runtime_maps"] },
    { op: "move", ids: ["grp_platform", "team_maps", "team_runtime"], above: "team_pricing" },
  ]),
  on("a move that parts the interaction inside: the one way out keeps the teams in", GROUPING, [
    { op: "move", ids: ["team_maps"], rightOf: "team_onboarding" },
  ]),
  on("a connect that would have to move a team inside, or the one around it alone", GROUPING, [
    { op: "remove", ids: ["int_platform_payments", "int_runtime_maps"] },
    { op: "connect", mode: "collaboration", between: ["team_pricing", "team_maps"] },
  ]),
  on("edges that meet at two decimals: the platform and its teams move as one", CENTS, [
    { op: "move", ids: ["team_p", "team_q", "team_r"], rightOf: "team_a" },
  ]),
  on("edges that meet at two decimals: the platform moves alone", CENTS, [
    { op: "move", ids: ["team_p"], rightOf: "team_a" },
  ]),
  on("a connect of the outer team with an inner one", AROUND, [
    { op: "connect", mode: "collaboration", between: ["team_p", "team_q"] },
  ]),
  on("a connect of an inner team with one outside", AROUND, [
    { op: "connect", mode: "collaboration", between: ["team_a", "team_q"] },
  ]),
  on("a connect of two inner teams, and of the outer one with the lane", AROUND, [
    { op: "connect", mode: "collaboration", between: ["team_r", "team_q"] },
    { op: "connect", mode: "x-as-a-service", provider: "team_p", consumer: "team_a" },
  ]),
  on("an add next to an inner team comes to lie outside the outer one", AROUND, [
    { op: "add", kind: "platform", name: "New", rightOf: "team_r" },
  ]),
  on("a move next to an inner team, inside the outer one", AROUND, [
    { op: "remove", ids: ["team_r"] },
    { op: "add", kind: "enabling", name: "New", as: "$n" },
    { op: "move", ids: ["$n"], rightOf: "team_q" },
  ]),
  on("the outer team removed, the inner ones stay", AROUND, [{ op: "remove", ids: ["team_p"] }]),
  on("an inner team removed, retyped, renamed", AROUND, [
    { op: "remove", ids: ["team_q"] },
    { op: "retype", id: "team_r", kind: "enabling" },
    { op: "set", id: "team_r", set: { name: "Inner" } },
  ]),
];

const MISUSE: readonly Case[] = (
  [
    ["a note takes no name", [{ op: "add", kind: "annotation", text: "T", on: "team_a", name: "N" }]],
    ["a note takes no set", [{ op: "add", kind: "annotation", text: "T", on: "team_a", set: { fill: "#fff" } }]],
    ["a team takes no text", [{ op: "add", kind: "platform", name: "N", text: "T" }]],
    ["a team takes a name", [{ op: "add", kind: "platform" }]],
    ["a flow notes nothing", [{ op: "add", kind: "flow", name: "N", on: "team_a" }]],
    ["a flow takes a name", [{ op: "add", kind: "flow" }]],
    ["a flow takes no set", [{ op: "add", kind: "flow", name: "N", set: { fill: "#fff" } }]],
    ["one hint at most", [{ op: "add", kind: "platform", name: "N", below: "team_a", rightOf: "team_a" }]],
    ["a move takes a hint", [{ op: "move", ids: ["team_a"] }]],
    ["a note on a note", [{ op: "add", kind: "annotation", text: "T", on: "ann_a" }]],
    ["a note set on a note", [{ op: "set", id: "ann_a", set: { on: "ann_a" } }]],
    ["a key of another kind", [{ op: "set", id: "team_a", set: { label: "L" }, unset: ["on"] }]],
    ["a key an interaction does not take", [{ op: "set", id: "int_p_a", set: { name: "N" } }]],
    ["a key a flow does not take", [{ op: "set", id: "flow_a", set: { fill: "#fff" } }]],
    ["a key a note does not take", [{ op: "set", id: "ann_a", unset: ["fill"] }]],
    ["a retype of an interaction", [{ op: "retype", id: "int_p_a", kind: "platform" }]],
    ["a retype of a flow", [{ op: "retype", id: "flow_a", kind: "platform" }]],
    ["a connect of a flow", [{ op: "connect", mode: "collaboration", between: ["team_a", "flow_a"] }]],
    ["a connect of an interaction", [{ op: "connect", mode: "collaboration", between: ["int_p_a", "team_a"] }]],
    ["a connect of a note", [{ op: "connect", mode: "x-as-a-service", provider: "ann_a", consumer: "team_a" }]],
    ["an x-as-a-service names no between", [{ op: "connect", mode: "x-as-a-service", between: ["team_a", "team_p"] }]],
    [
      "a collaboration names no provider",
      [{ op: "connect", mode: "collaboration", provider: "team_a", consumer: "team_p" }],
    ],
    [
      "an x-as-a-service names no between, though it names provider and consumer",
      [
        {
          op: "connect",
          mode: "x-as-a-service",
          provider: "team_p",
          consumer: "team_a",
          between: ["team_a", "team_p"],
        },
      ],
    ],
    ["an x-as-a-service without a consumer", [{ op: "connect", mode: "x-as-a-service", provider: "team_p" }]],
    ["an x-as-a-service without a provider", [{ op: "connect", mode: "x-as-a-service", consumer: "team_a" }]],
    [
      "a facilitating names no provider, though it names between",
      [{ op: "connect", mode: "facilitating", between: ["team_a", "team_p"], provider: "team_a" }],
    ],
    [
      "a facilitating names no consumer, though it names between",
      [{ op: "connect", mode: "facilitating", between: ["team_a", "team_p"], consumer: "team_a" }],
    ],
    ["a facilitating without between", [{ op: "connect", mode: "facilitating" }]],
    ["a note without a text", [{ op: "add", kind: "annotation", on: "team_a" }]],
    ["a note without what it notes", [{ op: "add", kind: "annotation", text: "T" }]],
    ["an id that is taken", [{ op: "add", kind: "platform", name: "N", id: "flow_a" }]],
    ["an id the canvas keeps", [{ op: "add", kind: "platform", name: "N", id: "__implicitroot" }]],
    ["an id that is no id", [{ op: "add", kind: "platform", name: "N", id: "$n" }]],
    ["the id of a note's connector", [{ op: "add", kind: "platform", name: "N", id: "assoc_ann_a" }]],
    [
      "a note whose connector's id is taken",
      [
        { op: "add", kind: "platform", name: "N", id: "assoc_ann_n" },
        { op: "add", kind: "annotation", text: "T", on: "team_a", id: "ann_n" },
      ],
    ],
    [
      "a note named past a connector's id that is taken",
      [
        { op: "add", kind: "platform", name: "N", id: "assoc_ann_p" },
        { op: "add", kind: "annotation", text: "T", on: "team_p" },
      ],
    ],
    ["a fill that is no colour", [{ op: "add", kind: "platform", name: "N", set: { fill: "red" } }]],
    ["a stroke that is no colour", [{ op: "set", id: "team_a", set: { stroke: "#12" } }]],
    ["an alias without its sign", [{ op: "add", kind: "platform", name: "N", as: "n" }]],
    ["a kind it does not have", [{ op: "add", kind: "team", name: "N" }]],
    ["a mode it does not have", [{ op: "connect", mode: "provides", between: ["team_a", "team_p"] }]],
    ["a key it does not have", [{ op: "add", kind: "platform", name: "N", colour: "#fff" }]],
    ["a key that is not taken away", [{ op: "set", id: "team_a", unset: ["name"] }]],
    ["a move of nothing", [{ op: "move", ids: [], below: "team_a" }]],
    ["between with one team", [{ op: "connect", mode: "collaboration", between: ["team_a"] }]],
    ["a set of nothing", [{ op: "set", id: "team_a" }]],
    ["nobody of that name", [{ op: "retype", id: "Nobody", kind: "platform" }]],
    ["an alias nobody gave", [{ op: "retype", id: "$nobody", kind: "platform" }]],
  ] as const
).map(([name, does]) =>
  on(
    name,
    drawing(
      stream("team_a", 0, 0),
      platform("team_p", 0, 150),
      xaas("int_p_a", 76, 84),
      flow("flow_a", 0, -118),
      note("ann_a", 280, 0, "team_a"),
    ),
    does,
  ),
);

/** the engine in a host that calls its tools something else: a refusal names that host's */
const OTHER_HOST = new DirectEngineRun(teamTopologyEngine, {
  path: PATH,
  words: {
    outline: "read_outline",
    edit: "change_model",
    operations: "list_operations",
    layout: "arrange_model",
    validate: "check_model",
  },
});

const HOST_WORDS: readonly Case[] = [
  on("a text that does not read: the tool that names what is wrong", "{", []),
  on("an op that is none: where the operations are listed", SMALL, [{ op: "resize", id: "team_a" }]),
  on("tidy of a team around others: the tool that edits", GROUPING, "tidy"),
  on("redraw of a team around others: the tool that edits", GROUPING, "redraw"),
  on(
    "tidy that would part a pair: the tool that edits",
    drawing(
      platform("team_a", 300, 200),
      platform("team_b", 0, 300),
      subsystem("team_c", 200, 0),
      facilitating("int_a", 300, 148),
    ),
    "tidy",
  ),
  on(
    "tidy that would give an interaction a pair: the tool that edits",
    raw(
      platform("team_p", 0, 150, 200),
      stream("team_a", 0, 0),
      stream("team_b", 20, 10),
      xaas("int_b", 80, 90),
      collaboration("int_a", 300, 30, 40, 40),
      platform("team_z", 330, 0),
    ),
    "tidy",
  ),
].map((c) => ({ ...c, host: OTHER_HOST }));

/** the outline-leak fixture carries canaries drawn anew on every run */
const LAID = FIXTURES.filter((f) => f.name !== "outline-leak");

const FILES: readonly Case[] = [
  ...teamTopologyEngine.catalog.examples.map((ex, k) =>
    on(
      `the catalog's example ${k}, on ${ex.on}`,
      ex.on === "template" ? TEMPLATE : FIXTURES.find((f) => f.name === ex.on)!.text,
      ex.ops,
    ),
  ),
  ...LAID.flatMap(({ name, text }) =>
    teamTopologyEngine.layoutModes.map((mode) => on(`${mode} of ${name}`, text, mode)),
  ),
];

const LONG_INTERACTION = `int_${"l".repeat(140)}`;

/** random drawings and batches, shrunk while a planted change of the engine that no case above tells still showed on them */
const RANDOM: readonly Case[] = [
  on(
    "tidy parts five pairs: the first by id, three more named, the rest counted",
    drawing(
      platform("team_a", 750, 150),
      stream("team_c", 350, 0, 300, 300),
      subsystem("team_j", 600, 50),
      platform("team_d", 0, 200),
      subsystem("team_i", 450, 200),
      subsystem("team_b", 1842, 0),
      platform("team_e", 500, 250),
      stream("team_g", 900, 20, 300, 120),
      subsystem("team_f", 1612, 0),
      stream("team_h", 1200, 0, 200, 200),
      platform("team_k", 1000, 200),
      facilitating("int_d", 700, 100),
      xaas("int_a", 1150, 0),
      collaboration("int_c", 1000, 130),
      collaboration("int_e", 350, 200),
      collaboration("int_g", 1750, 100),
      collaboration("int_b", 700, 100),
      xaas("int_f", 300, 200),
    ),
    "tidy",
  ),
  on(
    "a lane retyped to a platform, then a new lane past what is below",
    drawing(
      platform("team_e", 200, 770.465),
      stream("team_d", 45, 300),
      stream("team_c", 45.032, 570.417),
      stream("team_a", 0, 0),
      stream("team_b", 100, 100),
      xaas("int_a", 200, 680),
      collaboration("int_b", 100, 50),
    ),
    [
      { op: "retype", id: "team_a", kind: "platform" },
      { op: "add", kind: "stream-aligned", name: "New" },
    ],
  ),
  on(
    "redraw of columns two of which keep their distance: their interaction moves with them",
    raw(
      stream("team_c", 450, 0),
      stream("team_d", 800, 0),
      enabling("team_f", 300, 0),
      enabling("team_a", 100, 0),
      stream("team_g", 0, 400),
      subsystem("team_e", 600, 500),
      subsystem("team_b", 700, 450),
      facilitating("int_a", 700, 0),
    ),
    "redraw",
  ),
  on(
    "a move whose place is taken comes before a connect that would add none",
    drawing(stream("team_a", 0, 34), stream("team_b", 900, 34), collaboration("int_a", 200, 0)),
    [
      { op: "add", kind: "stream-aligned", name: "New", as: "$a0" },
      { op: "move", ids: ["$a0"], leftOf: "team_b" },
      { op: "connect", mode: "facilitating", between: ["$a0", "team_a"], ifAbsent: true },
    ],
  ),
  on(
    "a column on either side of a team past the columns, their top at a half",
    drawing(stream("team_o15", 0, 0.5), subsystem("team_x29", 300, 0)),
    [
      { op: "add", kind: "stream-aligned", name: "New", leftOf: "team_x29" },
      { op: "add", kind: "stream-aligned", name: "New", rightOf: "team_x29" },
    ],
  ),
  on(
    "platforms, subsystems and flows without a column, each by its place",
    raw(
      platform("team_d", 1300, 100),
      subsystem("team_c", 0, 500),
      subsystem("team_b", 900, 400, 200, 233),
      platform("team_a", 1200, 800),
      flow("flow_c", 400, 200),
      flow("flow_a", 400, 300),
      flow("flow_b", 700, 0),
    ),
    "redraw",
  ),
  on(
    "a widening that pushes without an end",
    drawing(
      stream("team_a", 680, 200),
      stream("team_b", 0, 0),
      subsystem("team_c", 520, 400),
      platform("team_d", 400, 200),
      enabling("team_e", 600, 200),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_d", consumer: "team_b" }],
  ),
  on(
    "tidy of teams at hundredths, in whole numbers",
    drawing(
      platform("team_e", 150, 238.38),
      subsystem("team_b", 450, 100),
      subsystem("team_a", 650, 97.68),
      platform("team_c", -208.06, 200),
      platform("team_d", 700, 200),
      collaboration("int_b", 400, 100),
      facilitating("int_a", 600, 100),
    ),
    "tidy",
  ),
  on(
    "redraw puts an interaction on a pair it did not connect",
    drawing(
      stream("team_c", 0, 0),
      platform("team_b", 300, 200),
      platform("team_a", 800, 200),
      subsystem("team_d", 900, 0),
      xaas("int_a", 1000, 140),
      xaas("int_b", 400, 100),
    ),
    "redraw",
  ),
  on(
    "a flow above an interaction, a column left of a new team",
    drawing(subsystem("team_b", 800, 100), stream("team_a", 267.89, 100), collaboration("int_a", 300, 0)),
    [
      { op: "add", kind: "flow", name: "Flow 0" },
      { op: "add", kind: "enabling", name: "New", as: "$a2", rightOf: "team_b" },
      { op: "add", kind: "stream-aligned", name: "New", leftOf: "$a2" },
    ],
  ),
  on(
    "a widened platform under an interaction that was on no pair",
    raw(
      subsystem("team_b", 300, 0),
      platform("team_e", 600, 300),
      stream("team_a", 0, 100),
      platform("team_c", 0, 200),
      platform("team_d", 300, 250),
      xaas("int_a", 350, 150),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_d", consumer: "team_a" }],
  ),
  on(
    "a column moved past the only other, right of a platform",
    drawing(stream("team_b", 0, 0), stream("team_c", 200, 0), platform("team_a", 300, 100)),
    [{ op: "move", ids: ["team_b"], rightOf: "team_a" }],
  ),
  on(
    "tidy past what is apart already, not past what is not",
    drawing(
      subsystem("team_a", 450, 100),
      stream("team_b", 0, 300),
      enabling("team_c", 100, 300, 600, 200),
      stream("team_d", 400, 50),
      stream("team_e", 300, 0, 200, 200),
    ),
    "tidy",
  ),
  on("a new note removed before what it notes", drawing(facilitating("int_a", 0, 0)), [
    { op: "add", kind: "annotation", text: "Note 2", on: "int_a", as: "$a0" },
    { op: "remove", ids: ["$a0", "int_a"] },
  ]),
  on(
    "a removal of a team a connect placed, its interaction's note detached",
    drawing(
      stream("team_b", 13.785, 0),
      stream("team_a", 0, 150),
      collaboration("int_b", 500, 300),
      xaas("int_a", 100, 90),
    ),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_b", consumer: "team_a", as: "$c1" },
      { op: "add", kind: "annotation", text: "Note 2", on: "$c1" },
      { op: "remove", ids: ["team_a"] },
    ],
  ),
  on(
    "redraw of the lower column first where two start at one edge",
    drawing(stream("team_a", 0, 300), stream("team_b", 0, 0), stream("team_c", 240, 0)),
    "redraw",
  ),
  on(
    "redraw of platforms and subsystems at one height",
    drawing(
      platform("team_a", 360, -100),
      subsystem("team_b", 300, 0),
      subsystem("team_c", 0, 0),
      platform("team_d", 360, 0),
    ),
    "redraw",
  ),
  on(
    "tidy moves a pair by the same way, its interaction with it",
    drawing(platform("team_a", 119, 100), stream("team_b", 119, 0), enabling("team_c", 0, 0), xaas("int_a", 200, 50)),
    "tidy",
  ),
  on(
    "a move of two columns onto a flow and a team",
    drawing(
      stream("team_b", 1000, 0),
      stream("team_c", 0, 0),
      stream("team_a", 300, 0),
      stream("team_d", 700, 0),
      flow("flow_a", 0, 0),
    ),
    [{ op: "move", ids: ["team_d", "team_b"], leftOf: "team_a" }],
  ),
  on(
    "a column right of a wide platform, past an interaction and two teams",
    drawing(
      stream("team_c", 200, 0),
      platform("team_b", 500, 100, 1100, 100),
      stream("team_a", 700, 0.303),
      platform("team_d", 0, 100, 1000, 100),
      xaas("int_a", 1400, 100),
    ),
    [{ op: "add", kind: "stream-aligned", name: "New", rightOf: "team_d" }],
  ),
  on(
    "a widening under an interaction on one team",
    drawing(stream("team_a", 300, 0), platform("team_b", 0, 150, 200, 100), xaas("int_a", 0, 100)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_b", consumer: "team_a" }],
  ),
  on("a flow and a platform next to a team at hundredths", drawing(stream("team_a", 0, -226.89)), [
    { op: "add", kind: "flow", name: "Flow 1" },
    { op: "add", kind: "platform", name: "New" },
  ]),
  on(
    "a flow above a flow, an enabling team left of an enabling team",
    drawing(stream("team_a", 300, 0, 200, 90), enabling("team_b", 50, 100), flow("flow_a", 0, 0)),
    [
      { op: "add", kind: "flow", name: "Z" },
      { op: "add", kind: "enabling", name: "X" },
    ],
  ),
  on(
    "a pair an interaction of a long id connects: no offer",
    drawing(subsystem("team_a", 200, 0), subsystem("team_b", 0, 100), facilitating(LONG_INTERACTION, 120, 100)),
    [{ op: "connect", mode: "collaboration", between: ["team_a", "team_b"] }],
  ),
  on(
    "redraw of two lanes of two, their left edges one apart",
    drawing(stream("team_b", 0, 0), stream("team_d", 1, 100), stream("team_c", 0, 300), stream("team_a", 1, 290)),
    "redraw",
  ),
  on(
    "tidy of teams at a half to the left and up",
    drawing(
      enabling("team_d", -200, 0),
      enabling("team_e", -300, 0),
      stream("team_b", -334.5, 100),
      stream("team_c", -200, 200),
      platform("team_a", 0, 100),
    ),
    "tidy",
  ),
  on(
    "two that do not face: the offer is a move to the left",
    drawing(
      stream("team_a", 750, 200),
      enabling("team_b", 400, 0),
      stream("team_c", 200, 100),
      xaas("int_a", 700, 300),
      flow("flow_a", 0, 300),
    ),
    [
      { op: "connect", mode: "facilitating", between: ["team_a", "team_c"] },
      { op: "add", kind: "platform", name: "Z" },
    ],
  ),
  on(
    "a connect refused before the one that would add none",
    drawing(stream("team_c", 0, 100), platform("team_a", 400, 200), enabling("team_b", 0, 0)),
    [
      { op: "connect", mode: "facilitating", between: ["team_b", "team_a"] },
      { op: "connect", mode: "collaboration", between: ["team_c", "team_b"], ifAbsent: true },
    ],
  ),
  on(
    "a widening that pushes two teams in turn, then a move into the freed place",
    drawing(
      platform("team_e", 400, 0),
      platform("team_c", 700, 100),
      stream("team_b", 0, 0),
      stream("team_a", 600, 20),
      stream("team_d", 300, 0),
    ),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_c", consumer: "team_b" },
      { op: "move", ids: ["team_d"], leftOf: "team_e" },
    ],
  ),
  on(
    "redraw of an interaction side by side with a third team",
    drawing(
      stream("team_b", 0, 0),
      stream("team_c", 300, 0, 200, 120),
      platform("team_a", 0, 100),
      xaas("int_a", 100, 50),
      collaboration("int_b", 300, 100),
    ),
    "redraw",
  ),
  on(
    "tidy up in lanes",
    raw(
      platform("team_b", -200, 319),
      platform("team_a", 100, 319),
      stream("team_c", -261, 0),
      stream("team_d", -261, 200, 200, 200),
    ),
    "tidy",
  ),
  on("a note whose team is removed is placed right of the teams", drawing(stream("team_a", 0, 0)), [
    { op: "add", kind: "annotation", text: "Note 0", on: "team_a" },
    { op: "remove", ids: ["team_a"] },
  ]),
  on(
    "redraw of two platforms at one left edge, the upper one first",
    drawing(platform("team_a", 0, 200), platform("team_b", 0, 0)),
    "redraw",
  ),
  on(
    "a note whose team is removed, past a team at hundredths",
    drawing(
      stream("team_d", 400, 100),
      platform("team_a", 0, 715.89),
      subsystem("team_b", 0, 600),
      platform("team_c", 1300, 0),
    ),
    [
      { op: "add", kind: "annotation", text: "Note 2", on: "team_c" },
      { op: "remove", ids: ["team_c", "team_d", "team_b"] },
    ],
  ),
  on(
    "a flow above interactions alone",
    drawing(enabling("team_a", 0, 100), collaboration("int_a", 400, 20), xaas("int_b", 100, 0)),
    [{ op: "add", kind: "flow", name: "X" }],
  ),
  on(
    "tidy off one wide team, four ways",
    drawing(
      platform("team_a", 200, 250),
      stream("team_b", 400, 0),
      subsystem("team_c", 0, 50, 600, 250),
      platform("team_d", 550, 50),
      enabling("team_e", 300, 150),
    ),
    "tidy",
  ),
  on(
    "a new column past two teams an interaction ties at one edge",
    drawing(subsystem("team_c", 650, 0), subsystem("team_a", 420, 0), stream("team_b", 0, 0), xaas("int_a", 580, 0)),
    [{ op: "add", kind: "stream-aligned", name: "New" }],
  ),
  on(
    "tidy of a team without an interaction and of one with",
    drawing(stream("team_a", 650, 0), subsystem("team_b", 0, 0), platform("team_c", 700, 0), xaas("int_a", 500, 100)),
    "tidy",
  ),
  on(
    "a column left of a platform that starts where the columns do",
    drawing(stream("team_a", 0, 0), platform("team_b", 0, 200)),
    [{ op: "add", kind: "stream-aligned", name: "New", leftOf: "team_b" }],
  ),
  on("the first stream-aligned team above a platform at thousandths", drawing(platform("team_a", 806.063, 0)), [
    { op: "add", kind: "stream-aligned", name: "New" },
  ]),
  on(
    "two teams with a gap wider than the interaction: the offer is to move the consumer",
    drawing(stream("team_a", 500, 0), platform("team_b", 0, 200), collaboration("int_a", 500, 400)),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_b", consumer: "team_a" },
      { op: "add", kind: "platform", name: "Y" },
    ],
  ),
  on(
    "a move that names an interaction and one of its teams",
    drawing(
      stream("team_b", 0, 0),
      stream("team_a", 400, 0),
      stream("team_d", 1050, 0),
      subsystem("team_c", 1600, 0),
      facilitating("int_a", 1300, 0),
    ),
    [{ op: "move", ids: ["team_b", "int_a", "team_d"], leftOf: "team_c" }],
  ),
  on("a lane whose gap is a half", drawing(stream("team_a", 0, 0), stream("team_b", 0, 107.5)), [
    { op: "add", kind: "stream-aligned", name: "New" },
  ]),
  on("a note set on what it notes already", drawing(platform("team_a", 0, 0), note("ann_a", 0, 100, "team_a")), [
    { op: "set", id: "ann_a", set: { on: "team_a" } },
  ]),
  on(
    "redraw of subsystems side by side, each past the last",
    drawing(
      stream("team_a", 500, 300),
      platform("team_b", 200, 0),
      subsystem("team_c", 600, 0),
      platform("team_d", 200, 0),
      subsystem("team_e", 300, 400, 200, 300),
      stream("team_f", 0, 400),
    ),
    "redraw",
  ),
  on(
    "the gap of two columns that stay, one of them named by the move",
    drawing(stream("team_a", 0, 0, 100, 100), stream("team_b", 400, 0), stream("team_c", 220, 0)),
    [{ op: "connect", mode: "collaboration", between: ["team_c", "team_b"] }],
  ),
  on(
    "a third team between two that do not face: the offer goes above",
    drawing(
      stream("team_a", 400, 150),
      stream("team_b", 520, 100),
      platform("team_c", 0, 200),
      stream("team_d", 100, 100),
      flow("flow_a", 0, 0),
    ),
    [{ op: "connect", mode: "collaboration", between: ["team_d", "team_b"] }],
  ),
  on(
    "a widened platform pushes another to a whole number",
    drawing(stream("team_c", 0, 0), platform("team_a", 0, 100), platform("team_b", 400, 127.5)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_b", consumer: "team_c" }],
  ),
  on(
    "a column past a subsystem next to an interaction on no team",
    drawing(stream("team_a", 0, 100, 500, 100), xaas("int_a", 1000, 0)),
    [
      { op: "add", kind: "complicated-subsystem", name: "Z" },
      { op: "add", kind: "stream-aligned", name: "Y" },
    ],
  ),
  on(
    "a platform whose top is the team's foot is below it",
    drawing(platform("team_b", 0, 294), stream("team_a", 1400, 0, 200, 294)),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_b", consumer: "team_a" }],
  ),
  on("a gap of one between two columns is a gap", drawing(stream("team_b", 241, 0), stream("team_a", 0, 0)), "redraw"),
  on(
    "the smaller id of two on a pair of equal boxes",
    drawing(
      stream("team_a", 0, 0),
      stream("team_b", 0, 0),
      collaboration("int_a", 100, 0),
      facilitating("int_b", 200, 0),
    ),
    [{ op: "connect", mode: "facilitating", between: ["team_b", "team_a"] }],
  ),
  on(
    "a lane moved above another, the gap of the lanes that stay",
    drawing(
      stream("team_c", 3, 300, 200, 200),
      stream("team_b", 0, 100),
      stream("team_d", 4, 0),
      stream("team_a", 3, 400),
    ),
    [{ op: "move", ids: ["team_d"], above: "team_b" }],
  ),
  on(
    "redraw moves an interaction with its teams downward",
    drawing(stream("team_a", 1100, 59), stream("team_b", 0, 0), stream("team_c", 700, 59), xaas("int_a", 1000, 0)),
    "redraw",
  ),
  on(
    "tidy of a pair whose interactions are two",
    drawing(
      stream("team_a", 400, 0),
      enabling("team_b", 0, 0),
      stream("team_c", 100, 50),
      platform("team_d", 100, 190),
      xaas("int_a", 200, 130),
      xaas("int_b", 400, 0, 100, 300),
    ),
    "tidy",
  ),
  on(
    "repair of an interaction that reaches the gap of two teams by a hair",
    drawing(subsystem("team_b", 323, 0), stream("team_a", 0, 0), facilitating("int_a", 239.362, 0)),
    "repair",
  ),
  on(
    "a retype of the consumer to an enabling team",
    drawing(platform("team_a", 0, 100), stream("team_b", 0, 0), xaas("int_a", 100, 50)),
    [{ op: "retype", id: "team_b", kind: "enabling" }],
  ),
  on(
    "an enabling team above an interaction at thousandths",
    drawing(stream("team_a", 0, -219.118), xaas("int_a", 0, -100)),
    [{ op: "add", kind: "enabling", name: "New", above: "int_a" }],
  ),
  on(
    "a widening of a team inside another, beside a second one",
    drawing(
      platform("team_a", 300, 150),
      platform("team_b", 700, 150),
      platform("team_d", 0, 100, 1100, 200),
      stream("team_c", 0, 0),
    ),
    [{ op: "connect", mode: "x-as-a-service", provider: "team_b", consumer: "team_c" }],
  ),
  on(
    "a lane above a team left of the lanes",
    drawing(enabling("team_a", 0, 100), stream("team_c", 347, 0), stream("team_b", 347, 200)),
    [{ op: "add", kind: "stream-aligned", name: "New", above: "team_a" }],
  ),
  on(
    "a note on an interaction that moves with its teams",
    drawing(
      stream("team_b", 0, 0, 300, 100),
      stream("team_c", 288, 0),
      stream("team_a", 588, 0),
      xaas("int_a", 510, 0),
      note("ann_a", 600, 0, "int_a"),
    ),
    "tidy",
  ),
  on(
    "an enabling team at the lanes' top, in a whole number",
    drawing(stream("team_b", 0, 4.58), stream("team_a", 0, 100)),
    [{ op: "add", kind: "enabling", name: "New" }],
  ),
  on(
    "redraw of a pair the columns do not seat, a team in two pairs",
    raw(
      stream("team_a", 50, 400),
      stream("team_c", 0, 0, 200, 200),
      subsystem("team_b", 100, 0),
      xaas("int_b", 100, 100),
      xaas("int_a", 0, 300),
    ),
    "redraw",
  ),
  on(
    "redraw of two pairs the columns do not seat, a team in both",
    raw(
      stream("team_a", 0, 200),
      stream("team_b", 400, 200),
      enabling("team_c", 500, 0),
      xaas("int_b", 500, 150),
      xaas("int_a", 300, 200),
    ),
    "redraw",
  ),
  on(
    "redraw of a facilitating with a platform is no platform's column",
    drawing(
      platform("team_a", 300, 500),
      stream("team_b", 300, 400),
      platform("team_c", 0, 0),
      facilitating("int_a", 500, 420),
    ),
    "redraw",
  ),
  on(
    "an interaction set to x-as-a-service below a stream-aligned team",
    drawing(stream("team_a", 0, 150), stream("team_b", 0, 0), facilitating("int_a", 0, 70)),
    [{ op: "set", id: "int_a", set: { mode: "x-as-a-service" } }],
  ),
  on(
    "an x-as-a-service side by side: the offer is to move the consumer above",
    drawing(enabling("team_a", 0, 0), stream("team_b", 700, 0), facilitating("int_a", 900, 500)),
    [
      { op: "connect", mode: "x-as-a-service", provider: "team_a", consumer: "team_b" },
      { op: "add", kind: "platform", name: "Z" },
      { op: "add", kind: "stream-aligned", name: "Y" },
    ],
  ),
  on(
    "redraw of an x-as-a-service side by side is no platform's column",
    drawing(
      stream("team_b", 100, 100),
      platform("team_a", 0, 200),
      platform("team_c", 450, 200),
      stream("team_d", 200, 0, 200, 300),
      facilitating("int_b", 100, 150),
      xaas("int_a", 398, 200),
    ),
    "redraw",
  ),
];

const drawnIds = (text: string): string[] => {
  const doc = JSON.parse(text) as Record<string, unknown>;
  return ["nodes", "interactions", "flows", "annotations"].flatMap((list) =>
    ((doc[list] ?? []) as { id: string }[]).map((e) => e.id),
  );
};
/** a case with every id of its drawing, and every one its batch gives, longer than a line shows of an id */
const withLongIds = ({ name, text, does }: Case): Case => {
  const given = typeof does === "string" ? [] : does.flatMap((o) => (typeof o.id === "string" ? [o.id] : []));
  const ids = [...new Set([...drawnIds(text), ...given])].filter((id) => !id.startsWith("$"));
  const longer = (json: string): string =>
    ids.reduce((s, id) => s.replaceAll(JSON.stringify(id), JSON.stringify(`${id}_${"l".repeat(125)}`)), json);
  return on(name, longer(text), JSON.parse(longer(JSON.stringify(does))) as Case["does"]);
};
/** cases that together name an id in every kind of line and refusal, each a second time with long ids */
const LONGER: readonly Case[] = [
  "repair that would seat an interaction past the bound",
  "a team named twice comes before a taken id",
  "ifAbsent answers the first by id of two on the pair, whatever the file's order",
  "a refused retype names the first interaction by id, whatever the file's order",
  "every key of every kind, set and taken away",
  "the first by id of two interactions a removal parts, whatever the file's order",
  "notes detached in the topology's order, not by id: the file's before the new one",
  "an interaction's id taken again after both its teams went is pair-broken, on the first team in the file's order",
  "a new interaction's id taken again by a team: the pair is free",
  "a push past the bounds is no-room before it is a pair it would cover",
  "a pushed interaction's place is rounded and said so, though the file had two decimals",
  "a widening that pushes one team of a pair and not the other",
  "the teams, then the interaction between them, then the ones re-seated; a note on a team stays",
  "an interaction on no pair does not move",
  "a neighbour that moves itself",
  "a neighbour a new team is placed next to does not go",
  "a removed team's id taken again: no room next to the neighbour is put on an add, and offers a move",
  "an interaction connected twice, its teams gone in between: the first connect places both",
  "a move of a removed team whose id a new team takes places the new one, by the move",
  "a pair that exists comes before a widening",
  "a pair side by side cannot become an x-as-a-service",
  "a pair with the platform above cannot become an x-as-a-service",
  "a pair cannot become an x-as-a-service from its upper team",
  "the provider above",
  "a platform above the team it would serve",
  "a set to x-as-a-service on teams side by side",
  "a set to x-as-a-service below a platform",
  "the third team between two is the first by id, whatever the file's order",
  "another interaction sits where it would sit",
  "a move next to a team at the bounds",
  "a note right of the bounds",
  "the first by id of two interactions, the other counted, whatever the file's order, and no op named",
  "five parted at once: three of the others named, the rest counted",
  "a seat's half goes up",
  "the third team where it would sit is the file's first, not the first by id",
  "an interaction that would come to sit on two teams",
  "two pairs it cannot seat: the first by id, whatever the file's order",
  "a platform widened under two columns, another after it",
  "a column a platform cannot reach, the first platform of the row below it",
  "a column a platform cannot reach, no platform below it",
  "lanes: the one a platform serves last, the enabling team beside the first",
  "a column past the bounds",
  "a platform past the bounds",
  "a team outside the bounds",
  "redraw of one team inside another, edges that meet",
  "a move of the outer team alone",
  "an inner team removed, retyped, renamed",
  "a note on a note",
  "a note set on a note",
  "a key of another kind",
  "a retype of an interaction",
  "a connect of a flow",
  "an id that is taken",
  "an id the canvas keeps",
  "the id of a note's connector",
  "a note whose connector's id is taken",
  "tidy parts five pairs: the first by id, three more named, the rest counted",
  "a widened platform under an interaction that was on no pair",
  "tidy moves a pair by the same way, its interaction with it",
  "a widening that pushes two teams in turn, then a move into the freed place",
  "a new column past two teams an interaction ties at one edge",
  "the first stream-aligned team above a platform at thousandths",
  "ids given for a flow, a note on it and a lane that pushes",
  "another interaction with an id given sits where it would sit",
].map((name) =>
  withLongIds(
    [
      ...BATCH,
      ...REMOVALS,
      ...PUSHES,
      ...PLACES,
      ...MOVES,
      ...UNPLACED,
      ...CONNECTS,
      ...OFFERS,
      ...PARTED,
      ...REPAIRS,
      ...TIDIES,
      ...REDRAWS,
      ...NUMBERS,
      ...DRAWN_AROUND,
      ...MISUSE,
      ...RANDOM,
    ].find((c) => c.name === name)!,
  ),
);

/** the cases by golden */
const GROUPS: Readonly<Record<string, readonly Case[]>> = {
  batch: BATCH,
  removals: REMOVALS,
  pushes: PUSHES,
  places: PLACES,
  moves: MOVES,
  "before-a-place": UNPLACED,
  connects: CONNECTS,
  offers: OFFERS,
  parted: PARTED,
  repair: REPAIRS,
  tidy: TIDIES,
  redraw: REDRAWS,
  "numbers-and-files": NUMBERS,
  "drawn-around": DRAWN_AROUND,
  misuse: MISUSE,
  "host-words": HOST_WORDS,
  fixtures: FILES,
  random: RANDOM,
  "long-ids": LONGER,
};

// ── the goldens ─────────────────────────────────────────────────────────────

const ENGINE_HELD = new URL("fixtures/engine-held/team-topology/", import.meta.url);

/** the engine's whole answer: its output, or what the EngineRefusal says */
async function answerOf({ text, does, host = TOPOLOGY }: Case): Promise<unknown> {
  try {
    return await (typeof does === "string" ? host.layout(text, does) : host.apply(text, does));
  } catch (e) {
    if (!isEngineRefusal(e)) throw e;
    return { refused: { code: e.code, message: e.message, category: e.category, details: e.details } };
  }
}

/** a run of the letter that makes an id long, by its length alone: <125 l> */
const shortened = (json: string): string => json.replace(/l{40,}/g, (run) => `<${run.length} l>`);

// a path, not the URL's pathname: on Windows that is "/D:/...", which node:fs reads as D:\D:\...
const dir = fileURLToPath(ENGINE_HELD);
const WRITE = process.env.DESIGNIQ_ENGINE_HELD === "write";
/** a golden's text, with LF whatever the checkout wrote: a line break inside an answer is escaped, so none is hidden */
const goldenOf = (file: string): string => readFileSync(file, "utf8").replaceAll("\r\n", "\n");

for (const [group, cases] of Object.entries(GROUPS)) {
  test(`the answers to ${group} are in engine-held, current`, async () => {
    assert.equal(new Set(cases.map((c) => c.name)).size, cases.length, "every case has a name of its own");
    const answers: unknown[] = [];
    for (const c of cases) answers.push({ name: c.name, does: c.does, answer: await answerOf(c) });
    const text = `${shortened(JSON.stringify(answers, null, 2))}\n`;
    const file = join(dir, `${group}.json`);
    if (WRITE) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, text);
    }
    const held = goldenOf(file);
    if (held === text) return;
    const golden = JSON.parse(held) as { name: string }[];
    assert.deepEqual(
      golden.map((c) => c.name),
      cases.map((c) => c.name),
      `${group}.json holds these cases (DESIGNIQ_ENGINE_HELD=write)`,
    );
    for (const [k, answer] of (JSON.parse(text) as { name: string }[]).entries()) {
      assert.deepEqual(answer, golden[k], `${group}: ${answer.name}`);
    }
    assert.equal(text, held, `${group}.json: the same values, in another order of their keys`);
  });
}

/** what the engine says of itself, a schema as JSON Schema: the catalog text a host shows is made of it */
const { layoutModes, catalog } = teamTopologyEngine;
const SAYS = {
  // the golden is of the engine under designIQ's id; its own is the next test's
  notation: "team-topology",
  layoutModes,
  catalog: {
    ...catalog,
    ops: catalog.ops.map((spec) => ({ ...spec, schema: z.toJSONSchema(spec.schema as unknown as z.ZodType) })),
  },
};

test("the engine's catalog is in engine-held, current", () => {
  const text = `${JSON.stringify(SAYS, null, 2)}\n`;
  const file = join(dir, "catalog.json");
  if (WRITE) writeFileSync(file, text);
  const held = goldenOf(file);
  assert.deepEqual(JSON.parse(text), JSON.parse(held));
  assert.equal(text, held, "catalog.json: the same values, in another order of their keys");
});

test("the engine says the suite's notation id", () => {
  assert.equal(teamTopologyEngine.notation, "team-topologies");
});

test("engine-held holds one golden per group and the catalog, no other", () => {
  const expected = [...Object.keys(GROUPS), "catalog"].map((name) => `${name}.json`);
  if (WRITE) for (const name of readdirSync(dir)) if (!expected.includes(name)) rmSync(join(dir, name));
  assert.deepEqual(readdirSync(dir).sort(), expected.sort());
});
