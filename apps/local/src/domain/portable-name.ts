/**
 * The names a repository cannot hold once it is checked out on Windows
 * (docs/local-designiq-design.md#path-gate): the characters < > : " | ? * and
 * control characters, a name ending in a dot or a space (Windows drops them, so two
 * names would meet), and the device names CON, PRN, AUX, NUL, COM1 to COM9 and LPT1
 * to LPT9, COM¹ to COM³ and LPT¹ to LPT³ (Microsoft's naming rules: Windows reads
 * the ISO 8859-1 superscript digits as digits) and the console's CONIN$ and CONOUT$
 * (Git for Windows keeps them out of a checkout too), in any case and with any
 * extension. The path gate refuses them for a create on every platform, so a
 * repository made on macOS or Linux stays portable; a file that exists already is
 * read and written as before.
 */

/** what is wrong with one segment of a path */
export type NotPortable =
  | { readonly segment: string; readonly rule: "character" | "control-character"; readonly character: string }
  | { readonly segment: string; readonly rule: "trailing-dot-or-space" }
  | { readonly segment: string; readonly rule: "device-name"; readonly device: string };

const WINDOWS_CHARACTERS = /[<>:"|?*]/;
// eslint-disable-next-line no-control-regex -- the control characters are what this finds
const CONTROL_CHARACTERS = /[\u0000-\u001f]/;
const DEVICE_NAMES = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/i;

/** the first segment of a "/"-separated path that Windows cannot hold, or undefined */
export function notPortable(path: string): NotPortable | undefined {
  for (const segment of path.split("/")) {
    const character = WINDOWS_CHARACTERS.exec(segment)?.[0];
    if (character !== undefined) return { segment, rule: "character", character };
    const control = CONTROL_CHARACTERS.exec(segment)?.[0];
    if (control !== undefined) return { segment, rule: "control-character", character: control };
    if (segment.endsWith(".") || segment.endsWith(" ")) return { segment, rule: "trailing-dot-or-space" };
    // Windows reads "CON.bpmn" and "CON .bpmn" as the device too
    const stem = (segment.split(".")[0] ?? "").trimEnd();
    if (DEVICE_NAMES.test(stem)) return { segment, rule: "device-name", device: stem.toUpperCase() };
  }
  return undefined;
}

const ALLOWED = '(< > : " | ? * and control characters)';

/** the refusal's sentence after "Refused: <path> cannot be created: " */
export function notPortableReason(found: NotPortable): string {
  const name = `the name ${JSON.stringify(found.segment)}`;
  switch (found.rule) {
    case "character":
      return `${name} contains ${JSON.stringify(found.character)}, which Windows does not allow in a file or folder name ${ALLOWED}.`;
    case "control-character":
      return `${name} contains a control character, which Windows does not allow in a file or folder name ${ALLOWED}.`;
    case "trailing-dot-or-space":
      return `${name} ends in a dot or a space, which Windows drops from a file or folder name.`;
    case "device-name":
      return (
        `${name} is the device name ${found.device}, which Windows reserves with any extension ` +
        "(CON, PRN, AUX, NUL, CONIN$, CONOUT$, COM1 to COM9, LPT1 to LPT9, and COM and LPT with ¹, ² or ³)."
      );
  }
}
