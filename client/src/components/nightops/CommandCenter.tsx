import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import {
  RefreshCw, MessageSquare, Search, Monitor, CheckCircle2, Lock, Clock,
  ChevronUp, ChevronDown, AlertTriangle,
} from "lucide-react";
import type { Alert } from "@intune-agent/shared";
import { useAlertStore } from "../../stores/alertStore.ts";
import { useTenantStore } from "../../stores/tenantStore.ts";
import { useNavigationStore } from "../../stores/navigationStore.ts";
import { timeAgo, formatNumber, signed, shortDate, humanize } from "./format.ts";
import { Card, SeverityPill, SEVERITY, sortAlerts, EmptyNote } from "./ui.tsx";

// ─── Data ────────────────────────────────────────────────────────────

interface PostureDevice { deviceName: string; operatingSystem: string }
interface TrendPoint { date: string; avg: number }
interface Posture {
  generatedAt: string;
  current: {
    totalDevices: number; complianceRate: number; encryptionRate: number; staleRate: number;
    compliantDevices: number; encryptedDevices: number; staleDevices: number;
  };
  deviceLists: Record<string, PostureDevice[]>;
  deltas: Record<string, { delta: number }>;
  trends: Record<string, TrendPoint[]>;
}
interface Task { id: string; name: string; schedule: string; enabled: boolean; lastRun: string | null; lastError: string | null }
interface Cve { cveId: string; title: string; severity: string; isExploited: boolean; affectedDeviceCount: number; affectedProducts: string[]; status: string }

type Range = 7 | 30 | 90;
const STALE_AFTER_MS = 5 * 60_000;

interface CommandCenterState {
  posture: Partial<Record<Range, { data: Posture; at: number }>>;
  postureError: string | null;
  postureLoading: boolean;
  tasks: Task[] | null;
  cves: Cve[] | null;
  loadPosture: (range: Range, force?: boolean) => Promise<void>;
  loadSide: () => Promise<void>;
}

/** Cached per range so coming back to the Command Center doesn't re-query Graph. */
const useCommandCenterStore = create<CommandCenterState>((set, get) => ({
  posture: {},
  postureError: null,
  postureLoading: false,
  tasks: null,
  cves: null,

  loadPosture: async (range, force = false) => {
    const cached = get().posture[range];
    if (!force && cached && Date.now() - cached.at < STALE_AFTER_MS) return;
    set({ postureLoading: true, postureError: null });
    try {
      const res = await fetch(`/api/security-posture?days=${range}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      set((s) => ({ posture: { ...s.posture, [range]: { data: body as Posture, at: Date.now() } } }));
    } catch (err) {
      set({ postureError: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ postureLoading: false });
    }
  },

  loadSide: async () => {
    const [tasks, cves] = await Promise.all([
      fetch("/api/tasks").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/cve?limit=50").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    set({ tasks: tasks?.tasks ?? [], cves: cves?.cves ?? [] });
  },
}));

/** Daily compliance (or any count) as a % of the fleet on the same day. */
function pctSeries(trends: Record<string, TrendPoint[]>, metric: string): TrendPoint[] {
  const totals = new Map((trends.total_devices ?? []).map((p) => [p.date, p.avg]));
  return (trends[metric] ?? [])
    .filter((p) => (totals.get(p.date) ?? 0) > 0)
    .map((p) => ({ date: p.date, avg: (p.avg / (totals.get(p.date) as number)) * 100 }));
}

function weekDelta(series: TrendPoint[]): number | null {
  if (series.length < 2) return null;
  const last = series[series.length - 1].avg;
  const prev = series.length > 7 ? series[series.length - 8].avg : series[0].avg;
  return Math.round((last - prev) * 10) / 10;
}

const COMPLIANCE_TARGET = 95;

const PLATFORM_COLORS: Record<string, string> = {
  Windows: "#60A5FA", "iOS / iPadOS": "#5EEAD4", Android: "#A78BFA", macOS: "#E5E7EB", Linux: "#FBBF24", Other: "#8B92A5",
};

function platformOf(os: string | undefined): string {
  const o = (os ?? "").toLowerCase();
  if (o.startsWith("windows")) return "Windows";
  if (o.startsWith("ios") || o.startsWith("ipad")) return "iOS / iPadOS";
  if (o.startsWith("android")) return "Android";
  if (o.startsWith("mac")) return "macOS";
  if (o.includes("linux")) return "Linux";
  return "Other";
}

const SEV_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

// ─── Panel ───────────────────────────────────────────────────────────

export default function CommandCenter() {
  const [range, setRange] = useState<Range>(30);
  const [ask, setAsk] = useState("");
  const { posture, postureError, postureLoading, tasks, cves, loadPosture, loadSide } = useCommandCenterStore();
  const alerts = useAlertStore((s) => s.alerts);
  const alertConfigs = useAlertStore((s) => s.configs);
  const alertsFetchedAt = useAlertStore((s) => s.lastFetched);
  const fetchAlerts = useAlertStore((s) => s.fetchAlerts);
  const tenants = useTenantStore((s) => s.tenants);
  const navigateTo = useNavigationStore((s) => s.navigateTo);

  useEffect(() => { void loadPosture(range); }, [range, loadPosture]);
  useEffect(() => { void loadSide(); }, [loadSide]);

  const data = posture[range]?.data ?? null;
  const tenant = tenants.find((t) => t.isActive);
  const tenantName = tenant?.friendlyName || tenant?.displayName || "No tenant connected";

  const refresh = () => {
    void loadPosture(range, true);
    void loadSide();
    void fetchAlerts();
  };
  const askAgent = (query?: string) => navigateTo("agent", query ? { query } : undefined);

  const openAlerts = useMemo(() => sortAlerts(alerts.filter((a) => !a.acknowledged)), [alerts]);
  const checkLabel = (type: string) => alertConfigs.find((c) => c.type === type)?.label ?? humanize(type);

  return (
    <div className="h-full overflow-y-auto">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-4 px-8 py-5 border-b border-gray-800">
        <div className="flex-1 min-w-[240px]">
          <p className="text-xs text-gray-500 mb-1">
            {tenantName}
            {data && <> · Fleet data {timeAgo(data.generatedAt)}</>}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-gray-50">Command Center</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (ask.trim()) { askAgent(ask.trim()); setAsk(""); }
            }}
            className="flex items-center gap-2 w-[360px] max-w-full h-11 px-3 rounded-[10px] border border-gray-800 bg-gray-900 text-gray-500 focus-within:border-brand-400/60"
          >
            <Search size={16} aria-hidden="true" />
            <label htmlFor="cc-ask" className="sr-only">Ask 007 about your fleet</label>
            <input
              id="cc-ask"
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
              placeholder="Ask 007 about devices, policies, apps…"
              className="flex-1 min-w-0 bg-transparent outline-none text-sm text-gray-100 placeholder:text-gray-500"
            />
            <kbd className="font-mono text-[11px] text-gray-400 px-1.5 py-0.5 border border-gray-700 rounded">Enter</kbd>
          </form>
          <button
            type="button"
            onClick={refresh}
            aria-label="Refresh all data"
            className="w-11 h-11 flex items-center justify-center rounded-[10px] border border-gray-800 bg-gray-900 text-gray-400 hover:text-gray-100"
          >
            <RefreshCw size={17} className={postureLoading ? "animate-spin" : ""} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => askAgent()}
            className="flex items-center gap-2 h-11 px-4 rounded-[10px] bg-brand-400 text-[#1A1405] text-sm font-semibold hover:bg-brand-300"
          >
            <MessageSquare size={16} aria-hidden="true" />
            Ask 007
          </button>
        </div>
      </header>

      <div className="flex flex-col gap-6 px-8 pt-7 pb-12">
        <Briefing
          alert={openAlerts[0]}
          openCount={openAlerts.length}
          checkedAt={alertsFetchedAt}
          checkLabel={checkLabel}
          onOpen={(id) => navigateTo("alerts", { filter: id })}
          onAsk={askAgent}
        />

        {postureError && !data ? (
          <Card className="flex items-start gap-3">
            <AlertTriangle size={18} className="text-orange-400 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-100">Couldn’t load fleet data</p>
              <p className="text-sm text-gray-400 mt-1">{postureError}. Check that a tenant is connected and the app has Graph access.</p>
            </div>
            <button type="button" onClick={refresh} className="h-9 px-3 rounded-lg border border-gray-700 text-sm text-gray-200 hover:bg-gray-800">Try again</button>
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap gap-5">
              <Readiness data={data} />
              <div className="flex-[2_1_560px] min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-5">
                <KpiTiles data={data} />
              </div>
            </div>

            <div className="flex flex-wrap gap-5">
              <ComplianceTrend data={data} range={range} onRange={setRange} loading={postureLoading} />
              <PriorityQueue
                alerts={openAlerts.slice(0, 5)}
                checkLabel={checkLabel}
                onOpen={(id) => navigateTo("alerts", { filter: id })}
                onAll={() => navigateTo("alerts")}
              />
            </div>

            <div className="flex flex-wrap gap-5">
              <PlatformMix data={data} />
              <Operations tasks={tasks} onAll={() => navigateTo("tasks")} />
              <CveExposure cves={cves} onAll={() => navigateTo("cveMonitor")} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Sections ────────────────────────────────────────────────────────

function Briefing({ alert, openCount, checkedAt, checkLabel, onOpen, onAsk }: {
  alert: Alert | undefined; openCount: number; checkedAt: Date | null;
  checkLabel: (t: string) => string; onOpen: (id: string) => void; onAsk: (q: string) => void;
}) {
  const when = checkedAt ? new Date(checkedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <section aria-label="007 briefing" className="flex flex-wrap items-center gap-x-6 gap-y-4 px-6 py-5 rounded-[14px] border border-[#3A3220] bg-[#15130D]">
      <div className="w-12 h-12 shrink-0 rounded-xl bg-[#2A2416] flex items-center justify-center font-display italic text-xl text-brand-400" aria-hidden="true">007</div>
      <div className="flex-[1_1_420px] min-w-0">
        <p className="text-xs font-semibold uppercase tracking-[0.06em] text-brand-400 mb-1.5">
          Briefing{when && ` · ${when}`}
        </p>
        {alert ? (
          <p className="text-[15px] leading-relaxed text-gray-100">
            <strong className="font-semibold text-white">{alert.title}.</strong>{" "}
            {alert.message}
            {openCount > 1 && <span className="text-gray-400"> {openCount - 1} more open {openCount - 1 === 1 ? "alert" : "alerts"} after this one.</span>}
          </p>
        ) : (
          <p className="text-[15px] leading-relaxed text-gray-100">
            All quiet. No open alerts from the last round of checks.
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2.5">
        {alert ? (
          <>
            <button type="button" onClick={() => onOpen(alert.id)} className="h-11 px-4 rounded-[10px] border border-[#4A3F24] text-brand-300 text-sm font-medium hover:bg-[#2A2416]">
              Open in Alerts
            </button>
            <button
              type="button"
              onClick={() => onAsk(`Investigate this ${checkLabel(alert.checkType)} alert: "${alert.title}" — ${alert.message} Explain the likely cause and propose a fix I can approve.`)}
              className="h-11 px-4 rounded-[10px] bg-brand-400 text-[#1A1405] text-sm font-semibold hover:bg-brand-300"
            >
              Ask 007 for a fix
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => onAsk("Give me a short summary of my fleet's health: compliance, encryption, stale devices and anything I should look at today.")}
            className="h-11 px-4 rounded-[10px] border border-[#4A3F24] text-brand-300 text-sm font-medium hover:bg-[#2A2416]"
          >
            Ask 007 for a fleet summary
          </button>
        )}
      </div>
    </section>
  );
}

function Readiness({ data }: { data: Posture | null }) {
  if (!data) {
    return <Card className="flex-[1_1_380px] min-w-0 min-h-[320px] animate-pulse" aria-busy="true"><span className="sr-only">Loading fleet readiness</span></Card>;
  }
  const c = data.current;
  const factors = [
    { label: "Compliance", value: c.complianceRate },
    { label: "Encryption", value: c.encryptionRate },
    { label: "Sync freshness", value: 100 - c.staleRate },
  ];
  const score = Math.round(factors.reduce((s, f) => s + f.value, 0) / factors.length);
  const weakest = [...factors].sort((a, b) => a.value - b.value)[0];
  const verdict = score >= 85 ? "In good shape." : score >= 70 ? "Needs attention." : "At risk.";

  // Same score, a week back, from the recorded history.
  const comp = pctSeries(data.trends, "compliant_devices");
  const enc = pctSeries(data.trends, "encrypted_devices");
  const stale = pctSeries(data.trends, "stale_devices");
  const deltas = [weekDelta(comp), weekDelta(enc), weekDelta(stale)];
  const scoreDelta = deltas.every((d) => d !== null)
    ? Math.round(((deltas[0] as number) + (deltas[1] as number) - (deltas[2] as number)) / 3)
    : null;

  return (
    <Card as="section" aria-labelledby="readiness-h" className="flex-[1_1_380px] min-w-0 flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <h2 id="readiness-h" className="text-xs font-semibold uppercase tracking-[0.08em] text-gray-400">Fleet readiness</h2>
        {scoreDelta !== null && scoreDelta !== 0 && (
          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${scoreDelta > 0 ? "bg-green-400/[0.12] text-green-300" : "bg-orange-400/[0.14] text-orange-300"}`}>
            {scoreDelta > 0 ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
            {signed(scoreDelta)} this week
          </span>
        )}
      </div>
      <div className="flex items-baseline gap-2.5">
        <span className="font-display text-[112px] leading-[0.85] tracking-[-3px] text-[#F5F1E6]">{score}</span>
        <span className="text-lg text-gray-500">/ 100</span>
      </div>
      <p className="text-sm text-gray-400 leading-normal">
        {verdict} {weakest.value < 100 && <>{weakest.label} is what’s holding the score back.</>}
      </p>
      <div className="flex flex-col gap-3">
        {factors.map((f) => {
          const low = f.value < 80;
          return (
            <div key={f.label} className="grid grid-cols-[124px_minmax(0,1fr)_40px] items-center gap-3 text-[13px]">
              <span className="text-gray-300">{f.label}</span>
              <div className="h-1.5 rounded-full bg-gray-800" role="img" aria-label={`${f.label} ${f.value} of 100`}>
                <div className={`h-full rounded-full ${low ? "bg-orange-400" : "bg-brand-400"}`} style={{ width: `${f.value}%` }} />
              </div>
              <span className={`text-right tabular-nums ${low ? "text-orange-300" : "text-gray-100"}`}>{f.value}</span>
            </div>
          );
        })}
      </div>
      {c.totalDevices >= 500 && (
        <p className="text-xs text-gray-500">Scored on the first 500 managed devices Graph returned.</p>
      )}
    </Card>
  );
}

function KpiTiles({ data }: { data: Posture | null }) {
  if (!data) {
    return (
      <>
        {[0, 1, 2, 3].map((i) => <Card key={i} className="min-h-[140px] animate-pulse" aria-hidden="true" />)}
      </>
    );
  }
  const c = data.current;
  const comp = pctSeries(data.trends, "compliant_devices");
  const enc = pctSeries(data.trends, "encrypted_devices");
  const compDelta = weekDelta(comp);
  const encDelta = weekDelta(enc);
  const totalDelta = data.deltas.total_devices?.delta ?? 0;
  const staleDelta = data.deltas.stale_devices?.delta ?? 0;

  const tiles = [
    {
      label: "Managed devices", icon: Monitor, value: formatNumber(c.totalDevices),
      note: `${signed(totalDelta)} vs last week`, tone: totalDelta > 0 ? "good" : totalDelta < 0 ? "bad" : "flat",
      series: data.trends.total_devices ?? [], line: "#E6B33E",
    },
    {
      label: "Compliant", icon: CheckCircle2, value: `${c.complianceRate}%`,
      note: compDelta === null ? `${formatNumber(c.compliantDevices)} devices` : `${signed(compDelta, " pts")} vs last week`,
      tone: compDelta === null || compDelta === 0 ? "flat" : compDelta > 0 ? "good" : "bad",
      series: comp, line: "#E6B33E",
    },
    {
      label: "Encrypted", icon: Lock, value: `${c.encryptionRate}%`,
      note: encDelta === null ? `${formatNumber(c.encryptedDevices)} devices` : `${signed(encDelta, " pts")} vs last week`,
      tone: encDelta === null || encDelta === 0 ? "flat" : encDelta > 0 ? "good" : "bad",
      series: enc, line: "#E6B33E",
    },
    {
      label: "Stale (7d+ no sync)", icon: Clock, value: formatNumber(c.staleDevices),
      note: `${signed(staleDelta)} vs last week`, tone: staleDelta > 0 ? "bad" : staleDelta < 0 ? "good" : "flat",
      series: data.trends.stale_devices ?? [], line: staleDelta > 0 ? "#F87171" : "#E6B33E",
    },
  ] as const;

  const toneClass = { good: "text-green-300", bad: "text-red-300", flat: "text-gray-400" };
  return (
    <>
      {tiles.map((t) => (
        <Card key={t.label} className="flex flex-col justify-between gap-4 !p-[22px]">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-gray-400">{t.label}</span>
            <t.icon size={18} className="text-gray-500" aria-hidden="true" />
          </div>
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="text-4xl font-semibold tracking-tight tabular-nums text-gray-50">{t.value}</div>
              <div className={`text-xs mt-1 ${toneClass[t.tone]}`}>{t.note}</div>
            </div>
            <Sparkline points={t.series.slice(-14).map((p) => p.avg)} color={t.line} />
          </div>
        </Card>
      ))}
    </>
  );
}

function Sparkline({ points, color }: { points: number[]; color: string }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const d = points
    .map((v, i) => `${(i / (points.length - 1)) * 120},${36 - ((v - min) / span) * 32}`)
    .join(" ");
  return (
    <svg width="120" height="40" viewBox="0 0 120 40" fill="none" aria-hidden="true" className="shrink-0">
      <polyline points={d} stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ComplianceTrend({ data, range, onRange, loading }: {
  data: Posture | null; range: Range; onRange: (r: Range) => void; loading: boolean;
}) {
  const series = data ? pctSeries(data.trends, "compliant_devices") : [];
  const lo = Math.max(0, Math.floor(Math.min(COMPLIANCE_TARGET, ...series.map((p) => p.avg)) / 5) * 5 - 5);
  const hi = 100;
  const W = 640, H = 200;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const x = (i: number) => (series.length > 1 ? (i / (series.length - 1)) * W : 0);
  const line = series.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.avg).toFixed(1)}`).join(" ");
  const ticks = [hi, hi - (hi - lo) / 3, hi - ((hi - lo) * 2) / 3, lo].map((v) => Math.round(v));
  // A short series would repeat the first label as the middle one.
  const labelIdx = series.length > 1 ? [...new Set([0, Math.floor((series.length - 1) / 2), series.length - 1])] : [];
  const today = data?.current.complianceRate;

  return (
    <Card as="section" aria-labelledby="trend-h" className="flex-[3_1_560px] min-w-0 flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="trend-h" className="text-base font-semibold text-gray-50">Compliance trend</h2>
          <p className="text-[13px] text-gray-500 mt-1">Last {range} days · all platforms</p>
        </div>
        <div role="group" aria-label="Time range" className="flex gap-0.5 p-[3px] rounded-[9px] border border-gray-800 bg-gray-950">
          {([7, 30, 90] as Range[]).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={r === range}
              onClick={() => onRange(r)}
              className={`min-w-11 h-8 rounded-md text-xs ${r === range ? "bg-gray-800 text-gray-100 font-semibold" : "text-gray-400 font-medium hover:text-gray-200"}`}
            >
              {r}d
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <span className="text-3xl font-semibold tracking-tight tabular-nums text-gray-50">{today !== undefined ? `${today}%` : "—"}</span>
          <span className="text-[13px] text-gray-500">compliant today · target {COMPLIANCE_TARGET}%</span>
        </div>
        <div className="flex gap-4 text-xs text-gray-400" aria-hidden="true">
          <span className="flex items-center gap-1.5"><span className="w-3.5 h-0.5 bg-brand-400" />Compliant</span>
          <span className="flex items-center gap-1.5"><span className="w-3.5 border-t-2 border-dashed border-gray-500" />Target</span>
        </div>
      </div>
      {series.length < 2 ? (
        <EmptyNote className="h-[200px]">
          {loading ? "Loading trend…" : "The trend fills in as 007 records daily snapshots. Check back tomorrow."}
        </EmptyNote>
      ) : (
        <>
          <div className="flex gap-2.5">
            <div className="h-[200px] w-[38px] -my-1.5 flex flex-col justify-between text-[11px] text-gray-500 tabular-nums text-right" aria-hidden="true">
              {ticks.map((t, i) => <span key={i}>{t}%</span>)}
            </div>
            <div className="flex-1 min-w-0 h-[200px]">
              <svg width="100%" height="200" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block overflow-visible"
                role="img" aria-label={`Compliance went from ${series[0].avg.toFixed(1)}% to ${series[series.length - 1].avg.toFixed(1)}% over the last ${range} days`}>
                {[0, H / 3, (2 * H) / 3].map((gy) => <line key={gy} x1="0" x2={W} y1={gy} y2={gy} stroke="rgb(var(--gray-800))" vectorEffect="non-scaling-stroke" />)}
                <line x1="0" x2={W} y1={H} y2={H} stroke="rgb(var(--gray-700))" vectorEffect="non-scaling-stroke" />
                <line x1="0" x2={W} y1={y(COMPLIANCE_TARGET)} y2={y(COMPLIANCE_TARGET)} stroke="rgb(var(--gray-500))" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
                <path d={`${line} L${W},${H} L0,${H} Z`} fill="rgba(230,179,62,0.08)" />
                <path d={line} fill="none" stroke="#E6B33E" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </svg>
            </div>
          </div>
          <div className="flex justify-between pl-12 text-[11px] text-gray-500" aria-hidden="true">
            {labelIdx.map((i) => <span key={i}>{shortDate(series[i].date)}</span>)}
          </div>
        </>
      )}
    </Card>
  );
}

function PriorityQueue({ alerts, checkLabel, onOpen, onAll }: {
  alerts: Alert[]; checkLabel: (t: string) => string; onOpen: (id: string) => void; onAll: () => void;
}) {
  return (
    <Card as="section" aria-labelledby="queue-h" className="flex-[2_1_380px] min-w-0 flex flex-col !p-0">
      <div className="flex items-center justify-between gap-3 px-6 pt-[22px] pb-3">
        <h2 id="queue-h" className="text-base font-semibold text-gray-50">Priority queue</h2>
        <button type="button" onClick={onAll} className="text-[13px] font-medium text-brand-300 hover:text-brand-200">View all alerts →</button>
      </div>
      {alerts.length === 0 ? (
        <EmptyNote className="mx-6 mb-6 flex-1">No open alerts. Nice.</EmptyNote>
      ) : (
        <ul className="px-2 pb-2.5">
          {alerts.map((a, i) => (
            <li key={a.id} className={i ? "border-t border-gray-800/70" : ""}>
              <button
                type="button"
                onClick={() => onOpen(a.id)}
                className="w-full flex items-center gap-3 min-h-[60px] px-4 py-2.5 rounded-[10px] text-left hover:bg-gray-800/50"
              >
                <span className="w-2 h-2 shrink-0 rounded-full" style={{ background: SEVERITY[a.severity].dot }} aria-hidden="true" />
                <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <span className="text-sm font-medium text-gray-100 truncate">{a.title}</span>
                  <span className="text-xs text-gray-500">
                    {checkLabel(a.checkType)} · {a.count} {a.count === 1 ? "item" : "items"} · {timeAgo(a.timestamp)}
                  </span>
                </span>
                <SeverityPill severity={a.severity} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PlatformMix({ data }: { data: Posture | null }) {
  const mix = useMemo(() => {
    if (!data) return [];
    const seen = new Map<string, string>();
    for (const list of Object.values(data.deviceLists)) {
      for (const d of list) seen.set(`${d.deviceName}|${d.operatingSystem}`, platformOf(d.operatingSystem));
    }
    const counts = new Map<string, number>();
    for (const p of seen.values()) counts.set(p, (counts.get(p) ?? 0) + 1);
    const total = seen.size || 1;
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, n]) => ({ name, n, pct: (n / total) * 100, color: PLATFORM_COLORS[name] }));
  }, [data]);

  return (
    <Card as="section" aria-labelledby="platform-h" className="flex-[1_1_300px] min-w-0 flex flex-col gap-4">
      <h2 id="platform-h" className="text-base font-semibold text-gray-50">Platform mix</h2>
      {mix.length === 0 ? (
        <EmptyNote>{data ? "No devices returned." : "Loading…"}</EmptyNote>
      ) : (
        <>
          <div className="flex h-2.5 rounded-full overflow-hidden gap-0.5" aria-hidden="true">
            {mix.map((m) => <div key={m.name} style={{ width: `${m.pct}%`, background: m.color }} />)}
          </div>
          <ul className="flex flex-col gap-2.5 text-[13px]">
            {mix.map((m) => (
              <li key={m.name} className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: m.color }} aria-hidden="true" />
                <span className="flex-1 text-gray-300">{m.name}</span>
                <span className="tabular-nums text-gray-100">{formatNumber(m.n)}</span>
                <span className="w-12 text-right tabular-nums text-gray-500">{m.pct.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function Operations({ tasks, onAll }: { tasks: Task[] | null; onAll: () => void }) {
  const shown = (tasks ?? [])
    .filter((t) => t.enabled)
    .sort((a, b) => new Date(b.lastRun ?? 0).getTime() - new Date(a.lastRun ?? 0).getTime())
    .slice(0, 3);
  return (
    <Card as="section" aria-labelledby="ops-h" className="flex-[1_1_300px] min-w-0 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="ops-h" className="text-base font-semibold text-gray-50">Scheduled operations</h2>
        <button type="button" onClick={onAll} className="text-[13px] font-medium text-brand-300 hover:text-brand-200">Tasks →</button>
      </div>
      {tasks === null ? (
        <EmptyNote>Loading…</EmptyNote>
      ) : shown.length === 0 ? (
        <EmptyNote>No scheduled tasks yet. Ask 007 to run a report or check on a schedule.</EmptyNote>
      ) : (
        <ul className="flex flex-col">
          {shown.map((t, i) => (
            <li key={t.id} className={`flex flex-col gap-1 py-2.5 ${i ? "border-t border-gray-800/70" : ""}`}>
              <div className="flex justify-between gap-3 text-sm">
                <span className="font-medium text-gray-100 truncate">{t.name}</span>
                <span className="text-xs text-gray-500 shrink-0">{t.schedule}</span>
              </div>
              <span className={`text-xs ${t.lastError ? "text-orange-300" : "text-gray-500"}`}>
                {t.lastError ? `Last run failed · ${timeAgo(t.lastRun)}` : t.lastRun ? `Ran ${timeAgo(t.lastRun)}` : "Hasn’t run yet"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function CveExposure({ cves, onAll }: { cves: Cve[] | null; onAll: () => void }) {
  const shown = (cves ?? [])
    .filter((c) => c.status !== "remediated" && c.status !== "dismissed")
    .sort((a, b) =>
      Number(b.isExploited) - Number(a.isExploited) ||
      (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9) ||
      b.affectedDeviceCount - a.affectedDeviceCount)
    .slice(0, 3);
  return (
    <Card as="section" aria-labelledby="cve-h" className="flex-[1_1_300px] min-w-0 flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-3">
        <h2 id="cve-h" className="text-base font-semibold text-gray-50">Patch &amp; CVE exposure</h2>
        <button type="button" onClick={onAll} className="text-[13px] font-medium text-brand-300 hover:text-brand-200">CVE Monitor →</button>
      </div>
      {cves === null ? (
        <EmptyNote>Loading…</EmptyNote>
      ) : shown.length === 0 ? (
        <EmptyNote>No open CVEs tracked. Run a scan in CVE Monitor to check your fleet.</EmptyNote>
      ) : (
        <ul className="flex flex-col">
          {shown.map((c, i) => (
            <li key={c.cveId} className={`flex items-center gap-3 py-2 ${i ? "border-t border-gray-800/70" : ""}`}>
              <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className="text-sm font-medium text-gray-100 truncate" title={c.title}>
                  {c.affectedProducts[0] ?? c.cveId}
                </span>
                <span className="text-xs text-gray-500 truncate">
                  {c.cveId} · {c.affectedDeviceCount} {c.affectedDeviceCount === 1 ? "device" : "devices"}
                </span>
              </div>
              {c.isExploited ? (
                <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-red-400/[0.14] text-red-300">Exploited</span>
              ) : (
                <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize ${
                  c.severity === "critical" || c.severity === "high" ? "bg-orange-400/[0.14] text-orange-300" : "bg-blue-400/[0.14] text-blue-300"
                }`}>{c.severity}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
