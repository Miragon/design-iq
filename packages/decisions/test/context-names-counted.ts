/**
 * ContextNames with each index it builds recorded (`indexed`: how many names it was given): what
 * suite-setup.test.ts loads in its place for one instance of the package, through a resolve hook, to count the
 * indexes a suite builds instead of timing them.
 */
import { ContextNames as Indexed } from "../context-names.ts";

/** the names of each index built, in order */
export const indexed: number[] = [];

export class ContextNames extends Indexed {
  constructor(names: Iterable<string>, longest?: number) {
    const list = [...names];
    super(list, longest);
    indexed.push(list.length);
  }
}
