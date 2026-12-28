/** An element in the words of a report and of a refusal. */
import type { ElementKind, TopologyElement } from "./elements.ts";

const WITH_ARTICLE: Readonly<Record<ElementKind, string>> = {
  team: "a team",
  interaction: "an interaction",
  flow: "a flow",
  annotation: "an annotation",
};

export class ElementWords {
  readonly #element: TopologyElement;

  constructor(element: TopologyElement) {
    this.#element = element;
  }

  /** the name a reference may use: a team's, an interaction's or a flow's label, an annotation's text */
  get name(): string | undefined {
    const { kind, shape } = this.#element;
    return kind === "annotation" ? shape.text : shape.label;
  }

  /** `team`, `x-as-a-service interaction`, ... */
  get kind(): string {
    const { kind, shape } = this.#element;
    return kind === "interaction" ? `${shape.mode} interaction` : kind;
  }

  /** `a team`, `an interaction`, ... */
  get aKind(): string {
    return WITH_ARTICLE[this.#element.kind];
  }
}
