/**
 * feelin with each `evaluate` it is asked recorded (`evaluated`), and each `parseExpression` (`parsed`): what a test
 * loads in its place for one instance of the package's modules, through a resolve hook, to count the engine's work
 * instead of timing it.
 */
import { evaluate as evaluateFeel, parseExpression as parseFeelExpression } from "feelin";

export * from "feelin";

/** the text of each evaluate call, in order */
export const evaluated: string[] = [];

/** the text of each parseExpression call, in order */
export const parsed: string[] = [];

export const evaluate: typeof evaluateFeel = (...args) => {
  evaluated.push(args[0]);
  return evaluateFeel(...args);
};

export const parseExpression: typeof parseFeelExpression = (...args) => {
  parsed.push(args[0]);
  return parseFeelExpression(...args);
};
