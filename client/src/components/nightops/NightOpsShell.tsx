import { useCallback, useEffect, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import ChatPanel from "../ChatPanel.tsx";
import SparkleOverlay from "../SparkleOverlay.tsx";
import Sidebar from "./Sidebar.tsx";
import CommandPalette from "./CommandPalette.tsx";
import { renderPanel, type PanelId } from "../../lib/panels.tsx";
import { useAlertStore } from "../../stores/alertStore.ts";
import { useNavigationStore } from "../../stores/navigationStore.ts";
import { useChatStore } from "../../stores/chatStore.ts";
import { useActivityStore } from "../../stores/activityStore.ts";

/** These panels read `query` from a navigation request and act on it themselves. */
const PANELS_THAT_RUN_THEIR_OWN_QUERY = new Set<PanelId>([
  "policyBuilder", "queryBuilder", "remediation", "timeline", "troubleshooter",
]);

/**
 * The Night Ops layout: grouped sidebar, the active panel, and 007 either as
 * a full page ("agent") or as a resizable side panel next to any other page.
 */
export default function NightOpsShell() {
  const [active, setActive] = useState<PanelId>("commandCenter");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerWidth, setDrawerWidth] = useState(32); // % of the content area
  const [paletteOpen, setPaletteOpen] = useState(false);
  const isDragging = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);

  const pendingNavigation = useNavigationStore((s) => s.pendingNavigation);
  const navigateTo = useNavigationStore((s) => s.navigateTo);
  const fetchAlerts = useAlertStore((s) => s.fetchAlerts);
  const alertCount = useAlertStore((s) => s.alerts.filter((a) => !a.acknowledged).length);
  const criticalCount = useAlertStore(
    (s) => s.alerts.filter((a) => a.severity === "critical" && !a.acknowledged).length
  );
  const isStreaming = useChatStore((s) => s.isStreaming);
  const isAgentActive = useActivityStore((s) => s.isActive);

  // The sidebar badge and the Command Center both read alerts, so keep them fresh here.
  useEffect(() => {
    void fetchAlerts();
    const id = setInterval(() => void fetchAlerts(), 60_000);
    return () => clearInterval(id);
  }, [fetchAlerts]);

  // Cross-panel navigation (drill links, Ask 007). A query for the agent needs
  // a mounted chat to run in, so open the side panel unless 007's own page is
  // the target or the target panel runs the query itself.
  useEffect(() => {
    if (!pendingNavigation) return;
    const { panel, query } = pendingNavigation;
    setActive(panel);
    if (query && panel !== "agent" && !PANELS_THAT_RUN_THEIR_OWN_QUERY.has(panel)) {
      setDrawerOpen(true);
    }
  }, [pendingNavigation]);

  const ask = useCallback((query: string) => navigateTo("agent", { query }), [navigateTo]);

  // Ctrl+K: jump menu. Ctrl+J: 007 side panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (key === "j") {
        e.preventDefault();
        setDrawerOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Drawer resize, as in the classic layout.
  const onResizeStart = useCallback(() => {
    isDragging.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }, []);
  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (!isDragging.current || !contentRef.current) return;
      const rect = contentRef.current.getBoundingClientRect();
      const pct = 100 - ((e.clientX - rect.left) / rect.width) * 100;
      setDrawerWidth(Math.max(22, Math.min(55, pct)));
    };
    const up = () => {
      if (!isDragging.current) return;
      isDragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
    return () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };
  }, []);

  // 007's page already is the chat; a second copy beside it would just echo.
  const showDrawer = drawerOpen && active !== "agent";

  return (
    <div className="h-screen flex bg-gray-950 text-gray-100">
      <Sidebar
        active={active}
        onNavigate={setActive}
        onOpenPalette={() => setPaletteOpen(true)}
        drawerOpen={drawerOpen}
        onToggleDrawer={() => setDrawerOpen((o) => !o)}
        alertCount={alertCount}
        criticalCount={criticalCount}
      />

      <div ref={contentRef} className="flex flex-1 min-w-0 overflow-hidden">
        <main className="flex-1 min-w-0 overflow-hidden relative">
          <SparkleOverlay active={isStreaming || isAgentActive} />
          {renderPanel(active, "nightops")}
        </main>

        {showDrawer && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize 007 side panel"
              onMouseDown={onResizeStart}
              className="w-1.5 bg-gray-900 hover:bg-brand-600 cursor-col-resize flex items-center justify-center transition-colors group shrink-0"
            >
              <GripVertical size={14} className="text-gray-600 group-hover:text-white" aria-hidden="true" />
            </div>
            <aside
              aria-label="007 Agent"
              style={{ width: `${drawerWidth}%` }}
              className="shrink-0 h-full border-l border-gray-800"
            >
              <ChatPanel onClose={() => setDrawerOpen(false)} />
            </aside>
          </>
        )}
      </div>

      {paletteOpen && (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          onNavigate={setActive}
          onAsk={ask}
        />
      )}
    </div>
  );
}
