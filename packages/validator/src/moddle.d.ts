/**
 * The few parts of bpmn-moddle, dmn-moddle and moddle-xml the validator reads
 * (validate.ts moddleWarnings): none of the three declares types for its main
 * entry. bpmn-moddle's own `./types` describe the model, not the reader.
 */
declare module "bpmn-moddle" {
  /** a BPMN 2.0 moddle (BPMN, BPMNDI, DC, DI) with `packages` added, as bpmn-js builds it */
  export function BpmnModdle(packages?: Record<string, unknown>): object;
}

declare module "dmn-moddle" {
  /** a DMN 1.3 moddle (DMN, DMNDI, DC, DI), as dmn-js builds it */
  export function DmnModdle(packages?: Record<string, unknown>): object;
}

declare module "moddle-xml" {
  export interface ModdleWarning {
    message: string;
  }
  export interface RootHandler {
    /** the root element, once the parse created it */
    element?: object;
    /** the parse's context, from the moment fromXML starts */
    context?: { warnings: ModdleWarning[] };
  }
  export class Reader {
    constructor(options: { model: object; lax?: boolean });
    handler(typeName: string): RootHandler;
    fromXML(xml: string, rootHandler: RootHandler): Promise<unknown>;
  }
}
