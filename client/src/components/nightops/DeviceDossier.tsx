import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Laptop, Smartphone, Monitor, Search, MessageSquare, RefreshCw, Power, Stethoscope,
  History, Plane, Loader2, Check, AlertTriangle, X, Info,
} from "lucide-react";
import { useNavigationStore } from "../../stores/navigationStore.ts";
import { useActivityStore } from "../../stores/activityStore.ts";
import { useDeviceActions } from "../../lib/deviceActions.ts";
import { Card, EmptyNote } from "./ui.tsx";
import { timeAgo } from "./format.ts";

// ─── Data shapes (from /api/device-card) ─────────────────────────────

interface DeviceCard {
  deviceId: string;
  identity: { deviceName: string; serialNumber?: string; azureADDeviceId?: string; imei?: string | null; deviceCategory?: string; notes?: string };
  user: { userPrincipalName?: string; displayName?: string; emailAddress?: string };
  hardware: {
    manufacturer?: string; model?: string; chassisType?: string; processorArchitecture?: string; ramGB: number | null;
    storage: { totalGB: number | null; freeGB: number | null; usedGB: number | null; freePercent: number | null };
    osEdition?: string;
  };
  os: { operatingSystem?: string; osVersion?: string; skuFamily?: string; securityPatchLevel?: string | null };
  network: { wiFiMacAddress?: string; ethernetMacAddress?: string; ipAddress?: string; subnetAddress?: string; phoneNumber?: string | null; subscriberCarrier?: string };
  security: {
    isEncrypted: boolean | null; jailBroken?: string; activeMalware?: number; remediatedMalware?: number; threatState?: string;
    tpmVersion?: string; tpmManufacturer?: string; secureBoot?: string; bitLockerStatus?: string; securedCorePC?: string; dfciManaged?: boolean;
  };
  battery: { levelPercent: number | null; healthPercent: number | null; chargeCycles: number | null };
  enrollment: {
    enrolledDateTime?: string; lastSyncDateTime?: string; syncAgeHours: number | null; enrollmentType?: string; enrollmentProfileName?: string;
    autopilotEnrolled?: boolean; joinType?: string; managementAgent?: string; ownership?: string; registrationState?: string; certExpiration?: string;
  };
  compliance: { state?: string; gracePeriodExpiration?: string | null };
  stats: { detectedApps: number; configProfiles: { compliant: number; conflict: number; error: number; total: number } };
}
interface App { displayName: string; version?: string }
interface PolicyState { displayName: string; state: string; settingCount?: number }
interface TimelineEvent { date: string; event: string; category: string }
interface Found { id: string; deviceName: string; userPrincipalName?: string; operatingSystem?: string; model?: string; serialNumber?: string }

/** A list that loads on its own: null while loading, error when the call failed. */
type Loadable<T> = { items: T[] | null; error: string | null };
const LOADING = { items: null, error: null };

const RECENT_KEY = "intune007-recent-devices";
const readRecent = (): Found[] => {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch { return []; }
};
const pushRecent = (d: Found) => {
  try {
    const next = [d, ...readRecent().filter((r) => r.id !== d.id)].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* storage unavailable: recents are a convenience */ }
};

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(res.status === 404 ? "Device not found" : body.error ? "Graph returned an error" : `HTTP ${res.status}`);
  return body;
}

// ─── Health ──────────────────────────────────────────────────────────

type Mark = "ok" | "warn" | "bad";
interface Check { label: string; value: string; mark: Mark }

const has = (v: unknown) => v !== undefined && v !== null && v !== "" && String(v).toLowerCase() !== "unknown";
const lower = (v: unknown) => String(v ?? "").toLowerCase();

/** Only the security signals Graph actually reported for this device. */
function securityChecks(c: DeviceCard): Check[] {
  const s = c.security;
  const out: Check[] = [];
  if (s.isEncrypted !== null && s.isEncrypted !== undefined) {
    out.push({ label: "Encryption", value: s.isEncrypted ? "Encrypted" : "Not encrypted", mark: s.isEncrypted ? "ok" : "bad" });
  }
  if (has(s.bitLockerStatus)) {
    const on = /encrypt|on|enabled/.test(lower(s.bitLockerStatus)) && !/not|off|disabled/.test(lower(s.bitLockerStatus));
    out.push({ label: "BitLocker", value: label(s.bitLockerStatus), mark: on ? "ok" : "warn" });
  }
  if (has(s.secureBoot)) {
    out.push({ label: "Secure Boot", value: label(s.secureBoot), mark: lower(s.secureBoot).includes("enabled") ? "ok" : "warn" });
  }
  if (has(s.tpmVersion)) {
    out.push({ label: "TPM", value: [s.tpmManufacturer, s.tpmVersion].filter(Boolean).join(" · "), mark: "ok" });
  }
  if (typeof s.activeMalware === "number") {
    out.push({ label: "Active malware", value: s.activeMalware ? `${s.activeMalware} detected` : "None", mark: s.activeMalware ? "bad" : "ok" });
  }
  if (has(s.threatState)) {
    const t = lower(s.threatState);
    out.push({ label: "Threat state", value: label(s.threatState), mark: /high|compromised|medium|threat/.test(t) ? "bad" : "ok" });
  }
  if (has(s.jailBroken)) {
    out.push({ label: "Jailbroken", value: lower(s.jailBroken) === "true" ? "Yes" : "No", mark: lower(s.jailBroken) === "true" ? "bad" : "ok" });
  }
  if (has(s.securedCorePC)) {
    out.push({ label: "Secured-core PC", value: label(s.securedCorePC), mark: lower(s.securedCorePC).includes("enabled") ? "ok" : "warn" });
  }
  return out;
}

function health(c: DeviceCard, checks: Check[]) {
  const factors: { label: string; value: number }[] = [];
  if (checks.length) {
    const pts = checks.reduce((s, ch) => s + (ch.mark === "ok" ? 1 : ch.mark === "warn" ? 0.5 : 0), 0);
    factors.push({ label: "Security", value: Math.round((pts / checks.length) * 100) });
  }
  if (c.compliance.state) {
    const st = lower(c.compliance.state);
    factors.push({ label: "Compliance", value: st === "compliant" ? 100 : st === "ingraceperiod" ? 60 : 0 });
  }
  if (c.enrollment.syncAgeHours !== null) {
    const h = c.enrollment.syncAgeHours;
    factors.push({ label: "Sync", value: h <= 24 ? 100 : h <= 72 ? 80 : h <= 168 ? 50 : 20 });
  }
  if (c.hardware.storage.freePercent !== null) {
    const f = c.hardware.storage.freePercent;
    factors.push({ label: "Storage", value: f >= 20 ? 100 : f >= 10 ? 70 : 30 });
  }
  const p = c.stats.configProfiles;
  if (p.total > 0) factors.push({ label: "Profiles", value: Math.round((p.compliant / p.total) * 100) });
  const score = factors.length ? Math.round(factors.reduce((s, f) => s + f.value, 0) / factors.length) : null;
  return { score, factors };
}

const MARK_STYLE: Record<Mark, { cls: string; icon: React.ReactNode; text: string }> = {
  ok: { cls: "bg-green-400/[0.14] text-green-300", icon: <Check size={12} strokeWidth={3} />, text: "text-gray-100" },
  warn: { cls: "bg-orange-400/[0.16] text-orange-300", icon: <AlertTriangle size={11} strokeWidth={2.5} />, text: "text-orange-300" },
  bad: { cls: "bg-red-400/[0.16] text-red-300", icon: <X size={12} strokeWidth={3} />, text: "text-red-300" },
};

const TIMELINE_DOT: Record<string, string> = {
  enrollment: "#8B92A5", compliance: "#4ADE80", configuration: "#E6B33E", audit: "#60A5FA", sync: "#E6B33E", status: "#8B92A5",
};

const fmtDate = (v?: string | null) => {
  if (!v || v.startsWith("9999")) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const fmtWhen = (v: string) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
/** Graph camelCase ids as words, acronyms kept: "windowsAzureADJoin" → "Windows Entra join". */
function label(v: unknown): string {
  return String(v ?? "")
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    // Rename before casing, while "Azure" still has its capital.
    .replace(/\bAzure AD\b/gi, "Entra")
    .replace(/\bAAD\b/g, "Entra")
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) =>
      /^[A-Z0-9]{2,}$/.test(w) || w === "Entra" ? w : i === 0 ? w[0].toUpperCase() + w.slice(1) : w.toLowerCase())
    .join(" ");
}

const initials = (name?: string) =>
  (name || "?").split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");

// ─── Panel ───────────────────────────────────────────────────────────

/** Night Ops Device Card: one device's whole story on a single page. */
export default function DeviceDossier() {
  const { deviceCardTarget, clearDeviceCardTarget, navigateTo } = useNavigationStore();
  const [card, setCard] = useState<DeviceCard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apps, setApps] = useState<Loadable<App>>(LOADING);
  const [policies, setPolicies] = useState<Loadable<PolicyState>>(LOADING);
  const [profiles, setProfiles] = useState<Loadable<PolicyState>>(LOADING);
  const [timeline, setTimeline] = useState<Loadable<TimelineEvent>>(LOADING);
  const [recent, setRecent] = useState<Found[]>(readRecent);
  const requestRef = useRef(0);

  const load = useCallback(async (by: { id?: string; name?: string }) => {
    const req = ++requestRef.current;
    const current = () => req === requestRef.current;
    setLoading(true); setError(null); setCard(null);
    setApps(LOADING); setPolicies(LOADING); setProfiles(LOADING); setTimeline(LOADING);
    useActivityStore.getState().addActivity("device-dossier");
    try {
      const data: DeviceCard = await getJson(by.id
        ? `/api/device-card/${encodeURIComponent(by.id)}`
        : `/api/device-card/search/${encodeURIComponent(by.name!.trim())}`);
      if (!current()) return;
      setCard(data);
      const entry = { id: data.deviceId, deviceName: data.identity.deviceName, userPrincipalName: data.user.userPrincipalName, operatingSystem: data.os.operatingSystem, model: data.hardware.model };
      pushRecent(entry);
      setRecent(readRecent());

      const id = encodeURIComponent(data.deviceId);
      const fill = <T,>(url: string, set: (l: Loadable<T>) => void, pick: (b: Record<string, unknown>) => T[], init?: RequestInit) =>
        getJson(url, init)
          .then((b) => current() && set({ items: pick(b), error: null }))
          .catch((e: Error) => current() && set({ items: null, error: e.message }));
      void fill<App>(`/api/device-card/${id}/apps`, setApps, (b) => (b.items as App[]) ?? []);
      void fill<PolicyState>(`/api/device-card/${id}/compliance`, setPolicies, (b) => (b.items as PolicyState[]) ?? []);
      void fill<PolicyState>(`/api/device-card/${id}/profiles`, setProfiles, (b) => (b.items as PolicyState[]) ?? []);
      void fill<TimelineEvent>("/api/device-timeline", setTimeline,
        (b) => [...((b.timeline as TimelineEvent[]) ?? [])].reverse(),
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceName: data.identity.deviceName }) });
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : "Device not found");
    } finally {
      if (current()) setLoading(false);
      useActivityStore.getState().removeActivity("device-dossier");
    }
  }, []);

  // Arriving from a device link anywhere in the app.
  useEffect(() => {
    if (deviceCardTarget) {
      void load({ name: deviceCardTarget });
      clearDeviceCardTarget();
    }
  }, [deviceCardTarget, clearDeviceCardTarget, load]);

  return (
    <div className="h-full overflow-y-auto">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 px-8 py-5 border-b border-gray-800">
        <nav aria-label="Breadcrumb" className="flex-1 min-w-[200px] flex items-center gap-2 text-sm">
          <button type="button" onClick={() => { requestRef.current++; setCard(null); setError(null); setLoading(false); }} className="text-gray-400 hover:text-gray-100">
            Devices
          </button>
          {(card || loading) && (
            <>
              <span aria-hidden="true" className="text-gray-600">/</span>
              <span aria-current="page" className="font-semibold text-gray-50 truncate">{card?.identity.deviceName ?? "Loading…"}</span>
            </>
          )}
        </nav>
        <DeviceFinder onPick={(d) => void load({ id: d.id })} onName={(n) => void load({ name: n })} />
      </header>

      <div className="flex flex-col gap-5 px-8 pt-7 pb-12">
        {error && (
          <Card className="flex items-center gap-3 !py-4">
            <AlertTriangle size={18} className="text-orange-400 shrink-0" aria-hidden="true" />
            <p className="flex-1 text-sm text-gray-200">{error}. Check the name, or search by serial number or user.</p>
          </Card>
        )}

        {loading && !card && <Card className="h-[220px] animate-pulse" aria-busy="true"><span className="sr-only">Loading device</span></Card>}

        {!card && !loading && (
          <Landing recent={recent} onPick={(d) => void load({ id: d.id })} />
        )}

        {card && (
          <Dossier
            card={card}
            apps={apps}
            policies={policies}
            profiles={profiles}
            timeline={timeline}
            onAsk={() => navigateTo("agent", {
              query: `Tell me about device ${card.identity.deviceName}: is anything wrong with it, and what should I do about it?`,
            })}
            onTroubleshoot={() => navigateTo("troubleshooter", { deviceName: card.identity.deviceName })}
            onTimeline={() => navigateTo("timeline", { deviceName: card.identity.deviceName })}
            onReload={() => void load({ id: card.deviceId })}
          />
        )}
      </div>
    </div>
  );
}

// ─── Finder ──────────────────────────────────────────────────────────

function DeviceFinder({ onPick, onName }: { onPick: (d: Found) => void; onName: (name: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Found[]>([]);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits([]); return; }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/device-card/find?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((b) => { setHits(b.items ?? []); setCursor(-1); })
        .catch(() => {});
    }, 180);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const choose = (d: Found) => { onPick(d); setQ(""); setHits([]); setOpen(false); };
  const showList = open && q.trim().length >= 2;

  return (
    <div ref={boxRef} className="relative w-[400px] max-w-full">
      <label className="flex items-center gap-2 h-11 px-3 rounded-[10px] border border-gray-800 bg-gray-900 text-gray-500 focus-within:border-brand-400/60">
        <Search size={16} aria-hidden="true" />
        <span className="sr-only">Find a device</span>
        <input
          type="search"
          value={q}
          role="combobox"
          aria-expanded={showList}
          aria-controls="device-finder-list"
          aria-activedescendant={cursor >= 0 && hits[cursor] ? `dev-${hits[cursor].id}` : undefined}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, hits.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, -1)); }
            else if (e.key === "Escape") setOpen(false);
            else if (e.key === "Enter") {
              e.preventDefault();
              if (cursor >= 0 && hits[cursor]) choose(hits[cursor]);
              else if (hits.length === 1) choose(hits[0]);
              else if (q.trim()) { onName(q.trim()); setQ(""); setOpen(false); }
            }
          }}
          placeholder="Find a device by name, serial or user"
          className="flex-1 min-w-0 bg-transparent outline-none text-sm text-gray-100 placeholder:text-gray-500"
        />
      </label>
      {showList && (
        <ul id="device-finder-list" role="listbox" className="absolute z-30 left-0 right-0 mt-1.5 p-1.5 rounded-xl border border-gray-700 bg-gray-900 shadow-2xl">
          {hits.length === 0 ? (
            <li className="px-3 py-3 text-[13px] text-gray-500">No match in the device cache. Press Enter to look the name up in Graph.</li>
          ) : hits.map((d, i) => (
            <li
              key={d.id}
              id={`dev-${d.id}`}
              role="option"
              aria-selected={i === cursor}
              onMouseEnter={() => setCursor(i)}
              onMouseDown={(e) => { e.preventDefault(); choose(d); }}
              className={`flex flex-col gap-0.5 px-3 py-2 rounded-lg cursor-pointer ${i === cursor ? "bg-gray-800" : ""}`}
            >
              <span className="text-sm font-medium text-gray-100">{d.deviceName}</span>
              <span className="text-xs text-gray-500 truncate">{[d.userPrincipalName, d.model, d.serialNumber].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Landing({ recent, onPick }: { recent: Found[]; onPick: (d: Found) => void }) {
  return (
    <Card className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-50">Device Card</h1>
        <p className="mt-1.5 text-sm text-gray-400">Find a device above by name, serial number or user to see its security, hardware, apps, policies and history on one page.</p>
      </div>
      {recent.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-gray-400">Recently viewed</h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => onPick(d)} className="w-full flex items-center gap-3 px-3.5 py-3 rounded-[10px] border border-gray-800 bg-gray-950 text-left hover:border-gray-700">
                  <Laptop size={18} className="text-gray-500 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-gray-100 truncate">{d.deviceName}</span>
                    <span className="text-xs text-gray-500 truncate">{d.userPrincipalName || d.model || d.operatingSystem}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

// ─── Dossier ─────────────────────────────────────────────────────────

function Dossier({ card, apps, policies, profiles, timeline, onAsk, onTroubleshoot, onTimeline, onReload }: {
  card: DeviceCard; apps: Loadable<App>; policies: Loadable<PolicyState>; profiles: Loadable<PolicyState>; timeline: Loadable<TimelineEvent>;
  onAsk: () => void; onTroubleshoot: () => void; onTimeline: () => void; onReload: () => void;
}) {
  const checks = useMemo(() => securityChecks(card), [card]);
  const { score, factors } = useMemo(() => health(card, checks), [card, checks]);
  const actions = useDeviceActions(card.identity.deviceName, card.identity.serialNumber ?? "");
  const [confirmRestart, setConfirmRestart] = useState(false);

  useEffect(() => {
    if (!confirmRestart) return;
    const t = setTimeout(() => setConfirmRestart(false), 5000);
    return () => clearTimeout(t);
  }, [confirmRestart]);

  const chassis = lower(card.hardware.chassisType);
  const DeviceIcon = chassis === "phone" || chassis === "tablet" ? Smartphone : chassis === "desktop" ? Monitor : Laptop;
  const compliant = lower(card.compliance.state) === "compliant";
  const userName = card.user.displayName || card.user.userPrincipalName;
  const syncedAgo = card.enrollment.lastSyncDateTime ? timeAgo(card.enrollment.lastSyncDateTime) : null;
  const storage = card.hardware.storage;
  const usedPct = storage.totalGB && storage.usedGB !== null ? Math.round((storage.usedGB / storage.totalGB) * 100) : null;

  const chips: { label: string; tone: "good" | "bad" | "plain" }[] = [];
  if (card.compliance.state) chips.push({ label: label(card.compliance.state), tone: compliant ? "good" : "bad" });
  if (card.security.isEncrypted !== null && card.security.isEncrypted !== undefined) chips.push({ label: card.security.isEncrypted ? "Encrypted" : "Not encrypted", tone: card.security.isEncrypted ? "plain" : "bad" });
  if (card.enrollment.autopilotEnrolled) chips.push({ label: "Autopilot", tone: "plain" });
  if (has(card.enrollment.joinType)) chips.push({ label: label(card.enrollment.joinType), tone: "plain" });
  if (syncedAgo) chips.push({ label: `Synced ${syncedAgo}`, tone: (card.enrollment.syncAgeHours ?? 0) > 168 ? "bad" : "plain" });

  const hardware: [string, string | null | undefined][] = [
    ["Manufacturer", card.hardware.manufacturer],
    ["Model", card.hardware.model],
    ["Serial", card.identity.serialNumber],
    ["Architecture", card.hardware.processorArchitecture ? card.hardware.processorArchitecture.toUpperCase() : null],
    ["Memory", card.hardware.ramGB ? `${card.hardware.ramGB} GB` : null],
    ["Edition", card.hardware.osEdition || card.os.skuFamily],
  ];
  const enrollment: [string, string | null | undefined][] = [
    ["Enrolled", fmtDate(card.enrollment.enrolledDateTime)],
    ["Method", has(card.enrollment.enrollmentType) ? label(card.enrollment.enrollmentType) : null],
    ["Profile", card.enrollment.enrollmentProfileName],
    ["Ownership", has(card.enrollment.ownership) ? label(card.enrollment.ownership) : null],
    ["Managed by", has(card.enrollment.managementAgent) ? String(card.enrollment.managementAgent).toUpperCase() : null],
    ["MDM cert expires", fmtDate(card.enrollment.certExpiration)],
    ["Grace period ends", fmtDate(card.compliance.gracePeriodExpiration)],
  ];
  const network: [string, string | null | undefined][] = [
    ["IP address", card.network.ipAddress],
    ["Subnet", card.network.subnetAddress],
    ["Wi-Fi MAC", formatMac(card.network.wiFiMacAddress)],
    ["Ethernet MAC", formatMac(card.network.ethernetMacAddress)],
    ["Phone", card.network.phoneNumber],
    ["Carrier", card.network.subscriberCarrier],
    ["Entra device ID", card.identity.azureADDeviceId],
  ];

  const ring = 2 * Math.PI * 52;

  return (
    <>
      {/* Hero */}
      <Card as="section" aria-labelledby="dev-h" className="flex flex-wrap items-center gap-x-8 gap-y-6 !p-7">
        <div className="w-[72px] h-[72px] shrink-0 rounded-2xl bg-[#2A2416] text-brand-400 flex items-center justify-center" aria-hidden="true">
          <DeviceIcon size={34} strokeWidth={1.5} />
        </div>
        <div className="flex-[1_1_380px] min-w-0 flex flex-col gap-2">
          <h1 id="dev-h" className="text-[30px] font-semibold tracking-tight text-gray-50 leading-tight break-all">{card.identity.deviceName}</h1>
          <p className="text-sm text-gray-400">
            {[card.hardware.manufacturer, card.hardware.model].filter(Boolean).join(" ")}
            {card.os.operatingSystem && <> · {card.os.operatingSystem} {card.hardware.osEdition || ""} <span className="font-mono text-gray-500">({card.os.osVersion})</span></>}
          </p>
          {userName && (
            <p className="flex items-center gap-2 text-sm text-gray-300">
              <span className="w-6 h-6 rounded-full bg-[#2A2416] text-brand-300 text-[10px] font-bold flex items-center justify-center" aria-hidden="true">{initials(userName)}</span>
              {userName}
              {card.user.emailAddress && card.user.emailAddress !== userName && <span className="text-gray-500">· {card.user.emailAddress}</span>}
            </p>
          )}
          <ul className="flex flex-wrap gap-2 mt-1.5" aria-label="Status">
            {chips.map((c) => (
              <li key={c.label} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                c.tone === "good" ? "bg-green-400/[0.12] text-green-300" : c.tone === "bad" ? "bg-red-400/[0.14] text-red-300" : "bg-gray-800 text-gray-300"
              }`}>
                {c.tone === "good" && <span className="w-1.5 h-1.5 rounded-full bg-green-400" aria-hidden="true" />}
                {c.label}
              </li>
            ))}
          </ul>
        </div>
        {score !== null && (
          <div className="flex items-center gap-5">
            <div className="relative w-[120px] h-[120px]">
              <svg width="120" height="120" viewBox="0 0 120 120" role="img" aria-label={`Device health ${score} of 100`}>
                <circle cx="60" cy="60" r="52" fill="none" stroke="rgb(var(--gray-800))" strokeWidth="10" />
                <circle cx="60" cy="60" r="52" fill="none" stroke={score >= 80 ? "#E6B33E" : score >= 60 ? "#FB923C" : "#F87171"} strokeWidth="10" strokeLinecap="round"
                  strokeDasharray={`${(score / 100) * ring} ${ring}`} transform="rotate(-90 60 60)" />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center" aria-hidden="true">
                <span className="font-display text-[44px] leading-none text-[#F5F1E6]">{score}</span>
                <span className="text-[11px] text-gray-500 mt-0.5">of 100</span>
              </div>
            </div>
            <div className="flex flex-col gap-1.5 text-[13px]">
              <span className="text-xs font-semibold uppercase tracking-[0.08em] text-gray-400 mb-0.5">Device health</span>
              {factors.map((f) => (
                <span key={f.label} className="flex justify-between gap-6 text-gray-400">
                  {f.label} <strong className={`font-semibold tabular-nums ${f.value >= 80 ? "text-gray-100" : f.value >= 50 ? "text-orange-300" : "text-red-300"}`}>{f.value}</strong>
                </span>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button type="button" onClick={onAsk} className="flex items-center gap-2 h-11 px-4 rounded-[10px] bg-brand-400 text-[#1A1405] text-sm font-semibold hover:bg-brand-300">
          <MessageSquare size={16} aria-hidden="true" /> Ask 007 about this device
        </button>
        <ActionButton icon={RefreshCw} label="Sync" busy={actions.loading === "sync"} disabled={!!actions.loading} onClick={actions.sync} />
        {confirmRestart ? (
          <button type="button" onClick={() => { setConfirmRestart(false); void actions.restart(); }}
            className="flex items-center gap-2 h-11 px-4 rounded-[10px] border border-red-400/50 bg-red-400/[0.12] text-sm font-semibold text-red-200">
            <Power size={16} aria-hidden="true" /> Restart {card.identity.deviceName} now?
          </button>
        ) : (
          <ActionButton icon={Power} label="Restart" busy={actions.loading === "restart"} disabled={!!actions.loading} onClick={() => setConfirmRestart(true)} />
        )}
        <ActionButton icon={Stethoscope} label="Troubleshoot" onClick={onTroubleshoot} />
        <ActionButton icon={History} label="Full timeline" onClick={onTimeline} />
        <ActionButton icon={Plane} label={card.enrollment.autopilotEnrolled ? "Autopilot check" : "Prepare Autopilot"} busy={actions.loading === "autopilot"} disabled={!!actions.loading} onClick={actions.prepareAutopilot} />
        <button type="button" onClick={onReload} aria-label="Reload device data" className="w-11 h-11 flex items-center justify-center rounded-[10px] border border-gray-800 bg-gray-900 text-gray-400 hover:text-gray-100">
          <RefreshCw size={16} aria-hidden="true" />
        </button>
      </div>
      {actions.result && (
        <div role="status" className={`flex items-start gap-3 px-4 py-3 rounded-[10px] border text-sm ${
          actions.result.ok ? "border-green-400/30 bg-green-400/[0.08] text-green-200" : "border-red-400/30 bg-red-400/[0.08] text-red-200"
        }`}>
          <span className="flex-1">{actions.result.msg}</span>
          <button type="button" onClick={actions.clearResult} aria-label="Dismiss" className="text-gray-400 hover:text-gray-100"><X size={16} /></button>
        </div>
      )}

      {/* Body */}
      <div className="flex flex-wrap gap-5 items-start">
        <div className="flex-[2_1_620px] min-w-0 grid grid-cols-1 md:grid-cols-2 gap-5">
          <Section title="Security" id="sec">
            {checks.length === 0 ? <EmptyNote>Graph reported no security details for this device.</EmptyNote> : (
              <ul className="flex flex-col">
                {checks.map((c, i) => (
                  <li key={c.label} className={`flex items-center gap-3 py-2.5 text-[13px] ${i ? "border-t border-gray-800/70" : ""}`}>
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${MARK_STYLE[c.mark].cls}`} aria-label={c.mark === "ok" ? "OK" : c.mark === "warn" ? "Warning" : "Problem"}>{MARK_STYLE[c.mark].icon}</span>
                    <span className="flex-1 text-gray-400">{c.label}</span>
                    <span className={`text-right ${MARK_STYLE[c.mark].text}`}>{c.value}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Hardware & storage" id="hw">
            <Rows rows={hardware} />
            {usedPct !== null && (
              <div className="mt-3 flex flex-col gap-1.5">
                <div className="flex justify-between text-[13px]">
                  <span className="text-gray-400">Storage</span>
                  <span className="text-gray-200">{storage.usedGB} GB of {storage.totalGB} GB used</span>
                </div>
                <div className="h-1.5 rounded-full bg-gray-800" role="img" aria-label={`${usedPct}% of storage used`}>
                  <div className={`h-full rounded-full ${usedPct > 90 ? "bg-red-400" : usedPct > 80 ? "bg-orange-400" : "bg-brand-400"}`} style={{ width: `${usedPct}%` }} />
                </div>
              </div>
            )}
            {(card.battery.chargeCycles ?? 0) > 0 && (
              <p className="mt-3 text-xs text-gray-500">
                Battery {card.battery.levelPercent ?? "—"}% at last check-in
                {(card.battery.healthPercent ?? 0) > 0 && ` · health ${card.battery.healthPercent}%`} · {card.battery.chargeCycles} cycles
              </p>
            )}
          </Section>

          <Section title="Enrollment & management" id="enr">
            <Rows rows={enrollment} />
          </Section>

          <Section title="Apps" id="apps" aside={apps.items ? `${apps.items.length} detected` : card.stats.detectedApps ? `${card.stats.detectedApps} detected` : undefined}>
            <AppList apps={apps} />
          </Section>

          <Section title="Compliance policies" id="comp">
            <PolicyList list={policies} what="compliance policies" empty="No compliance policies evaluated on this device." goodState="compliant" />
          </Section>

          <Section title="Configuration profiles" id="prof">
            <PolicyList list={profiles} what="configuration profiles" empty="No configuration profiles assigned." goodState="compliant" />
          </Section>
        </div>

        <div className="flex-[1_1_340px] min-w-0 flex flex-col gap-5">
          <Section title="Timeline" id="tl" aside={<button type="button" onClick={onTimeline} className="text-[13px] font-medium text-brand-300 hover:text-brand-200">Full history →</button>}>
            <TimelineList list={timeline} />
          </Section>
          <Section title="Network & identity" id="net">
            <Rows rows={network} mono />
            {card.identity.notes && <p className="mt-3 text-[13px] text-gray-300"><span className="text-gray-500">Notes: </span>{card.identity.notes}</p>}
          </Section>
        </div>
      </div>
    </>
  );
}

// ─── Pieces ──────────────────────────────────────────────────────────

function Section({ title, id, aside, children }: { title: string; id: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card as="section" aria-labelledby={`${id}-h`} className="flex flex-col gap-3 min-w-0">
      <div className="flex items-center justify-between gap-3">
        <h2 id={`${id}-h`} className="text-base font-semibold text-gray-50">{title}</h2>
        {typeof aside === "string" ? <span className="text-xs text-gray-500">{aside}</span> : aside}
      </div>
      {children}
    </Card>
  );
}

function Rows({ rows, mono }: { rows: [string, string | null | undefined][]; mono?: boolean }) {
  const shown = rows.filter(([, v]) => has(v));
  if (!shown.length) return <EmptyNote>Nothing reported.</EmptyNote>;
  return (
    <dl className="flex flex-col">
      {shown.map(([k, v], i) => (
        <div key={k} className={`flex justify-between gap-4 py-2 text-[13px] ${i ? "border-t border-gray-800/70" : ""}`}>
          <dt className="text-gray-400 shrink-0">{k}</dt>
          <dd className={`text-gray-100 text-right min-w-0 break-all ${mono && /MAC|ID|IP|Subnet/.test(k) ? "font-mono text-[12px]" : ""}`}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function ActionButton({ icon: Icon, label, onClick, busy, disabled }: {
  icon: typeof RefreshCw; label: string; onClick: () => void; busy?: boolean; disabled?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className="flex items-center gap-2 h-11 px-4 rounded-[10px] border border-gray-800 bg-gray-900 text-sm text-gray-200 hover:border-gray-700 disabled:opacity-60">
      {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Icon size={16} aria-hidden="true" />}
      {label}
    </button>
  );
}

function Pending({ error, what }: { error: string | null; what: string }) {
  return error ? (
    <p className="flex items-center gap-2 text-[13px] text-gray-500"><Info size={14} aria-hidden="true" />Couldn’t load {what}: {error}.</p>
  ) : (
    <p className="flex items-center gap-2 text-[13px] text-gray-500"><Loader2 size={14} className="animate-spin" aria-hidden="true" />Loading {what}…</p>
  );
}

function AppList({ apps }: { apps: Loadable<App> }) {
  const [filter, setFilter] = useState("");
  const [all, setAll] = useState(false);
  if (!apps.items) return <Pending error={apps.error} what="apps" />;
  if (!apps.items.length) return <EmptyNote>No detected apps.</EmptyNote>;
  const f = filter.trim().toLowerCase();
  const matching = apps.items.filter((a) => !f || a.displayName.toLowerCase().includes(f));
  const shown = all || f ? matching : matching.slice(0, 8);
  return (
    <div className="flex flex-col gap-2">
      {apps.items.length > 8 && (
        <label className="flex items-center gap-2 h-9 px-2.5 rounded-lg border border-gray-800 bg-gray-950 text-gray-500">
          <Search size={14} aria-hidden="true" />
          <span className="sr-only">Filter apps</span>
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter apps" className="flex-1 min-w-0 bg-transparent outline-none text-[13px] text-gray-100 placeholder:text-gray-500" />
        </label>
      )}
      <ul className={`flex flex-col ${all || f ? "max-h-[320px] overflow-y-auto" : ""}`}>
        {shown.map((a, i) => (
          <li key={`${a.displayName}-${i}`} className={`flex justify-between gap-3 py-2 text-[13px] ${i ? "border-t border-gray-800/70" : ""}`}>
            <span className="text-gray-100 truncate">{a.displayName}</span>
            <span className="text-gray-500 font-mono text-[12px] shrink-0">{a.version || "—"}</span>
          </li>
        ))}
        {f && matching.length === 0 && <li className="py-2 text-[13px] text-gray-500">No app matches “{filter}”.</li>}
      </ul>
      {!f && apps.items.length > 8 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="self-start text-[13px] font-medium text-brand-300 hover:text-brand-200">
          {all ? "Show fewer" : `Show all ${apps.items.length}`}
        </button>
      )}
    </div>
  );
}

function PolicyList({ list, empty, goodState, what }: { list: Loadable<PolicyState>; empty: string; goodState: string; what: string }) {
  if (!list.items) return <Pending error={list.error} what={what} />;
  // Graph reports a policy once per user on the device; show it once.
  const items = [...new Map(list.items.map((p) => [`${p.displayName?.trim()}|${lower(p.state)}`, p])).values()];
  if (!items.length) return <EmptyNote>{empty}</EmptyNote>;
  return (
    <ul className="flex flex-col">
      {items.map((p, i) => {
        const st = lower(p.state);
        const good = st === goodState;
        const neutral = st === "notapplicable" || st === "unknown";
        return (
          <li key={`${p.displayName}-${i}`} className={`flex items-center justify-between gap-3 py-2.5 text-[13px] ${i ? "border-t border-gray-800/70" : ""}`}>
            <span className="text-gray-100 min-w-0 truncate">{p.displayName?.trim() || "Unnamed"}</span>
            <span className={`shrink-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
              good ? "bg-green-400/[0.12] text-green-300" : neutral ? "bg-gray-800 text-gray-400" : "bg-red-400/[0.14] text-red-300"
            }`}>
              {good && <span className="w-1.5 h-1.5 rounded-full bg-green-400" aria-hidden="true" />}
              {label(p.state || "unknown")}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function TimelineList({ list }: { list: Loadable<TimelineEvent> }) {
  if (!list.items) return <Pending error={list.error} what="the timeline" />;
  if (!list.items.length) return <EmptyNote>No recorded events.</EmptyNote>;
  const shown = list.items.slice(0, 8);
  return (
    <ol className="flex flex-col">
      {shown.map((e, i) => (
        <li key={`${e.date}-${i}`} className="flex gap-3.5">
          <span className="flex flex-col items-center pt-1" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: TIMELINE_DOT[e.category] ?? "#8B92A5" }} />
            {i < shown.length - 1 && <span className="flex-1 w-px bg-gray-800 my-1" />}
          </span>
          <span className="flex-1 min-w-0 flex flex-col gap-0.5 pb-4">
            <span className="text-[13px] text-gray-100 leading-snug">{e.event}</span>
            <span className="text-xs text-gray-500">{label(e.category)} · {fmtWhen(e.date)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function formatMac(mac?: string) {
  if (!mac) return null;
  return /^[0-9A-Fa-f]{12}$/.test(mac) ? mac.match(/.{2}/g)!.join(":").toUpperCase() : mac;
}
