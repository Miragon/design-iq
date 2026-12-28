/**
 * E19 (a): a platform may widen, only in width and only as far as under the
 * stream-aligned team that an x-as-a-service of the same batch connects it to, and
 * only where it lies wholly below that team without reaching it. What the wider
 * platform then covers is pushed below it, never through a pair, nor where a team
 * would leave the one drawn around it.
 */
import { cut, type EngineRefusal, idList, type Rect } from "@miragon/modeler-operations";

import type { Box } from "./box.ts";
import type { KeptPairs } from "./kept-pairs.ts";
import { MODELER } from "./modeler.ts";
import { PartedPair } from "./parted-pair.ts";
import type { PassLog } from "./pass-log.ts";
import { MAX_PUSHED, type NoPush, type Pushes } from "./push.ts";
import { type PlaceRequest, RequestRefusals } from "./requests.ts";
import type { Scene } from "./scene.ts";

/** how many ids a line names before it counts the rest */
const FEW = 3;

/** a platform, the team it is to reach and the words for that */
interface Reach {
  readonly platform: string;
  readonly team: string;
  readonly what: string;
}

export class Widening {
  readonly #scene: Scene;
  readonly #pairs: KeptPairs;
  readonly #log: PassLog;
  readonly #pushes: Pushes;

  constructor(scene: Scene, pairs: KeptPairs, log: PassLog, pushes: Pushes) {
    this.#scene = scene;
    this.#pairs = pairs;
    this.#log = log;
    this.#pushes = pushes;
  }

  /** widens `platform` to reach `team`, where that lies above it and to the side */
  toReach(team: string, platform: string, request: PlaceRequest): void {
    const wide = Widening.#wide(this.#scene.box(platform), this.#scene.box(team));
    if (wide === undefined) return;
    const reach = { platform, team, what: `widening ${cut(platform)} to reach ${cut(team)}` };
    this.#checkGrouping(reach, request);
    this.#checkCovered(reach, wide, request);
    const tried = this.#pushes.roomFor(platform, wide, "down");
    if (!tried.ok) throw this.#noPush(tried, reach, request);
    this.#scene.put(platform, wide);
    this.#log.did(platform, `widened ${cut(platform)} to reach ${cut(team)}`, request);
    this.#pushes.commit(tried.push, request);
  }

  /** the platform's box where it reaches the team; undefined where it does already, or where no width makes the two face */
  static #wide(platform: Box, team: Box): Rect | undefined {
    if (platform.y < team.bottom) return undefined;
    if (platform.x < team.right && team.x < platform.right) return undefined;
    const x = Math.min(platform.x, team.x);
    return { x, y: platform.y, width: Math.max(platform.right, team.right) - x, height: platform.height };
  }

  /** neither a team drawn around others widens nor one inside another */
  #checkGrouping({ platform, what }: Reach, request: PlaceRequest): void {
    const [outer] = this.#scene.around(platform);
    const inner = outer === undefined ? this.#scene.inside(platform) : [platform];
    if (inner.length === 0) return;
    const around = outer ?? platform;
    const message =
      `${cut(around)} is drawn around ${idList(inner, FEW, "and")}, and ${what} would take ` +
      `${inner.length === 1 ? "it" : "them"} out; a person resizes it in ${MODELER}`;
    throw new RequestRefusals(request).refusal("grouping", message, "model", {
      ids: [around, ...inner.slice(0, FEW)],
    });
  }

  /** an interaction that is not the platform's own would sit on it too */
  #checkCovered({ platform, what }: Reach, wide: Rect, request: PlaceRequest): void {
    const own = new Set(this.#pairs.on(platform));
    const [covered] = this.#scene.hits(wide, (id, kind) => kind === "interaction" && !own.has(id));
    if (covered !== undefined) {
      throw new PartedPair(covered, this.#pairs.of(covered)).refusal(this.#scene, request, what);
    }
  }

  #noPush(tried: NoPush, { platform, team, what }: Reach, request: PlaceRequest): EngineRefusal {
    if (tried.why === "pair") {
      return new PartedPair(tried.interaction, tried.pair).refusal(this.#scene, request, what);
    }
    const much = {
      bound: "would push what it covers outside the area the engine works in",
      count: `would push more than ${MAX_PUSHED} elements below it`,
      grouping: "would push a team out of the one drawn around it",
    }[tried.why];
    const code = tried.why === "grouping" ? "grouping" : "no-room";
    const message = `${what} ${much}; a person resizes it in ${MODELER}`;
    return new RequestRefusals(request).refusal(code, message, "model", { ids: [platform, team] });
  }
}
