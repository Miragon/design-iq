/**
 * designIQ's rule for the files a board names (ModelFiles of @miragon/board-operations): a file is of
 * the registered notation its extension says, its stem is the model's id. A board's reading
 * (extract.ts, the validator's board module) and the Board engine (@designiq/model-engines,
 * src/engines.ts) are handed this one rule. A Markdown document is a model of designIQ's a board
 * cannot show.
 */
import type { ModelFiles } from "@miragon/board-operations/reading";

import { byExtension, modelStem } from "./index.ts";

export const MODEL_FILES: ModelFiles = {
  modelAt: (path) => {
    const notation = byExtension(path)?.id;
    if (notation === undefined) return undefined;
    const model = { notation, id: modelStem(path) };
    return notation === "markdown" ? { ...model, unshown: "a Markdown document" } : model;
  },
};
