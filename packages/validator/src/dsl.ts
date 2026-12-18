/**
 * The frame the text DSLs' readers run in (src/notations/wardley.ts, event-storming.ts): what
 * the reader a canvas opens the file with could not read as written, as rule, line and kind, and
 * as WARNs with a fixed sentence each, never the reader's words, which quote the source. Each
 * notation's module brings its reader and the patterns that sort the reader's messages into kinds.
 */
import type { Finding } from "./finding.ts";

/** what a DSL reader's finding is about: its message is a fixed sentence per kind, since
 *  the reader's own words quote the source line */
export type DslDiagnosticKind = "unreadable" | "reference" | "duplicate" | "other";

/** one finding of a text DSL's own reader (Wardley Map, Event Storming), without its words */
export interface DslDiagnostic {
  /** `<notation>/parse` */
  ruleId: string;
  /** 1-based; 0 when the reader refused the whole text */
  line: number;
  kind: DslDiagnosticKind;
}

/** a text DSL's reader, as its notation's module brings it, and the words its WARNs use */
export interface DslReader {
  /** "Wardley Map": the reader's name in a message */
  label: string;
  /** what a line that is not read is not ("a Wardley Map statement") */
  statement: string;
  /** what holds the elements ("map") */
  canvas: string;
  read: (raw: string) => ReadonlyArray<{ line: number; message: string }>;
  /** the reader's messages by kind, matched at their start (the quoted source comes later);
   *  any other message is "other". The DSLs are pinned exactly, and test/dsl-parse.test.ts
   *  holds these patterns against their messages, so a bump that rewords one fails there */
  kinds: ReadonlyArray<readonly [RegExp, DslDiagnosticKind]>;
}

/**
 * What `reader` could not read as written in `raw`, as rule (`<notation>/parse`), line and kind:
 * never its words, which quote the source. A reader that throws gives one diagnostic at line 0.
 */
export function readerDiagnostics(reader: DslReader, raw: string, notation: string): DslDiagnostic[] {
  const ruleId = `${notation}/parse`;
  let found: ReadonlyArray<{ line: number; message: string }>;
  try {
    found = reader.read(raw);
  } catch {
    return [{ ruleId, line: 0, kind: "unreadable" }];
  }
  return found.map(({ line, message }) => ({
    ruleId,
    line,
    kind: reader.kinds.find(([pattern]) => pattern.test(message))?.[1] ?? "other",
  }));
}

/** the WARNs one file's DSL findings report at most; the rest is one more WARN that counts them */
const DSL_FINDINGS_CAP = 25;

/** a DSL reader's findings as WARNs: one per line and kind, in line order, a fixed sentence each */
export function readerFindings(reader: DslReader, raw: string, notation: string, file: string): Finding[] {
  const sentence: Record<DslDiagnosticKind, string> = {
    unreadable: `not read as ${reader.statement}: the modeler does not draw it`,
    reference: `names an element that is not on the ${reader.canvas}: the modeler does not draw it`,
    duplicate: `repeats a name used earlier on the ${reader.canvas}: the reader renamed this element, and links bind to the first one`,
    other: "part of this line is not read as written",
  };
  const seen = new Set<string>();
  const unique: DslDiagnostic[] = [];
  for (const d of readerDiagnostics(reader, raw, notation).sort((a, b) => a.line - b.line)) {
    const key = `${d.line}:${d.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(d);
  }
  const findings = unique.slice(0, DSL_FINDINGS_CAP).map((d): Finding => ({
    severity: "WARN",
    ruleId: d.ruleId,
    file,
    message:
      d.line === 0
        ? `the ${reader.label} reader could not read this file: the modeler cannot open it`
        : `line ${d.line}: ${sentence[d.kind]}`,
  }));
  const rest = unique.length - findings.length;
  if (rest > 0) {
    findings.push({
      severity: "WARN",
      ruleId: `${notation}/parse`,
      file,
      message: `${rest} more line(s) the ${reader.label} reader did not read as written`,
    });
  }
  return findings;
}
