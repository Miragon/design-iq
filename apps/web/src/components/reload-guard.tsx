/**
 * The reload for a new version of the app (lib/new-version.ts reloadApp)
 * waited for the changes the editors hold, and some still have not reached
 * the Live Host: it asks with the app's own question, as leaving the editor
 * and signing out do (UnsavedChangesDialog), instead of the browser's generic
 * one. It opens on Stay, which keeps the page and the offer; Reload anyway
 * drops the changes. Mounted once beside the router (main.tsx).
 */
import { useSyncExternalStore } from "react";

import { UnsavedChangesDialog } from "@/components/leave-guard";
import { reloadQuestion } from "@/lib/new-version";

export function ReloadGuard() {
  const answer = useSyncExternalStore(reloadQuestion.subscribe, reloadQuestion.current);
  if (!answer) return null;
  return (
    <UnsavedChangesDialog
      title="Reload with unsaved changes?"
      consequence="If you reload now, they are lost."
      leave="Reload anyway"
      onStay={() => answer(false)}
      onLeave={() => answer(true)}
    />
  );
}
