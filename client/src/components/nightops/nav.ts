import {
  LayoutGrid, Laptop, ClipboardCheck, ShieldCheck, BarChart3, TerminalSquare,
  type LucideIcon,
} from "lucide-react";
import type { PanelId } from "../../lib/panels.tsx";

export interface NavLeaf {
  id: PanelId;
  label: string;
  /** Extra words the Ctrl+K menu matches on */
  keywords?: string;
}

export interface NavGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  items: NavLeaf[];
}

/** Night Ops navigation: grouped by the job an admin is doing, not alphabetically. */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: "overview", label: "Overview", icon: LayoutGrid,
    items: [
      { id: "commandCenter", label: "Command Center", keywords: "home dashboard overview" },
      { id: "alerts", label: "Alerts", keywords: "triage notifications" },
      { id: "agent", label: "007 Agent", keywords: "chat ask ai assistant" },
    ],
  },
  {
    id: "devices", label: "Devices", icon: Laptop,
    items: [
      { id: "deviceCard", label: "Device Card", keywords: "device details dossier" },
      { id: "timeline", label: "Device Timeline", keywords: "history events" },
      { id: "troubleshooter", label: "Troubleshooter", keywords: "diagnose" },
      { id: "autopilotReadiness", label: "Autopilot Readiness", keywords: "enrollment" },
      { id: "data", label: "Data Explorer", keywords: "results tables data" },
    ],
  },
  {
    id: "policy", label: "Policy", icon: ClipboardCheck,
    items: [
      { id: "policies", label: "Policies", keywords: "analyzer conflicts" },
      { id: "policyBuilder", label: "Policy Builder", keywords: "create" },
      { id: "gpoMigration", label: "Policy Migration", keywords: "gpo group policy migrate settings catalog import" },
      { id: "policyDiff", label: "Policy Diff", keywords: "compare clone" },
      { id: "baselines", label: "Config Baselines", keywords: "drift" },
      { id: "remediation", label: "Remediation", keywords: "scripts fix" },
    ],
  },
  {
    id: "security", label: "Security", icon: ShieldCheck,
    items: [
      { id: "securityPosture", label: "Security Posture", keywords: "encryption compliance" },
      { id: "riskScores", label: "Risk Scores" },
      { id: "cveMonitor", label: "CVE Monitor", keywords: "vulnerabilities patch" },
    ],
  },
  {
    id: "insights", label: "Insights", icon: BarChart3,
    items: [
      { id: "analytics", label: "Analytics" },
      { id: "forecast", label: "Compliance Forecast" },
      { id: "appHealth", label: "App Health", keywords: "installs" },
      { id: "insights", label: "Insights" },
      { id: "reportGenerator", label: "Report Generator", keywords: "export" },
      { id: "queryBuilder", label: "Query Builder", keywords: "search" },
    ],
  },
  {
    id: "ops", label: "Operations", icon: TerminalSquare,
    items: [
      { id: "logs", label: "Logs" },
      { id: "tasks", label: "Tasks", keywords: "scheduled" },
      { id: "doSimulator", label: "DO Simulator", keywords: "delivery optimization" },
      { id: "configMgr", label: "Config Manager", keywords: "configmgr sccm mecm" },
    ],
  },
];

/** Panels that are always shown, whatever the Settings panel toggles say. */
const ALWAYS_VISIBLE = new Set<PanelId>(["commandCenter", "agent"]);

export function isLeafVisible(id: PanelId, isPanelVisible: (id: string) => boolean) {
  return ALWAYS_VISIBLE.has(id) || isPanelVisible(id);
}

export function groupOf(id: PanelId): string | undefined {
  return NAV_GROUPS.find((g) => g.items.some((i) => i.id === id))?.id;
}

export function labelOf(id: PanelId): string {
  if (id === "settings") return "Settings";
  for (const g of NAV_GROUPS) {
    const leaf = g.items.find((i) => i.id === id);
    if (leaf) return leaf.label;
  }
  return id;
}
