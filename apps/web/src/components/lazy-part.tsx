/**
 * A part of the editor that loads its own chunk (a notation's side panel, the
 * diagram diff): nothing shows while the chunk loads, and when it cannot load
 * (a deploy since the tab opened, the network) the part is left out and the
 * notice of lib/new-version.ts says why and offers the reload. Before, the
 * failed import reached the route's boundary, which took the whole editor down
 * with its live session (review M67). Any other error goes on to the boundary
 * above, as before.
 */
import { Component, type ReactNode, Suspense } from "react";

import { isChunkLoadError } from "@/lib/app-version";
import { chunkFailed } from "@/lib/new-version";

interface Props {
  /** names the part in the notice ("The Checks panel") */
  part: string;
  /** what works without it, for the notice */
  meanwhile?: string;
  /** the part could not load (the diff dialog shows its text view instead) */
  onFailed?: () => void;
  children: ReactNode;
}

export class LazyPart extends Component<Props, { error: unknown }> {
  override state: { error: unknown } = { error: undefined };

  static getDerivedStateFromError(error: unknown): { error: unknown } {
    return { error };
  }

  override componentDidCatch(error: unknown): void {
    if (!isChunkLoadError(error)) return;
    chunkFailed(this.props.part, this.props.meanwhile);
    this.props.onFailed?.();
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (error === undefined) return <Suspense fallback={null}>{this.props.children}</Suspense>;
    // not a chunk: the boundary above handles it as before
    if (!isChunkLoadError(error)) throw error;
    return null;
  }
}
