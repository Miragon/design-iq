/**
 * The menu host a renderer's menu content gets in the widget (the Miragon
 * renderers' menus, notations/bpmn-io-menu.ts for bpmn-js and dmn-js): the
 * chrome's MenuHost plus the mount's root and whether it is read-only. Its own
 * module, so the BPMN and DMN engines take it without the Miragon engine.
 */
import type { MiragonMenuHost } from "../../notations/miragon/spec.ts";
import type { MenuHost } from "../core/engine.ts";

/** the dialogs live in the mount's own host, so they go with it; the
 *  trigger is read when a dialog closes, never copied. The widget has no
 *  source view: its canvas is on screen whenever the menu is, so a popover
 *  that previews on it opens at once */
export function menuHostIn(host: MenuHost, root: HTMLElement, readOnly: boolean): MiragonMenuHost {
  return {
    get trigger() {
      return host.trigger;
    },
    fileStem: () => host.fileStem(),
    download: (build) => host.download(build),
    root,
    readOnly,
    revealCanvas: () => Promise.resolve(),
  };
}
