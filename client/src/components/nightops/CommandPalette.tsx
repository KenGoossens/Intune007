import { useEffect, useMemo, useRef, useState } from "react";
import { Search, CornerDownLeft, MessageSquare } from "lucide-react";
import { useSettingsStore } from "../../stores/settingsStore.ts";
import type { PanelId } from "../../lib/panels.tsx";
import { NAV_GROUPS, isLeafVisible } from "./nav.ts";

interface Entry {
  key: string;
  label: string;
  hint: string;
  run: () => void;
  ask?: boolean;
}

interface CommandPaletteProps {
  onClose: () => void;
  onNavigate: (id: PanelId) => void;
  onAsk: (query: string) => void;
}

/** Ctrl+K: jump to any panel by name, or hand the text to 007. */
export default function CommandPalette({ onClose, onNavigate, onAsk }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const isPanelVisible = useSettingsStore((s) => s.isPanelVisible);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const entries = useMemo<Entry[]>(() => {
    const q = query.trim().toLowerCase();
    const pages: Entry[] = [];
    for (const g of NAV_GROUPS) {
      for (const item of g.items) {
        if (!isLeafVisible(item.id, isPanelVisible)) continue;
        const hay = `${item.label} ${g.label} ${item.keywords ?? ""}`.toLowerCase();
        if (q && !q.split(/\s+/).every((w) => hay.includes(w))) continue;
        pages.push({
          key: item.id,
          label: item.label,
          hint: g.label,
          run: () => onNavigate(item.id),
        });
      }
    }
    if (!q || "settings appearance".includes(q)) {
      pages.push({ key: "settings", label: "Settings", hint: "App", run: () => onNavigate("settings") });
    }
    const ask: Entry[] = q
      ? [{ key: "__ask", label: `Ask 007: “${query.trim()}”`, hint: "Agent", run: () => onAsk(query.trim()), ask: true }]
      : [];
    // A clear page match wins Enter; otherwise asking 007 does.
    return pages.length > 0 ? [...pages, ...ask] : ask;
  }, [query, isPanelVisible, onNavigate, onAsk]);

  useEffect(() => setCursor(0), [query]);

  const pick = (e: Entry | undefined) => {
    if (!e) return;
    e.run();
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, entries.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(entries[cursor]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh] px-4 bg-black/60"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Jump to a page or ask 007"
        className="w-full max-w-xl rounded-2xl border border-gray-700 bg-gray-900 shadow-2xl overflow-hidden"
      >
        <label className="flex items-center gap-3 px-4 h-14 border-b border-gray-800">
          <Search size={18} className="text-gray-500" aria-hidden="true" />
          <span className="sr-only">Search pages or ask 007</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={entries[cursor] ? `palette-${entries[cursor].key}` : undefined}
            placeholder="Jump to a page, or ask 007 anything"
            className="flex-1 bg-transparent outline-none text-[15px] text-gray-100 placeholder:text-gray-500"
          />
          <kbd className="font-mono text-[11px] text-gray-400 px-1.5 py-0.5 border border-gray-700 rounded">Esc</kbd>
        </label>
        <ul id="palette-list" role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
          {entries.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-gray-500">Type to search pages or ask 007.</li>
          )}
          {entries.map((e, i) => (
            <li
              key={e.key}
              id={`palette-${e.key}`}
              role="option"
              aria-selected={i === cursor}
              onMouseEnter={() => setCursor(i)}
              onClick={() => pick(e)}
              className={`flex items-center gap-3 px-3 min-h-11 rounded-lg cursor-pointer text-sm ${
                i === cursor ? "bg-gray-800 text-gray-50" : "text-gray-300"
              }`}
            >
              {e.ask && <MessageSquare size={15} className="text-brand-400" aria-hidden="true" />}
              <span className={`flex-1 truncate ${e.ask ? "text-brand-300" : ""}`}>{e.label}</span>
              <span className="text-xs text-gray-500">{e.hint}</span>
              {i === cursor && <CornerDownLeft size={14} className="text-gray-500" aria-hidden="true" />}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
