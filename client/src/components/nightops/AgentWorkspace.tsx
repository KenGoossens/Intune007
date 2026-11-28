import { Table2, ArrowUpRight } from "lucide-react";
import ChatPanel from "../ChatPanel.tsx";
import { useChatStore } from "../../stores/chatStore.ts";
import { useTenantStore } from "../../stores/tenantStore.ts";
import { useNavigationStore } from "../../stores/navigationStore.ts";
import { timeAgo } from "./format.ts";

const QUICK_ASKS = [
  "Which devices haven't synced in 7+ days, and why?",
  "Which devices are missing BitLocker recovery keys?",
  "Summarise failed app installs this week",
  "What changed in my compliance policies recently?",
];

/** 007 as a full page: the conversation in the middle, its context and results beside it. */
export default function AgentWorkspace() {
  const messages = useChatStore((s) => s.messages);
  const dataPanels = useChatStore((s) => s.dataPanels);
  const isStreaming = useChatStore((s) => s.isStreaming);
  const tenants = useTenantStore((s) => s.tenants);
  const navigateTo = useNavigationStore((s) => s.navigateTo);

  const tenant = tenants.find((t) => t.isActive);
  const tenantName = tenant?.friendlyName || tenant?.displayName || "No tenant connected";
  const results = [...dataPanels].reverse().slice(0, 6);

  return (
    <div className="h-full flex">
      <div className="flex-1 min-w-0 h-full">
        <ChatPanel />
      </div>

      <aside aria-label="Conversation context" className="hidden lg:flex w-[300px] shrink-0 h-full flex-col gap-7 overflow-y-auto border-l border-gray-800 bg-gray-950 px-5 py-6">
        <section aria-labelledby="ctx-h" className="flex flex-col gap-3">
          <h2 id="ctx-h" className="text-xs font-semibold uppercase tracking-[0.08em] text-gray-400">Context</h2>
          <dl className="flex flex-col gap-2.5 text-[13px]">
            <div className="flex justify-between gap-3"><dt className="text-gray-500">Tenant</dt><dd className="text-gray-200 text-right truncate">{tenantName}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-gray-500">Messages</dt><dd className="text-gray-200 tabular-nums">{messages.length}</dd></div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-500">Status</dt>
              <dd className={isStreaming ? "text-brand-300" : "text-gray-200"}>{isStreaming ? "Working…" : "Ready"}</dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="res-h" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="res-h" className="text-xs font-semibold uppercase tracking-[0.08em] text-gray-400">Results</h2>
            {dataPanels.length > 0 && (
              <button type="button" onClick={() => navigateTo("data")} className="text-xs font-medium text-brand-300 hover:text-brand-200">
                Data Explorer →
              </button>
            )}
          </div>
          {results.length === 0 ? (
            <p className="text-[13px] text-gray-500 leading-relaxed">Tables 007 pulls from Graph show up here.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {results.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => navigateTo("data")}
                    className="w-full flex items-start gap-2.5 px-3 py-2.5 rounded-[10px] border border-gray-800 bg-gray-900 text-left hover:border-gray-700"
                  >
                    <Table2 size={15} className="mt-0.5 text-gray-500 shrink-0" aria-hidden="true" />
                    <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                      <span className="text-[13px] font-medium text-gray-100 truncate">{p.title}</span>
                      <span className="text-xs text-gray-500">
                        {(p.totalCount ?? p.data.length).toLocaleString()} rows · {timeAgo(p.timestamp)}
                      </span>
                    </span>
                    <ArrowUpRight size={14} className="mt-0.5 text-gray-500 shrink-0" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="quick-h" className="flex flex-col gap-3">
          <h2 id="quick-h" className="text-xs font-semibold uppercase tracking-[0.08em] text-gray-400">Try asking</h2>
          <ul className="flex flex-col gap-1.5">
            {QUICK_ASKS.map((q) => (
              <li key={q}>
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => navigateTo("agent", { query: q })}
                  className="w-full px-3 py-2.5 rounded-[10px] border border-gray-800 text-left text-[13px] text-gray-300 hover:border-[#4A3F24] hover:text-brand-200 disabled:opacity-50"
                >
                  {q}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
