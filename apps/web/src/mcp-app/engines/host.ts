/**
 * The host every widget engine mounts into: a `div.engine-host` the
 * composition (core/widget.ts) appends to #canvas for each mount, with the
 * spec's id or class, and removes with the engine. bpmn-js and dmn-js get
 * `#bpmn-io-canvas`, the id lib/bpmn-io-theme.css puts their tokens on; a
 * Miragon renderer gets its scope class, as the SPA's editor host carries it.
 * chrome.css makes the host fill #canvas, so an engine sizes to it exactly as
 * it sized to #canvas. A renderer's destroy removes only its own root, and the
 * superseded freeze (and designIQ local's engine swap) mount the next engine
 * into the same #canvas: the host going with the engine leaves nothing of the
 * old one behind. DOM-light (createElement, append, remove), so the node
 * suite drives it on a fake DOM.
 */

/** what a spec names its engine's host by */
export interface EngineHost {
  id?: string;
  /** beside `engine-host` */
  className?: string;
}

/** the class every engine host carries (chrome.css: it fills #canvas) */
export const ENGINE_HOST_CLASS = "engine-host";

/**
 * Mount `factory` into a fresh host inside `canvas`. The engine's destroy
 * removes the host after the engine's own teardown (also when that throws);
 * a factory that throws leaves no host behind and rethrows.
 */
export function inHost<E extends { destroy(): void }>(
  canvas: HTMLElement,
  host: EngineHost | undefined,
  factory: (el: HTMLElement) => E,
): E {
  const el = document.createElement("div");
  el.className = host?.className ? `${ENGINE_HOST_CLASS} ${host.className}` : ENGINE_HOST_CLASS;
  if (host?.id) el.id = host.id;
  canvas.append(el);
  let engine: E;
  try {
    engine = factory(el);
  } catch (error) {
    el.remove();
    throw error;
  }
  const destroy = engine.destroy;
  engine.destroy = () => {
    try {
      destroy.call(engine);
    } finally {
      el.remove();
    }
  };
  return engine;
}
