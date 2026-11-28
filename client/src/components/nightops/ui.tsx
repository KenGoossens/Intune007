import type { HTMLAttributes, ReactNode } from "react";
import type { Alert, AlertSeverity } from "@intune-agent/shared";

interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "aside";
  children?: ReactNode;
}

/** The Night Ops surface: ink card, hairline border, 14px radius. */
export function Card({ as: Tag = "div", className = "", children, ...rest }: CardProps) {
  return (
    <Tag className={`rounded-[14px] border border-gray-800 bg-gray-900 p-6 ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

export function EmptyNote({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex items-center justify-center text-center rounded-[10px] border border-dashed border-gray-800 px-4 py-6 text-[13px] text-gray-500 ${className}`}>
      {children}
    </div>
  );
}

export const SEVERITY: Record<AlertSeverity, { label: string; dot: string; pill: string }> = {
  critical: { label: "Critical", dot: "#F87171", pill: "bg-red-400/[0.14] text-red-300" },
  warning: { label: "Warning", dot: "#FB923C", pill: "bg-orange-400/[0.14] text-orange-300" },
  info: { label: "Info", dot: "#60A5FA", pill: "bg-blue-400/[0.14] text-blue-300" },
};

export function SeverityPill({ severity }: { severity: AlertSeverity }) {
  const s = SEVERITY[severity];
  return <span className={`shrink-0 px-2 py-0.5 rounded-md text-[11px] font-semibold ${s.pill}`}>{s.label}</span>;
}

const RANK: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 };

/** Most severe first, newest first within a severity. */
export function sortAlerts(alerts: Alert[]): Alert[] {
  return [...alerts].sort(
    (a, b) =>
      RANK[a.severity] - RANK[b.severity] ||
      new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}
