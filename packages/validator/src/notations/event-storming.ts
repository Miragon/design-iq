/**
 * Event Storming (`.storm`): what the reader its canvas opens the file with could not read as
 * written (../dsl.ts), as WARNs `event-storming/parse`. The patterns below sort the reader's
 * messages into kinds: until @miragon/event-storming-dsl 0.5.0 its ParseDiagnostic had no code.
 * The `code` it has since (PARSE_DIAGNOSTIC_CODES; ADR 0011, S0) stays when a message is reworded
 * and will replace them.
 */
import { parseDSLWithDiagnostics as readStormWithDiagnostics } from "@miragon/event-storming-dsl";

import { type DslDiagnostic, type DslReader, readerDiagnostics, readerFindings } from "../dsl.ts";
import type { NotationCheck } from "../finding.ts";

/** the reader of @miragon/event-storming-dsl, the one the canvas opens the file with */
const EVENT_STORMING_READER: DslReader = {
  label: "Event Storming",
  statement: "an Event Storming statement",
  canvas: "board",
  read: (raw: string) => readStormWithDiagnostics(raw).diagnostics,
  kinds: [
    [/^(?:This arrow (?:starts at|points to) “|There's no “)/, "reference"],
    [/^Couldn't read this line\./, "unreadable"],
  ],
};

/** what the reader could not read as written in an Event Storming board, as WARNs */
export const checkEventStorming: NotationCheck = (raw, file) =>
  readerFindings(EVENT_STORMING_READER, raw, "event-storming", file);

/** the same as rule, line and kind (dslDiagnostics) */
export const eventStormingDiagnostics = (raw: string): DslDiagnostic[] =>
  readerDiagnostics(EVENT_STORMING_READER, raw, "event-storming");
