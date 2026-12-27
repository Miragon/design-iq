/**
 * designiq.presence.shareSelection as the person set it, pure (no vscode API)
 * so the decision is unit-tested (src/test/unit/share-setting.test.ts);
 * extension.ts reads the configuration.
 */

/**
 * Whether the person shares their selection: the default while they set
 * nothing, else only for exactly true. VS Code hands out a value of the wrong
 * type as it stands in settings.json ("false", 0), and whoever wrote one there
 * meant to change the default, which is on.
 *
 * `user` is what configuration.inspect() reports, so no workspace value can
 * switch sharing on over the person's own. A null in settings.json reads as
 * "not set" there; only `effective`, configuration.get(), shows it.
 */
export function sharesSelection(user: { globalValue?: unknown } | undefined, effective: unknown): boolean {
  return (user?.globalValue === undefined ? effective : user.globalValue) === true;
}
