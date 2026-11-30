/**
 * An export as a browser download, for the editors' ⋯ menu (a Miragon
 * renderer's PNG and SVG, BPMN's and the DMN DRD's): the file is built, handed
 * to the browser as a download, and a failure is reported, never silent.
 */
import type { ExportFile } from "@/mcp-app/core/engine";

export async function saveFile(
  doc: Document,
  build: () => Promise<ExportFile>,
  failed: ((message: string) => void) | undefined,
): Promise<void> {
  try {
    const file = await build();
    const url = URL.createObjectURL(
      file.data instanceof Blob ? file.data : new Blob([file.data], { type: file.mimeType }),
    );
    const link = doc.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    // the click starts the download in a later task: revoking now could cancel it
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (error) {
    failed?.(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
