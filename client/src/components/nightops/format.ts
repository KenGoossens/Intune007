/** "just now", "4 min ago", "3 h ago", "yesterday", "12 Nov". */
export function timeAgo(value: string | Date | null | undefined): string {
  if (!value) return "never";
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return "unknown";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return "yesterday";
  if (d < 7) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function formatNumber(n: number): string {
  return n.toLocaleString();
}

/** "+3", "−2", "0" — with a real minus sign. */
export function signed(n: number, unit = ""): string {
  if (n > 0) return `+${n}${unit}`;
  if (n < 0) return `−${Math.abs(n)}${unit}`;
  return `0${unit}`;
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** Alert check types are snake_case ids; show them as words. */
export function humanize(id: string): string {
  const s = id.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}
