/**
 * A packaged Beluga does not start with a switch that would hand it to another
 * program (L44). Its fuses (electron-builder.yml) keep it from running as Node,
 * taking NODE_OPTIONS or inspector flags and loading code from outside its
 * archive. Chromium's own switches stay open to whoever starts it: remote
 * debugging (a DevTools port or pipe that runs code in its window) and the
 * launchers of its helper processes (a program of the caller's, run as
 * Beluga's child). Either would let that program use what Beluga may: the
 * microphone and the system audio its permissions are granted to.
 */

/** Chromium switches that hand a running Beluga to the program that started it */
export const FOREIGN_SWITCHES = [
  "remote-debugging-port",
  "remote-debugging-pipe",
  "remote-debugging-address",
  "renderer-cmd-prefix",
  "gpu-launcher",
  "utility-cmd-prefix",
  "browser-subprocess-path",
  "zygote-cmd-prefix",
] as const;

/** what the check needs of Electron's `app` */
export interface LaunchApp {
  readonly isPackaged: boolean;
  readonly commandLine: { hasSwitch(name: string): boolean };
  exit(code: number): void;
}

/**
 * true when a packaged Beluga was started with one of FOREIGN_SWITCHES: it
 * says so and exits, before Chromium opens a debugging port or starts a
 * helper process. A Beluga run from source keeps them (development, and the
 * e2e tests drive it over remote debugging).
 */
export function refuseForeignSwitches(app: LaunchApp, log: (message: string) => void = console.error): boolean {
  if (!app.isPackaged) return false;
  const found = FOREIGN_SWITCHES.find((name) => app.commandLine.hasSwitch(name));
  if (found === undefined) return false;
  log(
    `Beluga does not start with --${found}: it would let another program into Beluga, and to the microphone and system audio.`,
  );
  app.exit(1);
  return true;
}
