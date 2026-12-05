/**
 * The recent designIQ folders (docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders):
 * the content repositories this user's designIQ local processes used, newest first,
 * kept outside every repository as paths only, so that a new conversation can offer
 * them in the start answer and, in the mcpb kind, use the only one (rule e). One list
 * serves both kinds. The file-system adapter (adapters/fs/recents.ts) implements it.
 *
 * A convenience, never a reason to fail a call: no method throws. What cannot be read
 * is no recent folder and is never written over, and a write that fails is one log
 * line.
 */
export interface Recents {
  /** where the list is kept (whereami shows it) */
  readonly file: string;
  /** the recent folders, newest first, each still holding a designiq.yml (a stat decides, nothing is read) */
  list(): string[];
  /** `root`, a canonical content root, becomes the newest */
  remember(root: string): void;
  /** `root` is no recent folder any more */
  forget(root: string): void;
}
