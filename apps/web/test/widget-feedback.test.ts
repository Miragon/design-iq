/**
 * The feedback surfaces as data (src/mcp-app/core/feedback.ts): how long a
 * toast stays and who speaks it, keyed replace and which toasts the lane
 * shows (planLane: the count, the room, who waits and who leaves), where a
 * leaving toast fades (out of the flow), the timer
 * that pauses while a toast is read, the decision card's fixed copy, and the
 * §5.3 state cards — copy, role and their at most two actions.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  askToast,
  decisionAnnouncement,
  elsewhereDetail,
  isUrlDetail,
  laneAdmit,
  laterLabel,
  leavingBottom,
  noInputStatus,
  pausableTimer,
  planLane,
  stateActionPlan,
  type StateCardKind,
  stateCopy,
  type TimerDeps,
  TOAST_SHOW,
  TOAST_SHOW_CARD,
  toastAnnouncement,
  toastLifetime,
} from "../src/mcp-app/core/feedback.ts";

test("toast lifetime: success/info 2.8 s, warning/danger 5 s — and never with an action (WCAG 2.2.1)", () => {
  assert.equal(toastLifetime({ tone: "success" }), 2800);
  assert.equal(toastLifetime({ tone: "info" }), 2800);
  assert.equal(toastLifetime({ tone: "warning" }), 5000);
  assert.equal(toastLifetime({ tone: "danger" }), 5000);
  const run = (): void => {};
  for (const tone of ["success", "info", "warning", "danger"] as const) {
    assert.equal(toastLifetime({ tone, action: { label: "Retry now", run } }), null, `${tone} + action stays`);
  }
});

test("toast speech: danger is assertive, the rest polite; the detail joins the title", () => {
  assert.deepEqual(toastAnnouncement({ tone: "success", title: "Saved" }), { text: "Saved", assertive: false });
  assert.deepEqual(
    toastAnnouncement({ tone: "danger", title: "Autosave failed", detail: "upstream unavailable. Your edits stay." }),
    { text: "Autosave failed. upstream unavailable. Your edits stay.", assertive: true },
  );
  assert.equal(
    toastAnnouncement({ tone: "warning", title: "Saved with 1 warning", detail: "  " }).text,
    "Saved with 1 warning",
  );
});

test("a bare URL detail is set in mono (the blocked link), prose never", () => {
  assert.equal(isUrlDetail("https://designiq.example/r/Miragon/design-iq/f/processes/a.bpmn"), true);
  assert.equal(isUrlDetail("Open the model in designIQ and fix it there."), false);
  assert.equal(isUrlDetail("see https://x.example for more"), false);
  assert.equal(isUrlDetail(undefined), false);
});

test("lane: newest last, a same-key toast replaces its predecessor (how many show is planLane's)", () => {
  type T = { id: number; key?: string };
  let lane: T[] = [];
  const admit = (t: T): T[] => {
    const r = laneAdmit(lane, t);
    lane = r.lane;
    return r.removed;
  };
  assert.deepEqual(admit({ id: 1 }), []);
  assert.deepEqual(admit({ id: 2, key: "save-failed" }), []);
  assert.deepEqual(admit({ id: 3 }), []);
  assert.deepEqual(admit({ id: 4 }), [], "nothing is cut here — planLane decides who shows");
  assert.deepEqual(
    lane.map((t) => t.id),
    [1, 2, 3, 4],
  );
  // a keyed repeat replaces its predecessor — the newest goes last
  assert.deepEqual(
    admit({ id: 5, key: "save-failed" }).map((t) => t.id),
    [2],
  );
  assert.deepEqual(
    lane.map((t) => t.id),
    [1, 3, 4, 5],
  );
  // unkeyed toasts never replace each other
  assert.equal(laneAdmit<T>([{ id: 1 }], { id: 2 }).removed.length, 0);
});

/** a persistent toast (it carries an action) and an auto-dismissing one */
const P = (id: number, height = 80): { id: number; persistent: boolean; height: number } => ({
  id,
  persistent: true,
  height,
});
const A = (id: number, height = 80): { id: number; persistent: boolean; height: number } => ({
  id,
  persistent: false,
  height,
});
const ids = (list: Array<{ id: number }>): number[] => list.map((t) => t.id);
const plan = (
  toasts: Array<ReturnType<typeof P>>,
  lane: { card?: number; room: number },
): { show: number[]; wait: number[]; drop: number[] } => {
  const p = planLane(toasts, lane);
  return { show: ids(p.show), wait: ids(p.wait), drop: ids(p.drop) };
};

test("lane plan — count: two toasts show, one beside a decision card; the oldest auto-dismissing one yields first", () => {
  assert.deepEqual([TOAST_SHOW, TOAST_SHOW_CARD], [2, 1]);
  const room = 1000;
  assert.deepEqual(plan([], { room }), { show: [], wait: [], drop: [] });
  assert.deepEqual(plan([A(1), A(2)], { room }), { show: [1, 2], wait: [], drop: [] });
  // a third: the oldest auto-dismissing one leaves
  assert.deepEqual(plan([A(1), A(2), A(3)], { room }), { show: [2, 3], wait: [], drop: [1] });
  // … before any persistent one, however old — shown in arrival order
  assert.deepEqual(plan([P(1), A(2), A(3)], { room }), { show: [1, 3], wait: [], drop: [2] });
  // only persistent ones over the count: the oldest waits (out of the lane, back with room)
  assert.deepEqual(plan([P(1), P(2), P(3)], { room }), { show: [2, 3], wait: [1], drop: [] });
  // the newest — the event that just happened — always takes a place
  assert.deepEqual(plan([P(1), P(2), A(3)], { room }), { show: [2, 3], wait: [1], drop: [] });
  // beside a decision card: one
  assert.deepEqual(plan([P(1), A(2)], { card: 191, room }), { show: [2], wait: [1], drop: [] });
  assert.deepEqual(plan([A(1), P(2)], { card: 191, room }), { show: [2], wait: [], drop: [1] });
  // the card goes ("Decide later", resolved): the waiting toast comes back
  assert.deepEqual(plan([P(1), A(2)], { room }), { show: [1, 2], wait: [], drop: [] });
});

test("lane plan — room: the card first, then toasts while they fit, LANE_GAP between; never forced", () => {
  // 656x440, beside an open card: room 328, the CAS card 294 at 300px — no 98px toast fits beside it
  assert.deepEqual(plan([P(1, 98), A(2, 98)], { card: 294, room: 328 }), { show: [], wait: [1], drop: [2] });
  // 720x440: the card 211 at 364px + 8 + an 80px toast = 299 of 328 — one
  assert.deepEqual(plan([P(1, 62), P(2, 80)], { card: 211, room: 328 }), { show: [2], wait: [1], drop: [] });
  // to the pixel: 211 + 8 + 109 = 328 fits, 110 does not
  assert.deepEqual(plan([P(1, 109)], { card: 211, room: 328 }).show, [1]);
  assert.deepEqual(plan([P(1, 110)], { card: 211, room: 328 }).show, []);
  // a 480x420 sheet leaves its toasts 130: one 80px toast, not two (80 + 8 + 80 = 168)
  assert.deepEqual(plan([P(1), P(2)], { room: 130 }), { show: [2], wait: [1], drop: [] });
  // 480x480: 190 — both (168)
  assert.deepEqual(plan([P(1), A(2)], { room: 190 }), { show: [1, 2], wait: [], drop: [] });
  // the newest does not fit, an older one does: that one shows, the newest yields
  assert.deepEqual(plan([P(1, 80), A(2, 120)], { room: 100 }), { show: [1], wait: [], drop: [2] });
  // no room at all (a sheet in a very short frame): nothing is forced over its body
  assert.deepEqual(plan([P(1), A(2)], { room: 0 }), { show: [], wait: [1], drop: [2] });
  // a card taller than the room still counts whole: nothing beside it
  assert.deepEqual(plan([P(1, 10)], { card: 400, room: 328 }), { show: [], wait: [1], drop: [] });
});

test("a leaving toast fades out of the flow, pinned at its distance from the lane's bottom edge", () => {
  // 720x440 beside a card: the card 211 and a refused toast (80) under it — the
  // bottom entry fades at the bottom, where its keyed successor arrives
  assert.equal(leavingBottom(211 + 8 + 80, 211 + 8, 80), 0);
  // two toasts, 80 over 62: the upper one fades 70px up — where it was
  assert.equal(leavingBottom(80 + 8 + 62, 0, 80), 70);
  // a toast laid out at the lane's top in a lane as tall as itself
  assert.equal(leavingBottom(98, 0, 98), 0);
  // never below the lane (a stale read)
  assert.equal(leavingBottom(60, 0, 80), 0);
});

/** a hand-driven clock for the timer */
function fakeClock(): TimerDeps & { advance(ms: number): void } {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    set(fn, ms) {
      timers.set(++seq, { at: now + ms, fn });
      return seq;
    },
    clear: (h) => void timers.delete(h as number),
    advance(ms) {
      now += ms;
      for (const [h, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(h);
          t.fn();
        }
      }
    },
  };
}

test("the toast timer pauses on hover and on focus-within, and resumes with what was left", () => {
  const clock = fakeClock();
  let fired = 0;
  const timer = pausableTimer(2800, () => fired++, clock);
  clock.advance(1000);
  timer.pause("hover");
  clock.advance(10_000);
  assert.equal(fired, 0, "held while hovered");
  assert.equal(timer.remaining(), 1800);
  // focus arrives while hovered, the pointer leaves — focus still holds it
  timer.pause("focus");
  timer.resume("hover");
  clock.advance(10_000);
  assert.equal(fired, 0, "held while focused");
  timer.resume("focus");
  clock.advance(1799);
  assert.equal(fired, 0);
  clock.advance(1);
  assert.equal(fired, 1, "fires with the time that was left");
  // a resume without a matching pause, or after firing, never re-arms
  timer.resume("hover");
  clock.advance(10_000);
  assert.equal(fired, 1);
});

test("a cancelled toast timer never fires", () => {
  const clock = fakeClock();
  let fired = 0;
  const timer = pausableTimer(5000, () => fired++, clock);
  timer.cancel();
  timer.resume("hover");
  clock.advance(10_000);
  assert.equal(fired, 0);
});

test("decision card copy: the Decide-later name says what stays, the announcement joins title and body", () => {
  assert.equal(laterLabel("paused"), "Decide later — autosave stays paused");
  assert.equal(laterLabel(undefined), "Decide later — autosave stays paused");
  assert.equal(laterLabel("inactive"), "Decide later — this copy stays read-only");
  assert.equal(
    decisionAnnouncement("Someone saved this model in the meantime.", "Autosave is paused until you choose."),
    "Someone saved this model in the meantime. Autosave is paused until you choose.",
  );
  assert.equal(decisionAnnouncement("Live sync was interrupted"), "Live sync was interrupted");
});

test("state cards: §5.3 copy with the name from the tool input; loading is a status, failures alerts", () => {
  const rows = (
    [
      "booting",
      "loading",
      "no-input",
      "no-repo",
      "bridge-failed",
      "read-failed",
      "import-failed",
      "renderer-failed",
      "frozen-failed",
      "open-refused",
    ] as StateCardKind[]
  ).map((kind) => {
    const c = stateCopy({ kind, name: "order-to-cash" }, "Event Storming");
    return [kind, c.title, c.role, c.spinner, Boolean(c.help)];
  });
  assert.deepEqual(rows, [
    ["booting", "Starting the modeler…", "status", true, false],
    ["loading", "Loading order-to-cash…", "status", true, true],
    ["no-input", "No model received", "alert", false, true],
    ["no-repo", "This widget was opened without a repository", "alert", false, true],
    ["bridge-failed", "Could not connect to your chat client", "alert", false, false],
    ["read-failed", "Could not load order-to-cash", "alert", false, true],
    ["import-failed", "order-to-cash could not be displayed", "alert", false, false],
    ["renderer-failed", "The Event Storming modeler could not start", "alert", false, false],
    ["frozen-failed", "This copy is inactive", "alert", false, true],
    ["open-refused", "Could not open order-to-cash", "alert", false, true],
  ]);
  assert.equal(stateCopy({ kind: "loading" }, "BPMN 2.0").title, "Loading the model…", "never an empty name");
  assert.equal(stateCopy({ kind: "loading" }, "BPMN 2.0").help, "Reading the model from designIQ");
});

test("the frozen copy's card, designIQ local: another modeler of this chat opened the model, newer or not", () => {
  assert.equal(
    stateCopy({ kind: "frozen-failed" }, "Wardley Map", true).help,
    "Another modeler in this chat opened this model since.",
  );
  assert.equal(
    stateCopy({ kind: "frozen-failed" }, "Wardley Map", false).help,
    "A newer widget in this chat owns this model.",
  );
});

test("state cards and toasts, designIQ local: no designIQ app to open the model in", () => {
  const read = (local: boolean) => stateCopy({ kind: "read-failed", name: "tea" }, "Wardley Map", local).help;
  assert.equal(
    read(true),
    "designIQ did not return the model. Its reason is below; try again, or ask the assistant to open it again.",
  );
  assert.equal(
    read(false),
    "designIQ did not return the model. Its reason is below; try again, or open the model in designIQ.",
  );
  assert.equal(elsewhereDetail("export", false), "Open the model in designIQ to export it.");
  assert.equal(elsewhereDetail("fix", false), "Open the model in designIQ and fix it there.");
  for (const what of ["export", "fix"] as const) {
    assert.ok(!/open the model in designIQ/i.test(elsewhereDetail(what, true)), `${what}: local names no designIQ app`);
  }
  // no input: designIQ local has no connector and no claude.ai; its modeler opens when the assistant opens a model
  const noInput = (local: boolean) => stateCopy({ kind: "no-input" }, "Wardley Map", local);
  assert.equal(
    noInput(false).help,
    "Your chat client did not send this widget its input. Open the connector in claude.ai or Claude Desktop.",
  );
  assert.equal(
    noInput(true).help,
    "Your chat client did not tell this widget which model to open. Ask the assistant to open the model again.",
  );
  assert.equal(noInput(true).title, noInput(false).title, "the same title in both modes");
  assert.equal(noInputStatus(false), "No tool input received — open this connector in claude.ai or Claude Desktop.");
  assert.equal(noInputStatus(true), "No tool input received. Ask the assistant to open the model again.");
  for (const text of [noInput(true).help ?? "", noInputStatus(true)]) {
    assert.ok(!/connector|claude\.ai/i.test(text), `local names no connector and no claude.ai: ${text}`);
  }
  // every other card reads the same in both modes
  for (const kind of ["booting", "loading", "import-failed", "renderer-failed"] as StateCardKind[]) {
    assert.deepEqual(
      stateCopy({ kind, name: "tea" }, "Wardley Map", true),
      stateCopy({ kind, name: "tea" }, "Wardley Map"),
    );
  }
});

test("state card actions: at most two, exactly one primary, Open only with a link, Ask only with ui/message", () => {
  const plan = (kind: StateCardKind, deepLink: boolean, message: boolean): string[] =>
    stateActionPlan(kind, { deepLink, message }).map((a) => `${a.primary ? "*" : ""}${a.label}`);
  assert.deepEqual(plan("read-failed", true, true), ["*Try again", "Open in designIQ"]);
  assert.deepEqual(plan("read-failed", false, true), ["*Try again"]);
  assert.deepEqual(plan("import-failed", true, true), ["*Ask the assistant to fix it", "Open in designIQ"]);
  assert.deepEqual(plan("import-failed", true, false), ["*Open in designIQ", "Try again"]);
  assert.deepEqual(plan("import-failed", false, false), ["*Try again"], "the lone action leads");
  assert.deepEqual(plan("import-failed", false, true), ["*Ask the assistant to fix it"]);
  assert.deepEqual(plan("renderer-failed", true, true), ["*Try again"]);
  assert.deepEqual(plan("frozen-failed", true, false), ["*Open in designIQ"]);
  assert.deepEqual(plan("frozen-failed", false, false), []);
  for (const kind of ["booting", "loading", "no-input", "no-repo", "bridge-failed"] as StateCardKind[]) {
    assert.deepEqual(plan(kind, true, true), [], `${kind}: no actions`);
  }
});

test("designIQ local: a failed load over a landed canvas offers Open another model, the way to any other model", () => {
  const plan = (kind: StateCardKind, message: boolean, landed: boolean): string[] =>
    stateActionPlan(kind, { deepLink: false, message, models: { noun: "Wardley Map", create: true, landed } }).map(
      (a) => `${a.primary ? "*" : ""}${a.label} (${a.icon})`,
    );
  assert.deepEqual(plan("read-failed", true, true), ["*Try again (rotate-ccw)", "Open another model (folder-open)"]);
  assert.deepEqual(plan("import-failed", true, true), [
    "*Ask the assistant to fix it (send)",
    "Open another model (folder-open)",
  ]);
  assert.deepEqual(plan("import-failed", false, true), ["*Try again (rotate-ccw)", "Open another model (folder-open)"]);
  assert.deepEqual(plan("renderer-failed", true, true), [
    "*Try again (rotate-ccw)",
    "Open another model (folder-open)",
  ]);
  // nothing landed yet: the card is the widget's first answer, as before
  assert.deepEqual(plan("read-failed", true, false), ["*Try again (rotate-ccw)"]);
  assert.deepEqual(plan("import-failed", true, false), ["*Ask the assistant to fix it (send)"]);
  assert.deepEqual(plan("renderer-failed", true, false), ["*Try again (rotate-ccw)"]);
  // the other cards keep their actions
  assert.deepEqual(plan("frozen-failed", true, true), []);
  assert.deepEqual(plan("open-refused", true, true), []);
  assert.deepEqual(plan("file-gone", true, true), [
    "*Open another model (folder-open)",
    "New Wardley Map… (file-plus)",
  ]);
  // with a link too, at most two: the card's own first, Open another model second
  assert.deepEqual(
    stateActionPlan("read-failed", {
      deepLink: true,
      message: true,
      models: { noun: "process", create: true, landed: true },
    }).map((a) => a.label),
    ["Try again", "Open another model"],
  );
});

test("designIQ local's gone file: its card says what happened and what happens to an unsaved change", () => {
  const clean = stateCopy({ kind: "file-gone", name: "tea-shop" }, "Wardley Map", true);
  assert.deepEqual(clean, {
    title: "tea-shop is gone",
    help:
      "Its file was moved, renamed or deleted outside this modeler. Open another model or start a new one. " +
      "If the file comes back, this modeler shows it again.",
    spinner: false,
    role: "alert",
  });
  const unsaved = stateCopy({ kind: "file-gone", name: "tea-shop", unsaved: true }, "Wardley Map", true);
  assert.equal(
    unsaved.help,
    "Its file was moved, renamed or deleted outside this modeler. Your last change is still on the canvas " +
      "behind this card, but it cannot be saved there. Opening another model or a new one discards it; " +
      "if the file comes back, this modeler shows it again and you can save the change.",
  );
  const plan = (models?: { noun: string; create: boolean }): string[] =>
    stateActionPlan("file-gone", { deepLink: false, message: true, ...(models ? { models } : {}) }).map(
      (a) => `${a.primary ? "*" : ""}${a.label} (${a.icon})`,
    );
  assert.deepEqual(plan({ noun: "Wardley Map", create: true }), [
    "*Open another model (folder-open)",
    "New Wardley Map… (file-plus)",
  ]);
  assert.deepEqual(plan({ noun: "process", create: false }), ["*Open another model (folder-open)"], "a viewer");
  assert.deepEqual(plan(), [], "no Open… without the models panel");
});

test('"Ask the assistant to fix it": where the request is, on each server, never that it was sent', () => {
  // a result without isError may come before the user agreed: the request is in the chat, maybe in the message box
  assert.deepEqual(askToast("in-chat", true), {
    tone: "info",
    title: "Your request is in the chat",
    detail:
      "If it waits in the message box, send it from there. A caution above it comes from your chat client: the " +
      "request names the file and what went wrong, never what the file holds.",
    key: "ask",
  });
  assert.deepEqual(askToast("in-chat", false), {
    tone: "info",
    title: "Your request is in the chat",
    detail: "If it waits in the message box, send it from there.",
    key: "ask",
  });
  // isError: the client did not take it, the way on is the user's own
  for (const local of [true, false]) {
    assert.deepEqual(
      askToast("not-taken", local),
      {
        tone: "danger",
        title: "Your chat client did not take the request",
        detail: elsewhereDetail("fix", local),
        key: "ask",
      },
      `isError, local ${local}`,
    );
  }
  // a rejection (the SDK's timeout, the connection) says nothing of the request: it may still arrive
  assert.deepEqual(askToast("no-answer", true), {
    tone: "warning",
    title: "Your chat client has not answered",
    detail:
      "The request may still reach the chat. If it does not, open the file in an editor on your computer and fix it " +
      "there.",
    key: "ask",
  });
  assert.deepEqual(askToast("no-answer", false), {
    tone: "warning",
    title: "Your chat client has not answered",
    detail: "The request may still reach the chat. If it does not, open the model in designIQ and fix it there.",
    key: "ask",
  });
  for (const outcome of ["in-chat", "not-taken", "no-answer"] as const) {
    for (const local of [true, false]) {
      const t = askToast(outcome, local);
      const text = `${t.title} ${t.detail ?? ""}`;
      assert.doesNotMatch(text, /\bAsked\b|\bSent\b|\bsent\b|refused the prompt/, `${outcome} ${local}: ${text}`);
      assert.doesNotMatch(text, /[\u2013\u2014]/, `${outcome} ${local}: no en or em dash`);
      assert.equal(t.key, "ask", "one toast for Ask: a later one replaces it");
    }
  }
});
