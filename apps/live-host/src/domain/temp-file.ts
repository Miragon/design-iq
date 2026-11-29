/**
 * The name of the temp file replaceFile (application/replace-file.ts) writes
 * beside a file before it renames it over that file.
 *
 * Fixed length: `.designiq-<uuid>.tmp` is 50 bytes whatever the file is called.
 * A name built from the file's own (`.<basename>.<uuid>.tmp`, 42 bytes more than
 * the basename) went past the 255-byte limit of a file name for a model named
 * 214 bytes or more, and every write-through of that model failed with
 * ENAMETOOLONG although the model itself had been created without trouble.
 *
 * Recognisable: a host killed between the write and the rename leaves the temp
 * file behind in the models folder. The workspace removes such leftovers when it
 * is first ensured (repos/workspaces.ts), and the change lists (the overview, the
 * release pool, "Load latest") never show one, so nobody can release it.
 * The older name, `.<basename>.<uuid>.tmp`, is recognised too: a leftover of the
 * board repair that used it goes the same way.
 */

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** a temp file of replaceFile, by its basename: today's name or the older one */
const TEMP_NAME = new RegExp(`^\\.(?:designiq-|.+\\.)${UUID}\\.tmp$`);

/** the temp file name for one write (`uuid`: a fresh crypto.randomUUID()) */
export function replaceTempName(uuid: string): string {
  return `.designiq-${uuid}.tmp`;
}

/** whether the last segment of `path` (`/`-separated, a repo path or a basename)
 *  names a temp file of replaceFile */
export function isReplaceTemp(path: string): boolean {
  return TEMP_NAME.test(path.slice(path.lastIndexOf("/") + 1));
}
