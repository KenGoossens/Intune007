/** Result for one GPO found in an uploaded export file. */
export interface GpoImportResult {
  name: string;
  status: "imported" | "failed";
  reportId?: string;
  error?: string;
}

export const GPO_FILE_ACCEPT = ".xml,.zip";
const MAX_BYTES = 15 * 1024 * 1024;

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/**
 * Upload a GPO export (GPMC XML report, multi-GPO report, or a ZIP with
 * gpreport.xml files) into Intune's Group Policy analytics.
 */
export async function importGpoFile(file: File): Promise<GpoImportResult[]> {
  if (file.size > MAX_BYTES) throw new Error("The file is larger than 15 MB");
  const res = await fetch("/api/gpo-migration/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: file.name, contentBase64: toBase64(await file.arrayBuffer()) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Upload failed (HTTP ${res.status})`);
  return (body.results ?? []) as GpoImportResult[];
}
