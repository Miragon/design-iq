/**
 * Wardley Map (`.owm`, `.wmap`): what the reader its canvas opens the file with could not read as
 * written (../dsl.ts), as WARNs `wardley/parse`. The patterns below sort the reader's messages
 * into kinds: its ParseDiagnostic is a line, a message and the line's text, without a code. The
 * suite is adding one (ADR 0011, S0), and it will replace them.
 */
import { parseDSLWithDiagnostics as readWardleyWithDiagnostics } from "@miragon/wardley-dsl";

import { type DslDiagnostic, type DslReader, readerDiagnostics, readerFindings } from "../dsl.ts";
import type { NotationCheck } from "../finding.ts";

/** the reader of @miragon/wardley-dsl, the one the canvas opens the file with */
const WARDLEY_READER: DslReader = {
  label: "Wardley Map",
  statement: "a Wardley Map statement",
  canvas: "map",
  read: (raw: string) => readWardleyWithDiagnostics(raw).diagnostics,
  kinds: [
    [/^Duplicate name "/, "duplicate"],
    [/^(?:Link:|[a-z]+: component) "[\s\S]*" not found/, "reference"],
    [/^(?:Line not understood|Unknown statement ")/, "unreadable"],
  ],
};

/** what the reader could not read as written in a Wardley Map, as WARNs */
export const checkWardley: NotationCheck = (raw, file) => readerFindings(WARDLEY_READER, raw, "wardley", file);

/** the same as rule, line and kind (dslDiagnostics) */
export const wardleyDiagnostics = (raw: string): DslDiagnostic[] => readerDiagnostics(WARDLEY_READER, raw, "wardley");
