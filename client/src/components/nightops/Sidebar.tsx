import { useEffect, useState } from "react";
import { ChevronRight, Search, SlidersHorizontal, MessageSquare } from "lucide-react";
import TenantSwitcher from "../TenantSwitcher.tsx";
import { useSettingsStore } from "../../stores/settingsStore.ts";
import type { PanelId } from "../../lib/panels.tsx";
import { NAV_GROUPS, groupOf, isLeafVisible } from "./nav.ts";

interface SidebarProps {
  active: PanelId;
  onNavigate: (id: PanelId) => void;
  onOpenPalette: () => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  alertCount: number;
  criticalCount: number;
}

export default function Sidebar({
  active, onNavigate, onOpenPalette, drawerOpen, onToggleDrawer, alertCount, criticalCount,
}: SidebarProps) {
  const isPanelVisible = useSettingsStore((s) => s.isPanelVisible);
  // Track visibility changes so toggles in Settings apply immediately.
  useSettingsStore((s) => s.panelVisibility);

  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const g = groupOf(active);
    return { overview: true, ...(g ? { [g]: true } : {}) };
  });

  // Navigating from elsewhere (Ctrl+K, a drill link) opens the target's group.
  useEffect(() => {
    const g = groupOf(active);
    if (g) setOpen((o) => (o[g] ? o : { ...o, [g]: true }));
  }, [active]);

  return (
    <nav
      aria-label="Main navigation"
      className="w-[248px] shrink-0 h-full flex flex-col bg-[#0F1218] border-r border-gray-800 text-gray-100"
    >
      {/* Brand */}
      <button
        type="button"
        onClick={() => onNavigate("commandCenter")}
        className="flex items-center gap-3 px-[22px] pt-5 pb-4 text-left"
        aria-label="Intune 007 — go to Command Center"
      >
        <span className="flex flex-col leading-none">
          <span className="font-display italic text-[34px] text-brand-400 tracking-tight">007</span>
          <span className="h-[2px] bg-brand-400 mt-0.5" />
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="text-[15px] font-semibold tracking-tight">
            Intune <span className="font-display italic font-normal text-lg text-brand-400">007</span>
          </span>
          <span className="font-display italic text-sm text-gray-500">Your license to manage.</span>
        </span>
      </button>

      <div className="px-3.5">
        <TenantSwitcher />
        <button
          type="button"
          onClick={onOpenPalette}
          className="mt-2.5 mb-2 w-full flex items-center gap-2 min-h-10 px-2.5 rounded-lg border border-gray-800 text-[13px] text-gray-500 hover:text-gray-300 hover:border-gray-700 transition-colors"
        >
          <Search size={15} aria-hidden="true" />
          <span className="flex-1 text-left">Jump to…</span>
          <kbd className="font-mono text-[11px] text-gray-400 px-1.5 py-0.5 border border-gray-700 rounded bg-gray-900">Ctrl K</kbd>
        </button>
      </div>

      {/* Groups */}
      <div className="flex-1 overflow-y-auto px-3.5 pb-3 flex flex-col gap-0.5">
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((i) => isLeafVisible(i.id, isPanelVisible));
          if (items.length === 0) return null;
          const isOpen = !!open[group.id];
          const Icon = group.icon;
          const panelId = `nav-group-${group.id}`;
          return (
            <div key={group.id} className="flex flex-col">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpen((o) => ({ ...o, [group.id]: !o[group.id] }))}
                className="flex items-center gap-2.5 min-h-10 px-2.5 rounded-lg text-[13px] font-semibold text-gray-200 hover:bg-gray-900 transition-colors"
              >
                <Icon size={16} className="text-gray-500" aria-hidden="true" />
                <span className="flex-1 text-left">{group.label}</span>
                {group.id !== "overview" && (
                  <span className="text-xs font-medium text-gray-500">{items.length}</span>
                )}
                <ChevronRight
                  size={14}
                  aria-hidden="true"
                  className={`text-gray-500 transition-transform ${isOpen ? "rotate-90" : ""}`}
                />
              </button>
              {isOpen && (
                <div id={panelId} className="flex flex-col gap-px pt-0.5 pb-2">
                  {items.map((item) => {
                    const current = item.id === active;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={current ? "page" : undefined}
                        onClick={() => onNavigate(item.id)}
                        className={`flex items-center gap-2 min-h-9 pl-9 pr-2.5 rounded-md text-[13px] font-medium text-left transition-colors ${
                          current
                            ? "bg-brand-400/[0.13] text-brand-300"
                            : "text-gray-400 hover:text-gray-200 hover:bg-gray-900"
                        }`}
                      >
                        <span className="flex-1">{item.label}</span>
                        {item.id === "alerts" && alertCount > 0 && (
                          <span
                            className={`min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold inline-flex items-center justify-center ${
                              criticalCount > 0 ? "bg-red-400 text-red-950" : "bg-orange-400 text-orange-950"
                            }`}
                            aria-label={`${alertCount} open alerts`}
                          >
                            {alertCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer */}
      <div className="px-3.5 pt-3 pb-4 border-t border-gray-800 flex flex-col gap-1">
        <button
          type="button"
          aria-pressed={drawerOpen}
          onClick={onToggleDrawer}
          className={`flex items-center gap-2.5 min-h-10 px-2.5 rounded-lg text-[13px] font-medium transition-colors ${
            drawerOpen ? "bg-brand-400/[0.13] text-brand-300" : "text-gray-400 hover:text-gray-200 hover:bg-gray-900"
          }`}
        >
          <MessageSquare size={16} aria-hidden="true" />
          <span className="flex-1 text-left">007 side panel</span>
          <kbd className="font-mono text-[11px] text-gray-500">Ctrl J</kbd>
        </button>
        <button
          type="button"
          aria-current={active === "settings" ? "page" : undefined}
          onClick={() => onNavigate("settings")}
          className={`flex items-center gap-2.5 min-h-10 px-2.5 rounded-lg text-[13px] font-medium transition-colors ${
            active === "settings" ? "bg-brand-400/[0.13] text-brand-300" : "text-gray-400 hover:text-gray-200 hover:bg-gray-900"
          }`}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          Settings
        </button>
      </div>
    </nav>
  );
}
