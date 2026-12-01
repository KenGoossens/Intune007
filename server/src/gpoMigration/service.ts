/**
 * GPO → Settings Catalog migration: the Graph side.
 *
 * Group Policy analytics (Graph beta) does the GPO→MDM mapping; this module
 * reads it, resolves Settings Catalog definitions, and creates + verifies the
 * policy. The conversion rules live in ./convert.ts.
 */
import { getGraphClient, fetchWithPagination } from "../graph/client.js";
import { getActiveTenantId } from "../graph/tenantManager.js";
import {
  buildPlan, definitionIdsNeeded, compareSettings,
  type Decision, type GpoInput, type GpoSettingMapping, type MigrationPlan, type SettingDefinition,
} from "./convert.js";
import { readGpoExport, type GpoReportFile } from "./gpoFile.js";

const BETA = "https://graph.microsoft.com/beta";
const REPORTS = `${BETA}/deviceManagement/groupPolicyMigrationReports`;
const MAPPING_TTL_MS = 5 * 60_000;

export interface GpoReportSummary {
  id: string;
  displayName: string;
  gpoId: string | null;
  migrationReadiness: string;
  totalSettingsCount: number;
  supportedSettingsCount: number;
  supportedSettingsPercent: number;
  lastModifiedDateTime: string | null;
  groupPolicyLastModifiedDateTime: string | null;
  targetedInActiveDirectory: boolean | null;
}

const summarize = (r: Record<string, unknown>): GpoReportSummary => ({
  id: String(r.id),
  displayName: String(r.displayName ?? r.id),
  gpoId: (r.groupPolicyObjectId as string) ?? null,
  migrationReadiness: String(r.migrationReadiness ?? "unknown"),
  totalSettingsCount: Number(r.totalSettingsCount ?? 0),
  supportedSettingsCount: Number(r.supportedSettingsCount ?? 0),
  supportedSettingsPercent: Number(r.supportedSettingsPercent ?? 0),
  lastModifiedDateTime: (r.lastModifiedDateTime as string) ?? null,
  groupPolicyLastModifiedDateTime: (r.groupPolicyLastModifiedDateTime as string) ?? null,
  targetedInActiveDirectory: (r.targetedInActiveDirectory as boolean) ?? null,
});

/** GPOs imported into Group Policy analytics for the active tenant. */
export async function listGpoReports(): Promise<GpoReportSummary[]> {
  const { items } = await fetchWithPagination<Record<string, unknown>>(getGraphClient(), REPORTS, { maxItems: 1000 });
  return items.map(summarize).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

// ─── Mappings (per tenant, short-lived cache) ───────────────────────

const mappingCache = new Map<string, { at: number; input: GpoInput; summary: GpoReportSummary }>();

/**
 * One report with its setting mappings. Uses `$expand`: the documented
 * `/{id}/groupPolicySettingMappings` route returns 400 ("No OData route
 * exists"), a known Graph bug confirmed on a live tenant.
 */
async function loadReport(reportId: string): Promise<{ input: GpoInput; summary: GpoReportSummary }> {
  const key = `${getActiveTenantId()}|${reportId}`;
  const hit = mappingCache.get(key);
  if (hit && Date.now() - hit.at < MAPPING_TTL_MS) return hit;
  const r = await getGraphClient()
    .api(`${REPORTS}/${encodeURIComponent(reportId)}`)
    .expand("groupPolicySettingMappings")
    .get();
  const summary = summarize(r);
  const input: GpoInput = {
    reportId: summary.id,
    gpoName: summary.displayName,
    mappings: (r.groupPolicySettingMappings ?? []) as GpoSettingMapping[],
  };
  const entry = { at: Date.now(), input, summary };
  mappingCache.set(key, entry);
  return entry;
}

/** Resolve report ids or (case-insensitive) GPO names to report ids. */
export async function resolveReports(refs: string[]): Promise<{ ids: string[]; unknown: string[] }> {
  const all = await listGpoReports();
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const ref of refs.map((r) => r.trim()).filter(Boolean)) {
    const hit = all.find((r) => r.id === ref) ?? all.find((r) => r.displayName.toLowerCase() === ref.toLowerCase());
    if (hit) ids.push(hit.id); else unknown.push(ref);
  }
  return { ids: [...new Set(ids)], unknown };
}

// ─── Definitions (global, they don't differ per tenant) ─────────────

const definitionCache = new Map<string, SettingDefinition | null>();

async function loadDefinitions(ids: string[]): Promise<SettingDefinition[]> {
  const client = getGraphClient();
  const missing = ids.filter((id) => !definitionCache.has(id));
  const queue = [...missing];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const d = await client.api(`${BETA}/deviceManagement/configurationSettings/${encodeURIComponent(id)}`).get();
        definitionCache.set(id, d as SettingDefinition);
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        // A definition that doesn't exist is an answer; anything else is retried next time.
        if (status === 404 || status === 400) definitionCache.set(id, null);
        else throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
  return ids.map((id) => definitionCache.get(id)).filter((d): d is SettingDefinition => !!d);
}

// ─── Planning ────────────────────────────────────────────────────────

export interface PlanResult extends MigrationPlan {
  reports: GpoReportSummary[];
}

export async function planMigration(reportIds: string[], decisions: Record<string, Decision> = {}): Promise<PlanResult> {
  if (!reportIds.length) throw new MigrationError("Pick at least one GPO");
  const loaded = await Promise.all(reportIds.map(loadReport));
  const inputs = loaded.map((l) => l.input);
  const defs = await loadDefinitions(definitionIdsNeeded(inputs));
  // Parents Intune nests settings under, so reasons can name them readably.
  const parents = [...new Set(defs.map((d) => d.rootDefinitionId).filter((id): id is string => !!id && !defs.some((x) => x.id === id)))];
  const all = parents.length ? [...defs, ...(await loadDefinitions(parents))] : defs;
  return { ...buildPlan(inputs, all, decisions), reports: loaded.map((l) => l.summary) };
}

// ─── Creating + verifying ────────────────────────────────────────────

export interface CreateResult {
  policyId: string;
  name: string;
  settingCount: number;
  verification: { checked: number; missing: string[]; unexpected: string[]; ok: boolean };
  plan: MigrationPlan["summary"];
}

export class MigrationError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/**
 * Create one Settings Catalog policy from the plan's ready settings, then read
 * it back and compare every value. The policy is created unassigned.
 */
export async function createPolicyFromGpos(opts: {
  reportIds: string[];
  decisions?: Record<string, Decision>;
  name: string;
  description?: string;
}): Promise<CreateResult> {
  const name = opts.name.trim().slice(0, 200);
  if (!name) throw new MigrationError("Give the policy a name");
  const plan = await planMigration(opts.reportIds, opts.decisions ?? {});
  if (plan.summary.conflict > 0) {
    throw new MigrationError(`${plan.summary.conflict} settings conflict between GPOs. Keep one value for each before creating the policy`, 409);
  }
  if (!plan.settings.length) throw new MigrationError("No settings are ready to migrate");

  const client = getGraphClient();
  const gpoNames = plan.reports.map((r) => r.displayName).join(", ");
  const body = {
    name,
    description: (opts.description?.trim() || `Migrated from GPO: ${gpoNames}`).slice(0, 1000),
    platforms: "windows10",
    technologies: "mdm",
    settings: plan.settings,
  };

  let created: { id: string; settingCount?: number };
  try {
    created = await client.api(`${BETA}/deviceManagement/configurationPolicies`).post(body);
  } catch (err) {
    throw new MigrationError(`Intune rejected the policy: ${graphMessage(err, plan)}`, 502);
  }

  const { items: stored } = await fetchWithPagination<Record<string, unknown>>(
    client, `${BETA}/deviceManagement/configurationPolicies/${created.id}/settings`, { maxItems: 5000 }
  );
  const diff = compareSettings(plan.settings, stored);
  return {
    policyId: created.id,
    name,
    settingCount: created.settingCount ?? plan.settings.length,
    verification: { ...diff, ok: diff.missing.length === 0 && diff.unexpected.length === 0 },
    plan: plan.summary,
  };
}

/** Graph's 400 names the offending definition first; translate it to the GPO setting. */
function graphMessage(err: unknown, plan: MigrationPlan): string {
  const raw = String((err as { body?: string; message?: string }).body ?? (err as Error).message ?? err);
  let message = raw;
  const inner = /"Message"\s*:\s*"([^"]+)/.exec(raw.replace(/\\"/g, '"'));
  if (inner) message = inner[1];
  message = message.replace(/\s*-\s*Operation ID.*$/s, "").replace(/\\r\\n/g, " ").trim();
  const defId = /^([a-z0-9_]+):/.exec(message)?.[1];
  const item = defId ? plan.items.find((i) => i.definitionId === defId) : undefined;
  return item ? `"${item.settingName}" (${item.gpoName}): ${message.slice(defId!.length + 1).trim()}` : message.slice(0, 400);
}

// ─── Importing GPO exports ───────────────────────────────────────────

export interface ImportResult {
  name: string;
  status: "imported" | "failed";
  reportId?: string;
  report?: GpoReportSummary;
  error?: string;
}

/** Group Policy analytics keys a report by GUID + this name-derived value (seen on live reports). */
const ouValueFor = (name: string) => name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "GPO";

const withUtf8Declaration = (xml: string) =>
  /^<\?xml[^>]*\?>/.test(xml) ? xml.replace(/^<\?xml[^>]*\?>/, '<?xml version="1.0" encoding="utf-8"?>') : `<?xml version="1.0" encoding="utf-8"?>\n${xml}`;

/**
 * Upload GPO reports to Group Policy analytics.
 *
 * NOT YET VERIFIED against a live tenant: the import call isn't fully
 * documented (the `createMigrationReport` action was added and later removed
 * from the beta changelog). This tries that action first, then the
 * `groupPolicyObjectFiles` collection, then looks for the resulting report.
 * When both fail the error tells the admin to import in the Intune admin
 * center, after which the GPO shows up here like any other.
 */
export async function importGpoExport(fileName: string, bytes: Buffer): Promise<ImportResult[]> {
  const reports = readGpoExport(fileName, bytes);
  const results: ImportResult[] = [];
  for (const r of reports) {
    try {
      const report = await importOne(r);
      results.push({ name: r.name, status: "imported", reportId: report.id, report });
    } catch (err) {
      results.push({ name: r.name, status: "failed", error: err instanceof Error ? err.message : String(err) });
    }
  }
  for (const key of [...mappingCache.keys()]) if (key.startsWith(`${getActiveTenantId()}|`)) mappingCache.delete(key);
  return results;
}

async function importOne(r: GpoReportFile): Promise<GpoReportSummary> {
  const client = getGraphClient();
  const ouDistinguishedName = ouValueFor(r.name);
  const content = Buffer.from(withUtf8Declaration(r.xml), "utf8").toString("base64");
  const file = { ouDistinguishedName, content, ...(r.gpoId ? { groupPolicyObjectId: r.gpoId } : {}) };

  const attempts: [string, () => Promise<unknown>][] = [
    ["createMigrationReport", () => client.api(`${REPORTS}/createMigrationReport`).post({ groupPolicyObjectFile: file })],
    ["groupPolicyObjectFiles", () => client.api(`${BETA}/deviceManagement/groupPolicyObjectFiles`).post(file)],
  ];
  const failures: string[] = [];
  let returnedId: string | null = null;
  let accepted = false;
  for (const [label, call] of attempts) {
    try {
      const res = (await call()) as { value?: unknown; id?: unknown } | undefined;
      if (typeof res?.value === "string") returnedId = res.value;
      accepted = true;
      break;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode ?? "?";
      failures.push(`${label}: ${status}`);
    }
  }
  if (!accepted) {
    throw new Error(
      `Intune didn't accept the upload (${failures.join(", ")}). Import it in the Intune admin center ` +
      `under Devices > Manage devices > Group Policy analytics > Import; it then appears here.`
    );
  }

  // Find the report Intune made: by returned id, by GUID+name key, or by GPO id/name.
  const candidates = [returnedId, r.gpoId ? `${r.gpoId}_${ouDistinguishedName}` : null].filter(Boolean) as string[];
  for (let attempt = 0; attempt < 20; attempt++) {
    for (const id of candidates) {
      try {
        return summarize(await client.api(`${REPORTS}/${encodeURIComponent(id)}`).get());
      } catch { /* not there yet */ }
    }
    const all = await listGpoReports();
    const hit = all.find((x) => (r.gpoId && x.gpoId?.toLowerCase() === r.gpoId) || x.displayName === r.name);
    if (hit) return hit;
    await new Promise((res) => setTimeout(res, 3000));
  }
  throw new Error("Intune accepted the upload but the analysis hasn't appeared yet. Refresh the list in a minute");
}
