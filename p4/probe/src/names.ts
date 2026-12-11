/**
 * The names designIQ Probe shares between its server, its view and its build:
 * the extension's id and title, its own version (not designIQ's), the view files
 * next to the bundled server and the text both servers' log lines start with.
 */

/** the manifest's `name` and the server's name: installs next to design-iq-local, never over it */
export const PROBE_NAME = "designiq-probe";
export const PROBE_TITLE = "designIQ Probe";
export const PROBE_VERSION = "0.1.0";

/** stderr's prefix */
export const LOG_TAG = "[designiq-probe]";

/** the two views, below server/views of the extension */
export const VIEW_FILES = { small: "view.html", big: "view-big.html" } as const;

/** the open result's `_meta` key that carries the view's key */
export const META_KEY = "designiq-probe/key";

/** a view's key: "pv-" (small view) or "pb-" (big view) and 10 base32 characters */
export const KEY_SOURCE = "p[vb]-[A-Z2-7]{10}";

/** the server's instructions: what the probe is and how the model reads a view */
export const INSTRUCTIONS =
  "designIQ Probe is a test extension that measures how this app shows MCP-App views of a local server. " +
  "probe_open opens a small view and probe_open_big a large one (about 3.4 MB); each answer names the view's key. " +
  "To learn what a view shows, call probe_state with its key. probe_report summarizes everything the probe has " +
  "logged, as plain text for the user to copy. The probe reads and writes nothing but its own log folder.";
