import { useEffect, useMemo, useState } from "react";
import { RefreshCw, SlidersHorizontal, Search, Check, X, MessageSquare, Wand2, Download, CheckCircle2 } from "lucide-react";
import type { Alert, AlertSeverity } from "@intune-agent/shared";
import { useAlertStore } from "../../stores/alertStore.ts";
import { useNavigationStore } from "../../stores/navigationStore.ts";
import { inferDetailColumns, formatColumnLabel, formatCellValue, renderAlertCellValue } from "../AlertsPanel.tsx";
import { SEVERITY, SeverityPill, sortAlerts, EmptyNote } from "./ui.tsx";
import { timeAgo, humanize } from "./format.ts";

type Filter = "all" | AlertSeverity;
const DETAIL_ROWS = 25;
const USER_KEYS = ["userPrincipalName", "userDisplayName", "upn"];

/** Night Ops alerts: a severity-filtered queue on the left, one alert in depth on the right. */
export default function AlertsTriage() {
  const { alerts, configs, lastRunTimes, isLoading, lastFetched, refreshAlerts, acknowledgeAlert, dismissAlert, updateConfig } = useAlertStore();
  const navigateTo = useNavigationStore((s) => s.navigateTo);
  const clearNavigation = useNavigationStore((s) => s.clearNavigation);
  const pending = useNavigationStore((s) => s.pendingNavigation);

  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);

  // Arriving from the Command Center with a specific alert.
  useEffect(() => {
    if (pending?.panel === "alerts" && !pending.query) {
      if (pending.filter) {
        setSelected(pending.filter);
        setFilter("all");
        setSearch("");
      }
      clearNavigation();
    }
  }, [pending, clearNavigation]);

  const checkLabel = (type: string) => configs.find((c) => c.type === type)?.label ?? humanize(type);

  const sorted = useMemo(() => sortAlerts(alerts), [alerts]);
  const counts = useMemo(() => ({
    all: alerts.length,
    critical: alerts.filter((a) => a.severity === "critical").length,
    warning: alerts.filter((a) => a.severity === "warning").length,
    info: alerts.filter((a) => a.severity === "info").length,
  }), [alerts]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sorted.filter((a) =>
      (filter === "all" || a.severity === filter) &&
      (!q || a.title.toLowerCase().includes(q) || a.message.toLowerCase().includes(q) ||
        JSON.stringify(a.details ?? []).toLowerCase().includes(q)));
  }, [sorted, filter, search]);

  const current = list.find((a) => a.id === selected) ?? list[0];

  const latestRun = Object.values(lastRunTimes ?? {}).map((t) => new Date(t).getTime()).filter((t) => !Number.isNaN(t)).sort((a, b) => b - a)[0];
  const intervals = configs.filter((c) => c.enabled).map((c) => c.intervalMinutes);
  const minInterval = intervals.length ? Math.min(...intervals) : null;

  return (
    <div className="h-full flex flex-col">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 px-8 py-5 border-b border-gray-800">
        <div className="flex-1 min-w-[220px]">
          <p className="text-xs text-gray-500 mb-1">
            {minInterval ? `Checks run every ${minInterval} min` : "All checks are off"}
            {(latestRun || lastFetched) && ` · last run ${timeAgo(new Date(latestRun ?? lastFetched!))}`}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-gray-50">Alerts</h1>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            aria-expanded={showRules}
            onClick={() => setShowRules((s) => !s)}
            className="flex items-center gap-2 h-11 px-4 rounded-[10px] border border-gray-800 bg-gray-900 text-sm text-gray-200 hover:border-gray-700"
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            Alert rules
          </button>
          <button
            type="button"
            onClick={() => void refreshAlerts()}
            disabled={isLoading}
            aria-label="Run all checks now"
            className="w-11 h-11 flex items-center justify-center rounded-[10px] border border-gray-800 bg-gray-900 text-gray-400 hover:text-gray-100 disabled:opacity-60"
          >
            <RefreshCw size={17} className={isLoading ? "animate-spin" : ""} aria-hidden="true" />
          </button>
        </div>
      </header>

      {showRules && (
        <div className="px-8 py-4 border-b border-gray-800 bg-gray-900/60">
          <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-gray-400 mb-3">Checks</h2>
          <ul className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
            {configs.map((c) => (
              <li key={c.type} className="flex items-center gap-3 text-sm">
                <button
                  type="button"
                  role="switch"
                  aria-checked={c.enabled}
                  aria-label={`${c.label} check`}
                  onClick={() => void updateConfig(c.type, { enabled: !c.enabled })}
                  className={`relative w-9 h-5 shrink-0 rounded-full transition-colors ${c.enabled ? "bg-brand-500" : "bg-gray-700"}`}
                >
                  <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${c.enabled ? "translate-x-4" : "translate-x-0.5"}`} />
                </button>
                <span className="flex-1 text-gray-200" title={c.description}>{c.label}</span>
                <label className="sr-only" htmlFor={`int-${c.type}`}>{c.label} interval</label>
                <select
                  id={`int-${c.type}`}
                  value={c.intervalMinutes}
                  onChange={(e) => void updateConfig(c.type, { intervalMinutes: parseInt(e.target.value, 10) })}
                  className="h-8 rounded-md border border-gray-700 bg-gray-950 px-2 text-xs text-gray-300"
                >
                  <option value={5}>5 min</option>
                  <option value={15}>15 min</option>
                  <option value={30}>30 min</option>
                  <option value={60}>1 hour</option>
                  <option value={360}>6 hours</option>
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 px-8 py-4 border-b border-gray-800">
        <div role="group" aria-label="Filter by severity" className="flex gap-0.5 p-[3px] rounded-[10px] border border-gray-800 bg-gray-950">
          {(["all", "critical", "warning", "info"] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => { setFilter(f); setSelected(null); }}
              className={`flex items-center gap-2 h-9 px-3 rounded-lg text-[13px] ${filter === f ? "bg-gray-800 text-gray-100 font-semibold" : "text-gray-400 font-medium hover:text-gray-200"}`}
            >
              <span className="w-2 h-2 rounded-full" style={{ background: f === "all" ? "rgb(var(--gray-500))" : SEVERITY[f].dot }} aria-hidden="true" />
              {f === "all" ? "All" : SEVERITY[f].label}
              <span className="text-xs text-gray-500 tabular-nums">{counts[f]}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 flex-1 min-w-[220px] max-w-[360px] h-11 px-3 rounded-[10px] border border-gray-800 bg-gray-900 text-gray-500 focus-within:border-brand-400/60">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Filter alerts</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by title or device"
            className="flex-1 min-w-0 bg-transparent outline-none text-sm text-gray-100 placeholder:text-gray-500"
          />
        </label>
      </div>

      <div className="flex-1 min-h-0 flex">
        <div className="w-[400px] max-w-[45%] shrink-0 border-r border-gray-800 overflow-y-auto p-3 flex flex-col gap-1">
          {list.length === 0 ? (
            <EmptyNote className="m-2">
              {alerts.length === 0
                ? (isLoading ? "Running checks…" : "All clear — no alerts.")
                : "No alerts match this filter."}
            </EmptyNote>
          ) : (
            list.map((a) => {
              const on = a.id === current?.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSelected(a.id)}
                  className={`flex items-start gap-3 w-full px-3.5 py-3 rounded-[10px] border text-left transition-colors ${
                    on ? "bg-[#161A24] border-[#3A3220]" : "border-transparent hover:bg-gray-900"
                  } ${a.acknowledged ? "opacity-60" : ""}`}
                >
                  <span className="mt-1.5 w-2 h-2 shrink-0 rounded-full" style={{ background: SEVERITY[a.severity].dot }} aria-hidden="true" />
                  <span className="flex-1 min-w-0 flex flex-col gap-1">
                    <span className="flex items-baseline gap-2">
                      <span className="flex-1 text-sm font-medium text-gray-100 truncate">{a.title}</span>
                      <span className="text-xs text-gray-500 shrink-0">{timeAgo(a.timestamp)}</span>
                    </span>
                    <span className="text-xs text-gray-500 truncate">
                      <span style={{ color: SEVERITY[a.severity].dot }}>{SEVERITY[a.severity].label}</span>
                      {" · "}{checkLabel(a.checkType)} · {a.count} {a.count === 1 ? "item" : "items"}
                      {a.acknowledged && " · acknowledged"}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex-1 min-w-0 overflow-y-auto">
          {current ? (
            <AlertDetail
              key={current.id}
              alert={current}
              checkLabel={checkLabel(current.checkType)}
              onAcknowledge={() => void acknowledgeAlert(current.id)}
              onDismiss={() => { void dismissAlert(current.id); setSelected(null); }}
              onAsk={() => navigateTo("agent", {
                query: `Investigate this ${checkLabel(current.checkType)} alert: "${current.title}" — ${current.message} Explain the likely cause and propose a fix I can approve.`,
              })}
              onDraftScript={() => navigateTo("remediation", {
                query: `Remediate: ${current.title}. ${current.message}`,
              })}
            />
          ) : (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-gray-500">
              <CheckCircle2 size={32} className="text-green-400" aria-hidden="true" />
              <p className="text-sm text-gray-400">
                {alerts.length === 0 ? "All clear" : "Pick an alert to see its details"}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AlertDetail({ alert, checkLabel, onAcknowledge, onDismiss, onAsk, onDraftScript }: {
  alert: Alert; checkLabel: string;
  onAcknowledge: () => void; onDismiss: () => void; onAsk: () => void; onDraftScript: () => void;
}) {
  const details = (alert.details ?? []) as Record<string, unknown>[];
  const columns = inferDetailColumns(details);
  const users = new Set(
    details.map((d) => USER_KEYS.map((k) => d[k]).find((v) => typeof v === "string" && v)).filter(Boolean)
  ).size;

  const exportCsv = () => {
    const esc = (v: unknown) => `"${formatCellValue(v).replace(/"/g, '""')}"`;
    const csv = [columns.map((c) => esc(formatColumnLabel(c))).join(","), ...details.map((d) => columns.map((c) => esc(d[c])).join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${alert.title.replace(/[^\w-]+/g, "-").toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-labelledby="alert-detail-h" className="flex flex-col gap-6 px-8 py-7 max-w-[960px]">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-gray-500">
        <SeverityPill severity={alert.severity} />
        <span>{checkLabel}</span>
        <span aria-hidden="true">·</span>
        <span>Raised {timeAgo(alert.timestamp)}</span>
        {alert.acknowledged && <><span aria-hidden="true">·</span><span className="text-green-300">Acknowledged</span></>}
      </div>

      <div>
        <h2 id="alert-detail-h" className="text-[26px] font-semibold tracking-tight text-gray-50 leading-tight">{alert.title}</h2>
        <p className="mt-2.5 text-[15px] leading-relaxed text-gray-300 max-w-[70ch]">{alert.message}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat label="Affected items" value={String(alert.count)} />
        <Stat label="Users impacted" value={users ? String(users) : "—"} />
        <Stat label="Status" value={alert.acknowledged ? "Acknowledged" : "Open"} />
      </div>

      <div className="flex flex-wrap items-center gap-4 p-5 rounded-[14px] border border-[#3A3220] bg-[#15130D]">
        <div className="w-10 h-10 shrink-0 rounded-[10px] bg-[#2A2416] flex items-center justify-center font-display italic text-lg text-brand-400" aria-hidden="true">007</div>
        <div className="flex-[1_1_260px] min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-brand-400 mb-1">Next step</p>
          <p className="text-sm text-gray-200 leading-relaxed">
            Let 007 look into the cause and propose a fix, or draft a remediation script for these devices. Nothing changes until you approve it.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" onClick={onAsk} className="flex items-center gap-2 h-11 px-4 rounded-[10px] bg-brand-400 text-[#1A1405] text-sm font-semibold hover:bg-brand-300">
            <MessageSquare size={16} aria-hidden="true" />
            Ask 007 to investigate
          </button>
          <button type="button" onClick={onDraftScript} className="flex items-center gap-2 h-11 px-4 rounded-[10px] border border-[#4A3F24] text-brand-300 text-sm font-medium hover:bg-[#2A2416]">
            <Wand2 size={16} aria-hidden="true" />
            Draft a remediation
          </button>
        </div>
      </div>

      {details.length > 0 && columns.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-gray-50">Affected items</h3>
            <button type="button" onClick={exportCsv} className="flex items-center gap-1.5 h-9 px-3 rounded-lg border border-gray-800 text-[13px] text-gray-300 hover:border-gray-700">
              <Download size={14} aria-hidden="true" />
              Export CSV
            </button>
          </div>
          <div className="rounded-[12px] border border-gray-800 overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="bg-gray-900 text-left">
                  {columns.map((c) => (
                    <th key={c} scope="col" className="px-4 py-2.5 text-xs font-medium text-gray-500 whitespace-nowrap">{formatColumnLabel(c)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {details.slice(0, DETAIL_ROWS).map((row, i) => (
                  <tr key={i} className="border-t border-gray-800/70">
                    {columns.map((c) => (
                      <td key={c} className="px-4 py-2.5 text-gray-300 max-w-[260px] truncate">{renderAlertCellValue(c, row[c])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {details.length > DETAIL_ROWS && (
              <p className="px-4 py-2.5 border-t border-gray-800 text-xs text-gray-500">
                Showing {DETAIL_ROWS} of {details.length}. Export CSV for the full list.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2.5 pt-2 border-t border-gray-800">
        {!alert.acknowledged && (
          <button type="button" onClick={onAcknowledge} className="flex items-center gap-2 h-11 px-4 mt-4 rounded-[10px] border border-gray-700 text-sm text-gray-100 hover:bg-gray-800">
            <Check size={16} aria-hidden="true" />
            Acknowledge
          </button>
        )}
        <button type="button" onClick={onDismiss} className="flex items-center gap-2 h-11 px-4 mt-4 rounded-[10px] text-sm text-gray-400 hover:text-red-300 hover:bg-gray-900">
          <X size={16} aria-hidden="true" />
          Dismiss
        </button>
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-3.5 rounded-[12px] border border-gray-800 bg-gray-900">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-gray-50">{value}</div>
    </div>
  );
}
