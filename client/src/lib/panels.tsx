import ChatPanel from "../components/ChatPanel.tsx";
import DataPanel from "../components/DataPanel.tsx";
import AlertsPanel from "../components/AlertsPanel.tsx";
import RemediationPanel from "../components/RemediationPanel.tsx";
import AnalyticsPanel from "../components/AnalyticsPanel.tsx";
import PolicyAnalyzerPanel from "../components/PolicyAnalyzerPanel.tsx";
import LogViewerPanel from "../components/LogViewerPanel.tsx";
import TasksPanel from "../components/TasksPanel.tsx";
import InsightsPanel from "../components/InsightsPanel.tsx";
import PolicyBuilderPanel from "../components/PolicyBuilderPanel.tsx";
import RiskScoringPanel from "../components/RiskScoringPanel.tsx";
import TroubleshooterPanel from "../components/TroubleshooterPanel.tsx";
import PolicyDiffPanel from "../components/PolicyDiffPanel.tsx";
import ForecastPanel from "../components/ForecastPanel.tsx";
import QueryBuilderPanel from "../components/QueryBuilderPanel.tsx";
import AppHealthPanel from "../components/AppHealthPanel.tsx";
import AutopilotReadinessPanel from "../components/AutopilotReadinessPanel.tsx";
import BaselinePanel from "../components/BaselinePanel.tsx";
import TimelinePanel from "../components/TimelinePanel.tsx";
import SecurityPosturePanel from "../components/SecurityPosturePanel.tsx";
import ReportGeneratorPanel from "../components/ReportGeneratorPanel.tsx";
import DeviceCardPanel from "../components/DeviceCardPanel.tsx";
import CVEMonitorPanel from "../components/CVEMonitorPanel.tsx";
import SettingsPanel from "../components/SettingsPanel.tsx";
import DOSimulatorPanel from "../components/DOSimulatorPanel.tsx";
import ConfigMgrPanel from "../components/ConfigMgrPanel.tsx";
import GpoMigrationPanel from "../components/GpoMigrationPanel.tsx";
import CommandCenter from "../components/nightops/CommandCenter.tsx";
import AlertsTriage from "../components/nightops/AlertsTriage.tsx";
import AgentWorkspace from "../components/nightops/AgentWorkspace.tsx";
import DeviceDossier from "../components/nightops/DeviceDossier.tsx";
import type { UiMode } from "../stores/settingsStore.ts";

/** Every panel either shell can show. "commandCenter" and "agent" exist only in Night Ops. */
export type PanelId =
  | "commandCenter" | "agent"
  | "alerts" | "data" | "remediation" | "analytics" | "policies" | "policyBuilder"
  | "policyDiff" | "riskScores" | "troubleshooter" | "forecast" | "queryBuilder"
  | "appHealth" | "autopilotReadiness" | "baselines" | "timeline" | "securityPosture"
  | "reportGenerator" | "deviceCard" | "cveMonitor" | "doSimulator" | "configMgr"
  | "logs" | "tasks" | "insights" | "settings" | "gpoMigration";

/** Renders one panel. Night Ops swaps in its own Alerts triage and Device dossier. */
export function renderPanel(id: PanelId, mode: UiMode) {
  switch (id) {
    case "commandCenter": return mode === "nightops" ? <CommandCenter /> : <DataPanel />;
    case "agent": return mode === "nightops" ? <AgentWorkspace /> : <ChatPanel />;
    case "alerts": return mode === "nightops" ? <AlertsTriage /> : <AlertsPanel />;
    case "remediation": return <RemediationPanel />;
    case "analytics": return <AnalyticsPanel />;
    case "policies": return <PolicyAnalyzerPanel />;
    case "policyBuilder": return <PolicyBuilderPanel />;
    case "policyDiff": return <PolicyDiffPanel />;
    case "riskScores": return <RiskScoringPanel />;
    case "troubleshooter": return <TroubleshooterPanel />;
    case "forecast": return <ForecastPanel />;
    case "queryBuilder": return <QueryBuilderPanel />;
    case "appHealth": return <AppHealthPanel />;
    case "autopilotReadiness": return <AutopilotReadinessPanel />;
    case "baselines": return <BaselinePanel />;
    case "timeline": return <TimelinePanel />;
    case "securityPosture": return <SecurityPosturePanel />;
    case "cveMonitor": return <CVEMonitorPanel />;
    case "doSimulator": return <DOSimulatorPanel />;
    case "configMgr": return <ConfigMgrPanel />;
    case "gpoMigration": return <GpoMigrationPanel />;
    case "reportGenerator": return <ReportGeneratorPanel />;
    case "deviceCard": return mode === "nightops" ? <DeviceDossier /> : <DeviceCardPanel />;
    case "logs": return <LogViewerPanel />;
    case "tasks": return <TasksPanel />;
    case "insights": return <InsightsPanel />;
    case "settings": return <SettingsPanel />;
    case "data":
    default:
      return <DataPanel />;
  }
}
