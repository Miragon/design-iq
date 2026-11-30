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
 * anything else runs nothing. So every line that starts with `/` gets a space before
 * it, wherever it stands: Markdown shows a paragraph's line without that space, so the
 * text reads as written, in a list or a table too. A code block shows it, unless its
 * fence is indented by a space as well (domain/inert-markdown.ts). Which lines GitLab
 * reads as a paragraph is never guessed: a fence closed by a longer or an indented
 * line, a ``` inside an HTML block or a `~~~` block, a lone carriage return each fooled
 * a guess (review).
 */

/** `text` with GitLab's line ends: it drops every carriage return before it looks for
 *  quick actions, so a lone `\r` ends no line here and starts one there */
export const lineFeeds = (text: string): string => text.replace(/\r\n?/g, "\n");

/** `text` with no line GitLab could run as a quick action: a space before every line
 *  that starts with `/`, which Markdown shows as the line itself */
export function escapeQuickActions(text: string): string {
  return lineFeeds(text)
    .split("\n")
    .map((line) => (line.startsWith("/") ? ` ${line}` : line))
    .join("\n");
}

/** what escapeQuickActions escaped, as the person wrote it (a line of their own that
 *  started with ` /` comes back as `/`, which Markdown shows alike) */
export function unescapeQuickActions(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.startsWith(" /") ? line.slice(1) : line))
    .join("\n");
}
