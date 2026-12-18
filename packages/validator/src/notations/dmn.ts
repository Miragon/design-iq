/**
 * DMN (`.dmn`): the mechanical invariants of a decision, the same class bpmn.ts checks of a
 * process (checkDmnXml), and the size of its FEEL texts. The XML checks it shares with BPMN are
 * ../xml.ts's; what needs the FEEL engine is the decision gate's (@designiq/decisions, the CLI's
 * --decisions).
 */
import { feelSizeWords, feelTokens, isTooLarge } from "@designiq/decisions/feel-size";
import { asArray, requirementHref } from "@designiq/notations/extract";

import { type Finding, type NotationCheck, shown } from "../finding.ts";
import {
  checkComments,
  checkModdle,
  checkShapeBounds,
  checkXmlNames,
  collectDiRefs,
  readXml,
  xmlFacts,
} from "../xml.ts";

/** a FEEL text as the parse holds it: a tag's value, which the parser may have read as a number, or its #text */
function feelText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return feelText((value as Record<string, unknown>)["#text"]);
  return String(value);
}

/** a key of a parsed XML element, or undefined where there is no element */
const childOf = (node: unknown, key: string): unknown =>
  node !== null && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined;

/**
 * dmn/feel-size: each FEEL text of a decision the analysis and the engine hand feelin (an input's expression, a rule's
 * cell, a literal expression) that is too large for it (isTooLarge of @designiq/decisions/feel-size: more than 2,000
 * tokens, brackets nested deeper than 500, or names that alone take more steps of FEEL than a file may), weighed in
 * one pass and never parsed, a WARN that names it by the ids of its decision, rule and column (their place where one
 * has none) and says what makes it too large, never quoting it. The decision analysis does not check such a text,
 * and the engine does not evaluate a decision that holds one. A column's allowed values are no such text: the
 * analysis and the engine read them without feelin, however many they are.
 */
function checkFeelSizes(
  decision: Record<string, unknown>,
  decisionId: string,
  warn: (ruleId: string, message: string) => void,
): void {
  const weigh = (element: unknown, where: string): void => {
    const text = feelText(childOf(element, "text"));
    if (text.trim() === "") return;
    const size = feelTokens(text);
    if (!isTooLarge(size)) return;
    warn(
      "dmn/feel-size",
      `${where} holds ${feelSizeWords(size)}: it is not checked, and the engine does not evaluate the decision`,
    );
  };
  const named = (element: unknown, place: number): string => {
    const id = childOf(element, "@_id");
    return id === undefined || id === "" ? String(place) : shown(String(id));
  };
  const at = `decision ${decisionId}`;
  const table = decision.decisionTable;
  if (table) {
    const inputs = asArray(childOf(table, "input") as unknown[] | undefined);
    const outputs = asArray(childOf(table, "output") as unknown[] | undefined);
    inputs.forEach((c, n) => weigh(childOf(c, "inputExpression"), `${at}: the expression of input ${named(c, n + 1)}`));
    asArray(childOf(table, "rule") as unknown[] | undefined).forEach((rule, r) => {
      const words = `rule ${named(rule, r + 1)} of ${at}`;
      asArray(childOf(rule, "inputEntry") as unknown[] | undefined).forEach((e, n) => {
        weigh(e, `${words}: the cell in input ${named(inputs[n], n + 1)}`);
      });
      asArray(childOf(rule, "outputEntry") as unknown[] | undefined).forEach((e, n) => {
        weigh(e, `${words}: the cell in output ${named(outputs[n], n + 1)}`);
      });
    });
  }
  if (decision.literalExpression) weigh(decision.literalExpression, `${at}: the literal expression`);
}

/**
 * Validate one .dmn file's XML string — the MECHANICAL invariants, the same
 * class checkBpmnXml checks for BPMN: well-formed XML, declared namespaces, a
 * decision to speak of, rule rows that line up with the columns, complete
 * DMNDI (Hard Rule 2: no shape, no visual editor) and information
 * requirements that point at elements which exist.
 *
 * Deliberately NOT here: FEEL semantics, hit-policy reachability, dead wiring.
 * Those need the FEEL engine and live in @designiq/decisions (`analyze_decision`).
 * The CLI runs them with `--decisions` (decisionGateOf), loaded on demand, so
 * neither this library nor a run without the flag loads the engine. What it
 * checks of the FEEL is its size alone, from one pass over each text without
 * the engine (@designiq/decisions/feel-size, checkFeelSizes): a text too large
 * for the engine is a WARN (`dmn/feel-size`), never a reason to refuse a save.
 */
export function checkDmnXml(raw: string, opts: { file?: string } = {}): { findings: Finding[] } {
  const file = opts.file ?? "<dmn>";
  const findings: Finding[] = [];
  const err = (ruleId: string, message: string): void => {
    findings.push({ severity: "ERROR", ruleId, file, message });
  };
  const warn = (ruleId: string, message: string): void => {
    findings.push({ severity: "WARN", ruleId, file, message });
  };

  const read = readXml(raw, "dmn", err);
  if (!read) return { findings };
  const facts = xmlFacts(read.qualified);
  checkXmlNames(facts, "dmn", err);
  checkModdle(raw, facts, "dmn", err, warn);
  checkComments(raw, "dmn", warn);

  const defs = read.defs;
  const decisions = asArray(defs?.decision as Record<string, any>[]);
  const inputData = asArray(defs?.inputData as Record<string, any>[]);
  if (decisions.length === 0) {
    err("dmn/structure", "no <decision> element");
    return { findings };
  }

  // every id an information requirement may point at
  const known = new Set<string>();
  for (const el of [...decisions, ...inputData]) if (el["@_id"]) known.add(String(el["@_id"]));

  const diRequired = new Set<string>();
  for (const decision of decisions) {
    const id = decision["@_id"] ? String(decision["@_id"]) : "(anonymous)";
    // named in each of its rules' and requirements' findings
    const decisionId = shown(id);
    if (!decision["@_id"]) err("dmn/structure", "a <decision> has no id");
    else diRequired.add(id);

    const table = decision.decisionTable;
    if (!table && !decision.literalExpression) {
      warn(
        "dmn/structure",
        `decision ${id} has neither a decisionTable nor a literalExpression — it cannot produce a result`,
      );
    }
    checkFeelSizes(decision, decisionId, warn);
    if (table) {
      const inputs = asArray(table.input as Record<string, unknown>[]).length;
      const outputs = asArray(table.output as Record<string, unknown>[]).length;
      if (outputs === 0) err("dmn/structure", `decision ${id} has no output column`);
      for (const rule of asArray(table.rule as Record<string, any>[])) {
        const ruleId = rule["@_id"] ? String(rule["@_id"]) : "(anonymous rule)";
        const given = asArray(rule.inputEntry as unknown[]).length;
        const produced = asArray(rule.outputEntry as unknown[]).length;
        if (given !== inputs)
          err("dmn/rules", `rule ${ruleId} of decision ${decisionId} has ${given} input entries, expected ${inputs}`);
        if (produced !== outputs) {
          err(
            "dmn/rules",
            `rule ${ruleId} of decision ${decisionId} has ${produced} output entries, expected ${outputs}`,
          );
        }
      }
    }

    for (const req of asArray(decision.informationRequirement as Record<string, any>[])) {
      const r = requirementHref(req);
      if (r === undefined) continue;
      const target = r.href.replace(/^#/, "");
      // an href into another file (namespace-qualified) is out of scope here
      if (r.local && !known.has(target)) {
        err("dmn/requirements", `decision ${decisionId} requires '${target}', which does not exist in this file`);
      }
    }
  }
  for (const input of inputData) if (input["@_id"]) diRequired.add(String(input["@_id"]));

  // DMNDI coverage — collect dmnElementRef from every DMNShape/DMNEdge
  const di = collectDiRefs(defs, ["DMNShape", "DMNEdge"], "@_dmnElementRef");
  // a DMN with no DMNDI at all is a decision table authored outside a modeler —
  // legal and common, so report it ONCE instead of per element
  if (di.size === 0) {
    warn("dmn/di", "no DMNDI section — the DRD opens empty in the visual editor");
  } else {
    for (const id of diRequired) {
      if (!di.has(id)) err("dmn/di", `${id} has no DMNDI shape (breaks the visual editor)`);
    }
  }
  checkShapeBounds(facts, "dmn", err);

  return { findings };
}

/** the DMN check of a model text */
export const checkDmn: NotationCheck = (raw, file) => checkDmnXml(raw, { file }).findings;
