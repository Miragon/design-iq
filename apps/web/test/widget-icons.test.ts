/**
 * The widget icons (src/mcp-app/icons.ts) are copied Lucide geometry — this
 * holds every copy to the icon of the SAME name in the lucide-react the SPA
 * draws with, so the widgets and the SPA can never show two different "x".
 * A lucide-react bump that redraws an icon fails here: re-copy the node.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { NOTATIONS } from "@designiq/notations";

import { LUCIDE_ICONS, notationIcon } from "../src/mcp-app/icons.ts";

type IconNode = Array<[string, Record<string, string>]>;

/** lucide-react's icon node as the SVG children markup icons.ts carries */
async function lucideMarkup(name: string): Promise<string> {
  const mod = (await import(`lucide-react/dist/esm/icons/${name}.mjs`)) as { __iconData: { node: IconNode } };
  return mod.__iconData.node
    .map(([tag, { key: _key, ...attrs }]) => {
      const list = Object.entries(attrs).map(([k, v]) => `${k}="${v}"`);
      return `<${tag} ${list.join(" ")}/>`;
    })
    .join("");
}

test("every widget icon is the lucide-react icon of the same name", async () => {
  for (const [name, markup] of Object.entries(LUCIDE_ICONS)) {
    assert.equal(markup, await lucideMarkup(name), `icons.ts "${name}" drifted from lucide-react`);
  }
});

/** the SPA's notation icons (src/components/notation-icon.tsx) as Lucide names: `["bpmn", Workflow]` → bpmn: workflow */
function spaNotationIcons(): Map<string, string> {
  const source = readFileSync(new URL("../src/components/notation-icon.tsx", import.meta.url), "utf8");
  const kebab = (component: string): string =>
    component
      .replace(/([a-z])([A-Z0-9])/g, "$1-$2")
      .replace(/([0-9])([A-Z])/g, "$1-$2")
      .toLowerCase();
  const pairs = [...source.matchAll(/\["([a-z-]+)", ([A-Za-z0-9]+)\]/g)];
  return new Map(pairs.map((m) => [m[1]!, kebab(m[2]!)]));
}

test("every notation has its icon in the widgets, the one the SPA shows it with (the Open… tree's rows)", () => {
  const spa = spaNotationIcons();
  assert.deepEqual([...spa.keys()].sort(), NOTATIONS.map((n) => n.id).sort(), "fixture: the SPA names every notation");
  for (const n of NOTATIONS) {
    const name = notationIcon(n.id);
    assert.equal(name, spa.get(n.id), `${n.id}: the SPA's icon`);
    assert.ok(name in LUCIDE_ICONS, `${n.id}: ${name} is a widget icon`);
  }
  assert.equal(notationIcon("no-such-notation"), "shapes", "an unknown notation: the SPA's neutral fallback");
});
