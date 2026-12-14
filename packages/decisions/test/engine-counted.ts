/**
 * @emaarco/dmn-js-simulation with each DecisionRequirementsDiagramEvaluator it builds counted (`constructed`): what
 * engine-feel-size.test.ts loads in its place for one instance of the package's modules, through a resolve hook, to
 * see that the engine refuses a decision before it builds an evaluator, instead of timing it.
 */
import { DecisionRequirementsDiagramEvaluator as Evaluator } from "@emaarco/dmn-js-simulation";

export * from "@emaarco/dmn-js-simulation";

/** the evaluators built so far */
export const constructed = { count: 0 };

export class DecisionRequirementsDiagramEvaluator extends Evaluator {
  constructor(...args: ConstructorParameters<typeof Evaluator>) {
    super(...args);
    constructed.count++;
  }
}
