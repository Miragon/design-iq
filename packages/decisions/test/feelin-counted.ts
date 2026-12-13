/**
 * feelin with each `evaluate` it is asked recorded (`evaluated`): what analyze-exponent.test.ts loads in its place
 * for one instance of analyze.ts, through a resolve hook, to count the engine's work instead of timing it.
 */
import { evaluate as evaluateFeel } from "feelin";

export * from "feelin";

/** the text of each evaluate call, in order */
export const evaluated: string[] = [];

export const evaluate: typeof evaluateFeel = (...args) => {
  evaluated.push(args[0]);
  return evaluateFeel(...args);
};
