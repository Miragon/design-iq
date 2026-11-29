# Example content repo — agent guide

This repository holds models served live by
[designIQ](https://github.com/Miragon/design-iq) — collaborative modeling and
architecture with AI. As shipped it is the example: BPMN processes and a DMN
decision, plus the AI skills for them; the same folder can hold every other
notation designIQ knows. **The models are the source of truth — ground every
answer in them.**

## The contract (slim)

- A root **`designiq.yml`** names the models folder (`models: processes`). An
  older repo may carry it as `bpmiq.yml` or use the key `processes:` — both are
  still read.
- Every file with a notation extension under it is a **model**; its id is the
  file name without the extension. `.bpmn` is a process, `.dmn` a decision; the
  folder can also hold Wardley Maps (`.owm`, `.wmap`), Team Topologies (`.tt`,
  `.ttm.json`), Event Storming boards (`.storm`), Context Maps (`.cm.json`),
  Value Chains (`.vc.json`), Markdown documents (`.md`) and boards (`.board`: a
  canvas that shows other models of the repo in place, named by their path from
  the repo root, beside notes, images and arrows; it never holds their content).
- A Mermaid diagram (a diagram as code) is no model of its own: it is a
  `mermaid` fence in a Markdown document, next to the prose that explains it. A
  process, a decision, a Wardley Map or any other model above is a model of its
  own: a document links it (`[Order to cash](order-to-cash.bpmn)`), a model not
  there yet is created as one, and none is redrawn in Mermaid.
- There is NO `process.yaml` — the process view (name, roles from lanes, steps,
  flow, sub-process calls) is derived from the BPMN.
- Sub-processes are separate `.bpmn` files, called via `callActivity`
  `calledElement="<process-id>"`; decisions are `.dmn` files called from a
  `businessRuleTask` via `calledDecision="<decision-id>"`, with their cases in
  `<decision>.tests.yaml` next to them.

```
designiq.yml
processes/
  order-to-cash.bpmn              the process
  order-to-cash.storm             same id, other notation — one model, two views
  credit-limit-check.dmn          called by order-to-cash
  credit-limit-check.tests.yaml   its cases (the validator's --decisions runs them)
  subprocesses/invoice-handling.bpmn
```

File names are ids: kebab-case, English, descriptive — and `calledElement` /
`calledDecision` point at them, so a rename is a rename of every reference too.
Never leave scratch models (`test1.bpmn`, `des.dmn`) in the folder.

## Skills — prefer them over ad-hoc approaches

`collaborative-modeling` works with every notation; the others are the BPMN
process skills.

- **collaborative-modeling** — prepare, assist and wrap up a modeling workshop: a brief agreed with the facilitator, proposals, or modeling while the group talks when the brief allows it
- **process-navigator** — any question about existing processes (flow, roles, impact)
- **capture-process** — interview a process owner to elicit a process from tacit knowledge
- **import-process** — turn legacy docs (Visio/Word/Confluence/images) into a draft `.bpmn`
- **new-process** — scaffold a new process `.bpmn`
- **process-review** — quality gate (runs the validator, then judgment checks)
- **process-feedback** — file and triage discrepancy reports
- **export-process-skill** — package a process as a portable skill

## Hard rules

1. BPMN files need a complete BPMNDI section (every flow node), or the visual
   editor breaks. Keep semantics (`bpmn:*`) and layout (`bpmndi:*`) in sync.
2. After ANY model edit, validate from the repo root and fix errors before finishing:
   `npx @miragon/design-iq-validator@5 --root . --decisions` <!-- x-release-please-major -->
   (`--decisions` also analyses the FEEL of every decision and runs its test cases).
3. BPMN modeling conventions: tasks verb+object, events object+past participle,
   gateways as questions, lanes = team/role labels.
4. A `callActivity`'s `calledElement` (Camunda 8: `<zeebe:calledElement processId>`)
   should match another process's id (its `.bpmn` file stem): the validator warns
   on a dangling call.
5. When the user corrects a process, don't silently edit — file it via
   `process-feedback` and triage. In a workshop run by `collaborative-modeling`, a
   correction is a proposal in the workshop's brief instead, and the facilitator's
   decision is its triage.
