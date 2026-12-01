import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Upload, Search, RefreshCw, Loader2, Check, AlertTriangle, ArrowRight, ArrowLeft,
  Download, MessageSquare, CheckCircle2, XCircle, ExternalLink, Sparkles,
} from "lucide-react";
import { useNavigationStore } from "../stores/navigationStore.ts";
import { importGpoFile, GPO_FILE_ACCEPT, type GpoImportResult } from "../lib/gpoImport.ts";
import { Card, EmptyNote } from "./nightops/ui.tsx";

// ─── Types (mirror server/src/gpoMigration) ─────────────────────────

interface GpoReport {
  id: string;
  displayName: string;
  migrationReadiness: string;
  totalSettingsCount: number;
  supportedSettingsCount: number;
  groupPolicyLastModifiedDateTime: string | null;
}
type Status = "ready" | "choose" | "conflict" | "blocked" | "unsupported";
interface PlanItem {
  key: string;
  reportId: string;
  gpoName: string;
  settingName: string;
  gpoValue: string;
  category: string | null;
  minimumOs: string | null;
  status: Status;
  reason: string | null;
  definitionId: string | null;
  intuneName: string | null;
  intuneValue: string | null;
  options: { itemId: string; label: string }[] | null;
  suggestion: string | null;
  chosenOption: string | null;
  included: boolean;
  conflictsWith: string[];
}
interface Summary { total: number; ready: number; choose: number; conflict: number; blocked: number; unsupported: number; included: number }
interface Decision { include?: boolean; option?: string }
interface CreateResult {
  policyId: string;
  name: string;
  settingCount: number;
  verification: { checked: number; missing: string[]; unexpected: string[]; ok: boolean };
}

type Step = "choose" | "review" | "create" | "done";

const STATUS: Record<Status, { label: string; pill: string; hint: string }> = {
  ready: { label: "Ready", pill: "bg-green-400/[0.12] text-green-300", hint: "Converts exactly" },
  choose: { label: "Needs a choice", pill: "bg-brand-400/[0.14] text-brand-300", hint: "Pick the Intune option" },
  conflict: { label: "Conflict", pill: "bg-red-400/[0.14] text-red-300", hint: "GPOs disagree; keep one" },
  blocked: { label: "Can't migrate exactly", pill: "bg-orange-400/[0.14] text-orange-300", hint: "Left out, with the reason" },
  unsupported: { label: "Not in Intune", pill: "bg-gray-800 text-gray-400", hint: "No Intune equivalent" },
};

async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data as T;
}

// ─── Panel ───────────────────────────────────────────────────────────

/** GPO → Settings Catalog: pick GPOs, review every setting, create one verified policy. */
export default function GpoMigrationPanel() {
  const [step, setStep] = useState<Step>("choose");
  const [selected, setSelected] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [result, setResult] = useState<CreateResult | null>(null);
  const [reports, setReports] = useState<GpoReport[] | null>(null);

  const start = (ids: string[]) => { setSelected(ids); setDecisions({}); setStep("review"); };
  const reset = () => { setStep("choose"); setResult(null); setDecisions({}); };

  return (
    <div className="h-full overflow-y-auto">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 px-8 py-5 border-b border-gray-800">
        <div className="flex-1 min-w-[240px]">
          <p className="text-xs text-gray-500 mb-1">Group Policy → Settings Catalog</p>
          <h1 className="text-2xl font-semibold tracking-tight text-gray-50">Policy Migration</h1>
        </div>
        <Stepper step={step} />
      </header>
      <div className="px-8 pt-7 pb-12 max-w-[1400px]">
        {step === "choose" && <ChooseStep reports={reports} setReports={setReports} initial={selected} onNext={start} />}
        {step === "review" && (
          <ReviewStep
            reportIds={selected}
            decisions={decisions}
            setDecisions={setDecisions}
            onBack={() => setStep("choose")}
            onNext={() => setStep("create")}
          />
        )}
        {step === "create" && (
          <CreateStep
            reportIds={selected}
            reportNames={(reports ?? []).filter((r) => selected.includes(r.id)).map((r) => r.displayName)}
            decisions={decisions}
            onBack={() => setStep("review")}
            onDone={(r) => { setResult(r); setStep("done"); }}
          />
        )}
        {step === "done" && result && <DoneStep result={result} onAgain={reset} />}
      </div>
    </div>
  );
}

function Stepper({ step }: { step: Step }) {
  const steps: [Step, string][] = [["choose", "Choose GPOs"], ["review", "Review"], ["create", "Create"], ["done", "Done"]];
  const at = steps.findIndex(([s]) => s === step);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-[13px]" aria-label="Progress">
      {steps.map(([s, label], i) => (
        <li key={s} className="flex items-center gap-2" aria-current={i === at ? "step" : undefined}>
          <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold ${
            i < at ? "bg-brand-400 text-[#1A1405]" : i === at ? "border-2 border-brand-400 text-brand-300" : "border border-gray-700 text-gray-500"
          }`}>{i < at ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : i + 1}</span>
          <span className={i === at ? "text-gray-100 font-medium" : "text-gray-500"}>{label}</span>
          {i < steps.length - 1 && <span className="w-6 h-px bg-gray-700" aria-hidden="true" />}
        </li>
      ))}
    </ol>
  );
}

// ─── Step 1: choose GPOs ─────────────────────────────────────────────

function ChooseStep({ reports, setReports, initial, onNext }: {
  reports: GpoReport[] | null; setReports: (r: GpoReport[]) => void; initial: string[]; onNext: (ids: string[]) => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set(initial));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const [uploads, setUploads] = useState<{ file: string; results: GpoImportResult[] | null; error: string | null }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setReports((await api<{ reports: GpoReport[] }>("/api/gpo-migration/reports")).reports); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [setReports]);

  useEffect(() => { if (!reports) void load(); }, [reports, load]);

  const upload = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      setUploads((u) => [{ file: file.name, results: null, error: null }, ...u]);
      try {
        const results = await importGpoFile(file);
        setUploads((u) => u.map((x) => (x.file === file.name && !x.results && !x.error ? { ...x, results } : x)));
        const ids = results.filter((r) => r.status === "imported" && r.reportId).map((r) => r.reportId!);
        if (ids.length) setPicked((p) => new Set([...p, ...ids]));
      } catch (e) {
        setUploads((u) => u.map((x) => (x.file === file.name && !x.results && !x.error ? { ...x, error: e instanceof Error ? e.message : String(e) } : x)));
      }
    }
    await load();
  };

  const shown = (reports ?? []).filter((r) => !filter || r.displayName.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-4">
        <div>
          <h2 className="text-base font-semibold text-gray-50">Add GPO exports</h2>
          <p className="text-sm text-gray-400 mt-1">
            Drop GPMC XML reports (<span className="font-mono text-[13px]">Save Report…</span> or <span className="font-mono text-[13px]">Get-GPOReport -ReportType Xml</span>),
            a multi-GPO report, or a ZIP of a <span className="font-mono text-[13px]">Backup-GPO</span> folder. They're imported into Intune's Group Policy analytics, which maps each setting.
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void upload(e.dataTransfer.files); }}
          className={`flex flex-col items-center justify-center gap-2 py-8 rounded-[12px] border-2 border-dashed text-sm transition-colors ${
            dragging ? "border-brand-400 bg-brand-400/[0.06] text-brand-200" : "border-gray-700 text-gray-400 hover:border-gray-600 hover:text-gray-200"
          }`}
        >
          <Upload size={22} aria-hidden="true" />
          <span><strong className="font-semibold text-gray-200">Choose files</strong> or drop them here</span>
          <span className="text-xs text-gray-500">.xml or .zip, up to 15 MB</span>
        </button>
        <input ref={fileRef} type="file" accept={GPO_FILE_ACCEPT} multiple className="hidden" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
        {uploads.length > 0 && (
          <ul className="flex flex-col gap-1.5 text-[13px]">
            {uploads.map((u, i) => (
              <li key={`${u.file}-${i}`} className="flex flex-col gap-1 px-3 py-2 rounded-lg bg-gray-950 border border-gray-800">
                <span className="flex items-center gap-2 text-gray-200">
                  {!u.results && !u.error ? <Loader2 size={14} className="animate-spin text-gray-500" aria-hidden="true" /> : null}
                  {u.file}
                  {!u.results && !u.error && <span className="text-gray-500">importing… this can take a minute</span>}
                </span>
                {u.error && <span className="text-red-300">{u.error}</span>}
                {u.results?.map((r) => (
                  <span key={r.name} className={`flex items-start gap-1.5 ${r.status === "imported" ? "text-green-300" : "text-red-300"}`}>
                    {r.status === "imported" ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> : <XCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />}
                    <span>{r.name}{r.error ? `: ${r.error}` : " imported and selected"}</span>
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex flex-col gap-4 !p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-5">
          <div>
            <h2 className="text-base font-semibold text-gray-50">Imported GPOs</h2>
            <p className="text-sm text-gray-400 mt-0.5">Pick one or more. Several GPOs become one Settings Catalog policy; conflicts are flagged.</p>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 h-10 px-3 rounded-[10px] border border-gray-800 bg-gray-950 text-gray-500 focus-within:border-brand-400/60">
              <Search size={15} aria-hidden="true" />
              <span className="sr-only">Filter GPOs</span>
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter GPOs" className="w-44 bg-transparent outline-none text-sm text-gray-100 placeholder:text-gray-500" />
            </label>
            <button type="button" onClick={() => void load()} aria-label="Refresh the GPO list" className="w-10 h-10 flex items-center justify-center rounded-[10px] border border-gray-800 text-gray-400 hover:text-gray-100">
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} aria-hidden="true" />
            </button>
          </div>
        </div>
        {error && <p className="mx-6 text-sm text-red-300">{error}</p>}
        {!reports ? (
          <EmptyNote className="mx-6 mb-6">{loading ? "Loading GPOs…" : "No GPOs loaded."}</EmptyNote>
        ) : shown.length === 0 ? (
          <EmptyNote className="mx-6 mb-6">{reports.length ? "No GPO matches that filter." : "No GPOs imported yet. Add an export above."}</EmptyNote>
        ) : (
          <ul className="px-2 pb-2">
            {shown.map((r, i) => {
              const pct = r.totalSettingsCount ? Math.round((r.supportedSettingsCount / r.totalSettingsCount) * 100) : 0;
              const on = picked.has(r.id);
              const empty = r.totalSettingsCount === 0;
              return (
                <li key={r.id} className={i ? "border-t border-gray-800/70" : ""}>
                  <label className={`flex items-center gap-4 px-4 py-3 rounded-[10px] cursor-pointer ${on ? "bg-[#161A24]" : "hover:bg-gray-800/40"} ${empty ? "opacity-60" : ""}`}>
                    <input type="checkbox" checked={on} disabled={empty} onChange={() => toggle(r.id)} className="w-4 h-4 accent-[#E6B33E]" />
                    <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                      <span className="text-sm font-medium text-gray-100 truncate">{r.displayName}</span>
                      <span className="text-xs text-gray-500">
                        {empty ? "No settings to migrate" : `${r.supportedSettingsCount} of ${r.totalSettingsCount} settings supported by Intune`}
                        {r.groupPolicyLastModifiedDateTime && ` · GPO changed ${new Date(r.groupPolicyLastModifiedDateTime).toLocaleDateString()}`}
                      </span>
                    </span>
                    {!empty && (
                      <span className="hidden sm:flex items-center gap-2 w-[160px]">
                        <span className="flex-1 h-1.5 rounded-full bg-gray-800" aria-hidden="true">
                          <span className={`block h-full rounded-full ${pct === 100 ? "bg-green-400" : pct >= 50 ? "bg-brand-400" : "bg-orange-400"}`} style={{ width: `${pct}%` }} />
                        </span>
                        <span className="w-10 text-right text-xs tabular-nums text-gray-400">{pct}%</span>
                      </span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="flex items-center justify-end gap-3">
        <span className="text-sm text-gray-400">{picked.size} selected</span>
        <button
          type="button"
          disabled={!picked.size}
          onClick={() => onNext([...picked])}
          className="flex items-center gap-2 h-11 px-5 rounded-[10px] bg-brand-400 text-[#1A1405] text-sm font-semibold hover:bg-brand-300 disabled:opacity-50"
        >
          Review settings <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

// ─── Step 2: review ──────────────────────────────────────────────────

function ReviewStep({ reportIds, decisions, setDecisions, onBack, onNext }: {
  reportIds: string[]; decisions: Record<string, Decision>;
  setDecisions: (fn: (d: Record<string, Decision>) => Record<string, Decision>) => void;
  onBack: () => void; onNext: () => void;
}) {
  const [items, setItems] = useState<PlanItem[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Status | "all">("all");
  const [search, setSearch] = useState("");
  const reqRef = useRef(0);

  // Re-plan on every decision: the server is the single source of truth for
  // conflicts and nesting, and caches make this cheap after the first call.
  useEffect(() => {
    const req = ++reqRef.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const plan = await api<{ items: PlanItem[]; summary: Summary }>("/api/gpo-migration/plan", { reportIds, decisions });
        if (req !== reqRef.current) return;
        setItems(plan.items); setSummary(plan.summary); setError(null);
      } catch (e) {
        if (req === reqRef.current) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (req === reqRef.current) setLoading(false);
      }
    }, items ? 200 : 0);
    return () => clearTimeout(t);
  }, [reportIds, decisions]); // eslint-disable-line react-hooks/exhaustive-deps

  const multi = new Set((items ?? []).map((i) => i.reportId)).size > 1;
  const byKey = useMemo(() => new Map((items ?? []).map((i) => [i.key, i])), [items]);
  const shown = (items ?? []).filter((i) => {
    if (filter !== "all" && i.status !== filter && !(filter === "choose" && i.chosenOption)) return false;
    const q = search.trim().toLowerCase();
    return !q || `${i.settingName} ${i.intuneName ?? ""} ${i.gpoName} ${i.category ?? ""}`.toLowerCase().includes(q);
  });
  const pending = (items ?? []).filter((i) => i.status === "choose");
  const withSuggestion = pending.filter((i) => i.suggestion);

  const decide = (key: string, d: Decision) => setDecisions((all) => ({ ...all, [key]: { ...all[key], ...d } }));
  const useSuggestions = () => setDecisions((all) => {
    const next = { ...all };
    for (const i of withSuggestion) next[i.key] = { ...next[i.key], option: i.suggestion! };
    return next;
  });

  const exportCsv = () => {
    const cols = ["GPO", "GPO setting", "GPO value", "Status", "Intune setting", "Intune value", "Reason", "Minimum OS"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = (items ?? []).map((i) => [i.gpoName, i.settingName, i.gpoValue, STATUS[i.status].label, i.intuneName, i.intuneValue, i.reason, i.minimumOs].map(esc).join(","));
    const url = URL.createObjectURL(new Blob([[cols.map(esc).join(","), ...rows].join("\r\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "gpo-migration-review.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  if (error && !items) {
    return (
      <Card className="flex items-start gap-3">
        <AlertTriangle size={18} className="text-orange-400 mt-0.5 shrink-0" aria-hidden="true" />
        <div className="flex-1"><p className="text-sm font-medium text-gray-100">Couldn't analyse the GPOs</p><p className="text-sm text-gray-400 mt-1">{error}</p></div>
        <button type="button" onClick={onBack} className="h-9 px-3 rounded-lg border border-gray-700 text-sm text-gray-200">Back</button>
      </Card>
    );
  }
  if (!items || !summary) {
    return <Card className="flex items-center gap-3 text-sm text-gray-400"><Loader2 size={16} className="animate-spin" aria-hidden="true" />Reading Microsoft's mapping and the Settings Catalog definitions…</Card>;
  }

  const tiles: [Status, number][] = [["ready", summary.ready], ["choose", summary.choose], ["conflict", summary.conflict], ["blocked", summary.blocked], ["unsupported", summary.unsupported]];

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {tiles.map(([s, n]) => (
          <button
            key={s}
            type="button"
            aria-pressed={filter === s}
            onClick={() => setFilter(filter === s ? "all" : s)}
            className={`text-left px-4 py-3.5 rounded-[12px] border transition-colors ${filter === s ? "border-brand-400/60 bg-[#161A24]" : "border-gray-800 bg-gray-900 hover:border-gray-700"}`}
          >
            <span className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold ${STATUS[s].pill}`}>{STATUS[s].label}</span>
            <span className="block mt-2 text-3xl font-semibold tabular-nums text-gray-50">{n}</span>
            <span className="block text-xs text-gray-500 mt-0.5">{STATUS[s].hint}</span>
          </button>
        ))}
      </div>

      {(pending.length > 0 || summary.conflict > 0) && (
        <div className="flex flex-wrap items-center gap-3 px-5 py-4 rounded-[12px] border border-[#3A3220] bg-[#15130D] text-sm">
          <AlertTriangle size={17} className="text-brand-400 shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-[240px] text-gray-200">
            {summary.conflict > 0 && <>{summary.conflict} settings conflict between GPOs; untick the ones you don't want. </>}
            {pending.length > 0 && <>{pending.length} settings need you to pick the Intune option; until then they're left out.</>}
          </span>
          {withSuggestion.length > 0 && (
            <button type="button" onClick={useSuggestions} className="flex items-center gap-2 h-9 px-3.5 rounded-lg border border-[#4A3F24] text-brand-300 font-medium hover:bg-[#2A2416]">
              <Sparkles size={15} aria-hidden="true" /> Use the {withSuggestion.length} suggestions
            </button>
          )}
        </div>
      )}

      <Card className="!p-0 flex flex-col">
        <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-gray-800">
          <label className="flex items-center gap-2 flex-1 min-w-[220px] max-w-[420px] h-10 px-3 rounded-[10px] border border-gray-800 bg-gray-950 text-gray-500 focus-within:border-brand-400/60">
            <Search size={15} aria-hidden="true" />
            <span className="sr-only">Search settings</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search settings" className="flex-1 min-w-0 bg-transparent outline-none text-sm text-gray-100 placeholder:text-gray-500" />
          </label>
          {filter !== "all" && (
            <button type="button" onClick={() => setFilter("all")} className="h-10 px-3 rounded-[10px] text-sm text-gray-400 hover:text-gray-100">Show all {summary.total}</button>
          )}
          <span className="flex-1" />
          {loading && <Loader2 size={15} className="animate-spin text-gray-500" aria-label="Updating" />}
          <button type="button" onClick={exportCsv} className="flex items-center gap-2 h-10 px-3.5 rounded-[10px] border border-gray-800 text-sm text-gray-300 hover:border-gray-700">
            <Download size={15} aria-hidden="true" /> Export CSV
          </button>
        </div>
        {shown.length === 0 ? (
          <EmptyNote className="m-5">Nothing here.</EmptyNote>
        ) : (
          <ul>
            {shown.map((i) => (
              <ReviewRow key={i.key} item={i} multi={multi} byKey={byKey} decision={decisions[i.key]} decide={decide} />
            ))}
          </ul>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="flex items-center gap-2 h-11 px-4 rounded-[10px] text-sm text-gray-300 hover:text-gray-100">
          <ArrowLeft size={16} aria-hidden="true" /> Back
        </button>
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray-400">{summary.included} settings will be migrated</span>
          <button
            type="button"
            disabled={summary.included === 0 || summary.conflict > 0 || loading}
            onClick={onNext}
            title={summary.conflict > 0 ? "Resolve the conflicts first" : undefined}
            className="flex items-center gap-2 h-11 px-5 rounded-[10px] bg-brand-400 text-[#1A1405] text-sm font-semibold hover:bg-brand-300 disabled:opacity-50"
          >
            Continue <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

function ReviewRow({ item: i, multi, byKey, decision, decide }: {
  item: PlanItem; multi: boolean; byKey: Map<string, PlanItem>; decision: Decision | undefined;
  decide: (key: string, d: Decision) => void;
}) {
  const decided = !!i.chosenOption;
  const showsPicker = i.status === "choose" || decided;
  const canToggle = i.status === "ready" || i.status === "conflict";
  const id = `row-${i.key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  return (
    <li className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_220px] gap-x-6 gap-y-2 px-5 py-3.5 border-t border-gray-800/70 first:border-t-0">
      <div className="min-w-0 flex gap-3">
        {canToggle ? (
          <input
            id={id}
            type="checkbox"
            checked={i.included}
            onChange={(e) => decide(i.key, { include: e.target.checked })}
            className="mt-1 w-4 h-4 shrink-0 accent-[#E6B33E]"
            aria-label={`Migrate ${i.settingName}`}
          />
        ) : <span className="w-4 shrink-0" aria-hidden="true" />}
        <div className="min-w-0">
          <label htmlFor={canToggle ? id : undefined} className="block text-sm font-medium text-gray-100 break-words">{i.settingName}</label>
          <p className="text-xs text-gray-500 mt-0.5 break-words">
            {multi && <span className="text-gray-400">{i.gpoName} · </span>}
            GPO: <span className="text-gray-300">{i.gpoValue || "—"}</span>
            {i.category && <> · {i.category}</>}
          </p>
        </div>
      </div>

      <div className="min-w-0 text-[13px]">
        {showsPicker && i.options ? (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">{i.intuneName}</span>
            <label className="sr-only" htmlFor={`${id}-opt`}>Intune option for {i.settingName}</label>
            <select
              id={`${id}-opt`}
              value={decision?.option ?? i.chosenOption ?? ""}
              onChange={(e) => decide(i.key, { option: e.target.value || undefined })}
              className="w-full h-9 rounded-lg border border-gray-700 bg-gray-950 px-2 text-[13px] text-gray-100"
            >
              <option value="">Choose the Intune option…</option>
              {i.options.map((o) => (
                <option key={o.itemId} value={o.itemId}>{o.label}{o.itemId === i.suggestion ? "  (suggested)" : ""}</option>
              ))}
            </select>
          </div>
        ) : i.intuneValue !== null ? (
          <p className="break-words">
            <span className="text-gray-500">{i.intuneName}</span>
            <span className="block text-gray-100">{i.intuneValue}</span>
          </p>
        ) : (
          <p className="text-gray-500 break-words">{i.intuneName ?? "—"}</p>
        )}
      </div>

      <div className="flex flex-col gap-1 lg:items-end text-xs">
        <span className={`self-start lg:self-end px-2 py-0.5 rounded-md text-[11px] font-semibold ${STATUS[decided ? "ready" : i.status].pill}`}>
          {decided ? "Ready (your choice)" : STATUS[i.status].label}
        </span>
        {i.status === "conflict" && (
          <span className="text-red-300 lg:text-right">Conflicts with {i.conflictsWith.map((k) => byKey.get(k)?.gpoName).filter(Boolean).join(", ")}</span>
        )}
        {(i.status === "blocked" || i.status === "unsupported" || (!i.included && i.status === "ready" && i.reason)) && i.reason && (
          <span className="text-gray-400 lg:text-right">{i.reason}</span>
        )}
        {i.minimumOs && <span className="text-gray-500 lg:text-right">Windows {i.minimumOs}+</span>}
      </div>
    </li>
  );
}

// ─── Step 3: create ──────────────────────────────────────────────────

function CreateStep({ reportIds, reportNames, decisions, onBack, onDone }: {
  reportIds: string[]; reportNames: string[]; decisions: Record<string, Decision>;
  onBack: () => void; onDone: (r: CreateResult) => void;
}) {
  const [name, setName] = useState(reportNames.length === 1 ? `Migrated – ${reportNames[0]}` : `Migrated – ${reportNames.length} GPOs`);
  const [description, setDescription] = useState(`Migrated from GPO: ${reportNames.join(", ")}`);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ summary: Summary }>("/api/gpo-migration/plan", { reportIds, decisions })
      .then((p) => setSummary(p.summary))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [reportIds, decisions]);

  const create = async () => {
    setBusy(true); setError(null);
    try { onDone(await api<CreateResult>("/api/gpo-migration/create", { reportIds, decisions, name, description })); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col gap-5 max-w-[760px]">
      <Card className="flex flex-col gap-5">
        <div>
          <h2 className="text-base font-semibold text-gray-50">Create the Settings Catalog policy</h2>
          <p className="text-sm text-gray-400 mt-1">One Windows policy with every setting you kept. It's created <strong className="font-semibold text-gray-200">unassigned</strong>, so no device gets it until you assign it, and every value is read back and checked against the GPO.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="mig-name" className="text-sm font-medium text-gray-200">Policy name</label>
          <input id="mig-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} className="h-11 px-3 rounded-[10px] border border-gray-700 bg-gray-950 text-sm text-gray-100 focus:border-brand-400/60 outline-none" />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="mig-desc" className="text-sm font-medium text-gray-200">Description</label>
          <textarea id="mig-desc" value={description} maxLength={1000} rows={3} onChange={(e) => setDescription(e.target.value)} className="px-3 py-2.5 rounded-[10px] border border-gray-700 bg-gray-950 text-sm text-gray-100 focus:border-brand-400/60 outline-none resize-y" />
        </div>
        {summary && (
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div className="px-3 py-2.5 rounded-lg bg-gray-950 border border-gray-800"><dt className="text-xs text-gray-500">Settings written</dt><dd className="text-xl font-semibold text-gray-50 tabular-nums">{summary.included}</dd></div>
            <div className="px-3 py-2.5 rounded-lg bg-gray-950 border border-gray-800"><dt className="text-xs text-gray-500">Still need a choice</dt><dd className="text-xl font-semibold text-gray-50 tabular-nums">{summary.choose}</dd></div>
            <div className="px-3 py-2.5 rounded-lg bg-gray-950 border border-gray-800"><dt className="text-xs text-gray-500">Can't migrate exactly</dt><dd className="text-xl font-semibold text-gray-50 tabular-nums">{summary.blocked}</dd></div>
            <div className="px-3 py-2.5 rounded-lg bg-gray-950 border border-gray-800"><dt className="text-xs text-gray-500">Not in Intune</dt><dd className="text-xl font-semibold text-gray-50 tabular-nums">{summary.unsupported}</dd></div>
          </dl>
        )}
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      </Card>
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} disabled={busy} className="flex items-center gap-2 h-11 px-4 rounded-[10px] text-sm text-gray-300 hover:text-gray-100">
          <ArrowLeft size={16} aria-hidden="true" /> Back to review
        </button>
        <button type="button" onClick={() => void create()} disabled={busy || !name.trim() || !summary?.included}
          className="flex items-center gap-2 h-11 px-5 rounded-[10px] bg-brand-400 text-[#1A1405] text-sm font-semibold hover:bg-brand-300 disabled:opacity-50">
          {busy ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Creating and verifying…</> : <>Create policy ({summary?.included ?? "…"} settings)</>}
        </button>
      </div>
    </div>
  );
}

// ─── Step 4: done ────────────────────────────────────────────────────

function DoneStep({ result, onAgain }: { result: CreateResult; onAgain: () => void }) {
  const navigateTo = useNavigationStore((s) => s.navigateTo);
  const v = result.verification;
  return (
    <div className="flex flex-col gap-5 max-w-[760px]">
      <Card className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          {v.ok
            ? <CheckCircle2 size={26} className="text-green-400 shrink-0" aria-hidden="true" />
            : <AlertTriangle size={26} className="text-orange-400 shrink-0" aria-hidden="true" />}
          <div>
            <h2 className="text-xl font-semibold text-gray-50">{result.name}</h2>
            <p className="text-sm text-gray-300 mt-1">
              {v.ok
                ? `Created with ${result.settingCount} settings. Intune stored all ${v.checked} values exactly as the GPO had them.`
                : `Created, but the read-back didn't match: ${v.missing.length} values missing and ${v.unexpected.length} unexpected. Review the policy in Intune before assigning it.`}
            </p>
            <p className="text-sm text-gray-400 mt-1">The policy isn't assigned yet, so no device receives it.</p>
          </div>
        </div>
        {!v.ok && (
          <pre className="max-h-48 overflow-auto rounded-lg bg-gray-950 border border-gray-800 p-3 text-xs text-gray-300">
            {[...v.missing.map((l) => `missing     ${l}`), ...v.unexpected.map((l) => `unexpected  ${l}`)].join("\n")}
          </pre>
        )}
        <p className="text-xs text-gray-500 font-mono break-all">Policy ID {result.policyId}</p>
      </Card>
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => navigateTo("agent", { query: `Assign the Settings Catalog policy "${result.name}" (id ${result.policyId}). Ask me which groups first.` })}
          className="flex items-center gap-2 h-11 px-4 rounded-[10px] bg-brand-400 text-[#1A1405] text-sm font-semibold hover:bg-brand-300"
        >
          <MessageSquare size={16} aria-hidden="true" /> Ask 007 to assign it
        </button>
        <a
          href="https://intune.microsoft.com/#view/Microsoft_Intune_DeviceSettings/DevicesMenu/~/configuration"
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 h-11 px-4 rounded-[10px] border border-gray-800 bg-gray-900 text-sm text-gray-200 hover:border-gray-700"
        >
          <ExternalLink size={16} aria-hidden="true" /> Open configuration policies in Intune
        </a>
        <button type="button" onClick={onAgain} className="h-11 px-4 rounded-[10px] text-sm text-gray-300 hover:text-gray-100">Migrate more GPOs</button>
      </div>
    </div>
  );
}
