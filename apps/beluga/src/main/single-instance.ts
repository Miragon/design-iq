/**
 * One Beluga per data folder (Electron's single-instance lock is per user data
 * folder): a second start would listen to the same meeting next to the first
 * and could not open the agent's endpoint. It shows the first one's window
 * instead and quits.
 */

/** what the lock needs of Electron's `app` */
export interface InstanceApp {
  requestSingleInstanceLock(): boolean;
  on(event: "second-instance", listener: () => void): unknown;
  quit(): void;
}

/** true when this is the one Beluga; else it quits, and the running one shows its window */
export function claimSingleInstance(app: InstanceApp, show: () => void): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on("second-instance", show);
  return true;
}
