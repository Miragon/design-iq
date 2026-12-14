/**
 * The requirements diagram's model (docs/local-designiq-phase-2.md, 4.5 and PR
 * 11): the DRG elements an op may name, the requirements between them by their
 * ends, the requirement two ends take as dmn-js's DrdRules allow it
 * (dmn-js-drd 18.1.0, `canConnect`), and which decisions read an element's
 * variable in their FEEL. Pure: no moddle, no diagram.
 */
import type { FeelChecks } from "./cells.ts";
import { isVariableName, readsVariable } from "./feel.ts";
import type {
  DecisionElement,
  DecisionTable,
  DefinitionsElement,
  FeelElement,
  ModdleElement,
  RequirementElement,
} from "./read.ts";

/** the kinds of element the requirements diagram draws and an op may name */
export type DrgKind = "decision" | "inputData" | "knowledgeSource" | "businessKnowledgeModel";

/** the moddle types of those kinds */
export const DRG_TYPES: Readonly<Record<string, DrgKind>> = {
  "dmn:Decision": "decision",
  "dmn:InputData": "inputData",
  "dmn:KnowledgeSource": "knowledgeSource",
  "dmn:BusinessKnowledgeModel": "businessKnowledgeModel",
};

/** the three kinds of requirement */
export type RequirementKind = "information" | "knowledge" | "authority";

/** where an element holds its requirements of each kind */
export const REQUIREMENT_LISTS = {
  information: "informationRequirement",
  knowledge: "knowledgeRequirement",
  authority: "authorityRequirement",
} as const;

/** the moddle type of a requirement of each kind */
export const REQUIREMENT_TYPES: Readonly<Record<RequirementKind, string>> = {
  information: "dmn:InformationRequirement",
  knowledge: "dmn:KnowledgeRequirement",
  authority: "dmn:AuthorityRequirement",
};

/** the properties of a requirement that name the element it requires */
const REQUIRED = ["requiredDecision", "requiredInput", "requiredKnowledge", "requiredAuthority"] as const;
export type RequiredProperty = (typeof REQUIRED)[number];

/** a requirement by its ends: `from` is required by `to`, which holds it */
export interface Requirement {
  readonly el: RequirementElement;
  readonly kind: RequirementKind;
  readonly from: string;
  readonly to: string;
  readonly holder: ModdleElement;
}

/** the id a requirement requires, from its local href (`#id`); undefined for none or an href into another file */
export function requiredOf(req: RequirementElement): string | undefined {
  for (const key of REQUIRED) {
    const href = req[key]?.href;
    if (href !== undefined) return href.startsWith("#") ? href.slice(1) : undefined;
  }
  return undefined;
}

/** the requirements an element holds, of every kind, in the order the file lists them */
export function requirementsHeldBy(holder: ModdleElement): Requirement[] {
  const out: Requirement[] = [];
  for (const [kind, list] of Object.entries(REQUIREMENT_LISTS) as [RequirementKind, string][]) {
    for (const el of ((holder as unknown as Record<string, unknown>)[list] ?? []) as RequirementElement[]) {
      const from = requiredOf(el);
      if (from !== undefined && holder.id) out.push({ el, kind, from, to: holder.id, holder });
    }
  }
  return out;
}

/** every requirement of the file, in its holders' order */
export function requirementsOf(root: DefinitionsElement): Requirement[] {
  return (root.drgElement ?? []).flatMap((el) => (DRG_TYPES[el.$type] ? requirementsHeldBy(el) : []));
}

/**
 * The requirement a connection from `source` to `target` is, as dmn-js's
 * DrdRules allow it: information into a decision from a decision or an input
 * data, knowledge into a decision or a business knowledge model from a business
 * knowledge model, authority into a knowledge source, and from a knowledge
 * source into a decision or a business knowledge model. Undefined for ends no
 * requirement joins.
 */
export function requirementKind(source: DrgKind, target: DrgKind): RequirementKind | undefined {
  if (source === "businessKnowledgeModel") {
    return target === "decision" || target === "businessKnowledgeModel" ? "knowledge" : undefined;
  }
  if (source === "knowledgeSource") return target === "inputData" ? undefined : "authority";
  if (target === "decision") return "information";
  if (target === "knowledgeSource") return "authority";
  return undefined;
}

/** the property of a requirement of `kind` that names a source of `source`'s kind */
export function requiredProperty(kind: RequirementKind, source: DrgKind): RequiredProperty {
  if (kind === "knowledge") return "requiredKnowledge";
  if (source === "knowledgeSource") return "requiredAuthority";
  return source === "decision" ? "requiredDecision" : "requiredInput";
}

/** the name a decision's, an input data's or a business knowledge model's FEEL reads it by */
export const variableOf = (el: ModdleElement): string | undefined => (el as DecisionElement).variable?.name ?? el.name;

/**
 * The lowerCamel of a name (4.5: a new variable's default, the example repo's
 * convention): its words of letters and digits, the first in lower case, each
 * further one capitalized. A name that gives no FEEL name of one word (a
 * keyword, a digit first, no letter) gets "value" in front.
 */
export function lowerCamel(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((w) => w !== "");
  const camel = words
    .map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1)))
    .join("");
  if (isVariableName(camel)) return camel;
  const prefixed = `value${camel.charAt(0).toUpperCase()}${camel.slice(1)}`;
  return isVariableName(prefixed) ? prefixed : "value";
}

/** a decision's FEEL texts, each with the way it is parsed: input expressions, entries, a literal expression */
export function* feelTextsOf(decision: DecisionElement): Generator<{ text: string; as: "unary" | "expression" }> {
  const logic = decision.decisionLogic;
  if (logic?.$type === "dmn:DecisionTable") {
    const table = logic as DecisionTable;
    for (const c of table.input ?? []) {
      if (c.inputExpression?.text !== undefined) yield { text: c.inputExpression.text, as: "expression" };
    }
    for (const rule of table.rule ?? []) {
      for (const e of rule.inputEntry ?? []) if (e.text !== undefined) yield { text: e.text, as: "unary" };
      for (const e of rule.outputEntry ?? []) if (e.text !== undefined) yield { text: e.text, as: "expression" };
    }
  } else if (logic?.$type === "dmn:LiteralExpression") {
    const text = (logic as FeelElement).text;
    if (text !== undefined) yield { text, as: "expression" };
  }
}

/** whether a decision's FEEL reads the variable `name`; parsed by the batch's checks (`feel`), whose steps it shares */
export function decisionReads(decision: DecisionElement, name: string, feel?: FeelChecks): boolean {
  for (const { text, as } of feelTextsOf(decision)) if (readsVariable(text, as, name, feel)) return true;
  return false;
}

/** the words of a FEEL text the reader index files a decision under: runs of letters, digits and _ */
const WORDS = /[\p{L}_][\p{L}\p{N}_]*/gu;
/** a name's first word, where the name starts with one */
const FIRST_WORD = /^[\p{L}_][\p{L}\p{N}_]*/u;

/**
 * The decisions that read a variable, found through the words their FEEL
 * holds, so a batch that removes many elements reads every decision's FEEL
 * once, not once for each element. A text that reads a name holds the name's
 * first word whole: where its parse tree names the variable, the name starts
 * a token, and where a broken text holds the name as a word (feel.ts
 * readsVariable), no letter, digit or _ borders it. So the words narrow the
 * decisions and `decisionReads` decides; a name that does not start with such a
 * word is looked for in every decision. It holds the texts of the moment it is
 * made: a batch makes a new one after an op that adds or changes FEEL, and
 * drops a decision it removes.
 */
export class ReaderIndex {
  readonly #byWord = new Map<string, DecisionElement[]>();
  readonly #all: DecisionElement[] = [];
  readonly #gone = new Set<ModdleElement>();

  constructor(root: DefinitionsElement) {
    for (const el of root.drgElement ?? []) {
      if (el.$type !== "dmn:Decision") continue;
      const decision = el as DecisionElement;
      this.#all.push(decision);
      const words = new Set<string>();
      for (const { text } of feelTextsOf(decision)) for (const [word] of text.matchAll(WORDS)) words.add(word);
      for (const word of words) {
        let list = this.#byWord.get(word);
        if (list === undefined) this.#byWord.set(word, (list = []));
        list.push(decision);
      }
    }
  }

  /** a decision the batch removed: no reader any more */
  drop(el: ModdleElement): void {
    this.#gone.add(el);
  }

  /**
   * The decisions other than `except` whose FEEL reads `name`, in the file's
   * order; `ready` is called on each decision before its FEEL is read.
   */
  readersOf(
    name: string,
    except: ModdleElement,
    ready?: (d: DecisionElement) => void,
    feel?: FeelChecks,
  ): DecisionElement[] {
    const first = FIRST_WORD.exec(name.trim())?.[0];
    const candidates = first === undefined ? this.#all : (this.#byWord.get(first) ?? []);
    return candidates.filter((d) => {
      if (d === except || this.#gone.has(d)) return false;
      ready?.(d);
      return decisionReads(d, name, feel);
    });
  }
}
