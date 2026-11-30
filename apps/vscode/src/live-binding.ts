/**
 * The M1 sync layer: a two-way binding between an OPEN TextDocument and its
 * room's Y.Text — the pattern the OCT VS Code extension verified.
 *
 *  - local → shared: every document change (typing, the Miragon modeler's
 *    WorkspaceEdits, a paste) is written into the Y.Text at once as a minimal
 *    diff (updateText, sync rule 2) — no waiting for a save; save is a no-op
 *  - shared → local: a remote transaction becomes ONE WorkspaceEdit replacing
 *    the changed middle (diffRegion), so the document keeps following the room
 *    while dirty — the spike relied on VS Code's auto-revert of CLEAN files,
 *    which stops after the first local edit
 *  - the document is kept clean once the Live Host has every change of it: a
 *    live document has no "unsaved" state of its own, the Live Host holds the
 *    working copy, so no save prompts for others' edits. Until the host has
 *    confirmed what was typed (offline, a session refused) it stays unsaved,
 *    so VS Code keeps it at a quit or a reload and asks before it is closed
 *
 * Echo prevention and the race: local pushes carry an origin the observer
 * skips; while an inbound edit is in flight (applyEdit is async), local
 * change events are ignored — they ARE the inbound edit. A keystroke landing
 * in exactly that window shows up as a document version beyond our own edit;
 * the document is then pushed as a whole (minimal diff), so the person's text
 * wins and both sides converge. A remote edit in that same few-ms window can
 * be reverted for the peer — the accepted v1 cost, the web app's y-monaco
 * binding has no such window (Monaco edits are synchronous with Yjs).
 *
 * The room's text never replaces what the person typed and the room does not
 * have (M17). A binding whose session ended under its open document (a
 * sign-out, a new sign-in) or was refused by the host (its end, a right taken
 * away) is HELD: what is typed goes on into that session's document, which no
 * socket carries to the room for now, and the document is no longer saved, so
 * VS Code shows it unsaved. The file system carries an ended session's
 * document into the room's next session (carryInto), or signs a refused one in
 * again, and the binding follows the room (follow). A document that is unsaved
 * when it is bound (a window restored with it) holds text of its own the room
 * cannot merge: the binding starts held and leaves both alone until the person
 * chose (follow with `mine`).
 */
import { diffRegion, updateText } from "@designiq/live-client/text";
import * as vscode from "vscode";
import type * as Y from "yjs";

/** transaction origin of our own pushes — the observer skips them */
const LOCAL = { source: "designiq/vscode" };
const SAVE_DEBOUNCE_MS = 300;

export class LiveBinding implements vscode.Disposable {
  private readonly doc: vscode.TextDocument;
  private text: Y.Text;
  private readonly subscription: vscode.Disposable;
  private readonly observer: (event: Y.YTextEvent, txn: Y.Transaction) => void;
  private applying = false;
  private pendingRemote = false;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  /** held: what is typed goes into `text` only while that text is an ended
   *  session's (hold); while the person has still to choose (a document that
   *  came bound with text of its own), it goes nowhere */
  private state: "live" | "held" | "choosing" = "live";
  /** the session it was held on had changes the host had not confirmed yet */
  private heldPending = false;
  /** whether the Live Host has every change of the room's session (its unsynced count is 0) */
  private readonly confirmed: () => boolean;

  constructor(doc: vscode.TextDocument, ytext: Y.Text, confirmed: () => boolean = () => true) {
    this.doc = doc;
    this.text = ytext;
    this.confirmed = confirmed;
    this.subscription = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document !== this.doc || this.applying || e.contentChanges.length === 0) return;
      this.push();
    });
    this.observer = (_event, txn) => {
      if (txn.origin === LOCAL || this.state !== "live") return;
      void this.pull();
    };
    ytext.observe(this.observer);
    // the document may already differ (opened before the binding attached): a
    // clean one shows what the file system served, so the room's text is newer;
    // an unsaved one holds what the person typed, which the room does not have
    if (doc.getText() !== ytext.toString()) {
      if (doc.isDirty) this.state = "choosing";
      else void this.pull();
    }
  }

  /** the Y.Text the binding writes into: the live room's, or an ended session's while held */
  get ytext(): Y.Text {
    return this.text;
  }

  /** whether the binding follows no room for now: its session ended or was
   *  refused, or the person has still to choose */
  get held(): boolean {
    return this.state !== "live";
  }

  /** whether the document holds text the room does not have yet: a held binding
   *  whose session had unconfirmed changes, or that was typed into since (the
   *  document is unsaved then), or one whose person has still to choose. A held
   *  binding with neither only waits for a sign-in */
  get holdsChanges(): boolean {
    if (this.state === "choosing") return true;
    return this.state === "held" && (this.heldPending || this.doc.isDirty);
  }

  /** whether the person has still to choose between the document's text and the room's */
  get choosing(): boolean {
    return this.state === "choosing";
  }

  /** the room took another history than the one the document's changes were
   *  made on: they cannot be merged, the person chooses (follow with `mine`) */
  choose(): void {
    this.hold();
    this.state = "choosing";
  }

  /** the document as it is now: what the person sees */
  get documentText(): string {
    return this.doc.getText();
  }

  get languageId(): string {
    return this.doc.languageId;
  }

  /**
   * The session of `ytext` ended or was refused while the document stays open:
   * keep writing into its document (the file system carries it into the next
   * session, or signs it in again) and stop saving, so VS Code shows what is
   * typed as unsaved meanwhile. `pending`: the session had changes the host had
   * not confirmed.
   */
  hold(pending = false): void {
    if (this.state === "live") this.state = "held";
    this.heldPending ||= pending;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
  }

  /** the host confirmed every change of the room's session: a document that waited for it is saved */
  settle(): void {
    if (this.state === "live") this.keepClean();
  }

  /**
   * Follow the room's `ytext` (a new session's) from now on. `mine`: the
   * person chose their document over the room's text, which takes it as a
   * minimal diff; else the document takes what the room has that it lacks (a
   * carried document's own changes are in the room by now).
   */
  follow(ytext: Y.Text, mine = false): void {
    if (this.disposed) return;
    if (ytext !== this.text) {
      this.text.unobserve(this.observer);
      this.text = ytext;
      ytext.observe(this.observer);
    }
    this.state = "live";
    this.heldPending = false;
    if (mine) this.push();
    else if (this.doc.getText() !== ytext.toString()) void this.pull();
    else this.keepClean();
  }

  /** local → shared: the whole document as a minimal diff */
  private push(): void {
    if (this.state === "choosing") return;
    updateText(this.text, this.doc.getText(), LOCAL);
    this.keepClean();
  }

  /** shared → local: one replace of the changed middle; loops while remote
   *  changes keep arriving during the apply */
  private async pull(): Promise<void> {
    if (this.applying) {
      this.pendingRemote = true;
      return;
    }
    this.applying = true;
    try {
      for (let round = 0; round < 8 && !this.disposed && this.state === "live"; round++) {
        this.pendingRemote = false;
        const prev = this.doc.getText();
        const next = this.text.toString();
        if (prev === next) break;
        const { start, endPrev, endNext } = diffRegion(prev, next);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(
          this.doc.uri,
          new vscode.Range(this.doc.positionAt(start), this.doc.positionAt(endPrev)),
          next.slice(start, endNext),
        );
        const version = this.doc.version;
        const applied = await vscode.workspace.applyEdit(edit);
        if (!applied) break; // closed or refused — the next remote change retries
        if (this.doc.version > version + 1) {
          // a local edit landed inside the apply window — the person's text
          // wins: push the document as it is now (folds the remote edit in)
          this.applying = false;
          this.push();
          return;
        }
        if (!this.pendingRemote) break;
      }
    } finally {
      this.applying = false;
    }
    this.keepClean();
    if (this.pendingRemote) void this.pull();
  }

  /** a live document does not stay dirty: save (a no-op write) once it settles
   *  and the host has confirmed every change (settle calls again then); a held
   *  one stays unsaved: its changes are not in the room yet */
  private keepClean(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (this.state !== "live") return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      if (this.disposed || this.state !== "live" || !this.doc.isDirty || this.doc.isClosed) return;
      if (this.confirmed()) void this.doc.save();
    }, SAVE_DEBOUNCE_MS);
  }

  dispose(): void {
    this.disposed = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.text.unobserve(this.observer);
    this.subscription.dispose();
  }
}
