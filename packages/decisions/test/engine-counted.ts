/**
 * @emaarco/dmn-js-simulation with each DecisionRequirementsDiagramEvaluator it builds counted (`constructed`), and each
 * expression evaluated through its evaluateExpression recorded with the names of its context (`expressions`): what
 * engine-feel-size.test.ts loads in its place for one instance of the package's modules, through a resolve hook, to
 * see that the engine refuses a decision before it builds an evaluator, and what it hands feelin, instead of timing it.
 */
import {
  DecisionRequirementsDiagramEvaluator as Evaluator,
  evaluateExpression as evaluate,
} from "@emaarco/dmn-js-simulation";

export * from "@emaarco/dmn-js-simulation";

/** the evaluators built so far */
export const constructed = { count: 0 };

export class DecisionRequirementsDiagramEvaluator extends Evaluator {
  constructor(...args: ConstructorParameters<typeof Evaluator>) {
    super(...args);
    constructed.count++;
  }
}

/** each expression evaluated through evaluateExpression, with the names of the context it was handed */
export const expressions: { text: string; names: string[] }[] = [];

export const evaluateExpression: typeof evaluate = (text, context) => {
  expressions.push({ text, names: Object.keys(context) });
  return evaluate(text, context);
};
