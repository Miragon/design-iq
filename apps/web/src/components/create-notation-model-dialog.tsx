/**
 * "New <notation model>" — the registry-generic wrapper around the shared
 * CreateModelForm (#139): copy comes from the NotationDescriptor, the create
 * mutation injects the notation id. BPMN/DMN keep their typed dialogs (richer
 * wire rows + routes); every OTHER template-capable notation goes through
 * here — adding notation N+1 with a template needs zero new dialog code.
 */
import type { NotationDescriptor } from "@designiq/notations";

import { type ModelInfo } from "@/lib/api";
import { useCreateNotationModel } from "@/lib/queries";

import { CreateModelForm } from "./create-model-dialog";

/** a title of the kind each notation's models carry, for the field's placeholder (review L97) */
const EXAMPLE_TITLES: Record<string, string> = {
  wardley: "Platform Landscape",
  "team-topology": "Payments Teams",
  "event-storming": "Order to Cash",
  "context-map": "Commerce Domains",
  "value-chain": "Order Fulfilment",
  markdown: "Onboarding Guide",
  board: "Order Overview",
};

export function CreateNotationModelDialog({
  repo,
  notation,
  folder,
  onClose,
  onCreated,
}: {
  repo: string;
  notation: NotationDescriptor;
  /** models-root-relative folder the table currently shows ("" = root) */
  folder: string;
  onClose: () => void;
  onCreated: (created: ModelInfo) => void;
}) {
  const create = useCreateNotationModel(repo);
  return (
    <CreateModelForm<ModelInfo>
      copy={{
        title: `New ${notation.noun.singular}`,
        blurb: `Starts as a blank ${notation.label} document: model it live, then release it when it is ready.`,
        inputId: "model-name",
        placeholder: `e.g. ${EXAMPLE_TITLES[notation.id] ?? "Order to Cash"}`,
        extension: notation.extensions[0] ?? "",
        submitLabel: `Create ${notation.noun.singular}`,
      }}
      repo={repo}
      folder={folder}
      create={{
        isPending: create.isPending,
        error: create.error,
        mutate: (body, opts) => create.mutate({ ...body, notation: notation.id }, opts),
      }}
      onClose={onClose}
      onCreated={onCreated}
    />
  );
}
