/**
 * Bytes are kept (docs/local-designiq-design.md#bytes-are-kept): a save rewrites
 * only what someone edited. A file whose bytes do not survive bytes to UTF-8 to
 * bytes (Windows-1252, Latin-1, broken UTF-8) is refused, since saving its decoded
 * text would change bytes nobody touched. A byte order mark and CRLF line ends
 * survive: Node keeps U+FEFF and "\r" in the decoded text, so an unedited save
 * writes them back. The other checks of the section live where they apply: the
 * read-only flag and hard links in the path gate (path-gate.ts), the file's mode
 * in replaceFile's exactMode, a symlink inside the models folder in the gate
 * (the real file is replaced, the link stays a link).
 */
import { Refusal } from "../../domain/refusal.ts";

/** whether `bytes` survive a decode to UTF-8 and an encode back unchanged */
export function roundTrips(bytes: Uint8Array): boolean {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Buffer.from(buffer.toString("utf8"), "utf8").equals(buffer);
}

/** the refusal of a save over a file whose bytes are not UTF-8, or undefined */
export function bytesKeptRefusal(path: string, bytes: Uint8Array): Refusal | undefined {
  return roundTrips(bytes)
    ? undefined
    : new Refusal(
        "content/not-utf8",
        `Refused: ${path} is not UTF-8 text; saving it would change bytes nobody edited. Convert it to UTF-8 first.`,
      );
}
