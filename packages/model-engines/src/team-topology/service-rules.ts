/**
 * The rules a connect keeps for an x-as-a-service, held for the other ops that could
 * break them on an interaction the topology had: its provider sits below the team it
 * serves, and no platform above it. One the batch connected is the placement pass's
 * to check, and one on no pair has none to break.
 */
import { cut } from "@miragon/modeler-operations";

import type { BatchOp } from "./batch-op.ts";
import type { Connections } from "./connections.ts";
import { MODELER } from "./modeler.ts";
import type { TopologyDraft } from "./topology-draft.ts";

export class ServiceRules {
  readonly #draft: TopologyDraft;
  readonly #connections: Connections;

  constructor(draft: TopologyDraft, connections: Connections) {
    this.#draft = draft;
    this.#connections = connections;
  }

  /** refuses a `set` that makes an interaction an x-as-a-service it cannot be where it sits */
  checkInteraction(id: string, op: BatchOp): void {
    if (this.#draft.fresh.has(id)) return;
    const { between, arrangement } = this.#connections.before.get(id) ?? {};
    if (between === undefined) return;
    const [upper, lower] = between;
    const ids = [id, upper, lower];
    if (arrangement !== "stacked") {
      const what =
        `${cut(id)} sits between ${cut(upper)} and ${cut(lower)} side by side, and an x-as-a-service ` +
        `needs its provider below the team it serves; a person moves one of them in ${MODELER}`;
      throw op.refusal("not-facing", what, "model", { ids });
    }
    const top = this.#draft.elements.get(upper);
    if (top?.kind === "team" && top.shape.type === "platform") {
      const what =
        `the platform ${cut(upper)} sits above ${cut(lower)}, so ${cut(id)} as an x-as-a-service would ` +
        `read as ${cut(lower)} providing to a platform; a platform provides from below the team it serves, so a ` +
        `person moves the two in ${MODELER}`;
      throw op.refusal("direction", what, "model", { ids });
    }
  }

  /** refuses a `retype` to a platform of a team that another one provides to from below: the picture would read upside down */
  checkPlatform(team: string, op: BatchOp): void {
    const services = [...this.#connections.before]
      .filter(([, { between, arrangement }]) => arrangement === "stacked" && between?.[0] === team)
      .map(([id]) => id)
      .filter((id) => this.#isService(id));
    const [id] = services.sort();
    if (id === undefined) return;
    const lower = this.#connections.before.get(id)!.between![1];
    const what =
      `${cut(team)} sits above ${cut(lower)}, which provides to it as an x-as-a-service (${cut(id)}); a platform ` +
      `provides from below the team it serves, so a person moves the two in ${MODELER}, or set ${cut(id)} to ` +
      "another mode first";
    throw op.refusal("direction", what, "model", { ids: [team, lower, id] });
  }

  #isService(id: string): boolean {
    const element = this.#draft.elements.get(id);
    return element?.kind === "interaction" && element.shape.mode === "x-as-a-service";
  }
}
