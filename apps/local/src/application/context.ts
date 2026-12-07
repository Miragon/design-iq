/**
 * What every use-case of designIQ local acts on: the content store (a port,
 * injected) and one content repository with its root id. The server resolves the
 * folder (domain/folder.ts FolderState), opens it (ContentStore.open) and hands
 * both in; the use-cases never pick a folder themselves.
 */
import type { ContentRepo, ContentStore } from "../ports/content-store.ts";

export interface RepoContext {
  readonly store: ContentStore;
  readonly repo: ContentRepo;
  /** the root id the widgets get as ContentWire.repo (FolderAnswer.id) */
  readonly id: string;
}
