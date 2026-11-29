/**
 * The data of repositories no longer connected (review L39): an uninstalled App,
 * a repository taken off the installation or out of GITLAB_GROUPS. The registry
 * forgets the repository, its checkout under <data dir>/workspaces and its rows in
 * live.db stay. They are never deleted by the Live Host: a lineage with edits holds
 * changes that were never released and are nowhere else, and a repository
 * connected again (an App installed anew after a mistake) goes on with both. The
 * boot names each such repository and what it holds, so an operator can decide;
 * tools/forget-repo.ts removes it (docs/on-prem/README.md, Data & backup).
 * Pure: the lists are parameters.
 */
export interface OrphanedDataInput {
  /** full names of the connected repositories */
  connected: readonly string[];
  /** full names of the repositories that have a checkout */
  checkouts: readonly string[];
  /** the rooms live.db holds a lineage of, and whether it holds edits */
  rooms: ReadonlyArray<{ name: string; edited: boolean }>;
  /** where the checkouts are, for the message */
  workspacesDir: string;
}

interface Held {
  checkout: boolean;
  rooms: number;
  edited: number;
}

/** one log line per repository no longer connected that left data behind */
export function orphanedData(input: OrphanedDataInput): string[] {
  const connected = input.connected.map((name) => name.toLowerCase());
  const under = (room: string, repo: string): boolean => room.toLowerCase().startsWith(`${repo.toLowerCase()}/`);
  const held = new Map<string, Held>();
  for (const checkout of input.checkouts) {
    if (!connected.includes(checkout.toLowerCase())) held.set(checkout, { checkout: true, rooms: 0, edited: 0 });
  }
  for (const room of input.rooms) {
    if (connected.some((repo) => under(room.name, repo))) continue;
    // the repository a room belongs to: the longest checkout left behind it lies in,
    // else its first two segments (owner/repository)
    const repo =
      [...held.keys()].filter((name) => under(room.name, name)).sort((a, b) => b.length - a.length)[0] ??
      room.name.split("/").slice(0, 2).join("/");
    const entry = held.get(repo) ?? { checkout: false, rooms: 0, edited: 0 };
    entry.rooms++;
    if (room.edited) entry.edited++;
    held.set(repo, entry);
  }
  return [...held]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([repo, { checkout, rooms, edited }]) => {
      const parts = [
        ...(edited > 0 ? [`${edited} model history(ies) in live.db with edits that may not be released`] : []),
        ...(rooms > edited ? [`${rooms - edited} other model history(ies) in live.db`] : []),
        ...(checkout ? [`a checkout in ${input.workspacesDir}/${repo}`] : []),
      ];
      return (
        `${repo} is no longer connected, its data stays: ${parts.join(", ")}. ` +
        "Connected again, it goes on with it; to remove it, see tools/forget-repo.ts (docs: on-prem, Data & backup)"
      );
    });
}
