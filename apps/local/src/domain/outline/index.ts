/**
 * designIQ local's outline (ADR 0010): `outline(input)` for every notation but
 * BPMN, and `fitBudget`, which BPMN's engine outline passes through. The
 * contract is types.ts.
 */
export {
  BPMN_CUT_NOTE,
  cut,
  CUT_MARK,
  CUT_NOTE,
  cutBytes,
  ELEMENT_TEXT_CAP,
  fitBudget,
  type FittedText,
  NO_MORE_CUT_NOTE,
  utf8Bytes,
} from "./budget.ts";
export { countsLine, outline } from "./outline.ts";
export * from "./types.ts";
