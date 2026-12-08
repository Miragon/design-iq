/**
 * Scratch content repositories for the tests, below the system's temp folder
 * (tempDir), and the canaries of the leak checks: random strings made at runtime
 * and never printed, so a failing assertion names the fixture, the tool and the
 * view, never the canary or the file text.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { FileContentStore, type FileStoreOptions } from "../src/adapters/fs/store.ts";
import type { RepoContext } from "../src/application/context.ts";
import { rootIdOf } from "../src/domain/folder.ts";
import { tempDir } from "./temp-dir.ts";

/** a fresh canary: letters and digits, so no parser treats it as syntax */
export function canary(): string {
  return `DIQ${randomBytes(9).toString("hex")}`;
}

/** a string canary() made: the leak checks look for it in part too */
export const CANARY_FORM = /^DIQ[0-9a-f]{18}$/;

/** how many characters in a row of a canary's random part are a leak of it */
export const CANARY_FRAGMENT = 10;

/** every run of `length` characters of `random`, a canary's random part */
export function fragmentsOf(random: string, length = CANARY_FRAGMENT): string[] {
  return Array.from({ length: Math.max(0, random.length - length + 1) }, (_, i) => random.slice(i, i + length));
}

/**
 * Every run of CANARY_FRAGMENT characters of a canary's random part (its hex digits
 * after the prefix, here or in leak-models.ts): a copy cut short, a slice of it or a
 * canary split in two by a line break still holds one of them
 */
export function canaryFragments(canary: string, length = CANARY_FRAGMENT): string[] {
  return fragmentsOf(/[0-9a-f]*$/.exec(canary)![0], length);
}

/** `text` without escapes and without anything but letters and digits: a canary split by either is whole again */
export const squeezed = (text: string): string =>
  text
    .replace(/\\[nrt"\\/]/g, "")
    .replace(/[^0-9a-z]/gi, "")
    .toLowerCase();

/**
 * Whether `text` holds `canary` whole or in part: one of its `fragments` (by default
 * canaryFragments) in any case, also where a line break, an escape or other
 * punctuation splits it. The pure leak checks' counterpart of leaks() (mcp-session.ts)
 */
export function holdsCanary(
  text: string,
  canary: string,
  fragments: readonly string[] = canaryFragments(canary),
): boolean {
  if (text.includes(canary)) return true;
  const lower = text.toLowerCase();
  const flat = squeezed(text);
  return fragments.some((f) => lower.includes(f) || flat.includes(f));
}

/** a content repository: `designiq.yml` naming `models`, plus `files` (repo-relative path → text or bytes) */
export function makeRepo(
  files: Record<string, string | Uint8Array> = {},
  { models = "processes", config = `models: ${models}\n` }: { models?: string; config?: string | Uint8Array } = {},
): string {
  const root = join(tempDir("designiq-local-"), "repo");
  mkdirSync(join(root, models), { recursive: true });
  writeFileSync(join(root, "designiq.yml"), config);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

/** a repository context over the file store */
export function contextFor(root: string, options: FileStoreOptions = {}): RepoContext {
  const store = new FileContentStore(options);
  const repo = store.open(root);
  return { store, repo, id: rootIdOf(repo.root) };
}

/** a valid BPMN process with a start event, a task and an end event, all drawn */
export function bpmnProcess(id = "order", name = "Order", extra = ""): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_${id}" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="${id}" name="${name}" isExecutable="false">
    <bpmn:startEvent id="StartEvent_1" name="Order received">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:task id="Task_1" name="Check order">
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:task>
    <bpmn:endEvent id="EndEvent_1" name="Order checked">
      <bpmn:incoming>Flow_2</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="Task_1" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_1" targetRef="EndEvent_1" />${extra}
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="${id}">
      <bpmndi:BPMNShape id="StartEvent_1_di" bpmnElement="StartEvent_1">
        <dc:Bounds x="152" y="102" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_1_di" bpmnElement="Task_1">
        <dc:Bounds x="240" y="80" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="EndEvent_1_di" bpmnElement="EndEvent_1">
        <dc:Bounds x="392" y="102" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1">
        <di:waypoint x="188" y="120" />
        <di:waypoint x="240" y="120" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_2_di" bpmnElement="Flow_2">
        <di:waypoint x="340" y="120" />
        <di:waypoint x="392" y="120" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}
