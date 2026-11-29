/**
 * What VS Code tells about the Live Host's store of a room (@designiq/contracts/live
 * StoreNotice): VS Code keeps a live document clean, so a store that fails would
 * otherwise read as saved. Pure (no vscode API), unit-tested in
 * src/test/unit/store-state.test.ts.
 *
 * The host tells a room's sessions when its store starts failing, when the reason
 * changes, to a session that joins while it fails, and once a store worked. A
 * session that lost its connection no longer knows (`forget`): the host may have
 * stored the room meanwhile, or given its change up at a restart, and it tells the
 * session anew after the rejoin. A failure is told once while the session knows of
 * it, and again when it gets worse or better: live.db has the change after all, or
 * it no longer has it.
 */
import type { StoreNotice } from "@designiq/contracts/live";

import { plainText } from "./notice-text.ts";

export interface StoreStateMessage {
  level: "warning" | "info";
  text: string;
}

export class StoreStateNotices {
  /** per room told of a failure: whether live.db has the change (only its file lacks it) */
  private readonly told = new Map<string, boolean>();

  /** what to tell for the host's notice about `room`, if anything */
  heard(room: string, notice: StoreNotice): StoreStateMessage | undefined {
    const file = room.split("/").pop() ?? room;
    if (notice.stored) {
      if (!this.told.delete(room)) return undefined;
      return { level: "info", text: plainText(`designIQ: ${file} is stored again.`) };
    }
    const inLiveDb = notice.inLiveDb === true;
    if (this.told.get(room) === inLiveDb) return undefined;
    this.told.set(room, inLiveDb);
    const why = notice.reason ? ` (${notice.reason})` : "";
    return {
      level: "warning",
      text: plainText(
        inLiveDb
          ? `designIQ: the Live Host stored your changes to ${file} but could not write them to its file${why}. It keeps trying.`
          : `designIQ: the Live Host could not store your latest changes to ${file}${why}. It keeps them in memory and keeps trying; keep ${file} open until it says it is stored again.`,
      ),
    };
  }

  /** the room's session lost its connection or closed: what the host stored is
   *  unknown until it says so again */
  forget(room: string): void {
    this.told.delete(room);
  }
}
