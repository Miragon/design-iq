/**
 * The Live Host path of the widget lifecycle as a trace: every call it makes
 * into its dependencies (the mounts, the engines, the bridge, the claim, the
 * live upgrade, the chrome port, the extras, onMount) and how each load
 * ended, over scripted sessions that run each branch a load, a save and the
 * superseded freeze take without `notationOf`.
 *
 * `lifecycle-trace.base.json` is this trace recorded on the lifecycle of the
 * commit before designIQ local's one widget (78c396c8); widget-lifecycle
 * pins that today's lifecycle, given the deps the seven Live Host widgets
 * give it, makes the very same calls in the very same order. To record it
 * again, run `liveHostTrace` against that commit's core/lifecycle.ts.
 */
import type { createWidgetLifecycle, LifecycleDeps, LoadedModel, ModelInput } from "../src/mcp-app/core/lifecycle.ts";
import { type FakeEngine, fakeEngine, fakeLive, tick, TIMING } from "./fakes.ts";

const REPO = "acme/models";

type Create = typeof createWidgetLifecycle;

/** a session's record: its calls, `<label>.<method>[args]`, and each load's end */
function recorder(label: string) {
  const log: string[] = [];
  const names = new Map<object, string>();
  const text = (args: unknown[]): string =>
    JSON.stringify(args, (_key, value: unknown) => {
      if (typeof value === "function") return "fn";
      if (value instanceof Error) return `Error: ${value.message}`;
      if (typeof value === "object" && value !== null && names.has(value)) return names.get(value);
      // a wall clock time (savedAt, retryAt) differs per run
      if (typeof value === "number" && value > 1e12) return "time";
      return value;
    });
  /** `target` with every method call recorded under `name` */
  function traced<T extends object>(name: string, target: T): T {
    const proxy = new Proxy(target, {
      get(t, key) {
        const value = Reflect.get(t, key, t) as unknown;
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          log.push(`${label} ${name}.${String(key)}${text(args)}`);
          return (value as (...a: unknown[]) => unknown).apply(t, args);
        };
      },
    });
    names.set(proxy, name);
    return proxy;
  }
  const note = (line: string): void => void log.push(`${label} -- ${line}`);
  async function step(name: string, run: () => Promise<unknown>): Promise<void> {
    note(name);
    try {
      await run();
      note(`${name}: ok`);
    } catch (err) {
      const stage = (err as { stage?: string }).stage;
      note(`${name}: ${(err as Error).name}${stage ? `(${stage})` : ""} ${(err as Error).message}`);
    }
  }
  return { log, traced, note, step };
}

/** one session: the deps a Live Host widget gives the lifecycle, every one traced */
function session(
  create: Create,
  label: string,
  o: { readonly?: boolean; liveHandle?: boolean; mountThrows?: number } = {},
) {
  const r = recorder(label);
  const engines: FakeEngine[] = [];
  let importFails = false;
  let readFails: string | undefined;
  let saves = 0;
  let mounts = 0;
  let superseded: (() => void) | undefined;
  const live = fakeLive({ handle: o.liveHandle ?? false });
  const deps: LifecycleDeps<FakeEngine> = {
    readonly: o.readonly ?? false,
    noun: "model",
    mountEngine: r.traced("deps", {
      mountEngine(readonly: boolean): FakeEngine {
        mounts++;
        if (mounts === o.mountThrows) throw new Error("the engine would not start");
        const engine = fakeEngine({ editable: !readonly, importFails: () => importFails });
        const proxy = r.traced(`engine#${engines.length + 1}`, engine);
        engines.push(proxy);
        return proxy;
      },
    }).mountEngine,
    bridge: r.traced("bridge", {
      async load(input: ModelInput): Promise<LoadedModel> {
        if (readFails) throw new Error(readFails);
        const path = input.path ?? `processes/${input.id ?? "x"}.owm`;
        return { path, content: `text of ${path}`, baseVersion: "b1" };
      },
      async save(doc: { path: string }) {
        saves++;
        return { ok: true as const, path: doc.path, baseVersion: `b${saves + 1}`, warnings: [] };
      },
      saved() {},
    }),
    live: r.traced("live", { tryLive: live.live }).tryLive,
    claim: r.traced("deps", {
      claim(_key: string, onSuperseded: () => void) {
        superseded = onSuperseded;
        return r.traced("claim", { release() {} }).release;
      },
    }).claim,
    chrome: r.traced("chrome", {
      setDocument() {},
      setStatus() {},
      setSync() {},
      setPeers() {},
      toast() {},
      dismissToast() {},
      setDirty() {},
      setSaveButton() {},
      setOpenVisible() {},
      showBanner() {},
      hideBanner() {},
      showState() {},
      setEmpty() {},
    }),
    extras: r.traced("deps", {
      extras: (engine: FakeEngine) =>
        r.traced(`extras(${engines.indexOf(engine) + 1})`, {
          onRead() {},
          onDocument() {},
          onSaved() {},
          destroy() {},
        }),
    }).extras,
    onMount: r.traced("deps", { onMount() {} }).onMount,
    openInDesignIQ: r.traced("open", { available: () => true, run() {} }),
    timing: TIMING,
  };
  const lc = create(deps);
  return {
    ...r,
    lc,
    engines,
    /** the engine on screen fires a user edit */
    edit: () => engines.at(-1)!.fire.dirty(),
    supersede: () => superseded?.(),
    failReads: (message: string | undefined) => void (readFails = message),
    failImports: (fails: boolean) => void (importFails = fails),
  };
}

/** the Live Host sessions, their records concatenated */
export async function liveHostTrace(create: Create): Promise<string[]> {
  const settle = (): Promise<void> => tick(TIMING.autosaveMs * 6);

  // the editor: loads, an autosave, Save now with nothing to save, a failed
  // read and Try again, a failed import and Reload, the superseded flush
  const a = session(create, "editor");
  await a.step("load a", () => a.lc.load({ repo: REPO, id: "a" }));
  a.edit();
  await settle();
  await a.step("save now", () => a.lc.save());
  await a.step("load b by path", () => a.lc.load({ repo: REPO, path: "processes/b.owm" }));
  a.failReads("not found");
  await a.step("load c", () => a.lc.load({ repo: REPO, id: "c" }));
  a.failReads(undefined);
  await a.step("try again", () => a.lc.load(a.lc.lastInput()!));
  a.failImports(true);
  await a.step("load d", () => a.lc.load({ repo: REPO, id: "d" }));
  a.failImports(false);
  await a.step("reload", () => a.lc.reload());
  a.edit();
  a.supersede();
  await settle();
  await a.step("load after superseded", () => a.lc.load({ repo: REPO, id: "e" }));

  // a mount that throws: the next load mounts fresh
  const b = session(create, "mount-throws", { mountThrows: 1 });
  await b.step("load a", () => b.lc.load({ repo: REPO, id: "a" }));
  await b.step("load a again", () => b.lc.load({ repo: REPO, id: "a" }));

  // live: the room binds, a load ends it, the superseded freeze leaves Yjs' state alone
  const c = session(create, "live", { liveHandle: true });
  await c.step("load a", () => c.lc.load({ repo: REPO, id: "a" }));
  c.edit();
  await c.step("load b", () => c.lc.load({ repo: REPO, id: "b" }));
  c.supersede();
  await settle();

  // the read-only boot: a viewer, frozen already when superseded
  const d = session(create, "viewer", { readonly: true });
  await d.step("load a", () => d.lc.load({ repo: REPO, id: "a" }));
  await d.step("reload", () => d.lc.reload());
  d.supersede();
  await settle();

  return [...a.log, ...b.log, ...c.log, ...d.log];
}
