/**
 * Canonical form (docs/local-designiq-phase-2.md, 3.3 and E6 (a)): an engine
 * writes its notation's canonical text, which the schema model's serializer
 * gives. A file that was not in that form is normalized by the first write and
 * the report says so in a note; the comparison runs after LF normalization,
 * because a file keeps its line ending on disk (the store) while an engine sees
 * LF. Pure.
 */

/** CRLF to LF */
export const lf = (text: string): string => text.replaceAll("\r\n", "\n");

/** whether `text` is `canonical`, line endings aside */
export const isCanonical = (text: string, canonical: string): boolean => lf(text) === lf(canonical);

/** the note of a write that normalizes a file; `label`: the notation's label ("Context Map") */
export const canonicalNote = (label: string): string =>
  `the file was not in the ${label} format's canonical form; this write normalizes it`;
