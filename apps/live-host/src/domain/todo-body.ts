/**
 * The text of a todo in a tracker, the same in every one (GitHub and GitLab issue
 * bodies are Markdown): the anchor block, the author's text, a 📍 deep link per
 * anchored element and the attribution line, and the way each is read back. Pure:
 * the trackers (adapters/github/issues.ts, adapters/gitlab/issues.ts) store and
 * fetch it.
 */
import { modelDeepLink } from "@designiq/contracts/deep-link";
import {
  anchorModel,
  anchorsModel,
  encodeAnchor,
  parseAnchor,
  replaceAnchor,
  stripAnchor,
  type TodoAnchor,
  type TodoModelRef,
} from "@designiq/contracts/todo-anchor";

/** what a todo's text is made of (ports/issue-tracker.ts TodoInput has it) */
export interface TodoText {
  body: string;
  anchor: TodoAnchor;
  /** the human author as the repository's git host knows them (a GitLab username may
   *  hold `.` and `_`) */
  author: string;
}

/** attribution line appended to every created issue (items are bot-authored) */
export const attributionLine = (author: string): string => `_Created from the designIQ live model by @${author}_`;

/**
 * Reads the attribution in BOTH product spellings — "designIQ", which
 * attributionLine writes, and the legacy one every host before the rename
 * wrote. The legacy alternative stays for good — those bodies are stored in
 * customer trackers and are never rewritten. Only the new name matches
 * case-insensitively (`(?i:…)` scopes the flag to it): a line re-cased by hand
 * must not lose its author, while the legacy spelling and the rest of the
 * sentence keep matching exactly as they always did. A login is GitHub's (letters,
 * digits, `-`) or GitLab's, which may hold `.` and `_` as well (`max.mustermann`,
 * `max_mustermann`); the line's closing `_` ends it.
 */
const ATTRIBUTION_RE = /_Created from the (?:bpmiq|(?i:designiq)) live model by @([A-Za-z0-9_.-]+)_/; // legacy-name-ok: stored in customer trackers

/** attribution comment posted before closing (the close itself is bot-authored) */
export const closeAttributionLine = (closedBy: string): string =>
  `_Closed from the designIQ live model by @${closedBy}_`;

/** every attribution line of `body`; todoBody writes its own LAST, after the author's text */
const ATTRIBUTIONS = new RegExp(ATTRIBUTION_RE.source, "g");

/** where the platform's attribution line starts in `body`: the last one (the author's
 *  own text may carry a line that reads like one), -1 for none */
function attributionAt(body: string): { index: number; length: number; login: string } | undefined {
  let last: RegExpExecArray | undefined;
  for (const match of body.matchAll(ATTRIBUTIONS)) last = match;
  return last ? { index: last.index, length: last[0].length, login: last[1]! } : undefined;
}

/** parse the platform author back out of an issue body (null: created by hand). The
 *  last attribution counts: a line in the author's text that reads like one is the
 *  author's text, never who filed it (review L69, L76) */
export function parseAuthor(body: string): string | null {
  return attributionAt(body)?.login ?? null;
}

/** where a line ends for a multiline `^`/`$`: the line terminators */
const LINE_BREAK = /(\r\n?|[\n\u2028\u2029])/;

/** how a deep-link line starts: as todoBody writes it, and as GitLab's rich text editor
 *  saves it again (the emoji as its shortcode) */
const DEEP_LINK_STARTS = ["📍 [", ":round_pushpin: ["] as const;

/**
 * Whether `line` is one 📍 deep-link line as todoBody writes it (below): the
 * line /^📍 \[.*\]\(.*\)$/ reads, greedy on purpose (the link text carries
 * the RAW element name, which may contain `]`, and encodeURIComponent leaves
 * parentheses in the URL unescaped). As a pattern over the whole body it took
 * quadratic time on a line of many `](` without a closing `)`: an issue body is
 * anyone's text, up to 65 536 characters, read at every todo listing (review M58).
 */
const isDeepLinkLine = (line: string): boolean => {
  // GitLab's rich text editor writes the 📍 back as its shortcode
  const start = DEEP_LINK_STARTS.find((prefix) => line.startsWith(prefix));
  if (!start || !line.endsWith(")")) return false;
  const close = line.indexOf("](", start.length);
  return close !== -1 && close <= line.length - 3;
};

/** `body` without its deep-link lines (their text only: the line breaks stay, as the pattern left them) */
export function stripDeepLinks(body: string): string {
  return body
    .split(LINE_BREAK)
    .map((part, i) => (i % 2 === 0 && isDeepLinkLine(part) ? "" : part))
    .join("");
}

/** the AUTHOR's text: the stored body minus everything todoBody added around it
 *  (anchor block, element deep links, attribution). A hand-filed issue carries
 *  none of that and comes back whole. */
export function parseBody(body: string): string {
  const text = stripDeepLinks(stripAnchor(body));
  // only the platform's own (last) attribution goes; one the author wrote stays text
  const own = attributionAt(text);
  const withoutOwn = own ? text.slice(0, own.index) + text.slice(own.index + own.length) : text;
  return withoutOwn.replace(/\n{3,}/g, "\n\n").trim();
}

/** where a todo's deep links point: the web app served at the live host's public URL */
export interface DeepLinkTarget {
  /** the live host's public origin (PUBLIC_URL in server.ts), no trailing slash needed */
  publicUrl: string;
  repoFullName: string;
}

/** the link of one anchored element into the web app's editor of its model —
 * the URL shape is the shared @designiq/contracts/deep-link builder (the
 * widget button and the open_modeler result build the very same links) */
const elementLink = (target: DeepLinkTarget, model: TodoModelRef, file: string | null, elementId: string): string =>
  modelDeepLink(target.publicUrl, target.repoFullName, { ...model, file }, elementId);

/** one 📍 line per anchored element */
function deepLinkLines(anchor: TodoAnchor, target: DeepLinkTarget): string {
  return anchor.elements
    .map((el) => `📍 [${el.name ?? el.id}](${elementLink(target, anchorModel(anchor), anchor.file, el.id)})`)
    .join("\n");
}

/** anchor block + author text + element deep links + attribution, blank-line separated */
export function todoBody<T extends TodoText>(input: T, deepLink?: DeepLinkTarget): string {
  return [
    encodeAnchor(input.anchor),
    input.body.trim(),
    deepLink ? deepLinkLines(input.anchor, deepLink) : "",
    attributionLine(input.author),
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");
}

/**
 * The body of a todo re-anchored from model `from` to `to` (#208): the
 * anchor block names the new model id and file, the element deep links point
 * at the renamed model — every other byte (the author's text, human edits
 * made on GitHub, the attribution) stays as it is. A body whose anchor names
 * another model (or none — filed by hand) comes back unchanged.
 */
export function retargetBody(
  body: string,
  from: TodoModelRef,
  to: { model: string; file: string },
  deepLink?: DeepLinkTarget,
): string {
  const anchor = parseAnchor(body);
  if (!anchor || !anchorsModel(anchor, from)) return body;
  let out = replaceAnchor(body, { ...anchor, model: to.model, file: to.file });
  if (deepLink) {
    const renamed = { notation: from.notation, id: to.model };
    for (const el of anchor.elements) {
      const before = elementLink(deepLink, from, anchor.file, el.id);
      out = out.split(`(${before})`).join(`(${elementLink(deepLink, renamed, to.file, el.id)})`);
    }
  }
  return out;
}
