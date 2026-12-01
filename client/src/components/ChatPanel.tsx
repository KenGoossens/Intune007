import { useState, useRef, useEffect, useCallback } from "react";
import {
  Send,
  Loader2,
  Trash2,
  ThumbsUp,
  ThumbsDown,
  Bot,
  User,
  Search,
  Sparkles,
  ArrowRight,
  Check,
  ChevronRight,
  ChevronDown,
  AlertCircle,
  Wrench,
  X,
  Paperclip,
} from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { useChatStore, type StreamStep } from "../stores/chatStore.ts";
import { formatToolTitle } from "@intune-agent/shared";
import { useAgentStream } from "../hooks/useAgentStream.ts";
import { useNavigationStore } from "../stores/navigationStore.ts";
import { getFollowUpSuggestions } from "../lib/followUpSuggestions.ts";
import { importGpoFile, GPO_FILE_ACCEPT } from "../lib/gpoImport.ts";

/** Shared markdown renderer with PowerShell-aware code highlighting. */
const markdownComponents: Components = {
  code({ className, children, ...props }) {
    const match = /language-(\w+)/.exec(className || "");
    const codeString = String(children).replace(/\n$/, "");
    // Heuristic: if no language tag but looks like PowerShell, highlight as powershell
    const lang = match?.[1] || (looksLikePowerShell(codeString) ? "powershell" : "");
    if (lang || codeString.includes("\n")) {
      return (
        <SyntaxHighlighter
          style={oneDark}
          language={lang || "text"}
          PreTag="div"
          customStyle={{
            margin: "0.5em 0",
            borderRadius: "8px",
            fontSize: "0.8em",
            border: "1px solid #374151",
          }}
        >
          {codeString}
        </SyntaxHighlighter>
      );
    }
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  },
};

export default function ChatPanel({ onClose }: { onClose?: () => void }) {
  const [input, setInput] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [attachState, setAttachState] = useState<{ busy: boolean; note: string | null; error: boolean }>({ busy: false, note: null, error: false });

  const { messages, isStreaming, activeToolCall, clearChat, lastToolNames, streamSteps, streamingText, stepsByMessage } = useChatStore();
  const { sendMessage } = useAgentStream();

  // Auto-execute queries from cross-panel navigation
  const pendingNav = useNavigationStore((s) => s.pendingNavigation);
  const clearNavigation = useNavigationStore((s) => s.clearNavigation);

  useEffect(() => {
    if (pendingNav?.query && !isStreaming) {
      const query = pendingNav.query;
      clearNavigation();
      // Small delay to let panel switch render first
      setTimeout(() => sendMessage(query), 150);
    }
  }, [pendingNav, isStreaming, clearNavigation, sendMessage]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, activeToolCall, streamingText, streamSteps.length]);

  // Focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // GPO exports attached here are imported into Group Policy analytics; 007
  // is then told which GPOs arrived so it can analyse them.
  const handleAttach = async (file: File | undefined) => {
    if (!file || isStreaming) return;
    setAttachState({ busy: true, note: `Importing ${file.name} into Group Policy analytics…`, error: false });
    try {
      const results = await importGpoFile(file);
      const ok = results.filter((r) => r.status === "imported");
      const failed = results.filter((r) => r.status === "failed");
      if (!ok.length) {
        setAttachState({ busy: false, note: failed[0]?.error ?? "Nothing could be imported from that file.", error: true });
        return;
      }
      setAttachState({ busy: false, note: null, error: false });
      const names = ok.map((r) => `"${r.name}"`).join(", ");
      const failNote = failed.length
        ? ` These couldn't be imported: ${failed.map((r) => `"${r.name}" (${r.error})`).join("; ")}.`
        : "";
      sendMessage(`I attached the GPO export "${file.name}". It was imported into Group Policy analytics as ${names}.${failNote} Analyse it for migration to Settings Catalog.`);
    } catch (err) {
      setAttachState({ busy: false, note: err instanceof Error ? err.message : "Upload failed", error: true });
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput("");
    sendMessage(trimmed);
  };

  // Tool-aware follow-up suggestions: shown once the agent has answered and the
  // conversation is idle. Derived from the tools used in the last turn.
  const lastMessage = messages[messages.length - 1];
  const showFollowUps =
    !isStreaming &&
    !activeToolCall &&
    lastMessage?.role === "assistant" &&
    !!lastMessage.content;
  const lastUserMessage = showFollowUps
    ? [...messages].reverse().find((m) => m.role === "user")?.content
    : undefined;
  const followUps = showFollowUps
    ? getFollowUpSuggestions(lastToolNames, { exclude: lastUserMessage })
    : [];

  return (
    <div className="flex flex-col h-full bg-gray-900">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-800">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 bg-brand-500/20 border border-brand-500/30 rounded-lg flex items-center justify-center">
            <span className="text-brand-400 font-black text-xs italic" style={{ fontFamily: "'Georgia', serif" }}>007</span>
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Intune<span className="text-brand-400 italic" style={{ fontFamily: "'Georgia', serif" }}>007</span> Agent</h2>
            <p className="text-[10px] text-gray-500 italic" style={{ fontFamily: "'Georgia', serif" }}>Your license to manage.</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={clearChat}
            className="p-2 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition-colors"
            title="Clear conversation"
          >
            <Trash2 size={16} />
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="p-2 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition-colors"
              title="Close agent"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 && (
          <WelcomeScreen onSelect={(s) => { setInput(s); inputRef.current?.focus(); }} />
        )}

        {messages.map((msg, i) => (
          <div
            key={i}
            className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {msg.role === "assistant" && (
              <div className="w-7 h-7 bg-brand-600 rounded-lg flex items-center justify-center shrink-0 mt-0.5">
                <Bot size={14} />
              </div>
            )}
            <div
              className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                msg.role === "user"
                  ? "bg-brand-600 text-white"
                  : "bg-gray-800 text-gray-200"
              }`}
            >
              {msg.role === "user" ? (
                <div className="whitespace-pre-wrap">{msg.content}</div>
              ) : (
                <div className="chat-markdown">
                  {stepsByMessage[i] && stepsByMessage[i].length > 0 && (
                    <StepsSummary steps={stepsByMessage[i]} />
                  )}
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                    {msg.content}
                  </ReactMarkdown>
                </div>
              )}
            </div>
            {msg.role === "user" && (
              <div className="w-7 h-7 bg-gray-700 rounded-lg flex items-center justify-center shrink-0 mt-0.5">
                <User size={14} />
              </div>
            )}
            {msg.role === "assistant" && msg.content && (
              <FeedbackButtons messageIndex={i} />
            )}
          </div>
        ))}

        {/* Live streaming: the agent's reasoning trail + token-by-token answer */}
        {isStreaming && (
          <div className="flex gap-3 justify-start">
            <div className="w-7 h-7 bg-brand-600 rounded-lg flex items-center justify-center shrink-0 mt-0.5">
              <Bot size={14} />
            </div>
            <div className="max-w-[85%] bg-gray-800 rounded-xl px-4 py-2.5 text-sm text-gray-200 leading-relaxed space-y-2">
              {streamSteps.length > 0 && (
                <div className="flex flex-col gap-1">
                  {streamSteps.map((step, si) => (
                    <StepRow key={si} step={step} />
                  ))}
                </div>
              )}
              {streamingText ? (
                <div className="chat-markdown">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                    {streamingText}
                  </ReactMarkdown>
                  <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-brand-400 animate-pulse align-middle rounded-sm" />
                </div>
              ) : (
                streamSteps.length === 0 && (
                  <div className="flex items-center gap-2 text-gray-400">
                    <Loader2 size={14} className="animate-spin" />
                    Thinking...
                  </div>
                )
              )}
            </div>
          </div>
        )}

        {/* Tool-aware follow-up suggestions */}
        {followUps.length > 0 && (
          <div className="flex flex-col gap-1.5 pl-10">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-gray-500">
              <Sparkles size={11} className="text-brand-400/70" />
              Suggested follow-ups
            </div>
            <div className="flex flex-wrap gap-1.5">
              {followUps.map((s) => (
                <button
                  key={s}
                  onClick={() => sendMessage(s)}
                  disabled={isStreaming}
                  className="group flex items-center gap-1.5 text-left text-[12px] px-3 py-1.5 rounded-full bg-gray-800/60 hover:bg-brand-600/15 text-gray-300 hover:text-brand-300 transition-colors border border-gray-700/50 hover:border-brand-500/40 disabled:opacity-50"
                >
                  {s}
                  <ArrowRight
                    size={11}
                    className="shrink-0 text-gray-600 group-hover:text-brand-400 transition-colors"
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={handleSubmit}
        className="px-4 py-3 border-t border-gray-800"
      >
        {attachState.note && (
          <p role="status" className={`mb-2 flex items-start gap-2 text-xs ${attachState.error ? "text-red-300" : "text-gray-400"}`}>
            {attachState.busy && <Loader2 size={13} className="animate-spin shrink-0 mt-px" />}
            <span className="flex-1">{attachState.note}</span>
            {!attachState.busy && (
              <button type="button" onClick={() => setAttachState({ busy: false, note: null, error: false })} aria-label="Dismiss" className="text-gray-500 hover:text-gray-300">
                <X size={13} />
              </button>
            )}
          </p>
        )}
        <div className="flex gap-2">
          <input
            ref={fileRef}
            type="file"
            accept={GPO_FILE_ACCEPT}
            className="hidden"
            onChange={(e) => { void handleAttach(e.target.files?.[0]); e.target.value = ""; }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={isStreaming || attachState.busy}
            title="Attach a GPO export (XML report or ZIP)"
            aria-label="Attach a GPO export"
            className="p-2.5 rounded-xl border border-gray-700 text-gray-400 hover:text-gray-100 hover:border-gray-600 disabled:opacity-50 transition-colors"
          >
            {attachState.busy ? <Loader2 size={18} className="animate-spin" /> : <Paperclip size={18} />}
          </button>
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your Intune environment..."
            disabled={isStreaming}
            className="flex-1 bg-gray-800 text-white text-sm rounded-xl px-4 py-2.5 border border-gray-700 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 placeholder-gray-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isStreaming || !input.trim()}
            className="bg-brand-600 hover:bg-brand-700 disabled:bg-gray-700 disabled:text-gray-500 text-white p-2.5 rounded-xl transition-colors"
          >
            {isStreaming ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Send size={18} />
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

// formatToolName removed — using shared formatToolTitle instead

/** A single tool step in the agent's reasoning trail. */
function StepRow({ step }: { step: StreamStep }) {
  const title = formatToolTitle(step.name);
  return (
    <div className="flex items-center gap-2 text-[12px]">
      {step.status === "running" ? (
        <Loader2 size={12} className="animate-spin text-brand-400 shrink-0" />
      ) : step.status === "error" ? (
        <AlertCircle size={12} className="text-red-400 shrink-0" />
      ) : (
        <Check size={12} className="text-emerald-400 shrink-0" />
      )}
      <span className={step.status === "running" ? "text-gray-300" : "text-gray-400"}>
        {step.status === "running" ? (
          <>
            Querying <span className="text-brand-300">{title}</span>…
          </>
        ) : (
          title
        )}
        {step.status !== "running" && typeof step.count === "number" && (
          <span className="text-gray-500"> · {step.count} result{step.count === 1 ? "" : "s"}</span>
        )}
        {step.status === "error" && step.error && (
          <span className="text-red-400/80"> — {step.error}</span>
        )}
      </span>
    </div>
  );
}

/** Collapsible summary of the tool steps that produced an answer. */
function StepsSummary({ steps }: { steps: StreamStep[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-2 border border-gray-700/60 rounded-lg overflow-hidden">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] text-gray-400 hover:text-gray-200 hover:bg-gray-700/30 transition-colors"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Wrench size={11} className="text-brand-400/70" />
        {steps.length} step{steps.length === 1 ? "" : "s"}
      </button>
      {open && (
        <div className="px-2.5 py-1.5 flex flex-col gap-1 bg-gray-900/40 border-t border-gray-700/60">
          {steps.map((s, i) => (
            <StepRow key={i} step={s} />
          ))}
        </div>
      )}
    </div>
  );
}

function looksLikePowerShell(code: string): boolean {
  const indicators = [
    /\$\w+/,                          // $variables
    /\b(Get-|Set-|New-|Remove-|Start-|Stop-|Test-|Write-|Import-|Export-)/i,  // cmdlets
    /\b(try|catch|finally|param|function|if|else|foreach|ForEach-Object)\b/,
    /\bWrite-(Host|Output|Error|Warning|Verbose)\b/i,
    /\$ErrorActionPreference/,
    /\bexit\s+[01]\b/,
    /\b(Invoke-|Select-Object|Where-Object|Out-Null)\b/i,
    /\[string\]|\[int\]|\[bool\]/,
  ];
  return indicators.some((re) => re.test(code));
}

/** Thumbs up / thumbs down feedback buttons for agent responses */
/** Categorized welcome screen with rotating suggestions */
function WelcomeScreen({ onSelect }: { onSelect: (s: string) => void }) {
  const [category, setCategory] = useState(0);

  const categories = [
    {
      label: "Devices & Security",
      icon: "🛡️",
      suggestions: [
        "How many managed devices do I have?",
        "Show me non-compliant devices",
        "What is the security posture of my fleet?",
        "Show device risk scores",
        "Are there any security alerts?",
      ],
    },
    {
      label: "Vulnerabilities",
      icon: "⚠️",
      suggestions: [
        "Are there any new CVEs affecting my devices?",
        "Show me critical vulnerabilities",
        "Scan for new CVEs now",
        "What if I require encryption for all devices?",
        "What vulnerabilities are actively exploited?",
      ],
    },
    {
      label: "Apps & Policies",
      icon: "📦",
      suggestions: [
        "What apps are deployed?",
        "How many apps have missing icons?",
        "Analyze my policy health",
        "Build a Windows compliance policy with CIS L1 benchmark",
        "Find and upload the icon for 7-Zip",
      ],
    },
    {
      label: "Autopilot & Actions",
      icon: "🚀",
      suggestions: [
        "List all Autopilot registered devices",
        "Show the device timeline for NB-DUYGU-AI1",
        "Troubleshoot device NB-DUYGU-AI1",
        "Restart device NB-DUYGU-AI1",
        "Generate a report on my Intune environment",
      ],
    },
    {
      label: "Knowledge & Help",
      icon: "📚",
      suggestions: [
        "What is the difference between wipe and retire?",
        "How does Autopilot pre-provisioning work?",
        "What license do I need for app protection policies?",
        "How do I set up Conditional Access for MFA?",
        "What can you do?",
      ],
    },
  ];

  const active = categories[category];

  return (
    <div className="flex flex-col items-center justify-center h-full text-center px-4">
      <div className="mb-3">
        <span className="text-3xl font-black text-brand-400 italic" style={{ fontFamily: "'Georgia', serif" }}>007</span>
      </div>
      <h3 className="text-base font-semibold text-gray-200 mb-1">
        Intune<span className="text-brand-400 italic" style={{ fontFamily: "'Georgia', serif" }}>007</span> Agent
      </h3>
      <p className="text-xs text-gray-500 mb-4 italic" style={{ fontFamily: "'Georgia', serif" }}>
        Your license to manage.
      </p>

      {/* Category tabs */}
      <div className="flex flex-wrap justify-center gap-1 mb-3 w-full max-w-md">
        {categories.map((cat, i) => (
          <button
            key={i}
            onClick={() => setCategory(i)}
            className={`px-2 py-1 text-[10px] rounded-full transition-colors ${
              i === category
                ? "bg-brand-500/20 text-brand-400 border border-brand-500/30"
                : "text-gray-500 hover:text-gray-300 border border-transparent"
            }`}
          >
            {cat.icon} {cat.label}
          </button>
        ))}
      </div>

      {/* Suggestions */}
      <div className="grid gap-1.5 w-full max-w-md">
        {active.suggestions.map((s) => (
          <button
            key={s}
            onClick={() => onSelect(s)}
            className="flex items-center gap-2 text-left text-[12px] px-3 py-2 rounded-lg bg-gray-800/60 hover:bg-gray-800 text-gray-400 hover:text-white transition-colors border border-gray-700/50 hover:border-brand-500/30"
          >
            <Search size={12} className="text-gray-600 shrink-0" />
            {s}
          </button>
        ))}
      </div>

      <p className="text-[9px] text-gray-600 mt-4">73 tools · 31 panels · Self-improving AI</p>
    </div>
  );
}

function FeedbackButtons({ messageIndex }: { messageIndex: number }) {
  const [feedback, setFeedback] = useState<1 | -1 | null>(null);
  const [sending, setSending] = useState(false);

  const sendFeedback = useCallback(async (score: 1 | -1) => {
    if (feedback !== null || sending) return;
    setSending(true);
    try {
      await fetch("http://localhost:3001/api/learning/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ score }),
      });
      setFeedback(score);
    } catch {
      // silently fail
    } finally {
      setSending(false);
    }
  }, [feedback, sending]);

  return (
    <div className="flex items-center gap-1 mt-1 self-start ml-10">
      <button
        onClick={() => sendFeedback(1)}
        disabled={feedback !== null || sending}
        className={`p-1 rounded transition-all ${
          feedback === 1
            ? "text-green-400"
            : feedback === null
            ? "text-gray-600 hover:text-green-400 hover:bg-gray-800"
            : "text-gray-700 cursor-default"
        }`}
        title="Good response"
      >
        <ThumbsUp size={13} />
      </button>
      <button
        onClick={() => sendFeedback(-1)}
        disabled={feedback !== null || sending}
        className={`p-1 rounded transition-all ${
          feedback === -1
            ? "text-red-400"
            : feedback === null
            ? "text-gray-600 hover:text-red-400 hover:bg-gray-800"
            : "text-gray-700 cursor-default"
        }`}
        title="Bad response"
      >
        <ThumbsDown size={13} />
      </button>
      {feedback === 1 && (
        <span className="text-[10px] text-green-500 ml-1">Learned!</span>
      )}
      {feedback === -1 && (
        <span className="text-[10px] text-gray-500 ml-1">Noted</span>
      )}
    </div>
  );
}
