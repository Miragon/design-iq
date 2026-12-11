/**
 * The self-test's stand-in for Claude: a host page that mounts the probe view the
 * way Claude is known to (a srcdoc iframe with sandbox="allow-scripts allow-forms",
 * so an opaque origin) and speaks to it through ext-apps' AppBridge. It has no MCP
 * client of its own: every tools/call of the view goes to the test process
 * (window.hostCallTool, a Playwright binding), which sends it to one of the two
 * server processes, as Claude Desktop may, or refuses it as a host that lets a view
 * call only the tools bound to its own resource would. Messages, model-context
 * updates, display-mode requests and size changes are recorded there too
 * (window.hostRecord). Each mount answers its messages by its own plan (a delay in
 * ms, then resolved, or "decline"), and may hold its tool result back for a while.
 *
 * Bundled by the test (esbuild, an IIFE) and served inline under a CSP without
 * 'unsafe-eval' and without any network source, which the view's srcdoc inherits.
 */
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

interface MountOptions {
  readonly id: string;
  readonly html: string;
  readonly sandbox: string;
  readonly toolInput: Record<string, unknown> | null;
  readonly toolResult: Record<string, unknown>;
  readonly hostContext: Record<string, unknown>;
  /** per message of this mount: ms until it resolves, or "decline"; past the plan: 150 ms */
  readonly messages?: ReadonlyArray<number | "decline">;
  /** ms after the view's initialization before the tool result is sent */
  readonly resultDelayMs?: number;
}

declare global {
  interface Window {
    hostCallTool(mount: string, params: unknown): Promise<unknown>;
    hostRecord(mount: string, kind: string, data: unknown): Promise<void>;
    probeHost: {
      mount(o: MountOptions): Promise<void>;
      unmount(id: string): Promise<void>;
      scrollAway(): void;
      scrollTo(id: string): void;
    };
  }
}

const mounted = new Map<string, { bridge: AppBridge; iframe: HTMLIFrameElement }>();
const spacer = document.createElement("div");
spacer.style.height = "6000px";

window.probeHost = {
  async mount(o) {
    const iframe = document.createElement("iframe");
    iframe.id = o.id;
    iframe.setAttribute("sandbox", o.sandbox);
    iframe.style.width = "760px";
    iframe.style.height = "640px";
    iframe.style.display = "block";
    iframe.srcdoc = o.html;
    document.body.insertBefore(iframe, spacer.isConnected ? spacer : null);
    const win = iframe.contentWindow;
    if (!win) throw new Error("the iframe has no window");
    const bridge = new AppBridge(
      null,
      { name: "probe-test-host", version: "1.0.0" },
      { serverTools: {}, message: { text: {} }, updateModelContext: { text: {} }, logging: {}, openLinks: {} },
      { hostContext: o.hostContext },
    );
    let messages = 0;
    bridge.oncalltool = async (params) => (await window.hostCallTool(o.id, params)) as never;
    bridge.onmessage = async (params) => {
      const plan = o.messages?.[messages++] ?? 150;
      await window.hostRecord(o.id, "message", params);
      if (plan === "decline") throw new Error("the user declined the message");
      await new Promise((r) => setTimeout(r, plan));
      await window.hostRecord(o.id, "message-answered", { afterMs: plan });
      return {};
    };
    bridge.onupdatemodelcontext = async (params) => {
      await window.hostRecord(o.id, "model-context", params);
      return {};
    };
    bridge.onrequestdisplaymode = async ({ mode }) => {
      await window.hostRecord(o.id, "display-mode", { mode });
      setTimeout(() => void bridge.sendHostContextChange({ displayMode: mode }), 0);
      return { mode };
    };
    bridge.onsizechange = (params) => {
      void window.hostRecord(o.id, "size", params);
    };
    bridge.oninitialized = () => {
      void window.hostRecord(o.id, "initialized", {});
      if (o.toolInput) void bridge.sendToolInput({ arguments: o.toolInput });
      const send = (): void => void bridge.sendToolResult(o.toolResult as never);
      if (o.resultDelayMs) setTimeout(send, o.resultDelayMs);
      else send();
    };
    await bridge.connect(new PostMessageTransport(win, win));
    mounted.set(o.id, { bridge, iframe });
  },
  async unmount(id) {
    const m = mounted.get(id);
    if (!m) return;
    mounted.delete(id);
    await Promise.race([m.bridge.teardownResource({}).catch(() => undefined), new Promise((r) => setTimeout(r, 1500))]);
    await m.bridge.close().catch(() => undefined);
    m.iframe.remove();
  },
  /** every view out of the window's view: a tall spacer below them, scrolled to its end */
  scrollAway() {
    if (!spacer.isConnected) document.body.append(spacer);
    window.scrollTo(0, document.documentElement.scrollHeight);
  },
  scrollTo(id) {
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  },
};
