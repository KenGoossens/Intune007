import { Router, type Request, type Response } from "express";
import { sanitizeErrorMessage } from "../security.js";
import {
  listGpoReports, planMigration, createPolicyFromGpos, importGpoExport, MigrationError,
} from "../gpoMigration/service.js";
import { GpoFileError } from "../gpoMigration/gpoFile.js";
import type { Decision } from "../gpoMigration/convert.js";

const router = Router();

const fail = (res: Response, err: unknown) => {
  if (err instanceof MigrationError) return res.status(err.status).json({ error: err.message });
  if (err instanceof GpoFileError) return res.status(400).json({ error: err.message });
  res.status(500).json({ error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err)) });
};

const reportIdsOf = (body: unknown): string[] => {
  const ids = (body as { reportIds?: unknown })?.reportIds;
  return Array.isArray(ids) ? ids.map(String).filter((s) => s.length > 0 && s.length < 400).slice(0, 50) : [];
};

/** Only well-formed decisions reach the converter. */
const decisionsOf = (body: unknown): Record<string, Decision> => {
  const raw = (body as { decisions?: unknown })?.decisions;
  const out: Record<string, Decision> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, v] of Object.entries(raw as Record<string, unknown>).slice(0, 5000)) {
    if (!v || typeof v !== "object" || key.length > 600) continue;
    const d = v as { include?: unknown; option?: unknown };
    out[key] = {
      ...(typeof d.include === "boolean" ? { include: d.include } : {}),
      ...(typeof d.option === "string" && d.option.length < 400 ? { option: d.option } : {}),
    };
  }
  return out;
};

/** GET /api/gpo-migration/reports — GPOs imported into Group Policy analytics */
router.get("/reports", async (_req: Request, res: Response) => {
  try {
    res.json({ reports: await listGpoReports() });
  } catch (err) { fail(res, err); }
});

/** POST /api/gpo-migration/plan — { reportIds, decisions } → status for every GPO setting */
router.post("/plan", async (req: Request, res: Response) => {
  try {
    const plan = await planMigration(reportIdsOf(req.body), decisionsOf(req.body));
    // The Graph body isn't needed by the UI; keep the response small.
    res.json({ items: plan.items, summary: plan.summary, reports: plan.reports });
  } catch (err) { fail(res, err); }
});

/** POST /api/gpo-migration/create — { reportIds, decisions, name, description } → unassigned policy, verified */
router.post("/create", async (req: Request, res: Response) => {
  try {
    const { name, description } = req.body ?? {};
    if (typeof name !== "string") throw new MigrationError("Give the policy a name");
    res.json(await createPolicyFromGpos({
      reportIds: reportIdsOf(req.body),
      decisions: decisionsOf(req.body),
      name,
      description: typeof description === "string" ? description : undefined,
    }));
  } catch (err) { fail(res, err); }
});

/**
 * POST /api/gpo-migration/import — { fileName, contentBase64 }
 * Mounted with its own (larger) JSON limit in index.ts.
 */
router.post("/import", async (req: Request, res: Response) => {
  try {
    const { fileName, contentBase64 } = req.body ?? {};
    if (typeof contentBase64 !== "string" || !contentBase64) throw new GpoFileError("No file was received");
    const bytes = Buffer.from(contentBase64, "base64");
    res.json({ results: await importGpoExport(String(fileName ?? "export.xml").slice(0, 260), bytes) });
  } catch (err) { fail(res, err); }
});

export default router;
