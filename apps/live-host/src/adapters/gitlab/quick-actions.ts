/**
 * GitLab's quick actions in what designIQ writes to a GitLab. GitLab runs every quick
 * action it documents (`/merge`, `/approve`, `/close`, `/assign`, `/label`,
 * `/target_branch`, `/move`, `/clone`, `/promote`, `/copy_metadata`, `/relate`, `/spend`,
 * of CE and EE alike) that it finds in a merge request's or an issue's description,
 * when it is created or edited, and in a note, through the API too, with the rights
 * of the token that sends it: the platform's bot, never the person's. Titles, labels
 * and commit messages run none (a real GitLab 19.6 kept `/label` and `/assign` lines
 * of a title as text).
 *
 * What runs (Gitlab::QuickActions::Extractor, GitLab 19.6): a line of a top-level
 * paragraph, as Markdown reads the text with its carriage returns dropped, that starts
 * with `/` and a command's name outside an inline code span. A line that starts with
 * anything else runs nothing. So every line whose first character after its blanks is
 * `/` gets a word joiner (U+2060) right before the `/`, wherever it stands: it shows
 * nothing and takes no room, so the text reads as written, in a list, a table or a code
 * block too. A space before the line was not enough: Markdown takes the blanks off a
 * paragraph's line, and GitLab's rich text editor saves the line as Markdown showed it,
 * without them, so a person who saved the issue there ran the `/label` it held (a real
 * GitLab 19.6; a word joiner stays where it is). Which lines GitLab reads as a paragraph
 * is never guessed: a fence closed by a longer or an indented line, a ``` inside an
 * HTML block or a `~~~` block, a lone carriage return each fooled a guess (review).
 */

/** the escape: invisible, no blank to Markdown or to GitLab, kept by its rich text editor */
const WORD_JOINER = "\u2060";

/** `text` with GitLab's line ends: it drops every carriage return before it looks for
 *  quick actions, so a lone `\r` ends no line here and starts one there */
export const lineFeeds = (text: string): string => text.replace(/\r\n?/g, "\n");

/** where a line's `/` stands when nothing but blanks come before it, else -1 */
function leadingSlash(line: string): number {
  let i = 0;
  while (line[i] === " " || line[i] === "\t") i++;
  return line[i] === "/" ? i : -1;
}

/** `text` with no line GitLab could run as a quick action, now or once a person saves
 *  it from GitLab's rich text editor: a word joiner before every line's leading `/` */
export function escapeQuickActions(text: string): string {
  return lineFeeds(text)
    .split("\n")
    .map((line) => {
      const at = leadingSlash(line);
      return at === -1 ? line : `${line.slice(0, at)}${WORD_JOINER}${line.slice(at)}`;
    })
    .join("\n");
}

/** what escapeQuickActions escaped, as the person wrote it: every word joiner before a
 *  `/` goes again, also one inside a line (GitLab's rich text editor saves a paragraph's
 *  lines as one, an escaped line joined to the line before it), and one of the person's
 *  own there with it */
export function unescapeQuickActions(text: string): string {
  return text.replaceAll(`${WORD_JOINER}/`, "/");
}
