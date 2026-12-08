/**
 * What every use-case of designIQ local acts on: the content store (a port,
 * injected) and one content repository with its root id. The server resolves the
 * folder (domain/folder.ts FolderState), opens it (ContentStore.open) and hands
 * both in; the use-cases never pick a folder themselves. The server also hands in
 * where a large text's outline ids are read (outline-ids.ts): off its thread.
 */
import type { ContentRepo, ContentStore } from "../ports/content-store.ts";
import type { DecisionReader } from "../ports/decision-reader.ts";
import type { IdsReader } from "./outline-ids.ts";

export interface RepoContext {
  readonly store: ContentStore;
  readonly repo: ContentRepo;
  /** the root id the widgets get as ContentWire.repo (FolderAnswer.id) */
  readonly id: string;
  /** where a text's outline ids are read (outline-ids.ts idsReader); every text on this thread without one */
  readonly ids?: IdsReader;
  /** where a stored decision is read (a port, injected: the change worker); on the calling thread without one */
  readonly decisions?: DecisionReader;
}
